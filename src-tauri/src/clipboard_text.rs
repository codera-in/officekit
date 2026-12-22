//! Text rules for clipboard history and snippets: what kind of text a copy is, the text transforms
//! and snippet templates. Pure functions; results match `officekit/engines/engine_clipboard.py`.

use std::collections::HashSet;
use std::fmt::Write as _;
use std::sync::LazyLock;

use regex::{Captures, Regex};
use serde::de::IgnoredAny;
use serde_json::{json, Map, Value};

fn pattern(source: &str) -> Regex {
    Regex::new(source).expect("a fixed pattern")
}

static LINK: LazyLock<Regex> = LazyLock::new(|| pattern(r"(?i)^https?://[^\s/$.?#].[^\s]*$"));
static SENTENCE_END: LazyLock<Regex> = LazyLock::new(|| pattern(r"[.!?]\s+"));
static NOT_SLUG: LazyLock<Regex> = LazyLock::new(|| pattern(r"[^\w\s-]"));
static SLUG_GAP: LazyLock<Regex> = LazyLock::new(|| pattern(r"[-\s]+"));
static TAG: LazyLock<Regex> = LazyLock::new(|| pattern(r"<[^>]+>"));
static URL: LazyLock<Regex> = LazyLock::new(|| pattern(r#"https?://[^\s<>"']+"#));
static EMAIL: LazyLock<Regex> =
    LazyLock::new(|| pattern(r"[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9.-]+"));
static VARIABLE: LazyLock<Regex> = LazyLock::new(|| pattern(r"\{\{([a-zA-Z0-9_:-]+)\}\}"));

const CODE_WORDS: [&str; 18] = [
    "function ",
    "const ",
    "let ",
    "var ",
    "def ",
    "class ",
    "import ",
    "export ",
    "SELECT ",
    "INSERT INTO ",
    "UPDATE ",
    "DELETE FROM ",
    "<html>",
    "<div",
    "<script",
    "curl ",
    "docker ",
    "git commit",
];

/// text, code, link, json or image.
pub fn content_type(text: &str, has_image: bool) -> &'static str {
    if has_image {
        return "image";
    }
    let text = text.trim();
    if LINK.is_match(text) {
        return "link";
    }
    let wrapped = |open, close| text.starts_with(open) && text.ends_with(close);
    if (wrapped('{', '}') || wrapped('[', ']')) && serde_json::from_str::<IgnoredAny>(text).is_ok()
    {
        return "json";
    }
    if text.contains('\n')
        && (CODE_WORDS.iter().any(|word| text.contains(word))
            || text.contains("public static void"))
    {
        return "code";
    }
    "text"
}

pub fn transform(text: &str, name: &str) -> Result<Value, String> {
    let result = match name.trim().to_lowercase().as_str() {
        "trim" => text.trim().to_string(),
        "uppercase" => text.to_uppercase(),
        "lowercase" => text.to_lowercase(),
        "titlecase" => title_case(text),
        "sentencecase" => sentence_case(text),
        "slugify" => {
            let kept = NOT_SLUG.replace_all(text, "").trim().to_lowercase();
            SLUG_GAP.replace_all(&kept, "-").into_owned()
        }
        "strip_html" => html_escape::decode_html_entities(&TAG.replace_all(text, "")).into_owned(),
        "prettify_json" => layout_json(text, true)?,
        "minify_json" => layout_json(text, false)?,
        "extract_urls" => {
            let urls: Vec<&str> = URL.find_iter(text).map(|found| found.as_str()).collect();
            urls.join("\n")
        }
        "extract_emails" => {
            let mut seen = HashSet::new();
            let emails: Vec<&str> = EMAIL
                .find_iter(text)
                .map(|found| found.as_str())
                .filter(|email| seen.insert(*email))
                .collect();
            emails.join("\n")
        }
        "word_stats" => text.to_string(),
        _ => return Err(format!("Unsupported transformation: {name}")),
    };
    let stats = json!({
        "char_count": result.chars().count(),
        "word_count": result.split_whitespace().count(),
        "line_count": line_count(&result),
        "byte_size": result.len(),
    });
    Ok(json!({"result": result, "transform": name, "stats": stats}))
}

fn title_case(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut inside_word = false;
    for c in text.chars() {
        if inside_word {
            out.extend(c.to_lowercase());
        } else {
            out.extend(c.to_uppercase());
        }
        inside_word = c.is_uppercase() || c.is_lowercase();
    }
    out
}

fn sentence_case(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut from = 0;
    let mut sentence = |part: &str| {
        let mut chars = part.chars();
        if let Some(first) = chars.next() {
            out.extend(first.to_uppercase());
            out.push_str(&chars.as_str().to_lowercase());
        }
    };
    for end in SENTENCE_END.find_iter(text) {
        sentence(&text[from..end.start()]);
        sentence(end.as_str());
        from = end.end();
    }
    sentence(&text[from..]);
    out
}

/// Lines as Python counts them: "\r\n" is one break and a final break adds no empty line.
fn line_count(text: &str) -> usize {
    let text = text.replace("\r\n", "\n");
    let is_break = |c: char| {
        matches!(
            c,
            '\n' | '\r' | '\x0b' | '\x0c' | '\x1c'..='\x1e' | '\u{85}' | '\u{2028}' | '\u{2029}'
        )
    };
    let breaks = text.chars().filter(|c| is_break(*c)).count();
    breaks + usize::from(!text.is_empty() && !text.ends_with(is_break))
}

/// Re-spaces valid JSON. Works on the text itself, so key order, repeated keys and the digits of
/// large numbers stay as they were.
fn layout_json(text: &str, pretty: bool) -> Result<String, String> {
    let text = text.trim();
    serde_json::from_str::<IgnoredAny>(text).map_err(|error| {
        format!(
            "Invalid JSON at line {} column {}",
            error.line(),
            error.column()
        )
    })?;
    let mut out = String::with_capacity(text.len());
    let mut depth = 0_usize;
    let mut chars = text.char_indices().peekable();
    let new_line = |out: &mut String, depth: usize| {
        if pretty {
            out.push('\n');
            out.extend(std::iter::repeat_n("  ", depth));
        }
    };
    while let Some((start, c)) = chars.next() {
        match c {
            '"' => {
                let mut end = start + 1;
                let mut escaped = false;
                for (index, c) in chars.by_ref() {
                    end = index + c.len_utf8();
                    match c {
                        _ if escaped => escaped = false,
                        '\\' => escaped = true,
                        '"' => break,
                        _ => {}
                    }
                }
                let raw = &text[start..end];
                match serde_json::from_str::<String>(raw) {
                    Ok(value) => out.push_str(&Value::String(value).to_string()),
                    Err(_) => out.push_str(raw),
                }
            }
            '{' | '[' => {
                out.push(c);
                while chars.next_if(|(_, c)| c.is_ascii_whitespace()).is_some() {}
                if let Some((_, close)) = chars.next_if(|(_, c)| matches!(c, '}' | ']')) {
                    out.push(close);
                } else {
                    depth += 1;
                    new_line(&mut out, depth);
                }
            }
            '}' | ']' => {
                depth -= 1;
                new_line(&mut out, depth);
                out.push(c);
            }
            ',' => {
                out.push(c);
                new_line(&mut out, depth);
            }
            ':' => out.push_str(if pretty { ": " } else { ":" }),
            c if c.is_ascii_whitespace() => {}
            c => out.push(c),
        }
    }
    Ok(out)
}

/// The variables in a snippet template and its text with every known variable filled in.
pub fn render(template: &str, values: &Map<String, Value>, clipboard: &str) -> Value {
    let mut seen = HashSet::new();
    let variables: Vec<Value> = VARIABLE
        .captures_iter(template)
        .map(|found| found[1].to_string())
        .filter(|name| seen.insert(name.clone()))
        .map(|name| {
            let lower = name.to_lowercase();
            let builtin = lower.starts_with("date")
                || lower.starts_with("time")
                || lower == "clipboard"
                || lower == "uuid";
            json!({"name": name, "type": if builtin { "builtin" } else { "prompt" }})
        })
        .collect();
    let now = chrono::Local::now();
    let clock = |format: &str, fallback: &str| {
        let mut out = String::new();
        // An unknown format code is an error in chrono; the plain form is used instead.
        match write!(out, "{}", now.format(format)) {
            Ok(()) => out,
            Err(_) => now.format(fallback).to_string(),
        }
    };
    let rendered = VARIABLE.replace_all(template, |found: &Captures| {
        let name = &found[1];
        // A value the user gave wins over a built-in.
        if let Some(value) = values.get(name).and_then(Value::as_str) {
            return value.to_string();
        }
        match name.to_lowercase().as_str() {
            "date" => clock("%Y-%m-%d", "%Y-%m-%d"),
            "time" => clock("%H:%M:%S", "%H:%M:%S"),
            "clipboard" => clipboard.to_string(),
            "uuid" => uuid::Uuid::new_v4().to_string(),
            lower if lower.starts_with("date:") => clock(&name[5..], "%Y-%m-%d"),
            lower if lower.starts_with("time:") => clock(&name[5..], "%H:%M:%S"),
            // An unfilled prompt stays visible as its placeholder.
            _ => found[0].to_string(),
        }
    });
    json!({"template": template, "variables": variables, "rendered": rendered})
}
