//! Which tools fit a set of dropped files, for the launcher panel's drop list (approved mock 2026-12-07).
//!
//! The tools come from `assets/file-intake-catalogue.js`, the same file the main window's "Choose a tool for
//! your file" reads, so the panel and the window always offer the same tools with the same file limits.
//! Only names, extensions, sizes and the count are looked at here; no file is opened.

use serde::Deserialize;
use serde_json::Value;
use std::sync::OnceLock;

const CATALOGUE_SOURCE: &str = include_str!("../../assets/file-intake-catalogue.js");
const JSON_START: &str = "/* catalogue-json-start */";
const JSON_END: &str = "/* catalogue-json-end */";
/// Any file at all, including one with no or an unknown extension (the File utilities).
const ANY_FILE: &str = "*";
/// Upload tools read the whole file into the page: one file and the batch are capped at 64 MiB (as in the window).
const UPLOAD_LIMIT_BYTES: u64 = 64 * 1024 * 1024;
/// Media operations listed by the service, at most; the list is small, this bounds a bad answer.
const MAX_MEDIA_ROWS: usize = 64;

/// The everyday jobs, most used first (the window's "Most used", ui/look/look.js TOPS). They lead the list; single
/// media operations come after the whole tools.
const EVERYDAY: &[&str] = &[
    "pdf_merge",
    "pdf_compress",
    "pdf_editor",
    "pdf_split",
    "pdf_table_extractor",
    "pdf_protect",
    "image_batch",
    "screenshot_editor",
    "voice_transcription",
    "meeting_notes",
    "data_converter",
    "pii_redaction",
];

/// Whole tools go by name; media operations keep the service's order, which starts with the common ones.
fn by_name(tool: &CatalogueTool) -> &str {
    if tool.key.starts_with("media_toolkit:") {
        ""
    } else {
        &tool.label
    }
}

fn everyday_rank(key: &str) -> usize {
    EVERYDAY
        .iter()
        .position(|known| *known == key)
        .unwrap_or(EVERYDAY.len() + usize::from(key.starts_with("media_toolkit:")))
}

#[derive(Clone, Debug, PartialEq)]
pub struct CatalogueTool {
    /// What the window opens: the tool id, or `media_toolkit:<operation>` for a media operation.
    pub key: String,
    pub label: String,
    pub description: String,
    pub group: String,
    pub extensions: Vec<String>,
    pub min: usize,
    pub max: usize,
    pub max_file_bytes: Option<u64>,
    pub max_total_bytes: Option<u64>,
    /// Listed before the other file-type tools that fit the same files (the catalogue's "lead").
    pub lead: bool,
}

impl CatalogueTool {
    fn takes_any_file(&self) -> bool {
        self.extensions
            .iter()
            .any(|extension| extension == ANY_FILE)
    }

    fn takes_extension(&self, extension: &str) -> bool {
        self.takes_any_file() || self.extensions.iter().any(|known| known == extension)
    }
}

#[derive(Deserialize)]
struct CatalogueFile {
    groups: Vec<CatalogueGroup>,
}

#[derive(Deserialize)]
struct CatalogueGroup {
    group: String,
    adapter: String,
    min: usize,
    max: usize,
    extensions: Vec<String>,
    #[serde(default)]
    lead: bool,
    tools: Vec<(String, String, String)>,
}

fn parse_catalogue(source: &str) -> Result<Vec<CatalogueTool>, String> {
    let start = source
        .find(JSON_START)
        .ok_or("catalogue start marker missing")?
        + JSON_START.len();
    let end = source
        .find(JSON_END)
        .ok_or("catalogue end marker missing")?;
    let file: CatalogueFile = serde_json::from_str(
        source
            .get(start..end)
            .ok_or("catalogue markers out of order")?,
    )
    .map_err(|error| format!("catalogue is not strict JSON: {error}"))?;
    Ok(file
        .groups
        .into_iter()
        .flat_map(|group| {
            let upload = group.adapter == "upload";
            group
                .tools
                .into_iter()
                .map(move |(id, label, description)| CatalogueTool {
                    key: id,
                    label,
                    description,
                    group: group.group.clone(),
                    extensions: group.extensions.clone(),
                    min: group.min,
                    max: group.max,
                    max_file_bytes: upload.then_some(UPLOAD_LIMIT_BYTES),
                    max_total_bytes: upload.then_some(UPLOAD_LIMIT_BYTES),
                    lead: group.lead,
                })
        })
        .collect())
}

/// The built-in tools, parsed once. A catalogue that does not parse lists nothing (and fails the tests).
pub fn catalogue() -> &'static [CatalogueTool] {
    static TOOLS: OnceLock<Vec<CatalogueTool>> = OnceLock::new();
    TOOLS.get_or_init(|| parse_catalogue(CATALOGUE_SOURCE).unwrap_or_default())
}

/// Media operations the service says are available (`GET /api/media-capabilities`), as the window lists them.
pub fn media_tools(capabilities: &Value) -> Vec<CatalogueTool> {
    let limit = capabilities["maxInputBytes"].as_u64();
    let mut tools = Vec::new();
    for group in capabilities["media"].as_array().into_iter().flatten() {
        let group_label = group["label"].as_str().unwrap_or_default();
        for operation in group["operations"].as_array().into_iter().flatten() {
            let (Some(id), Some(label), Some(formats)) = (
                operation["id"].as_str(),
                operation["task"].as_str(),
                operation["inputs"].as_array(),
            ) else {
                continue;
            };
            let extensions: Vec<String> = formats
                .iter()
                .filter_map(|format| format.as_str().map(str::to_ascii_lowercase))
                .collect();
            if operation["available"].as_bool() != Some(true)
                || extensions.is_empty()
                || !valid_key_part(id)
            {
                continue;
            }
            tools.push(CatalogueTool {
                key: format!("media_toolkit:{id}"),
                label: label.to_string(),
                description: operation["summary"]
                    .as_str()
                    .unwrap_or_default()
                    .to_string(),
                group: group_label.to_string(),
                extensions,
                min: 1,
                max: 30,
                max_file_bytes: limit,
                max_total_bytes: limit,
                lead: false,
            });
            if tools.len() >= MAX_MEDIA_ROWS {
                return tools;
            }
        }
    }
    tools
}

fn valid_key_part(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
}

/// A key the panel may hand to the window: a catalogue id, or `media_toolkit:<operation>`.
pub fn valid_tool_key(key: &str) -> bool {
    match key.split_once(':') {
        Some((id, operation)) => id == "media_toolkit" && valid_key_part(operation),
        None => valid_key_part(key),
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct DroppedFile {
    pub name: String,
    pub size_bytes: u64,
}

/// The extension the window matches on: after the last dot, lower case; none for "notes" or ".gitignore".
pub fn file_extension(name: &str) -> String {
    match name.rfind('.') {
        Some(dot) if dot > 0 => name[dot + 1..].to_ascii_lowercase(),
        _ => String::new(),
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct DropChoice {
    pub tool: CatalogueTool,
    /// Why this tool cannot take these files, shown on its dimmed row; None when it can.
    pub unmet: Option<String>,
}

/// Why a tool cannot take these files right now: the count first, then each file's size, then the total.
fn unmet_limit(tool: &CatalogueTool, files: &[DroppedFile]) -> Option<String> {
    let count = files.len();
    if count > tool.max {
        return Some(if tool.max == 1 {
            "Takes 1 file · drop just one to use it".to_string()
        } else {
            format!("Takes up to {} files", tool.max)
        });
    }
    if count < tool.min {
        return Some(format!("Needs {} files", tool.min));
    }
    let mib = |bytes: u64| bytes / (1024 * 1024);
    if let Some(limit) = tool.max_file_bytes {
        if files.iter().any(|file| file.size_bytes > limit) {
            return Some(format!(
                "A file is over this tool’s {} MiB limit",
                mib(limit)
            ));
        }
    }
    if let Some(limit) = tool.max_total_bytes {
        if files.iter().map(|file| file.size_bytes).sum::<u64>() > limit {
            return Some(format!(
                "These files are over this tool’s {} MiB total",
                mib(limit)
            ));
        }
    }
    None
}

/// Every tool whose types take all the dropped files: the ones that can take them now first, the tools made
/// for the file type above the general File utilities, then the ones the count or size rules out (dimmed).
pub fn drop_choices(files: &[DroppedFile], tools: &[CatalogueTool]) -> Vec<DropChoice> {
    if files.is_empty() {
        return Vec::new();
    }
    let extensions: Vec<String> = files
        .iter()
        .map(|file| file_extension(&file.name))
        .collect();
    let mut choices: Vec<DropChoice> = tools
        .iter()
        .filter(|tool| {
            extensions
                .iter()
                .all(|extension| tool.takes_extension(extension))
        })
        .map(|tool| DropChoice {
            tool: tool.clone(),
            unmet: unmet_limit(tool, files),
        })
        .collect();
    choices.sort_by(|a, b| {
        (
            a.unmet.is_some(),
            a.tool.takes_any_file(),
            !a.tool.lead,
            everyday_rank(&a.tool.key),
            &a.tool.group,
            by_name(&a.tool),
        )
            .cmp(&(
                b.unmet.is_some(),
                b.tool.takes_any_file(),
                !b.tool.lead,
                everyday_rank(&b.tool.key),
                &b.tool.group,
                by_name(&b.tool),
            ))
    });
    choices
}

/// The slim line under the search field: the names, and "PDF · 2 files · 3.4 MB".
pub fn drop_summary(files: &[DroppedFile]) -> (String, String) {
    let names = files
        .iter()
        .map(|file| file.name.as_str())
        .collect::<Vec<_>>()
        .join(", ");
    let first = files
        .first()
        .map(|file| file_extension(&file.name))
        .unwrap_or_default();
    let kind = if files.iter().all(|file| file_extension(&file.name) == first) {
        if first.is_empty() {
            "File".to_string()
        } else {
            first.to_ascii_uppercase()
        }
    } else {
        "Mixed".to_string()
    };
    let count = if files.len() == 1 {
        "1 file".to_string()
    } else {
        format!("{} files", files.len())
    };
    let total: u64 = files.iter().map(|file| file.size_bytes).sum();
    (
        names,
        format!("{kind} · {count} · {}", readable_size(total)),
    )
}

/// Finder-style size: 1000-based units, one decimal from KB up.
pub fn readable_size(bytes: u64) -> String {
    const UNITS: [&str; 4] = ["KB", "MB", "GB", "TB"];
    if bytes < 1000 {
        return if bytes == 1 {
            "1 byte".into()
        } else {
            format!("{bytes} bytes")
        };
    }
    let mut value = bytes as f64 / 1000.0;
    let mut unit = 0;
    while value >= 999.95 && unit < UNITS.len() - 1 {
        value /= 1000.0;
        unit += 1;
    }
    format!("{value:.1} {}", UNITS[unit])
}

/// Launcher row icon for a catalogue group: its Font Awesome name and the launcher category that sets the colour.
pub fn group_icon(group: &str) -> (&'static str, &'static str) {
    match group {
        "PDF" => ("fa-file-pdf", "PDF & Documents"),
        "Statements" => ("fa-file-invoice", "Finance & Documents"),
        "Images" => ("fa-image", "Images"),
        "Data" => ("fa-table", "Developer & network"),
        "File utilities" => ("fa-toolbox", "File Utilities"),
        "Archives" => ("fa-file-zipper", "File Utilities"),
        "Privacy" => ("fa-user-shield", "Privacy & Security"),
        _ => ("fa-photo-film", "Audio & Dictation"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn files(names: &[&str]) -> Vec<DroppedFile> {
        names
            .iter()
            .map(|name| DroppedFile {
                name: name.to_string(),
                size_bytes: 1_700_000,
            })
            .collect()
    }

    fn keys(choices: &[DropChoice], fits: bool) -> Vec<String> {
        choices
            .iter()
            .filter(|choice| choice.unmet.is_none() == fits)
            .map(|choice| choice.tool.key.clone())
            .collect()
    }

    #[test]
    fn the_shared_catalogue_parses_with_every_tool_the_window_lists() {
        let tools = parse_catalogue(CATALOGUE_SOURCE)
            .expect("assets/file-intake-catalogue.js stays strict JSON");
        assert_eq!(tools.len(), 40, "the window lists 40 built-in tools");
        assert_eq!(catalogue().len(), 40);
        let merge = tools.iter().find(|tool| tool.key == "pdf_merge").unwrap();
        assert_eq!(
            (merge.min, merge.max, merge.max_file_bytes),
            (2, 30, Some(UPLOAD_LIMIT_BYTES))
        );
        let rename = tools
            .iter()
            .find(|tool| tool.key == "batch_rename")
            .unwrap();
        assert!(
            rename.takes_any_file() && rename.max_file_bytes.is_none(),
            "native tools have no upload cap"
        );
        assert!(tools.iter().all(|tool| valid_tool_key(&tool.key)));
    }

    #[test]
    fn a_broken_catalogue_is_refused_not_half_read() {
        assert!(parse_catalogue("no markers").is_err());
        assert!(parse_catalogue(
            "/* catalogue-json-start */{\"groups\": [,]}/* catalogue-json-end */"
        )
        .is_err());
        assert!(parse_catalogue("/* catalogue-json-end */{}/* catalogue-json-start */").is_err());
    }

    #[test]
    fn two_pdfs_offer_merge_first_then_the_file_utilities_and_dim_the_one_file_tools() {
        let choices = drop_choices(&files(&["invoice.pdf", "scan.PDF"]), catalogue());
        let fits = keys(&choices, true);
        assert_eq!(
            fits.first().map(String::as_str),
            Some("pdf_merge"),
            "the tool made for PDFs comes first"
        );
        for key in [
            "file_compare",
            "zip_create",
            "batch_rename",
            "file_inspector",
            "file_split_join",
        ] {
            assert!(fits.contains(&key.to_string()), "{key} takes two files");
        }
        let dimmed = keys(&choices, false);
        assert!(
            dimmed.contains(&"pdf_compress".to_string())
                && dimmed.contains(&"pdf_text_extract".to_string())
        );
        assert!(!fits.contains(&"pdf_compress".to_string()));
        let compress = choices
            .iter()
            .find(|choice| choice.tool.key == "pdf_compress")
            .unwrap();
        assert_eq!(
            compress.unmet.as_deref(),
            Some("Takes 1 file · drop just one to use it")
        );
        let first_dimmed = choices
            .iter()
            .position(|choice| choice.unmet.is_some())
            .unwrap();
        assert!(
            choices[first_dimmed..]
                .iter()
                .all(|choice| choice.unmet.is_some()),
            "dimmed rows come last"
        );
        assert!(
            !keys(&choices, true).contains(&"data_converter".to_string()),
            "no tool for other types"
        );
    }

    #[test]
    fn one_pdf_fits_the_pdf_tools_and_merge_needs_a_second() {
        let choices = drop_choices(&files(&["a.pdf"]), catalogue());
        assert!(keys(&choices, true).contains(&"pdf_compress".to_string()));
        let merge = choices
            .iter()
            .find(|choice| choice.tool.key == "pdf_merge")
            .unwrap();
        assert_eq!(merge.unmet.as_deref(), Some("Needs 2 files"));
    }

    #[test]
    fn size_limits_follow_the_window_and_only_bind_upload_tools() {
        let big = vec![DroppedFile {
            name: "huge.pdf".into(),
            size_bytes: UPLOAD_LIMIT_BYTES + 1,
        }];
        let choices = drop_choices(&big, catalogue());
        let compress = choices
            .iter()
            .find(|choice| choice.tool.key == "pdf_compress")
            .unwrap();
        assert_eq!(
            compress.unmet.as_deref(),
            Some("A file is over this tool’s 64 MiB limit")
        );
        assert!(
            keys(&choices, true).contains(&"file_inspector".to_string()),
            "native tools read in place"
        );
        let pair = vec![
            DroppedFile {
                name: "a.pdf".into(),
                size_bytes: 40 * 1024 * 1024,
            },
            DroppedFile {
                name: "b.pdf".into(),
                size_bytes: 40 * 1024 * 1024,
            },
        ];
        let merge = drop_choices(&pair, catalogue())
            .into_iter()
            .find(|choice| choice.tool.key == "pdf_merge")
            .unwrap();
        assert_eq!(
            merge.unmet.as_deref(),
            Some("These files are over this tool’s 64 MiB total")
        );
    }

    #[test]
    fn mixed_and_unknown_files_still_reach_the_file_utilities() {
        let mixed = drop_choices(&files(&["a.pdf", "b.png"]), catalogue());
        assert!(keys(&mixed, true).contains(&"zip_create".to_string()));
        assert!(
            !keys(&mixed, true).contains(&"pdf_merge".to_string())
                && !keys(&mixed, false).contains(&"pdf_merge".to_string())
        );
        assert!(
            keys(&mixed, false).contains(&"pii_redaction".to_string()),
            "privacy takes both types, one at a time"
        );
        let unknown = drop_choices(&files(&["Keynote.key", ".gitignore"]), catalogue());
        assert!(!unknown.is_empty() && unknown.iter().all(|choice| choice.tool.takes_any_file()));
        assert!(drop_choices(&[], catalogue()).is_empty());
    }

    #[test]
    fn media_operations_come_from_the_service_and_bad_entries_are_skipped() {
        let capabilities = json!({"maxInputBytes": 1000, "media": [
            {"label": "Video", "operations": [
                {"id": "compress", "label": "Optimize video", "task": "Make a video smaller", "summary": "Fewer MB.", "available": true, "formats": ["m4v"], "inputs": ["MP4", "mov"]},
                {"id": "off", "task": "Off", "available": false, "inputs": ["mp4"]},
                {"id": "bad id!", "task": "Bad", "available": true, "inputs": ["mp4"]},
                {"id": "empty", "task": "Empty", "available": true, "inputs": []}
            ]}
        ]});
        let tools = media_tools(&capabilities);
        assert_eq!(tools.len(), 1);
        assert_eq!(tools[0].key, "media_toolkit:compress");
        assert_eq!(tools[0].extensions, ["mp4", "mov"]);
        assert_eq!(
            (tools[0].label.as_str(), tools[0].description.as_str()),
            ("Make a video smaller", "Fewer MB.")
        );
        assert_eq!((tools[0].max, tools[0].max_total_bytes), (30, Some(1000)));
        assert!(
            media_tools(&json!({})).is_empty() && media_tools(&json!({"media": "x"})).is_empty()
        );
        let choices = drop_choices(&files(&["clip.mov"]), &tools);
        assert_eq!(
            choices[0].unmet.as_deref(),
            Some("A file is over this tool’s 0 MiB limit")
        );
    }

    #[test]
    fn everyday_tools_lead_and_single_media_operations_follow_the_whole_tools() {
        let mut tools = catalogue().to_vec();
        tools.extend(media_tools(
            &json!({"maxInputBytes": 9_000_000, "media": [{"label": "Images", "operations": [
            {"id": "image-watermark", "task": "Add a watermark", "summary": "Text.", "available": true, "inputs": ["jpg"]},
            {"id": "image-crop", "task": "A crop", "summary": "Part.", "available": true, "inputs": ["jpg"]}
        ]}]}),
        ));
        let listed = keys(&drop_choices(&files(&["photo.jpg"]), &tools), true);
        let at = |key: &str| listed.iter().position(|known| known == key).unwrap();
        assert_eq!(&listed[..2], ["image_batch", "screenshot_editor"]);
        assert!(at("pii_redaction") < at("media_toolkit:image-watermark"));
        assert!(
            at("media_toolkit:image-watermark") < at("media_toolkit:image-crop"),
            "the service's order, not the alphabet"
        );
        assert_eq!(
            keys(&drop_choices(&files(&["a.pdf"]), catalogue()), true)[0],
            "pdf_compress"
        );
    }

    #[test]
    fn tool_keys_are_ids_or_one_media_operation() {
        assert!(valid_tool_key("pdf_merge") && valid_tool_key("media_toolkit:compress-video"));
        for bad in [
            "",
            "pdf merge",
            "x:compress",
            "media_toolkit:",
            "media_toolkit:a:b",
            &"a".repeat(65),
        ] {
            assert!(!valid_tool_key(bad), "{bad}");
        }
    }

    #[test]
    fn the_summary_line_names_the_type_count_and_total_size() {
        assert_eq!(
            drop_summary(&files(&["invoice.pdf", "scan.pdf"])),
            (
                "invoice.pdf, scan.pdf".to_string(),
                "PDF · 2 files · 3.4 MB".to_string()
            )
        );
        assert_eq!(
            drop_summary(&files(&["a.pdf", "b.png"])).1,
            "Mixed · 2 files · 3.4 MB"
        );
        assert_eq!(
            drop_summary(&[DroppedFile {
                name: "notes".into(),
                size_bytes: 1
            }])
            .1,
            "File · 1 file · 1 byte"
        );
        assert_eq!(readable_size(999), "999 bytes");
        assert_eq!(readable_size(1_000), "1.0 KB");
        assert_eq!(readable_size(999_960), "1.0 MB");
        assert_eq!(readable_size(5_200_000_000), "5.2 GB");
        assert_eq!(file_extension("archive.tar.GZ"), "gz");
        assert_eq!(file_extension(".gitignore"), "");
    }

    #[test]
    fn every_catalogue_group_has_an_icon_and_unknown_groups_get_the_media_one() {
        for tool in catalogue() {
            assert_ne!(
                group_icon(&tool.group).0,
                "fa-photo-film",
                "{} needs its own icon",
                tool.group
            );
        }
        assert_eq!(group_icon("Video"), ("fa-photo-film", "Audio & Dictation"));
    }
}
