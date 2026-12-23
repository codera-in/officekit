//! Tool search for the page and the launcher. The tools, their search words and the ranking rules are written in
//! Python (`officekit/engines/engine_comms.py`), which still answers agents. `python3 -m officekit.tool_catalog
//! --write` copies the data here and records the expected answers that the parity test below compares.
use regex::Regex;
use serde::Deserialize;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::sync::LazyLock;
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

pub const MAX_QUERY_CHARS: usize = 256;
/// A word needs two letters to match by prefix; the last word is still being typed, so it needs one.
const MIN_PREFIX: usize = 2;
const MIN_TYPED_PREFIX: usize = 1;
const KEYWORD_PHRASE_BONUS: i64 = 15;

#[derive(Deserialize)]
struct Data {
    tools: Vec<Value>,
    context_terms: HashMap<String, BTreeSet<String>>,
    synonyms: Vec<BTreeSet<String>>,
    inflections: HashMap<String, String>,
    stopwords: HashSet<String>,
}

struct Entry {
    id: String,
    record: Value,
    name: BTreeSet<String>,
    category: BTreeSet<String>,
    description: BTreeSet<String>,
    keywords: BTreeSet<String>,
    all: BTreeSet<String>,
    name_phrase: String,
    keyword_phrases: HashSet<String>,
}

struct Index {
    data: Data,
    entries: Vec<Entry>,
}

static INDEX: LazyLock<Index> = LazyLock::new(|| {
    let mut data: Data = serde_json::from_str(include_str!("tool-search-index.json"))
        .expect("the bundled tool index is valid");
    let records = std::mem::take(&mut data.tools);
    let entries = records.into_iter().map(|r| entry(&data, r)).collect();
    Index { data, entries }
});

/// Python's `casefold`, as far as the words found afterwards can tell: `ß` is the only letter whose words differ
/// from plain lower case.
fn folded(value: &str) -> String {
    value.to_lowercase().replace('ß', "ss")
}

/// Letters and digits only, lower case, without accents.
fn words(value: &str) -> Vec<String> {
    let plain: String = folded(value)
        .nfkd()
        .filter(|character| !is_combining_mark(*character))
        .collect();
    ascii_words(&plain)
}

fn ascii_words(value: &str) -> Vec<String> {
    value
        .split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit()))
        .filter(|word| !word.is_empty())
        .map(str::to_owned)
        .collect()
}

impl Data {
    fn normal(&self, word: String) -> String {
        self.inflections.get(&word).cloned().unwrap_or(word)
    }

    fn tokens(&self, value: &str) -> BTreeSet<String> {
        words(value).into_iter().map(|w| self.normal(w)).collect()
    }

    fn phrase(&self, value: &str) -> Vec<String> {
        words(value)
            .into_iter()
            .filter(|word| !self.stopwords.contains(word))
            .map(|word| self.normal(word))
            .collect()
    }

    fn synonyms_of(&self, token: &str) -> BTreeSet<String> {
        self.synonyms
            .iter()
            .find(|group| group.contains(token))
            .cloned()
            .unwrap_or_else(|| BTreeSet::from([token.to_owned()]))
    }
}

fn entry(data: &Data, record: Value) -> Entry {
    static UNSUPPORTED: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)\b(?:without|no)\s+OCR\b").expect("a valid pattern"));
    let text = |key: &str| record[key].as_str().unwrap_or_default().to_owned();
    let keywords: Vec<&str> = record["keywords"]
        .as_array()
        .map(|list| list.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let id = text("id");
    let name = data.tokens(&text("name"));
    let category = data.tokens(&text("category"));
    // Copy that says what a tool cannot do must not advertise that action.
    let description = data.tokens(&UNSUPPORTED.replace_all(&text("desc"), ""));
    let keyword_tokens = data.tokens(&keywords.join(" "));
    let mut all = data.tokens(&id);
    for part in [&name, &category, &description, &keyword_tokens] {
        all.extend(part.iter().cloned());
    }
    Entry {
        name_phrase: data.phrase(&text("name")).join(" "),
        keyword_phrases: keywords
            .iter()
            .map(|keyword| data.phrase(keyword).join(" "))
            .collect(),
        id,
        name,
        category,
        description,
        keywords: keyword_tokens,
        all,
        record,
    }
}

struct Term {
    token: String,
    group: BTreeSet<String>,
    minimum: usize,
}

impl Term {
    fn by_prefix(&self, terms: &BTreeSet<String>) -> bool {
        self.token.len() >= self.minimum && terms.iter().any(|t| t.starts_with(&self.token))
    }

    fn by_synonym(&self, terms: &BTreeSet<String>) -> bool {
        !self.group.is_disjoint(terms)
    }

    fn score(&self, entry: &Entry) -> i64 {
        let fields = [
            &entry.name,
            &entry.category,
            &entry.description,
            &entry.keywords,
        ];
        let best = |points: [i64; 4], matches: &dyn Fn(&BTreeSet<String>) -> bool| {
            fields
                .iter()
                .zip(points)
                .find(|(field, _)| matches(field))
                .map(|(_, points)| points)
        };
        best([20, 16, 13, 11], &|field| field.contains(&self.token))
            .or_else(|| best([6, 4, 3, 2], &|field| self.by_synonym(field)))
            .or_else(|| best([10, 8, 6, 5], &|field| self.by_prefix(field)))
            .unwrap_or(1)
    }
}

/// Rules for tools whose words would otherwise crowd out better answers.
fn is_held_back(
    data: &Data,
    entry: &Entry,
    tokens: &[String],
    from_formats: &HashSet<String>,
) -> bool {
    let has = |word: &str| tokens.iter().any(|token| token == word);
    if let Some(context) = data.context_terms.get(&entry.id) {
        let typed = tokens
            .iter()
            .any(|token| context.iter().any(|term| term.starts_with(token)));
        if !context.is_empty() && !typed {
            return true;
        }
    }
    match entry.id.as_str() {
        "pdf_delete_pages" | "pdf_reorder_pages" => {
            let only_pdf = tokens.len() == 1 && "pdf".starts_with(&tokens[0]);
            !only_pdf && !has("page") && !has("pages")
        }
        "bank_statement" => {
            let distinct: BTreeSet<&str> = tokens.iter().map(String::as_str).collect();
            distinct == BTreeSet::from(["image", "converter"])
        }
        "image_converter" => from_formats.contains("pdf") && !from_formats.contains("image"),
        _ => false,
    }
}

/// The matching tools, best first; every tool for an empty query.
pub fn search(query: &str) -> Vec<Value> {
    let Index { data, entries } = &*INDEX;
    let query = query.trim();
    if query.is_empty() {
        return entries.iter().map(|entry| entry.record.clone()).collect();
    }
    let tokens = data.phrase(query);
    if tokens.is_empty() {
        return Vec::new();
    }
    let raw: Vec<String> = ascii_words(&folded(query).nfkd().collect::<String>())
        .into_iter()
        .map(|word| data.normal(word))
        .collect();
    // "pdf to image": the words before "to" are the format the user has.
    let from_formats: HashSet<String> = raw
        .iter()
        .position(|word| word == "to")
        .map(|at| raw[..at].iter().cloned().collect())
        .unwrap_or_default();
    let last = tokens.len() - 1;
    let terms: Vec<Term> = tokens
        .iter()
        .enumerate()
        .map(|(at, token)| Term {
            token: token.clone(),
            group: data.synonyms_of(token),
            minimum: if at == last {
                MIN_TYPED_PREFIX
            } else {
                MIN_PREFIX
            },
        })
        .collect();
    let phrase = tokens.join(" ");

    let mut ranked: Vec<(i64, &Entry)> = entries
        .iter()
        .filter(|entry| !is_held_back(data, entry, &tokens, &from_formats))
        .filter(|entry| {
            terms
                .iter()
                .all(|term| term.by_synonym(&entry.all) || term.by_prefix(&entry.all))
        })
        .map(|entry| {
            let mut score: i64 = terms.iter().map(|term| term.score(entry)).sum();
            if entry.name_phrase.contains(&phrase) {
                score += 20;
            } else if entry.keyword_phrases.contains(&phrase) {
                score += KEYWORD_PHRASE_BONUS;
            }
            (score, entry)
        })
        .collect();
    ranked.sort_by_key(|(score, _)| std::cmp::Reverse(*score));
    ranked
        .into_iter()
        .map(|(_, entry)| entry.record.clone())
        .collect()
}

/// The payload of `GET /api/tools/search`; `only` limits it to the tools a private build ships.
pub fn payload(query: &str, only: Option<&[String]>) -> Value {
    let mut tools = search(query);
    if let Some(ids) = only {
        tools.retain(|tool| ids.iter().any(|id| tool["id"] == id.as_str()));
    }
    serde_json::json!({ "tools": tools })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids(query: &str) -> Vec<String> {
        search(query)
            .iter()
            .map(|tool| tool["id"].as_str().unwrap().to_owned())
            .collect()
    }

    #[test]
    fn answers_match_the_python_search() {
        let recorded: std::collections::BTreeMap<String, Vec<String>> =
            serde_json::from_str(include_str!("../../tests/fixtures/tool-search-parity.json"))
                .unwrap();
        assert!(recorded.len() > 150, "{} queries", recorded.len());
        for (query, expected) in recorded {
            assert_eq!(ids(&query), expected, "{query:?}");
        }
    }

    #[test]
    fn a_word_still_being_typed_matches_from_its_first_letter() {
        assert!(ids("pdf e").contains(&"pdf_editor".to_owned()));
        assert!(!ids("pdf e").contains(&"pdf_merge".to_owned()));
        assert!(ids("e pdfzz").is_empty());
    }

    #[test]
    fn a_private_build_lists_only_its_own_tools() {
        let only = ["pdf_merge".to_owned()];
        let tools = payload("", Some(&only));
        assert_eq!(tools["tools"].as_array().unwrap().len(), 1);
        assert!(payload("", None)["tools"].as_array().unwrap().len() > 50);
    }
}
