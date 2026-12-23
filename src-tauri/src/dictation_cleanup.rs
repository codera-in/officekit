//! Cleans a dictated transcript: spoken punctuation, the personal dictionary and word list, and the optional
//! smart removals. Same rules and results as Python's `engine_dictation_cleanup.py`, which still answers
//! `POST /api/dictate/cleanup`; both replay `tests/fixtures/dictation-cleanup-parity.json`.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;

use caseless::default_case_fold_str as casefold;
use fancy_regex::{Captures, Regex as LookRegex, RegexBuilder};
use regex::Regex;

pub const MAX_TRANSCRIPT_CHARACTERS: usize = 262_144;
const MAX_WORDS: usize = 256;
const MAX_WORD_CHARACTERS: usize = 64;
const MAX_REPORTED_CHANGES: usize = 50;
/// The longest transcript in bytes. One replacement can feed the next, so a small dictionary could otherwise
/// double the text on every pass until the app runs out of memory. Python has no such limit.
const MAX_WORKING_BYTES: usize = 4 * MAX_TRANSCRIPT_CHARACTERS;
const MAX_SNAP_TRANSCRIPT_CHARACTERS: usize = 20_000;
const MAX_SNAP_SPAN_TOKENS: usize = 4;
const MIN_SNAP_LETTERS: usize = 4;
const SNAP_SIMILARITY: f64 = 0.84;
/// Steps one pattern may take before it gives up. A rule that gives up leaves the text as it was.
const PATTERN_STEP_LIMIT: usize = 10_000_000;

const SPOKEN_PUNCTUATION: [(&str, &str); 10] = [
    ("new paragraph", "\n\n"),
    ("new line", "\n"),
    ("question mark", "?"),
    ("exclamation point", "!"),
    ("exclamation mark", "!"),
    ("full stop", "."),
    ("period", "."),
    ("comma", ","),
    ("colon", ":"),
    ("semicolon", ";"),
];

/// Words that are also common in German, Dutch or Spanish are left out, so a sentence in those languages is
/// not mistaken for English.
const ENGLISH_HINT_WORDS: [&str; 34] = [
    "the", "and", "is", "are", "to", "of", "it", "that", "for", "you", "with", "this", "have",
    "not", "but", "we", "at", "my", "let", "can", "be", "if", "they", "there", "what", "when",
    "just", "about", "our", "your", "would", "should", "i", "us",
];
const MIN_ENGLISH_HINT_WORDS: usize = 2;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Change {
    pub from: String,
    pub to: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Cleaned {
    pub text: String,
    /// The text after the smart removals; `None` when smart cleanup was off.
    pub after_smart: Option<String>,
    pub changes: Vec<Change>,
}

/// The transcript, dictionary or word list cannot be used, or the replacements make the text too long.
#[derive(Debug, PartialEq, Eq)]
pub struct Unsupported;

fn look(pattern: &str) -> LookRegex {
    RegexBuilder::new(pattern)
        .backtrack_limit(PATTERN_STEP_LIMIT)
        .build()
        .expect("fixed cleanup pattern")
}

fn plain(pattern: &str) -> Regex {
    Regex::new(pattern).expect("fixed cleanup pattern")
}

const NUMBER: &str = r"(?:\d+(?::\d{2})?|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)";
const SCRATCH: &str = r"(?:scratch that|strike that)";
const SENTENCE_START: &str = r"(?:^|(?<=[.!?\n]))[ \t]*";

static NUMBER_CORRECTION: LazyLock<LookRegex> = LazyLock::new(|| {
    look(&format!(
        r"(?i)(?<![\w:]){NUMBER}(?:[ \t]*,)?[ \t]+(?P<marker>no wait|wait no|no|sorry|i mean|make that|rather)[ \t]*,?[ \t]+(?P<new>{NUMBER})(?![\w:])"
    ))
});
static SCRATCH_PREVIOUS_SENTENCE: LazyLock<LookRegex> = LazyLock::new(|| {
    look(&format!(
        r"(?i){SENTENCE_START}[^.!?\n]+[.!?]+[ \t]*{SCRATCH}[.!?,]*[ \t]*"
    ))
});
/// "scratch that" is also an ordinary verb ("she will scratch that sofa"), so the marker only counts after a
/// clause boundary, or when it ends the clause or starts a new thought.
static SCRATCH_AFTER_BOUNDARY: LazyLock<LookRegex> = LazyLock::new(|| {
    look(&format!(
        r"(?i){SENTENCE_START}(?:[^.!?\n]*?(?:[,;]|\b(?:and|so|okay|oh)\b)[ \t]*)?\b{SCRATCH}\b[,.!?]*[ \t]*"
    ))
});
/// The words that may follow start a new thought and are never a noun the verb could take as its object.
static SCRATCH_ENDING_THE_CLAUSE: LazyLock<LookRegex> = LazyLock::new(|| {
    look(&format!(
        r"(?i){SENTENCE_START}[^.!?\n]*?\b{SCRATCH}\b(?=[,.!?]|[ \t]*\n?\z|[ \t]+(?:let|let's|lets|i|we|please|actually|instead|just|send|tell|ask|schedule)\b)[,.!?]*[ \t]*"
    ))
});
static FILLERS: LazyLock<LookRegex> =
    LazyLock::new(|| look(r"(?i)(?<![\w'’-])(?:um+|uh+|uhm+|erm)(?![\w'’-])[ \t]*,?[ \t]*"));
static REPEATED_FUNCTION_WORD: LazyLock<LookRegex> =
    LazyLock::new(|| look(r"(?i)\b(i|the|a|an|to|and|it|we|you|of|in|my|is)(?:[ \t]+\1\b)+"));
static ENGLISH_WORD: LazyLock<Regex> = LazyLock::new(|| plain(r"[a-z']+"));
static SNAP_TOKEN: LazyLock<Regex> = LazyLock::new(|| plain(r"[A-Za-z0-9]+(?:'[A-Za-z]+)?"));
static PUNCTUATION: LazyLock<Regex> = LazyLock::new(|| plain(r"[ \t]*([,.;:!?])[ \t]*"));
static LINE_BREAK: LazyLock<Regex> = LazyLock::new(|| plain(r"[ \t]*\n[ \t]*"));
static EXTRA_LINES: LazyLock<Regex> = LazyLock::new(|| plain(r"\n{3,}"));
static SPACES: LazyLock<Regex> = LazyLock::new(|| plain(r"[ \t]+"));
static SENTENCE_FIRST_LETTER: LazyLock<Regex> =
    LazyLock::new(|| plain(r"(^|[.!?][ \t]+|\n+)([a-z])"));
/// Python's `\w`: letters, numbers and the underscore, without combining marks.
static WORD_CHARACTER: LazyLock<Regex> = LazyLock::new(|| plain(r"^[\p{L}\p{N}_]$"));
/// Python's `str.isdigit`: decimal digits, and digits such as ² or ①, but not Ⅳ or ½.
static DIGIT: LazyLock<Regex> = LazyLock::new(|| {
    plain(concat!(
        r"^[\p{Nd}²³¹\u{1369}-\u{1371}\u{19DA}\u{2070}\u{2074}-\u{2079}\u{2080}-\u{2089}",
        r"\u{2460}-\u{2468}\u{2474}-\u{247C}\u{2488}-\u{2490}\u{24EA}\u{24F5}-\u{24FD}\u{24FF}",
        r"\u{2776}-\u{277E}\u{2780}-\u{2788}\u{278A}-\u{2792}\u{10A40}-\u{10A43}",
        r"\u{10E60}-\u{10E68}\u{11052}-\u{1105A}\u{1F100}-\u{1F10A}]$"
    ))
});
static SPOKEN: LazyLock<Vec<(Regex, &'static str)>> = LazyLock::new(|| {
    SPOKEN_PUNCTUATION
        .iter()
        .map(|(spoken, symbol)| (plain(&format!("(?i){spoken}")), *symbol))
        .collect()
});

/// Replaces every match, or keeps the text when the pattern gives up: a cleanup never loses words by failing.
fn substitute(
    pattern: &LookRegex,
    text: String,
    replacement: impl Fn(&Captures<'_, str>) -> String,
) -> String {
    match pattern.try_replacen(&text, 0, |found: &Captures<'_, str>| replacement(found)) {
        Ok(changed) => changed.into_owned(),
        Err(_) => text,
    }
}

fn is_one_of(class: &Regex, character: char) -> bool {
    class.is_match(character.encode_utf8(&mut [0; 4]))
}

fn is_word(character: char) -> bool {
    is_one_of(&WORD_CHARACTER, character)
}

fn is_digit(character: char) -> bool {
    is_one_of(&DIGIT, character)
}

/// Replaces the matches that are not part of a longer word. `on_match` sees each one replaced. Stops as soon
/// as the result would pass `MAX_WORKING_BYTES`.
fn replace_whole(
    pattern: &Regex,
    text: &str,
    replacement: &str,
    mut on_match: impl FnMut(&str),
) -> Result<String, Unsupported> {
    let mut out = String::with_capacity(text.len());
    let (mut copied, mut from) = (0, 0);
    while let Some(found) = pattern.find_at(text, from) {
        let before = text[..found.start()].chars().next_back();
        let after = text[found.end()..].chars().next();
        if before.is_some_and(is_word) || after.is_some_and(is_word) {
            let first = text[found.start()..].chars().next();
            from = found.start() + first.map_or(1, char::len_utf8);
            continue;
        }
        let kept = found.start() - copied;
        if out.len() + kept + replacement.len() > MAX_WORKING_BYTES {
            return Err(Unsupported);
        }
        on_match(found.as_str());
        out.push_str(&text[copied..found.start()]);
        out.push_str(replacement);
        copied = found.end();
        from = found.end();
    }
    if out.len() + text.len() - copied > MAX_WORKING_BYTES {
        return Err(Unsupported);
    }
    out.push_str(&text[copied..]);
    Ok(out)
}

/// Judges from the text only: mostly ASCII letters and at least two different common English words.
fn looks_english(text: &str) -> bool {
    let letters = text.chars().filter(|character| character.is_alphabetic());
    let (mut total, mut ascii) = (0_usize, 0_usize);
    for letter in letters {
        total += 1;
        ascii += usize::from(letter.is_ascii());
    }
    if total == 0 || (ascii as f64) / (total as f64) < 0.95 {
        return false;
    }
    let lower = text.to_lowercase();
    let hits: HashSet<&str> = ENGLISH_WORD
        .find_iter(&lower)
        .map(|word| word.as_str())
        .filter(|word| ENGLISH_HINT_WORDS.contains(word))
        .collect();
    hits.len() >= MIN_ENGLISH_HINT_WORDS
}

/// Removals and simplifications for English only; never adds words. Fillers such as "um" are real words in
/// other languages, so another language skips every rule and a missing one is judged from the text.
fn smart_rules(text: &str, language: Option<&str>) -> String {
    let english = match language {
        Some(language) => language.to_lowercase().split('-').next() == Some("en"),
        None => looks_english(text),
    };
    if !english {
        return text.to_string();
    }
    let nothing = |_: &Captures<'_, str>| String::new();
    let mut smart = text.to_string();
    for pattern in [
        &*SCRATCH_PREVIOUS_SENTENCE,
        &*SCRATCH_AFTER_BOUNDARY,
        &*SCRATCH_ENDING_THE_CLAUSE,
    ] {
        smart = substitute(pattern, smart, nothing);
    }
    let group = |found: &Captures<'_, str>, name: &str| {
        found
            .name(name)
            .map_or(String::new(), |value| value.as_str().to_string())
    };
    smart = substitute(&NUMBER_CORRECTION, smart, |found| {
        let new = group(found, "new");
        // "one, no one" is a pronoun, not a correction to the number one.
        if group(found, "marker").eq_ignore_ascii_case("no") && new.eq_ignore_ascii_case("one") {
            return found
                .get(0)
                .map_or(String::new(), |all| all.as_str().into());
        }
        new
    });
    smart = substitute(&FILLERS, smart, nothing);
    substitute(&REPEATED_FUNCTION_WORD, smart, |found| {
        found
            .get(1)
            .map_or(String::new(), |word| word.as_str().into())
    })
}

/// Rough spelling-to-sound key: letters and digits only, similar letters merged, doubles dropped.
fn sound_key(text: &str) -> Vec<u8> {
    let mut key: String = casefold(text)
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .collect();
    for (old, new) in [
        ("ph", "f"),
        ("ck", "k"),
        ("c", "k"),
        ("q", "k"),
        ("z", "s"),
        ("y", "i"),
        ("w", "v"),
    ] {
        key = key.replace(old, new);
    }
    let mut key = key.into_bytes();
    key.dedup();
    key
}

/// The longest common run: `(start in a, start in b, length)`, the earliest one when several are as long.
fn longest_run(a: &[u8], b: &[u8]) -> (usize, usize, usize) {
    let mut best = (0, 0, 0);
    let mut lengths = vec![0_usize; b.len() + 1];
    for (i, left) in a.iter().enumerate() {
        let mut next = vec![0_usize; b.len() + 1];
        for (j, right) in b.iter().enumerate() {
            if left == right {
                let length = lengths[j] + 1;
                next[j + 1] = length;
                if length > best.2 {
                    best = (i + 1 - length, j + 1 - length, length);
                }
            }
        }
        lengths = next;
    }
    best
}

fn matching(a: &[u8], b: &[u8]) -> usize {
    let (i, j, length) = longest_run(a, b);
    if length == 0 {
        return 0;
    }
    length + matching(&a[..i], &b[..j]) + matching(&a[i + length..], &b[j + length..])
}

/// How alike two keys are, 0 to 1 (Python's `SequenceMatcher.ratio`).
fn similarity(a: &[u8], b: &[u8]) -> f64 {
    2.0 * matching(a, b) as f64 / (a.len() + b.len()) as f64
}

/// Replaces short runs of words that sound like a listed word with the listed spelling: a run needs four sound
/// letters, the same first sound and a close key. A word that already equals a listed one is only re-cased.
fn snap_to_word_list(text: &str, words: &[&str], changes: &mut Vec<Change>) -> String {
    if words.is_empty() || text.chars().count() > MAX_SNAP_TRANSCRIPT_CHARACTERS {
        return text.to_string();
    }
    let listed: HashMap<String, &str> = words.iter().map(|word| (casefold(word), *word)).collect();
    let targets: Vec<(&str, Vec<u8>)> = words
        .iter()
        .map(|word| (*word, sound_key(word)))
        .filter(|(_, key)| key.len() >= MIN_SNAP_LETTERS)
        .collect();
    let tokens: Vec<_> = SNAP_TOKEN.find_iter(text).collect();
    let mut out = String::with_capacity(text.len());
    let (mut copied, mut index) = (0, 0);
    while index < tokens.len() {
        let mut chosen: Option<(&str, usize)> = None;
        let mut best = SNAP_SIMILARITY;
        for span in 1..=MAX_SNAP_SPAN_TOKENS.min(tokens.len() - index) {
            let last = &tokens[index + span - 1];
            if span > 1 {
                let gap = &text[tokens[index + span - 2].end()..last.start()];
                if gap.chars().any(|character| character != ' ') {
                    break;
                }
            }
            let original = &text[tokens[index].start()..last.end()];
            if let Some(word) = listed.get(&casefold(original)) {
                if span == 1 {
                    chosen = Some((word, 1));
                }
                break;
            }
            let joined = sound_key(original);
            if joined.len() < MIN_SNAP_LETTERS {
                continue;
            }
            for (word, key) in &targets {
                // A word that is only the start of a longer listed term is not a match.
                let allowed = (joined.len().max(key.len()) / 5).max(1);
                if joined[0] != key[0] || joined.len().abs_diff(key.len()) > allowed {
                    continue;
                }
                let score = similarity(&joined, key);
                if score >= best {
                    chosen = Some((word, span));
                    best = score;
                }
            }
        }
        let Some((word, used)) = chosen else {
            index += 1;
            continue;
        };
        let (start, end) = (tokens[index].start(), tokens[index + used - 1].end());
        if &text[start..end] != word {
            out.push_str(&text[copied..start]);
            out.push_str(word);
            changes.push(Change {
                from: text[start..end].into(),
                to: word.into(),
            });
            copied = end;
        }
        index += used;
    }
    out.push_str(&text[copied..]);
    out
}

/// The word list trimmed and without repeats.
fn accepted_words(words: &[String]) -> Result<Vec<&str>, Unsupported> {
    if words.len() > MAX_WORDS {
        return Err(Unsupported);
    }
    let mut seen = HashSet::new();
    let mut accepted = Vec::with_capacity(words.len());
    for word in words {
        let trimmed = word.trim();
        if trimmed.is_empty()
            || word.chars().count() > MAX_WORD_CHARACTERS
            || word.chars().any(|character| character.is_ascii_control())
        {
            return Err(Unsupported);
        }
        if seen.insert(casefold(trimmed)) {
            accepted.push(trimmed);
        }
    }
    Ok(accepted)
}

/// One space after punctuation, except inside numbers like 4:15, 3.5 or 1,000.
fn space_punctuation(text: &str) -> String {
    PUNCTUATION
        .replace_all(text, |found: &regex::Captures<'_>| {
            let all = found.get(0).expect("whole match");
            let before = text[..all.start()].chars().next_back();
            let after = text[all.end()..].chars().next();
            let inside_number =
                all.len() == 1 && before.is_some_and(is_digit) && after.is_some_and(is_digit);
            format!("{}{}", &found[1], if inside_number { "" } else { " " })
        })
        .into_owned()
}

pub fn clean(
    transcript: &str,
    dictionary: &BTreeMap<String, String>,
    smart: bool,
    language: Option<&str>,
    words: &[String],
) -> Result<Cleaned, Unsupported> {
    let unsupported_control =
        |character: char| character.is_ascii_control() && !matches!(character, '\t' | '\n' | '\r');
    if transcript.trim().is_empty()
        || transcript.chars().count() > MAX_TRANSCRIPT_CHARACTERS
        || transcript.chars().any(unsupported_control)
        || crate::dictation::validate_dictionary(dictionary).is_err()
    {
        return Err(Unsupported);
    }
    let words = accepted_words(words)?;

    let mut text = transcript.trim().to_string();
    if smart {
        let shorter = smart_rules(&text, language);
        // A transcript made only of fillers is kept rather than emptied.
        if !shorter.trim().is_empty() {
            text = shorter.trim().to_string();
        }
    }
    let after_smart = smart.then(|| text.clone());

    // The plain word list runs first so an explicit replacement always has the last word.
    let mut changes = Vec::new();
    text = snap_to_word_list(&text, &words, &mut changes);
    let mut replacements: Vec<_> = dictionary.iter().collect();
    replacements
        .sort_by_key(|(source, _)| (std::cmp::Reverse(source.chars().count()), casefold(source)));
    for (source, target) in replacements {
        let pattern =
            Regex::new(&format!("(?i){}", regex::escape(source))).map_err(|_| Unsupported)?;
        text = replace_whole(&pattern, &text, target, |found| {
            if found != target && changes.len() < MAX_REPORTED_CHANGES {
                changes.push(Change {
                    from: found.into(),
                    to: target.clone(),
                });
            }
        })?;
    }
    changes.truncate(MAX_REPORTED_CHANGES);

    for (pattern, symbol) in SPOKEN.iter() {
        text = replace_whole(pattern, &text, symbol, |_| {})?;
    }
    text = space_punctuation(&text);
    text = LINE_BREAK.replace_all(&text, "\n").into_owned();
    text = EXTRA_LINES.replace_all(&text, "\n\n").into_owned();
    text = text
        .split('\n')
        .map(|line| SPACES.replace_all(line, " ").trim().to_string())
        .collect::<Vec<_>>()
        .join("\n");
    text = EXTRA_LINES.replace_all(&text, "\n\n").trim().to_string();
    text = SENTENCE_FIRST_LETTER
        .replace_all(&text, |found: &regex::Captures<'_>| {
            format!("{}{}", &found[1], found[2].to_ascii_uppercase())
        })
        .into_owned();
    if text
        .chars()
        .next_back()
        .is_some_and(|last| !".!?…\"'”’)]}".contains(last))
    {
        text.push('.');
    }
    Ok(Cleaned {
        text,
        after_smart,
        changes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    #[test]
    fn answers_the_shared_cases_exactly_as_python_does() {
        let cases: Vec<Value> = serde_json::from_str(include_str!(
            "../../tests/fixtures/dictation-cleanup-parity.json"
        ))
        .unwrap();
        assert!(cases.len() >= 60);
        for case in cases {
            let dictionary = serde_json::from_value(case["dictionary"].clone()).unwrap_or_default();
            let words: Vec<String> =
                serde_json::from_value(case["words"].clone()).unwrap_or_default();
            let answer = match clean(
                case["transcript"].as_str().unwrap(),
                &dictionary,
                case["smart"] == true,
                case["language"].as_str(),
                &words,
            ) {
                Err(Unsupported) => json!({ "error": true }),
                Ok(cleaned) => json!({
                    "text": cleaned.text,
                    "after_smart": cleaned.after_smart,
                    "dictionary_changes": cleaned.changes.iter()
                        .map(|change| json!({ "from": change.from, "to": change.to }))
                        .collect::<Vec<_>>(),
                }),
            };
            assert_eq!(answer, case["answer"], "{}", case["transcript"]);
        }
    }

    #[test]
    fn limits_on_length_and_list_sizes_hold() {
        let none = BTreeMap::new();
        let run = |text: &str, words: &[String]| clean(text, &none, false, None, words);
        assert!(run(&"x".repeat(MAX_TRANSCRIPT_CHARACTERS), &[]).is_ok());
        assert_eq!(
            run(&"x".repeat(MAX_TRANSCRIPT_CHARACTERS + 1), &[]),
            Err(Unsupported)
        );
        let many: Vec<String> = (0..=MAX_WORDS).map(|index| format!("w{index}")).collect();
        assert!(run("hello", &many[..MAX_WORDS]).is_ok());
        assert_eq!(run("hello", &many), Err(Unsupported));
        assert_eq!(run("hello", &["x".repeat(65)]), Err(Unsupported));
        let repeated = BTreeMap::from([
            ("jason".to_string(), "a".to_string()),
            ("Jason".to_string(), "b".to_string()),
        ]);
        assert_eq!(
            clean("hello", &repeated, false, None, &[]),
            Err(Unsupported)
        );
    }

    #[test]
    fn replacements_that_feed_each_other_stop_at_the_limit() {
        let letters: Vec<char> = ('a'..='z').collect();
        let mut doubling: BTreeMap<String, String> = letters
            .windows(2)
            .map(|pair| (pair[0].to_string(), format!("{0} {0}", pair[1])))
            .collect();
        doubling.insert("z".into(), "z z".into());
        assert_eq!(clean("a", &doubling, false, None, &[]), Err(Unsupported));

        let few: BTreeMap<String, String> = doubling.into_iter().take(10).collect();
        let cleaned = clean("a", &few, false, None, &[]).unwrap();
        assert_eq!(cleaned.text.split(' ').count(), 1 << 10);
        assert_eq!(cleaned.changes.len(), MAX_REPORTED_CHANGES);
        assert_eq!(cleaned.changes[0].from, "a");
    }

    #[test]
    fn the_working_limit_allows_every_accepted_transcript_and_nothing_longer() {
        let longest = "😀".repeat(MAX_TRANSCRIPT_CHARACTERS);
        assert_eq!(longest.len(), MAX_WORKING_BYTES);
        let pattern = plain("x");
        assert!(replace_whole(&pattern, &longest, "y", |_| {}).is_ok());
        let one_more = longest + " x";
        assert_eq!(
            replace_whole(&pattern, &one_more, "", |_| {}),
            Err(Unsupported)
        );
    }

    #[test]
    fn a_five_minute_transcript_without_punctuation_is_cleaned_quickly_and_whole() {
        let text = "um so the plan is to to ship the build at three no four and tell the team ";
        let started = std::time::Instant::now();
        let cleaned = clean(&text.repeat(100), &BTreeMap::new(), true, None, &[]).unwrap();
        assert!(started.elapsed() < std::time::Duration::from_secs(5));
        assert_eq!(cleaned.text.matches("ship the build at four").count(), 100);
        assert!(!cleaned.text.to_lowercase().contains("um "));
    }

    #[test]
    fn a_pattern_that_gives_up_keeps_the_words() {
        let tight = RegexBuilder::new(r"(a+)+(?=b)\1c")
            .backtrack_limit(10)
            .build()
            .unwrap();
        let text = "a".repeat(40) + "b";
        assert_eq!(
            substitute(&tight, text.clone(), |_| String::new()),
            text,
            "the text is unchanged"
        );
    }
}
