//! Meeting notes from the language model macOS keeps on this Mac (Apple Intelligence).
//!
//! The model reads little at a time and can be wrong, so a transcript is cut into parts and every answer is checked
//! against its part: an item the words do not support is dropped, and its time and speaker are taken from the line
//! it matches, never from the model. Without the model the page makes the notes with keyword rules. Nothing here is
//! logged or uploaded.

use crate::meeting_turns::words;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::time::{Duration, Instant};

/// About a thousand tokens of English; shorter parts keep tasks and decisions apart better.
const PART_BYTES: usize = 4_000;
/// Few enough points are shown as they are.
const POINTS_SHOWN: usize = 5;
const MOST_ITEMS: usize = 40;
const ANSWER_BYTES: usize = 32 * 1024;
const PART_TIMEOUT: Duration = Duration::from_secs(60);
/// Longer than this and the person is better served by the keyword rules now.
const WHOLE_TIMEOUT: Duration = Duration::from_secs(8 * 60);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Task {
    /// Notes on one part of the transcript.
    Extract,
    /// One summary from the points of every part.
    Condense,
    /// A short name for the meeting, from its summary.
    Title,
}

impl Task {
    /// The task number the Swift side reads: 0 extract, 1 condense, 2 title.
    fn code(self) -> i32 {
        match self {
            Task::Extract => 0,
            Task::Condense => 1,
            Task::Title => 2,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Item {
    pub text: String,
    /// Empty when the transcript has no times.
    pub time: String,
    /// "You", "Others" or empty.
    pub speaker: String,
}

/// What the notes are written from. Field names are those of `POST /api/dictate/format-notes`.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct Summary {
    pub points: Vec<String>,
    pub decisions: Vec<Item>,
    pub action_items: Vec<Item>,
    /// Parts the model could not read, out of `parts`. The notes say so.
    pub skipped: usize,
    pub parts: usize,
    /// A short name for the meeting from its points, or empty when the model gave none the points support.
    pub title: String,
}

#[derive(Deserialize)]
struct Timed {
    text: String,
    time: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Extracted {
    points: Vec<String>,
    decisions: Vec<Timed>,
    action_items: Vec<Timed>,
}

#[derive(Deserialize)]
struct Condensed {
    points: Vec<String>,
}

#[derive(Deserialize)]
struct Titled {
    title: String,
}

/// One line of a transcript: `[11:42] Others: …`, or plain text.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Said<'a> {
    time: &'a str,
    speaker: &'a str,
    text: &'a str,
}

fn said(line: &str) -> Said<'_> {
    let timed = line
        .strip_prefix('[')
        .and_then(|rest| rest.split_once("] "))
        .filter(|(time, _)| {
            time.contains(':') && time.chars().all(|c| c.is_ascii_digit() || c == ':')
        });
    let Some((time, rest)) = timed else {
        return Said {
            time: "",
            speaker: "",
            text: line,
        };
    };
    for speaker in ["You", "Others"] {
        if let Some(text) = rest
            .strip_prefix(speaker)
            .and_then(|rest| rest.strip_prefix(": "))
        {
            return Said {
                time,
                speaker,
                text,
            };
        }
    }
    Said {
        time,
        speaker: "",
        text: rest,
    }
}

/// How many parts `summarize` will read, for "3 of 7" while it works.
pub fn part_count(transcript: &str) -> usize {
    parts(transcript).len()
}

/// Whole lines, at most `PART_BYTES` together. A longer line is cut after a sentence, or between words.
fn parts(transcript: &str) -> Vec<String> {
    let mut parts = vec![String::new()];
    let mut add = |piece: &str| {
        let last = parts.last_mut().expect("starts with one");
        if !last.is_empty() && last.len() + 1 + piece.len() > PART_BYTES {
            parts.push(piece.to_string());
        } else {
            if !last.is_empty() {
                last.push('\n');
            }
            last.push_str(piece);
        }
    };
    for line in transcript.lines().map(str::trim) {
        let mut rest = line;
        while rest.len() > PART_BYTES {
            let limit = (0..=PART_BYTES)
                .rev()
                .find(|at| rest.is_char_boundary(*at))
                .unwrap_or(0);
            let head = &rest[..limit];
            let after = |marks: &[char]| {
                head.char_indices()
                    .rev()
                    .find(|(_, c)| marks.contains(c))
                    .map(|(at, c)| at + c.len_utf8())
            };
            let cut = after(&['.', '?', '!', '。', '？', '！'])
                .or_else(|| after(&[' ', '、', '，']))
                .unwrap_or(limit);
            add(rest[..cut].trim());
            rest = rest[cut..].trim_start();
        }
        if !rest.is_empty() {
            add(rest);
        }
    }
    parts.retain(|part| !part.is_empty());
    parts
}

/// The words that carry a sentence: numbers, words of four letters or more (their first four, so that "ship"
/// matches "shipping"), and each character of an unspaced script.
fn keywords(text: &str) -> HashSet<String> {
    words(text)
        .into_iter()
        .filter_map(|(word, _)| {
            let number = word.chars().any(|c| c.is_ascii_digit());
            let long = word.chars().count() >= 4;
            let unspaced = word.chars().count() == 1 && word.len() == 3;
            if number || unspaced {
                Some(word)
            } else {
                long.then(|| word.chars().take(4).collect())
            }
        })
        .collect()
}

/// Whether `source` supports `text`: every number is in it, and at least half of the words that matter.
fn supported(text: &str, source: &HashSet<String>) -> bool {
    let keys = keywords(text);
    let found = keys.intersection(source).count();
    let invented = keys
        .difference(source)
        .any(|key| key.chars().any(|c| c.is_ascii_digit()));
    !keys.is_empty() && !invented && found * 2 >= keys.len()
}

/// The line an item comes from: the one that shares most of its words, the model's own choice on a tie.
fn place<'a>(item: &Timed, lines: &[Said<'a>]) -> Option<Said<'a>> {
    let keys = keywords(&item.text);
    let score = |line: &Said| {
        let shared = keywords(line.text).intersection(&keys).count();
        (shared, line.time == item.time)
    };
    let best = lines.iter().map(score).max()?;
    lines.iter().copied().find(|line| score(line) == best)
}

/// Somebody taking a task on in English. The model sometimes calls that a decision.
fn takes_a_task(line: &str) -> bool {
    let line = line.to_lowercase().replace('’', "'");
    line.split(|c: char| !c.is_alphanumeric() && c != '\'')
        .collect::<Vec<_>>()
        .windows(2)
        .any(|pair| pair[0] == "i'll" || pair == ["i", "will"])
}

fn sentence(text: &str) -> String {
    let text = text.split_whitespace().collect::<Vec<_>>().join(" ");
    text.trim_end_matches('.').chars().take(400).collect()
}

/// Makes the notes. `ask` runs the model and returns its JSON, or None when it had no answer; `cancelled` is read
/// between parts.
pub fn summarize(
    transcript: &str,
    own_notes: &str,
    cancelled: impl Fn() -> bool,
    mut ask: impl FnMut(Task, &str) -> Option<String>,
) -> Result<Summary, &'static str> {
    const NONE: &str = "The summary could not be made on this Mac";
    let started = Instant::now();
    let stop = || cancelled() || started.elapsed() > WHOLE_TIMEOUT;
    let parts = parts(transcript);
    let mut summary = Summary {
        parts: parts.len(),
        ..Summary::default()
    };
    let mut seen = HashSet::new();
    for part in &parts {
        if stop() {
            return Err(NONE);
        }
        let answer =
            ask(Task::Extract, part).and_then(|json| serde_json::from_str::<Extracted>(&json).ok());
        let Some(answer) = answer else {
            summary.skipped += 1;
            // Two failures and nothing yet: the model is not working, so do not make the person wait.
            if summary.skipped == 2 && seen.is_empty() {
                return Err(NONE);
            }
            continue;
        };
        let lines: Vec<Said> = part.lines().map(said).collect();
        let source = keywords(
            &lines
                .iter()
                .map(|line| line.text)
                .collect::<Vec<_>>()
                .join(" "),
        );
        let mut new = |text: &str| supported(text, &source) && seen.insert(sentence(text));
        // Tasks first: the model sometimes gives one as a decision as well.
        let tasks = answer.action_items.iter().map(|item| (item, true));
        let decisions = answer.decisions.iter().map(|item| (item, false));
        for (item, task) in tasks.chain(decisions) {
            if !new(&item.text) {
                continue;
            }
            let line = place(item, &lines);
            let kept = if task || line.is_some_and(|line| takes_a_task(line.text)) {
                &mut summary.action_items
            } else {
                &mut summary.decisions
            };
            if kept.len() < MOST_ITEMS {
                kept.push(Item {
                    text: sentence(&item.text),
                    time: line.map_or("", |line| line.time).into(),
                    speaker: line.map_or("", |line| line.speaker).into(),
                });
            }
        }
        for point in &answer.points {
            if new(point) {
                summary.points.push(sentence(point));
            }
        }
    }
    if summary.skipped * 2 > summary.parts || seen.is_empty() {
        return Err(NONE);
    }
    summary.points = condense(summary.points, own_notes, &stop, &mut ask);
    if stop() {
        return Err(NONE);
    }
    summary.title = title(&summary.points, &mut ask);
    // The title call can wait up to a minute, so a cancel or the deadline that came during it still wins.
    if stop() {
        return Err(NONE);
    }
    Ok(summary)
}

/// Words a title may use without appearing in the points: they name the kind of meeting, not what it was about.
const GENERIC_TITLE_WORDS: [&str; 12] = [
    "date", "meet", "note", "revi", "call", "upda", "sync", "plan", "stat", "disc", "week", "dail",
];

/// Whether every content word of a title is in the points. The generic words above are allowed without them.
fn grounded(text: &str, source: &HashSet<String>) -> bool {
    let specific: HashSet<String> = keywords(text)
        .into_iter()
        .filter(|key| !GENERIC_TITLE_WORDS.contains(&key.as_str()))
        .collect();
    !specific.is_empty() && specific.is_subset(source)
}

/// The longest title shown; a model title longer than this is cut at a word.
const TITLE_CHARACTERS: usize = 60;

/// A short name for the meeting from its points. Empty when there are no points, the model gives none, or the words
/// of the name are not in the points: a title the summary does not support is not shown.
fn title(points: &[String], ask: &mut impl FnMut(Task, &str) -> Option<String>) -> String {
    if points.is_empty() {
        return String::new();
    }
    let input = points.join("\n");
    let Some(answer) =
        ask(Task::Title, &input).and_then(|json| serde_json::from_str::<Titled>(&json).ok())
    else {
        return String::new();
    };
    let name = sentence(&answer.title.replace(['"', '“', '”'], ""));
    let name = name.trim_end_matches(|c: char| c.is_ascii_punctuation() || c == '–' || c == '—');
    let name = if name.chars().count() > TITLE_CHARACTERS {
        let cut: String = name.chars().take(TITLE_CHARACTERS).collect();
        cut.rsplit_once(' ')
            .map_or(cut.clone(), |(head, _)| head.to_string())
    } else {
        name.to_string()
    };
    if grounded(&name, &keywords(&input)) {
        name
    } else {
        String::new()
    }
}

/// Brings the points of a long meeting down to a few. Points the model cannot shorten are shown as they are, spread
/// over the whole meeting.
fn condense(
    mut points: Vec<String>,
    own_notes: &str,
    stop: &impl Fn() -> bool,
    ask: &mut impl FnMut(Task, &str) -> Option<String>,
) -> Vec<String> {
    let own: String = own_notes.trim().chars().take(1_000).collect();
    while points.len() > POINTS_SHOWN && !stop() {
        let mut shorter = Vec::new();
        let groups = self::parts(&points.join(".\n"));
        for group in &groups {
            if stop() {
                return points;
            }
            let input = if own.is_empty() {
                group.clone()
            } else {
                format!("What mattered to the person taking part:\n{own}\n\nPoints:\n{group}")
            };
            let source = keywords(&input);
            let answer = ask(Task::Condense, &input)
                .and_then(|json| serde_json::from_str::<Condensed>(&json).ok())
                .map(|answer| answer.points)
                .unwrap_or_default();
            shorter.extend(
                answer
                    .iter()
                    .filter(|point| supported(point, &source))
                    .map(|point| sentence(point)),
            );
        }
        if shorter.is_empty() || shorter.len() >= points.len() {
            break;
        }
        points = shorter;
        if groups.len() == 1 {
            break;
        }
    }
    let most = POINTS_SHOWN * 2;
    if points.len() > most {
        let all = points.len();
        points = (0..most)
            .map(|index| points[index * all / most].clone())
            .collect();
    }
    points
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn officekit_meeting_notes(
        input: *const u8,
        length: u64,
        condense: i32,
        output: *mut u8,
        capacity: u64,
        timeout_milliseconds: u64,
    ) -> i64;
}

/// Asks the model on this Mac. None when it is missing, busy, too slow, or refuses.
#[cfg(target_os = "macos")]
pub fn ask_model(task: Task, input: &str) -> Option<String> {
    let mut output = vec![0_u8; ANSWER_BYTES];
    let written = unsafe {
        officekit_meeting_notes(
            input.as_ptr(),
            input.len() as u64,
            task.code(),
            output.as_mut_ptr(),
            output.len() as u64,
            PART_TIMEOUT.as_millis() as u64,
        )
    };
    let written = usize::try_from(written).ok().filter(|count| *count > 0)?;
    output.truncate(written);
    String::from_utf8(output).ok()
}

#[cfg(not(target_os = "macos"))]
pub fn ask_model(_task: Task, _input: &str) -> Option<String> {
    let _ = (ANSWER_BYTES, PART_TIMEOUT);
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    const CALL: &str = "[10:21] Others: How many people does that affect?\n\
        [10:33] Others: Okay, then let's ship on Friday but hold the update check back.\n\
        [10:44] You: Agreed. I will turn it off for macOS 13 today.\n\
        [10:55] Others: Great. Priya will send the invitation email on Thursday.";

    fn extracted(points: &[&str], decisions: &[(&str, &str)], actions: &[(&str, &str)]) -> String {
        let timed = |items: &[(&str, &str)]| {
            items
                .iter()
                .map(|(text, time)| serde_json::json!({"text": text, "time": time}))
                .collect::<Vec<_>>()
        };
        serde_json::json!({"points": points, "decisions": timed(decisions), "actionItems": timed(actions)})
            .to_string()
    }

    fn item(text: &str, time: &str, speaker: &str) -> Item {
        Item {
            text: text.into(),
            time: time.into(),
            speaker: speaker.into(),
        }
    }

    fn notes(transcript: &str, answer: String) -> Result<Summary, &'static str> {
        summarize(transcript, "", || false, |_, _| Some(answer.clone()))
    }

    #[test]
    fn an_item_gets_the_time_and_speaker_of_the_line_it_matches() {
        let summary = notes(
            CALL,
            extracted(
                &["The update check is held back."],
                &[("Ship on Friday, hold the update check back.", "10:33")],
                // The model's time is a line off, and then one that is not in the transcript.
                &[
                    ("Turn it off for macOS 13 today", "10:33"),
                    ("Priya will send the invitation email", "99:99"),
                ],
            ),
        )
        .unwrap();
        assert_eq!(
            summary.decisions,
            [item(
                "Ship on Friday, hold the update check back",
                "10:33",
                "Others"
            )]
        );
        assert_eq!(
            summary.action_items,
            [
                item("Turn it off for macOS 13 today", "10:44", "You"),
                item("Priya will send the invitation email", "10:55", "Others"),
            ]
        );
        assert_eq!(summary.points, ["The update check is held back"]);
        assert_eq!((summary.skipped, summary.parts), (0, 1));
    }

    #[test]
    fn what_the_transcript_does_not_support_is_dropped() {
        let summary = notes(
            CALL,
            extracted(
                &[
                    "The marketing budget doubled after a difficult quarter",
                    "Yes.",
                ],
                &[
                    ("The launch moves to May.", "00:15"),
                    ("Ship on Friday to 40 people", "10:33"),
                ],
                &[
                    ("Send the invitation email on Thursday", "10:55"),
                    ("send the invitation email on Thursday.", "10:55"),
                ],
            ),
        )
        .unwrap();
        assert!(summary.points.is_empty());
        assert!(
            summary.decisions.is_empty(),
            "an invented fact, and an invented number"
        );
        assert_eq!(summary.action_items.len(), 2);
        let repeated = notes(
            CALL,
            extracted(
                &[],
                &[("Send the invitation email on Thursday", "10:55")],
                &[
                    ("Send the invitation email on Thursday.", "10:55"),
                    ("Send the invitation email on Thursday", "10:55"),
                ],
            ),
        )
        .unwrap();
        assert_eq!(
            (repeated.action_items.len(), repeated.decisions.len()),
            (1, 0),
            "said once, as a task"
        );
    }

    #[test]
    fn a_task_the_model_calls_a_decision_is_a_task() {
        let summary = notes(
            CALL,
            extracted(
                &[],
                &[("Turn off the update check for macOS 13 today", "10:44")],
                &[],
            ),
        )
        .unwrap();
        assert!(summary.decisions.is_empty());
        assert_eq!(summary.action_items[0].speaker, "You");
        for line in ["Okay, I’ll set it up", "So I will call her"] {
            assert!(takes_a_task(line), "{line}");
        }
        for line in ["Will I see it?", "Let's ship", "Hi, willpower"] {
            assert!(!takes_a_task(line), "{line}");
        }
    }

    #[test]
    fn shortening_the_points_stops_as_soon_as_it_is_told_to() {
        let points: Vec<String> = (0..40)
            .map(|index| format!("Point {index} {}", "about the release ".repeat(15)))
            .collect();
        let groups = parts(&points.join(".\n")).len();
        assert!(groups > 2, "{groups} groups");
        let asked = std::cell::Cell::new(0);
        let kept = condense(points.clone(), "", &|| asked.get() == 1, &mut |_, _| {
            asked.set(asked.get() + 1);
            Some(serde_json::json!({"points": ["About the release"]}).to_string())
        });
        assert_eq!(asked.get(), 1, "the other groups are not sent");
        assert_eq!(kept, points);
    }

    #[test]
    fn a_transcript_without_times_or_spaces_still_works() {
        let plain = notes(
            "We agreed to move the roadmap to Thursday.",
            extracted(&[], &[("Move the roadmap to Thursday", "10:00")], &[]),
        )
        .unwrap();
        assert_eq!(
            plain.decisions,
            [item("Move the roadmap to Thursday", "", "")]
        );
        let japanese = notes(
            "[00:05] Others: 金曜日に出荷します。",
            extracted(&["金曜日に出荷"], &[("来週は休み", "00:05")], &[]),
        )
        .unwrap();
        assert_eq!(japanese.points, ["金曜日に出荷"]);
        assert!(japanese.decisions.is_empty());
    }

    #[test]
    fn lines_are_read_as_the_recorder_writes_them() {
        let read = |line| {
            let said = said(line);
            (said.time, said.speaker, said.text)
        };
        assert_eq!(
            read("[1:02:05] You: Yes: go"),
            ("1:02:05", "You", "Yes: go")
        );
        assert_eq!(read("[11:42] In the room"), ("11:42", "", "In the room"));
        assert_eq!(read("[note] You: hi"), ("", "", "[note] You: hi"));
        assert_eq!(read("Plain"), ("", "", "Plain"));
    }

    #[test]
    fn a_long_transcript_is_cut_between_lines_and_long_lines_after_a_sentence() {
        let line = format!("[00:05] You: {}", "word ".repeat(300));
        let whole = [line.trim(); 7].join("\n");
        let cut = parts(&whole);
        assert_eq!(cut.len(), 4);
        assert!(cut.iter().all(|part| part.len() <= PART_BYTES));
        assert_eq!(cut.join("\n"), whole);
        let sentences = "One two three four. ".repeat(400);
        let cut = parts(&sentences);
        assert!(cut
            .iter()
            .all(|part| part.len() <= PART_BYTES && part.ends_with("four.")));
        assert_eq!(cut.join(" "), sentences.trim());
        let unbroken = "é".repeat(PART_BYTES);
        assert_eq!(
            parts(&unbroken).concat(),
            unbroken,
            "never cuts inside a letter"
        );
        assert!(parts(" \n ").is_empty());
    }

    /// `count` parts, each about its own subject.
    fn long(count: usize) -> String {
        (0..count)
            .map(|index| {
                format!(
                    "[{index:02}:00] You: topic{index} {}",
                    "filler ".repeat(560)
                )
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn topic(part: &str) -> String {
        words(part)
            .into_iter()
            .map(|(word, _)| word)
            .find(|word| word.starts_with("topic"))
            .unwrap()
    }

    #[test]
    fn a_long_meeting_is_condensed_and_a_part_that_failed_is_counted() {
        let mut condensed = Vec::new();
        let summary = summarize(
            &long(8),
            "topic3 matters",
            || false,
            |task, input| match task {
                Task::Extract if input.contains("topic5") => None,
                Task::Extract => Some(extracted(&[&topic(input)], &[], &[])),
                Task::Condense => {
                    condensed.push(input.to_string());
                    Some(r#"{"points":["topic1 and topic3","topic99 was invented"]}"#.into())
                }
                Task::Title => None,
            },
        )
        .unwrap();
        assert_eq!(summary.points, ["topic1 and topic3"]);
        assert_eq!((summary.skipped, summary.parts), (1, 8));
        assert_eq!(condensed.len(), 1);
        assert!(
            condensed[0].contains("topic3 matters"),
            "the person's notes say what mattered"
        );
    }

    #[test]
    fn points_that_cannot_be_condensed_are_kept_from_the_whole_meeting() {
        let summary = summarize(
            &long(20),
            "",
            || false,
            |task, input| (task == Task::Extract).then(|| extracted(&[&topic(input)], &[], &[])),
        )
        .unwrap();
        assert_eq!(summary.points.len(), 10);
        assert_eq!(
            (summary.points[0].as_str(), summary.points[9].as_str()),
            ("topic0", "topic18")
        );
    }

    const LAUNCH: &str = "[10:21] Others: The launch moves to the second week of May.\n";

    #[test]
    fn the_meeting_is_named_from_its_points_without_the_full_stop() {
        let mut asked = Vec::new();
        let summary = summarize(
            LAUNCH,
            "",
            || false,
            |task, input| match task {
                Task::Extract => Some(extracted(&["The launch moves to May"], &[], &[])),
                Task::Title => {
                    asked.push(input.to_string());
                    Some(r#"{"title":"Launch date for May."}"#.into())
                }
                Task::Condense => None,
            },
        )
        .unwrap();
        assert_eq!(summary.title, "Launch date for May");
        assert_eq!(
            asked,
            ["The launch moves to May"],
            "the name comes from the points"
        );
    }

    #[test]
    fn a_name_the_points_do_not_support_is_not_shown() {
        let summary = summarize(
            LAUNCH,
            "",
            || false,
            |task, _| match task {
                Task::Extract => Some(extracted(&["The launch moves to May"], &[], &[])),
                Task::Title => Some(r#"{"title":"Budget review for Friday"}"#.into()),
                Task::Condense => None,
            },
        )
        .unwrap();
        assert_eq!(summary.title, "");
    }

    #[test]
    fn a_name_with_one_word_the_points_do_not_have_is_not_shown() {
        let summary = summarize(
            LAUNCH,
            "",
            || false,
            |task, _| match task {
                Task::Extract => Some(extracted(&["The launch moves to May"], &[], &[])),
                Task::Title => Some(r#"{"title":"Launch is cancelled"}"#.into()),
                Task::Condense => None,
            },
        )
        .unwrap();
        assert_eq!(summary.title, "", "one word in five is not in the points");
    }

    #[test]
    fn a_cancel_during_the_title_call_is_not_a_success() {
        let cancelled = std::cell::Cell::new(false);
        let result = summarize(
            LAUNCH,
            "",
            || cancelled.get(),
            |task, _| match task {
                Task::Extract => Some(extracted(&["The launch moves to May"], &[], &[])),
                Task::Title => {
                    cancelled.set(true);
                    Some(r#"{"title":"Launch date for May"}"#.into())
                }
                Task::Condense => None,
            },
        );
        assert!(
            result.is_err(),
            "a superseded summary is not returned as done"
        );
    }

    #[test]
    fn a_long_name_is_cut_at_a_word_within_sixty_characters() {
        let summary = summarize(
            LAUNCH,
            "",
            || false,
            |task, _| match task {
                Task::Extract => Some(extracted(&["The launch moves to May"], &[], &[])),
                Task::Title => Some(format!(r#"{{"title":"{}"}}"#, "Launch ".repeat(20).trim())),
                Task::Condense => None,
            },
        )
        .unwrap();
        assert!(
            summary.title.chars().count() <= TITLE_CHARACTERS,
            "{}",
            summary.title
        );
        assert!(summary.title.starts_with("Launch Launch"));
        assert!(
            summary.title.ends_with("Launch"),
            "cut at a word: {}",
            summary.title
        );
    }

    #[test]
    fn a_model_that_does_not_answer_gives_way_to_the_rules_at_once() {
        let mut calls = 0;
        let result = summarize(
            &long(20),
            "",
            || false,
            |_, _| {
                calls += 1;
                None
            },
        );
        assert!(result.is_err());
        assert_eq!(calls, 2);
        assert!(notes(CALL, "not json".into()).is_err());
        assert!(notes("", extracted(&[], &[], &[])).is_err());
        assert!(
            notes(CALL, extracted(&[], &[], &[])).is_err(),
            "nothing found: the rules may find more"
        );
    }

    #[test]
    fn a_newer_request_ends_the_older_one() {
        let calls = std::cell::Cell::new(0);
        let result = summarize(
            &long(20),
            "",
            || calls.get() == 3,
            |_, input| {
                calls.set(calls.get() + 1);
                Some(extracted(&[&topic(input)], &[], &[]))
            },
        );
        assert!(result.is_err());
        assert_eq!(calls.get(), 3);
    }

    /// Run by hand on a Mac with Apple Intelligence: `cargo test -- --ignored the_model_on_this_mac`.
    #[test]
    #[ignore]
    fn the_model_on_this_mac_finds_the_date_and_the_tasks() {
        let summary = summarize(CALL, "", || false, ask_model).expect("Apple Intelligence is on");
        eprintln!("{}", serde_json::to_string_pretty(&summary).unwrap());
        let task = |time, speaker| {
            let mut items = summary.action_items.iter();
            items.any(|item| item.time == time && item.speaker == speaker)
        };
        assert!(task("10:44", "You") && task("10:55", "Others"));
        // Whether the model calls it a decision varies; it must at least be in the notes.
        let mut said = summary.decisions.iter().map(|item| &item.text);
        assert!(
            said.any(|text| text.contains("Friday"))
                || summary.points.iter().any(|text| text.contains("Friday"))
        );
    }
}
