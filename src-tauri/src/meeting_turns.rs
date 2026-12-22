//! Who said what, and when. The two sides of a call are recorded apart, so the microphone is "You" and this Mac's
//! audio is "Others"; no voice is recognised or stored. Pure functions, tested without a recording.

use crate::dictation_quality::speech_runs;
use crate::meeting_spool::{Audio, SAMPLE_RATE};
use serde::{Deserialize, Serialize};
use std::ops::Range;

/// A pause this short never splits a turn.
const PAUSE: usize = SAMPLE_RATE as usize * 7 / 10;
/// Quiet kept around a turn, so its first and last sounds are not cut.
const PADDING: usize = SAMPLE_RATE as usize / 5;
/// Each turn costs a pass of the speech model, so a fast exchange is grouped rather than falling behind.
const MOST_TURNS_A_SIDE: usize = 2;
/// A new line starts at a sentence end after this long, and in any case after `LONGEST_LINE`.
const LINE: u64 = SAMPLE_RATE * 30;
const LONGEST_LINE: u64 = SAMPLE_RATE * 60;
/// Words in a row that both sides must share before the microphone's count as an echo of the speakers.
const ECHO_WORDS: usize = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Speaker {
    You,
    Others,
}

/// Something said, `at` frames into the recording. No speaker when only the microphone was recorded.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Line {
    pub at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speaker: Option<Speaker>,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub translated: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Turn {
    pub speaker: Speaker,
    pub range: Range<usize>,
}

/// The turns in one stretch of a call, in the order they start.
pub fn turns(audio: &Audio) -> Vec<Turn> {
    let you = speech_runs(&audio.microphone);
    let others = speech_runs(&audio.system);
    let mut turns: Vec<Turn> = [
        (Speaker::You, &audio.microphone, group(&you, &others)),
        (Speaker::Others, &audio.system, group(&others, &you)),
    ]
    .into_iter()
    .flat_map(|(speaker, samples, ranges)| {
        ranges.into_iter().map(move |range| Turn {
            speaker,
            range: range.start.saturating_sub(PADDING)..(range.end + PADDING).min(samples.len()),
        })
    })
    .collect();
    turns.sort_by_key(|turn| turn.range.start);
    turns
}

/// Joins one side's speech across pauses, unless the pause is long and the other side speaks in it.
fn group(runs: &[Range<usize>], other: &[Range<usize>]) -> Vec<Range<usize>> {
    let mut joined: Vec<Range<usize>> = Vec::new();
    for run in runs {
        match joined.last_mut() {
            Some(last)
                if run.start - last.end <= PAUSE
                    || !other
                        .iter()
                        .any(|other| other.start < run.start && other.end > last.end) =>
            {
                last.end = run.end;
            }
            _ => joined.push(run.clone()),
        }
    }
    while joined.len() > MOST_TURNS_A_SIDE {
        let nearest = (1..joined.len())
            .min_by_key(|index| joined[*index].start - joined[index - 1].end)
            .unwrap_or(1);
        joined[nearest - 1].end = joined[nearest].end;
        joined.remove(nearest);
    }
    joined
}

/// Whether two turns were heard at the same time, give or take the delay between speakers and microphone.
pub fn overlap(left: &Range<usize>, right: &Range<usize>) -> bool {
    left.start < right.end + PAUSE && right.start < left.end + PAUSE
}

/// What the microphone heard, without the words it picked up from the speakers. Only words both sides share, and ones
/// misheard among them, are removed: a reply in the same breath stays.
pub fn without_echo(you: &str, others: &str) -> String {
    let heard = words(you);
    let played: Vec<String> = words(others).into_iter().map(|(word, _)| word).collect();
    let run = ECHO_WORDS.min(heard.len());
    if run == 0 {
        return String::new();
    }
    // For each word heard, the word played that it repeats.
    let mut echo: Vec<Option<usize>> = vec![None; heard.len()];
    let mut next = 0;
    for start in 0..=heard.len() - run {
        let same = |from: usize| {
            played[from..]
                .iter()
                .zip(&heard[start..start + run])
                .all(|(played, (word, _))| played == word)
        };
        let places = 0..(played.len() + 1).saturating_sub(run);
        // The place that goes on from the last one, otherwise the next, otherwise any.
        let expected = echo[start].unwrap_or(next);
        let found = (expected..places.end)
            .chain(places.start..expected.min(places.end))
            .find(|from| same(*from));
        if let Some(from) = found {
            for offset in 0..run {
                echo[start + offset] = Some(from + offset);
            }
            next = from + run;
        }
    }
    let misheard = misheard(&heard, &played, &echo);
    let mut kept = String::new();
    let mut at = 0;
    for (index, (_, range)) in heard.iter().enumerate() {
        if echo[index].is_some() || misheard.contains(&index) {
            kept.push_str(&you[at..range.start]);
            at = range.end;
        }
    }
    kept.push_str(&you[at..]);
    kept.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Words between, before or after repeated ones that sound like what was played at that very place.
fn misheard(
    heard: &[(String, Range<usize>)],
    played: &[String],
    echo: &[Option<usize>],
) -> Vec<usize> {
    let mut found = Vec::new();
    let mut start = 0;
    while start < heard.len() {
        if echo[start].is_some() {
            start += 1;
            continue;
        }
        let end = (start..heard.len())
            .find(|index| echo[*index].is_some())
            .unwrap_or(heard.len());
        let before = start.checked_sub(1).and_then(|index| echo[index]);
        let after = echo.get(end).copied().flatten();
        let length = end - start;
        let place = match (before, after) {
            (Some(before), Some(after)) => before + 1..after,
            (Some(before), None) => before + 1..(before + 1 + length).min(played.len()),
            (None, Some(after)) => after.saturating_sub(length)..after,
            (None, None) => 0..0,
        };
        let there = played.get(place).unwrap_or_default().concat();
        let here: String = heard[start..end].iter().map(|(word, _)| &**word).collect();
        if sounds_alike(&here, &there) {
            found.extend(start..end);
        }
        start = end;
    }
    found
}

/// Whether at least half of the letters agree, in order.
fn sounds_alike(left: &str, right: &str) -> bool {
    let (left, right): (Vec<char>, Vec<char>) = (left.chars().collect(), right.chars().collect());
    if left.is_empty() || right.is_empty() {
        return false;
    }
    // Edit distance, one row at a time.
    let mut row: Vec<usize> = (0..=right.len()).collect();
    for (index, from) in left.iter().enumerate() {
        let mut corner = row[0];
        row[0] = index + 1;
        for (at, to) in right.iter().enumerate() {
            let changed = corner + usize::from(from != to);
            corner = row[at + 1];
            row[at + 1] = changed.min(corner + 1).min(row[at] + 1);
        }
    }
    row[right.len()] * 2 <= left.len().max(right.len())
}

/// Words in lower case without punctuation, with their place in the text. Chinese and Japanese are written
/// without spaces, so there each character counts as a word.
pub fn words(text: &str) -> Vec<(String, Range<usize>)> {
    let unspaced = |c: char| matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{f900}'..='\u{faff}');
    let mut words: Vec<(String, Range<usize>)> = Vec::new();
    let mut open = false;
    for (at, c) in text.char_indices() {
        let end = at + c.len_utf8();
        if c.is_whitespace() {
            open = false;
        } else if unspaced(c) {
            words.push((c.to_string(), at..end));
            open = false;
        } else if let (true, Some(word)) = (open, words.last_mut()) {
            word.0.push(c);
            word.1.end = end;
        } else {
            words.push((c.to_string(), at..end));
            open = true;
        }
    }
    for word in &mut words {
        word.0 = word
            .0
            .chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect();
    }
    words.retain(|(word, _)| !word.is_empty());
    words
}

/// The transcript people read: `[11:42] Others: …`, one line for each turn, a new one at least every minute.
pub fn transcript<'a>(lines: impl Iterator<Item = (&'a Line, &'a str)>) -> String {
    let mut out = String::new();
    let mut open: Option<(u64, Option<Speaker>)> = None;
    for (line, text) in lines {
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        let joins = open.is_some_and(|(since, speaker)| {
            let length = line.at.saturating_sub(since);
            speaker == line.speaker
                && (length < LINE
                    || length < LONGEST_LINE
                        && !out.ends_with(['.', '?', '!', '…', '。', '？', '！']))
        });
        if joins {
            out.push(' ');
        } else {
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(&format!("[{}] ", clock(line.at / SAMPLE_RATE)));
            out.push_str(match line.speaker {
                Some(Speaker::You) => "You: ",
                Some(Speaker::Others) => "Others: ",
                None => "",
            });
            open = Some((line.at, line.speaker));
        }
        out.push_str(text);
    }
    out
}

fn clock(seconds: u64) -> String {
    let (hours, minutes, seconds) = (seconds / 3600, seconds / 60 % 60, seconds % 60);
    if hours > 0 {
        format!("{hours}:{minutes:02}:{seconds:02}")
    } else {
        format!("{minutes:02}:{seconds:02}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECOND: usize = SAMPLE_RATE as usize;

    /// Ten seconds with a tone in the given tenths of a second, quiet elsewhere.
    fn side(spoken: &[Range<usize>]) -> Vec<f32> {
        (0..SECOND * 10)
            .map(|at| {
                let on = spoken
                    .iter()
                    .any(|range| range.contains(&(at * 10 / SECOND)));
                let wave = (at as f32 * 0.17).sin();
                if on {
                    wave * 0.3
                } else {
                    wave * 0.0005
                }
            })
            .collect()
    }

    fn found(you: &[Range<usize>], others: &[Range<usize>]) -> Vec<(Speaker, usize, usize)> {
        let audio = Audio {
            microphone: side(you),
            system: side(others),
        };
        let tenths = |at: usize| (at * 10 + SECOND / 2) / SECOND;
        turns(&audio)
            .into_iter()
            .map(|turn| {
                (
                    turn.speaker,
                    tenths(turn.range.start),
                    tenths(turn.range.end),
                )
            })
            .collect()
    }

    #[test]
    fn a_question_and_its_answer_are_two_turns_in_order() {
        use Speaker::{Others, You};
        assert_eq!(
            found(&[50..80], &[10..40]),
            [(Others, 8, 42), (You, 48, 82)]
        );
        assert_eq!(found(&[], &[]), []);
        assert_eq!(
            found(&[0..100], &[]),
            [(You, 0, 100)],
            "stays inside the audio"
        );
    }

    #[test]
    fn a_pause_splits_a_turn_only_when_the_other_side_speaks_in_it() {
        use Speaker::{Others, You};
        assert_eq!(found(&[5..20, 60..80], &[]), [(You, 3, 82)]);
        assert_eq!(
            found(&[5..20, 60..80], &[30..50]),
            [(You, 3, 22), (Others, 28, 52), (You, 58, 82)]
        );
        assert_eq!(
            found(&[5..20, 25..40], &[18..27]).len(),
            2,
            "a short pause is one breath"
        );
    }

    #[test]
    fn a_fast_exchange_costs_at_most_two_turns_a_side() {
        let you = [0..8, 20..28, 40..48, 70..78];
        let others = [10..18, 30..38, 52..60, 82..90];
        let turns = found(&you, &others);
        for speaker in [Speaker::You, Speaker::Others] {
            assert_eq!(turns.iter().filter(|turn| turn.0 == speaker).count(), 2);
        }
        assert_eq!(turns[0].1, 0);
        assert_eq!(
            turns.iter().map(|turn| turn.2).max(),
            Some(92),
            "nothing said is left out"
        );
    }

    #[test]
    fn words_from_the_speakers_are_not_yours() {
        let others = "Can we ship the beta on Friday, or is that too early?";
        assert_eq!(without_echo("can we ship the beta on Friday", others), "");
        assert_eq!(
            without_echo(
                "Can we ship the better on Friday or is that to early",
                others
            ),
            "",
            "an echo that was partly misheard"
        );
        assert_eq!(
            without_echo(
                "is that too early? No, I think Friday works for the whole team.",
                others
            ),
            "No, I think Friday works for the whole team."
        );
        // A short reply after a long echo is what the person said.
        let release = "Ship the release today";
        assert_eq!(
            without_echo("Ship the release today? No, cancel it.", release),
            "No, cancel it."
        );
        assert_eq!(
            without_echo("Wait. Ship the release today?", release),
            "Wait."
        );
        assert_eq!(
            without_echo(
                "Ship the release today? No way.",
                "Ship the release today or tomorrow?"
            ),
            "No way.",
            "as many words as they went on to say, but not theirs"
        );
        assert_eq!(
            without_echo("ship the release today, ship the release today", release),
            "",
            "said once, heard twice"
        );
        for own in [
            "Yes, we can ship it on Friday.",
            "Friday is fine",
            "Too early, I think",
        ] {
            assert_eq!(without_echo(own, others), own);
        }
        assert_eq!(
            without_echo("Friday.", others),
            "",
            "a lone word they said at that moment"
        );
        assert_eq!(without_echo("Yes.", others), "Yes.");
        assert_eq!(without_echo("", others), "");
        assert_eq!(without_echo("Hello there", ""), "Hello there");
        assert_eq!(
            without_echo("金曜日に出荷できますか", "金曜日に出荷できますか？"),
            ""
        );
        assert_eq!(
            without_echo("はい、大丈夫です", "金曜日に出荷できますか？"),
            "はい、大丈夫です"
        );
    }

    #[test]
    fn turns_heard_together_overlap_and_later_ones_do_not() {
        assert!(overlap(&(0..100), &(50..60)));
        assert!(
            overlap(&(0..100), &(100 + PAUSE - 1..90_000)),
            "speakers reach the microphone late"
        );
        assert!(!overlap(&(0..100), &(100 + PAUSE..90_000)));
    }

    fn line(seconds: u64, speaker: Option<Speaker>, text: &str) -> Line {
        Line {
            at: seconds * SAMPLE_RATE,
            speaker,
            text: text.into(),
            translated: None,
        }
    }

    fn written(lines: &[Line]) -> String {
        transcript(lines.iter().map(|line| (line, line.text.as_str())))
    }

    #[test]
    fn the_transcript_says_when_and_who_and_keeps_a_turn_together() {
        let (you, others) = (Some(Speaker::You), Some(Speaker::Others));
        let lines = [
            line(5, others, "Can we ship"),
            line(10, others, "on Friday?"),
            line(14, you, " "),
            line(16, you, "Yes."),
            line(3_725, others, "Good."),
        ];
        assert_eq!(
            written(&lines),
            "[00:05] Others: Can we ship on Friday?\n[00:16] You: Yes.\n[1:02:05] Others: Good."
        );
        assert_eq!(
            written(&[line(62, None, "In the room")]),
            "[01:02] In the room"
        );
        assert_eq!(written(&[]), "");
    }

    #[test]
    fn a_long_turn_starts_a_new_line_at_a_sentence_end() {
        let part = |seconds, text| line(seconds, Some(Speaker::You), text);
        assert_eq!(
            written(&[
                part(0, "One"),
                part(29, "two"),
                part(31, "three."),
                part(40, "Four")
            ]),
            "[00:00] You: One two three.\n[00:40] You: Four"
        );
        assert_eq!(
            written(&[part(0, "one"), part(59, "two"), part(60, "three")]),
            "[00:00] You: one two\n[01:00] You: three",
            "at the latest after a minute"
        );
    }
}
