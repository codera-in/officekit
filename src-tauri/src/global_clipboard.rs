//! Global clipboard history and snippets: native capture and picker events are forwarded to the
//! local clipboard store (`clipboard_store`), and panel content is built from its responses.

use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine as _;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use crate::clipboard_store::{self, ClipboardStore};
use crate::global_desktop::{
    LauncherOptions, ShortcutSetting, ACTION_CLIPBOARD_HISTORY, ACTION_LAUNCHER,
    ACTION_SNIPPETS_PANEL,
};
use crate::launcher_apps::{self, InstalledApp};

const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
const MAX_TITLE_CHARS: usize = 90;
const MAX_QUEUED_CAPTURES: usize = 64;
const MAX_PROMPT_ANSWER_BYTES: usize = 64 * 1024;
const MAX_CLIPBOARD_TEXT_BYTES: usize = 256 * 1024;

// ---------------------------------------------------------------------------
// Sidecar client
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
pub struct Sidecar {
    pub address: SocketAddr,
    pub token: String,
}

impl Sidecar {
    pub fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> Result<(u16, Value), String> {
        if !self.address.ip().is_loopback()
            || !self
                .token
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
            || !path.starts_with("/api/")
            || path.bytes().any(|byte| byte <= b' ' && byte != b' ')
            || path.contains(' ')
        {
            return Err("The local store request is invalid".into());
        }
        let payload = match body {
            Some(value) => serde_json::to_vec(value)
                .map_err(|_| "The local store request is invalid".to_string())?,
            None => Vec::new(),
        };
        let mut stream = TcpStream::connect_timeout(&self.address, Duration::from_millis(500))
            .map_err(|_| "The local store is unavailable".to_string())?;
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .and_then(|_| stream.set_write_timeout(Some(Duration::from_secs(10))))
            .map_err(|_| "The local store is unavailable".to_string())?;
        write!(
            stream,
            "{method} {path} HTTP/1.0\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            self.token,
            payload.len()
        )
        .and_then(|_| stream.write_all(&payload))
        .map_err(|_| "The local store is unavailable".to_string())?;

        let mut response = Vec::new();
        stream
            .take((MAX_RESPONSE_BYTES + 1) as u64)
            .read_to_end(&mut response)
            .map_err(|_| "The local store did not answer".to_string())?;
        if response.len() > MAX_RESPONSE_BYTES {
            return Err("The local store returned an oversized response".into());
        }
        let boundary = response
            .windows(4)
            .position(|window| window == b"\r\n\r\n")
            .ok_or_else(|| "The local store returned an invalid response".to_string())?;
        let status = std::str::from_utf8(&response[..boundary])
            .ok()
            .and_then(|headers| headers.lines().next())
            .and_then(|line| line.split_whitespace().nth(1))
            .and_then(|code| code.parse::<u16>().ok())
            .ok_or_else(|| "The local store returned an invalid response".to_string())?;
        let body = &response[boundary + 4..];
        let value = if body.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(body)
                .map_err(|_| "The local store returned invalid data".to_string())?
        };
        Ok((status, value))
    }

    fn ok(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
        accepted(self.request(method, path, body)?)
    }
}

fn accepted(answer: (u16, Value)) -> Result<Value, String> {
    match answer {
        (200..=299, value) => Ok(value),
        // A locked app is a state, not a fault: pass the code through so the page can stay quiet
        // instead of showing "The local store rejected the request".
        (403, value) if value["error"]["code"] == "license_required" => {
            Err("license_required".into())
        }
        _ => Err("The local store rejected the request".into()),
    }
}

/// Clipboard history and snippets, kept by the app itself. Requests use the paths of the local API.
struct ClipboardClient {
    licensed: bool,
    store: Option<std::sync::Arc<ClipboardStore>>,
}

/// The opened store. A failed open is tried again at the next request.
static STORE: Mutex<Option<std::sync::Arc<ClipboardStore>>> = Mutex::new(None);

impl ClipboardClient {
    fn for_app(app: &AppHandle) -> Self {
        let opened = || STORE.lock().unwrap_or_else(|error| error.into_inner());
        let mut store = opened().clone();
        if store.is_none() {
            // Opening may wait for another writer, so the lock is not held meanwhile.
            store = clipboard_store::default_path()
                .and_then(|path| ClipboardStore::open(&path).ok())
                .map(std::sync::Arc::new);
            if let Some(store) = &store {
                *opened() = Some(store.clone());
            }
        }
        Self {
            licensed: crate::paid_features_unlocked(app),
            store,
        }
    }

    fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> Result<(u16, Value), String> {
        if !self.licensed {
            return Ok((403, license_required()));
        }
        let store = self
            .store
            .as_ref()
            .ok_or("The clipboard store is unavailable")?;
        Ok(store.handle(method, path, body))
    }

    fn ok(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
        accepted(self.request(method, path, body)?)
    }
}

/// The answer to a paid request without a licence.
pub fn license_required() -> Value {
    json!({"error": {"code": "license_required", "message": "An active OfficeKit licence is required."}})
}

/// Answers the page's `/api/clipboard/*` requests.
pub fn answer_api(
    app: &AppHandle,
    method: &str,
    target: &str,
    body: Option<&Value>,
) -> (u16, Value) {
    ClipboardClient::for_app(app)
        .request(method, target, body)
        .unwrap_or_else(|message| (500, json!({ "detail": message })))
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

// ---------------------------------------------------------------------------
// Panel content (pure)
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum PanelEntry {
    Clip {
        has_image: bool,
    },
    Snippet {
        content: String,
    },
    /// A saved dictation transcript, pasted exactly as written (never rendered as a template).
    Dictation {
        text: String,
    },
    Tool {
        id: String,
    },
    /// An installed application, opened by its bundle path.
    App {
        path: String,
    },
    /// A built-in Finder command, named by one of `LAUNCHER_COMMANDS`.
    Command {
        name: String,
    },
    /// An OfficeKit action run natively: a window layout (`window.left-half`) or `quick-controls`.
    Native {
        action: String,
    },
    /// One OfficeKit setting from the shared settings list: Enter opens Settings at its row.
    Setting {
        id: String,
    },
    /// A tool in the launcher's list for the Finder selection, by catalogue key (`pdf_merge`,
    /// `media_toolkit:<operation>`). Enter opens it in the window with those files.
    DropTool {
        key: String,
    },
    /// The files selected in Finder when the launcher opened over it: Enter lists the tools for them.
    FinderSelection {
        paths: Vec<std::path::PathBuf>,
    },
}

/// The launcher row for the Finder selection (approved mock 2026-12-07).
const FINDER_ROW_ID: &str = "finder-selection";
/// How long the launcher waits for Finder's answer before leaving the row out.
const FINDER_SELECTION_TIMEOUT: Duration = Duration::from_millis(1500);
/// Asks Finder which items are selected: the count, then up to 31 POSIX paths, one per line. Finder errors
/// when nothing can be selected (no window, the sidebar has focus), which reads as nothing selected.
/// Fixed text; nothing from the panel or the files is placed in it.
const FINDER_SELECTION_SCRIPT: &str = "tell application \"Finder\"
try
set sel to (get selection)
on error
return \"0\"
end try
set out to (count of sel) as text
repeat with n from 1 to (count of sel)
if n > 31 then exit repeat
try
set out to out & linefeed & POSIX path of ((item n of sel) as alias)
end try
end repeat
return out
end tell";

/// One selected Finder item, as the row describes it.
#[derive(Clone, Debug, PartialEq)]
struct FinderItem {
    name: String,
    size_bytes: u64,
    is_file: bool,
}

/// Finder's answer: how many items are selected and the absolute paths it listed (at most 31).
/// Nothing selected, or an answer that is not a count and paths, reads as None.
fn parse_finder_selection(answer: &str) -> Option<(usize, Vec<std::path::PathBuf>)> {
    let mut lines = answer.trim_end_matches('\n').split('\n');
    let total: usize = lines.next()?.trim().parse().ok()?;
    let paths: Vec<std::path::PathBuf> = lines
        .filter(|line| line.starts_with('/'))
        .take(MAX_DROPPED_PATHS)
        .map(std::path::PathBuf::from)
        .collect();
    (total > 0 && !paths.is_empty()).then_some((total, paths))
}

/// The first launcher row for a Finder selection: "Use 2 files selected in Finder", with the names, type and
/// size under it, or "includes a folder" when one is selected (Enter then shows the drop message for folders).
fn finder_selection_row(total: usize, items: &[FinderItem]) -> Value {
    let all_files = items.iter().all(|item| item.is_file);
    let noun = match (total, all_files) {
        (1, true) => "file",
        (1, false) => "item",
        (_, true) => "files",
        _ => "items",
    };
    let subtitle = if all_files {
        let files: Vec<crate::file_intake_catalogue::DroppedFile> = items
            .iter()
            .map(|item| crate::file_intake_catalogue::DroppedFile {
                name: item.name.clone(),
                size_bytes: item.size_bytes,
            })
            .collect();
        let (names, meta) = crate::file_intake_catalogue::drop_summary(&files);
        format!("{names} · {meta}")
    } else {
        let names = items
            .iter()
            .map(|item| item.name.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        format!("{names} · includes a folder")
    };
    json!({
        "id": FINDER_ROW_ID,
        "title": format!("Use {total} {noun} selected in Finder"),
        "subtitle": subtitle,
        "badge": "Finder",
        "kind": "finder",
        "icon": "finder-selection",
    })
}

fn read_finder_selection() -> Option<String> {
    run_osascript(FINDER_SELECTION_SCRIPT, FINDER_SELECTION_TIMEOUT)
}

/// Runs a fixed script, waiting at most `timeout`. A slow app, or the one-time macOS permission question, never holds
/// the launcher up: the script is left to finish on its own.
pub(crate) fn run_osascript(script: &str, timeout: Duration) -> Option<String> {
    let mut child = std::process::Command::new("/usr/bin/osascript")
        .arg("-e")
        .arg(script)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .ok()?;
    let deadline = std::time::Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                let mut answer = String::new();
                child.stdout.take()?.read_to_string(&mut answer).ok()?;
                return status.success().then_some(answer);
            }
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(15))
            }
            _ => {
                // Reap it whenever it ends (an answered permission question, a busy Finder).
                std::thread::spawn(move || {
                    let _ = child.wait();
                });
                return None;
            }
        }
    }
}

/// Row ids in the drop list start with this, so they never collide with launcher rows.
const DROP_ROW_PREFIX: &str = "drop-";

/// The launcher's list for the files selected in Finder (approved mock 2026-12-07): a summary line, the tools that
/// can take the files, then the ones the count or size rules out. Only the rows that fit can be opened.
fn drop_panel(
    files: &[crate::file_intake_catalogue::DroppedFile],
    choices: &[crate::file_intake_catalogue::DropChoice],
) -> (Value, HashMap<String, PanelEntry>) {
    let (names, meta) = crate::file_intake_catalogue::drop_summary(files);
    let mut entries = HashMap::new();
    // At most the 32 catalogue tools and 64 media operations, well under the panel's 1000 rows.
    let items: Vec<Value> = choices
        .iter()
        .enumerate()
        .map(|(index, choice)| {
            let id = format!("{DROP_ROW_PREFIX}{index}");
            let (icon, category) = crate::file_intake_catalogue::group_icon(&choice.tool.group);
            if choice.unmet.is_none() {
                entries.insert(
                    id.clone(),
                    PanelEntry::DropTool {
                        key: choice.tool.key.clone(),
                    },
                );
            }
            json!({
                "id": id,
                "title": launcher_tool_list()["tools"][&choice.tool.key]["name"].as_str().unwrap_or(&choice.tool.label),
                "subtitle": choice.unmet.clone().unwrap_or_else(|| choice.tool.description.clone()),
                "badge": choice.tool.group,
                "kind": if choice.unmet.is_none() { "tool" } else { "tool-unavailable" },
                "icon": tool_icon(Some(icon), category),
                "art": tool_art(choice.tool.key.split(':').next().unwrap_or_default()),
            })
        })
        .collect();
    let panel = json!({
        "style": "launcher",
        "title": "Tools for these files",
        "placeholder": "Filter tools",
        "chips": [],
        // A sum or password row has no place in a list of tools for files.
        "quickResults": {"calculator": false, "uuid": false, "password": false},
        "items": items,
        "drop": {"names": names, "meta": meta},
    });
    (panel, entries)
}

/// The shared settings list (also used by ⌘K and the tool catalogue in the web view). The file is a
/// script that assigns one pure-JSON object; the object is parsed once.
const SETTINGS_INDEX_SOURCE: &str = include_str!("../../assets/officekit-settings-index.js");
/// More settings than this are never listed, whatever the file holds.
const LAUNCHER_SETTINGS_LIMIT: usize = 200;

/// A setting row for the launcher: its id, label, category label and the hidden search words.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LauncherSetting {
    pub id: String,
    pub label: String,
    pub category: String,
    pub words: String,
}

fn valid_setting_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 80
        && id.bytes().all(|byte| {
            byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-' || byte == b'.'
        })
}

/// Parses the settings list. Rows with a bad id or no label are skipped; a broken file gives no rows.
fn parse_settings_index(source: &str) -> Vec<LauncherSetting> {
    let (Some(start), Some(end)) = (source.find("= {"), source.rfind('}')) else {
        return Vec::new();
    };
    let Ok(index) = serde_json::from_str::<Value>(&source[start + 2..=end]) else {
        return Vec::new();
    };
    let categories = &index["categories"];
    index["settings"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .take(LAUNCHER_SETTINGS_LIMIT)
        .filter_map(|entry| {
            let id = entry["id"].as_str().filter(|id| valid_setting_id(id))?;
            let label = entry["label"].as_str().filter(|label| !label.is_empty())?;
            let category_id = entry["category"].as_str().unwrap_or("");
            let category = categories[category_id].as_str().unwrap_or("Settings");
            let keywords = entry["keywords"]
                .as_array()
                .map(|words| {
                    words
                        .iter()
                        .filter_map(Value::as_str)
                        .take(24)
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .unwrap_or_default();
            let help = entry["help"].as_str().unwrap_or("");
            Some(LauncherSetting {
                id: id.to_string(),
                label: clip_title(label, "text"),
                category: format!("Setting · {category}"),
                words: format!("{help} {keywords} setting settings")
                    .trim()
                    .to_string(),
            })
        })
        .collect()
}

/// The settings the launcher lists, parsed once from the bundled list.
pub fn launcher_settings() -> &'static [LauncherSetting] {
    static SETTINGS: OnceLock<Vec<LauncherSetting>> = OnceLock::new();
    SETTINGS.get_or_init(|| parse_settings_index(SETTINGS_INDEX_SOURCE))
}

/// The launcher's native action that starts a meeting recording, or stops the one in progress.
pub const MEETING_RECORDING_ACTION: &str = "meeting-recording";
/// Native rows listed with the tools besides the window layouts: meeting recording and Quick controls.
const LAUNCHER_NATIVE_EXTRAS: usize = 2;
/// Most "Go to desktop" rows the launcher lists. Their count is reserved in the item limit with the
/// native rows, so a long list of desktops never pushes the launcher past `LAUNCHER_ITEM_LIMIT`.
const LAUNCHER_DESKTOP_LIMIT: usize = 32;

/// Window layouts listed with the tools: layout name, title, subtitle and hidden search words.
const LAUNCHER_WINDOW_COMMANDS: [(&str, &str, &str, &str); 12] = [
    (
        "left-half",
        "Left half",
        "Move the front window to the left half of this screen",
        "snap tile window",
    ),
    (
        "right-half",
        "Right half",
        "Move the front window to the right half",
        "snap tile window",
    ),
    (
        "top-half",
        "Top half",
        "Move the front window to the top half",
        "snap tile window",
    ),
    (
        "bottom-half",
        "Bottom half",
        "Move the front window to the bottom half",
        "snap tile window",
    ),
    (
        "top-left",
        "Top left",
        "Move the front window to the top-left corner",
        "snap tile window quarter",
    ),
    (
        "top-right",
        "Top right",
        "Move the front window to the top-right corner",
        "snap tile window quarter",
    ),
    (
        "bottom-left",
        "Bottom left",
        "Move the front window to the bottom-left corner",
        "snap tile window quarter",
    ),
    (
        "bottom-right",
        "Bottom right",
        "Move the front window to the bottom-right corner",
        "snap tile window quarter",
    ),
    (
        "center",
        "Center",
        "Center the front window on this screen",
        "window middle",
    ),
    (
        "maximize",
        "Maximize",
        "Fill this screen with the front window",
        "window full bigger",
    ),
    (
        "next-display",
        "Next screen",
        "Send the front window to the next display",
        "window monitor move",
    ),
    (
        "previous-display",
        "Previous screen",
        "Send the front window to the previous display",
        "window monitor move",
    ),
];

/// Finder commands listed beside the apps: name, title, subtitle and hidden search words.
const LAUNCHER_COMMANDS: [(&str, &str, &str, &str); 2] = [
    (
        "open-trash",
        "Open Trash",
        "Show the Trash in Finder",
        "bin deleted files",
    ),
    (
        "empty-trash",
        "Empty Trash",
        "Finder asks before erasing",
        "bin delete erase permanently",
    ),
];

/// The fixed AppleScript for a launcher command. Nothing from the panel is placed in it.
fn command_script(name: &str) -> Option<&'static str> {
    match name {
        "open-trash" => Some("tell application \"Finder\"\nactivate\nopen trash\nend tell"),
        "empty-trash" => Some("tell application \"Finder\" to empty trash"),
        _ => None,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum PanelMode {
    #[default]
    Clipboard,
    Snippets,
    Launcher,
}

pub fn age_label(now_seconds: f64, created_seconds: f64) -> String {
    let elapsed = (now_seconds - created_seconds).max(0.0) as u64;
    match elapsed {
        0..=59 => "now".into(),
        60..=3599 => format!("{}m", elapsed / 60),
        3600..=86399 => format!("{}h", elapsed / 3600),
        _ => format!("{}d", elapsed / 86400),
    }
}

pub fn clip_title(text: &str, content_type: &str) -> String {
    if content_type == "image" {
        return "Image".into();
    }
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() > MAX_TITLE_CHARS {
        let mut title: String = collapsed.chars().take(MAX_TITLE_CHARS).collect();
        title.push('…');
        title
    } else {
        collapsed
    }
}

/// Panel action for "send this image row's PNG": thumbnails, the preview pane and the larger view load it lazily.
pub const PANEL_ACTION_IMAGE: i32 = 5;
/// Largest PNG handed to the panel. Capture stores at most 4 MiB; the margin covers re-encoding differences.
pub const MAX_PANEL_IMAGE_BYTES: usize = 6 * 1024 * 1024;

/// The PNG bytes of a clip answer (`{"clip": {"image_data": base64}}`), when present, valid and within the bound.
pub fn clip_image_png(response: &Value) -> Option<Vec<u8>> {
    let encoded = response["clip"]["image_data"].as_str()?;
    // Base64 is 4/3 of the payload: refuse oversized answers before decoding them.
    if encoded.is_empty() || encoded.len() > MAX_PANEL_IMAGE_BYTES / 3 * 4 + 4 {
        return None;
    }
    let png = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .ok()?;
    (png.len() <= MAX_PANEL_IMAGE_BYTES && png.starts_with(b"\x89PNG\r\n\x1a\n")).then_some(png)
}

pub fn clip_kind(content_type: &str) -> &'static str {
    match content_type {
        "link" => "link",
        "image" => "image",
        _ => "text",
    }
}

/// Most of a text the panel's preview gets. 500 snippets of it stay well under the panel's 4 MB.
const MAX_PANEL_TEXT_CHARS: usize = 1_500;

/// The text with its line breaks for the preview; "…" says it goes on.
fn panel_text(text: &str) -> String {
    match text.char_indices().nth(MAX_PANEL_TEXT_CHARS) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    }
}

/// Most transcripts the panel lists, and the longest one it keeps, so the in-memory handoff stays small.
const MAX_PANEL_DICTATIONS: usize = 50;
const MAX_DICTATION_PANEL_CHARS: usize = 20_000;

/// One saved transcript handed over by the main window. Held in memory only.
#[derive(Clone, Debug, PartialEq)]
pub struct PanelDictation {
    pub id: String,
    pub text: String,
    /// Seconds since the Unix epoch.
    pub created_at: f64,
}

static PANEL_DICTATIONS: std::sync::Mutex<Vec<PanelDictation>> = std::sync::Mutex::new(Vec::new());

/// Keeps the newest transcripts with a valid id and non-blank text; text is cut to a bounded length.
pub fn sanitize_dictations(mut items: Vec<PanelDictation>) -> Vec<PanelDictation> {
    items.retain(|item| valid_id(&item.id) && !item.text.trim().is_empty());
    items.sort_by(|a, b| b.created_at.total_cmp(&a.created_at));
    items.truncate(MAX_PANEL_DICTATIONS);
    for item in &mut items {
        if item.text.chars().count() > MAX_DICTATION_PANEL_CHARS {
            item.text = item.text.chars().take(MAX_DICTATION_PANEL_CHARS).collect();
        }
    }
    items
}

/// The main window hands over its recent transcripts; they stay in memory and are never stored or logged.
#[tauri::command]
pub fn global_panel_set_dictations(items: Vec<serde_json::Value>) {
    let parsed = items
        .iter()
        .take(MAX_PANEL_DICTATIONS * 2)
        .filter_map(|item| {
            Some(PanelDictation {
                id: item["id"].as_str()?.to_string(),
                text: item["text"].as_str()?.to_string(),
                created_at: item["createdAt"].as_f64().unwrap_or(0.0) / 1000.0,
            })
        })
        .collect();
    if let Ok(mut held) = PANEL_DICTATIONS.lock() {
        *held = sanitize_dictations(parsed);
    }
}

/// Adds the Dictation rows to a clipboard panel and registers them for pasting.
pub fn add_dictations(
    panel: &mut Value,
    entries: &mut HashMap<String, PanelEntry>,
    dictations: &[PanelDictation],
    now_seconds: f64,
) {
    let mut rows = Vec::new();
    for dictation in dictations {
        let id = format!("dictation-{}", dictation.id);
        if !valid_id(&id) {
            continue;
        }
        entries.insert(
            id.clone(),
            PanelEntry::Dictation {
                text: dictation.text.clone(),
            },
        );
        rows.push(json!({
            "id": id,
            "title": clip_title(&dictation.text, "text"),
            "subtitle": "Dictation",
            "badge": age_label(now_seconds, dictation.created_at),
            "kind": "dictation",
            "pinned": false,
            "full": panel_text(&dictation.text),
            "count": dictation.text.chars().count(),
        }));
    }
    if let Some(chips) = panel["chips"].as_array_mut() {
        chips.push(json!({"id": "dictation", "label": "Dictation"}));
    }
    if let Some(items) = panel["items"].as_array_mut() {
        items.extend(rows);
    }
    panel["readOnlyChips"] = json!(["dictation"]);
}

fn held_dictations() -> Vec<PanelDictation> {
    PANEL_DICTATIONS
        .lock()
        .map(|held| held.clone())
        .unwrap_or_default()
}

/// Builds the picker JSON and the lookup table for the clipboard history panel.
pub fn clips_panel(history: &Value, now_seconds: f64) -> (Value, HashMap<String, PanelEntry>) {
    let mut entries = HashMap::new();
    let mut items = Vec::new();
    for clip in history["clips"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
    {
        let Some(id) = clip["id"].as_str().filter(|id| valid_id(id)) else {
            continue;
        };
        let content_type = clip["content_type"].as_str().unwrap_or("text");
        let has_image = content_type == "image"
            || clip["has_image"].as_i64().unwrap_or(0) == 1
            || clip["image_data"]
                .as_str()
                .is_some_and(|data| !data.is_empty());
        entries.insert(id.to_string(), PanelEntry::Clip { has_image });
        items.push(json!({
            "id": id,
            "title": clip_title(clip["text_content"].as_str().unwrap_or(""), content_type),
            "subtitle": clip["source_app"].as_str().unwrap_or(""),
            "badge": age_label(now_seconds, clip["created_at"].as_f64().unwrap_or(now_seconds)),
            "kind": clip_kind(content_type),
            "pinned": clip["pinned"].as_i64().unwrap_or(0) == 1,
            // The panel asks for the PNG of these rows one at a time (PANEL_ACTION_IMAGE) as they come into view.
            "preview": has_image,
            "full": panel_text(clip["text_content"].as_str().unwrap_or("")),
            "count": clip["text_content"].as_str().unwrap_or("").chars().count(),
        }));
    }
    let panel = json!({
        "style": "clipboard",
        "title": "Clipboard history",
        "placeholder": "Search clipboard history",
        "chips": [
            {"id": "all", "label": "All"},
            {"id": "text", "label": "Text"},
            {"id": "image", "label": "Images"},
            {"id": "link", "label": "Links"},
            {"id": "pinned", "label": "Pinned"},
        ],
        "items": items,
    });
    (panel, entries)
}

/// Builds the picker JSON and the lookup table for the snippets panel; folders become filter chips.
pub fn snippets_panel(snippets: &Value, folders: &Value) -> (Value, HashMap<String, PanelEntry>) {
    let mut entries = HashMap::new();
    let mut items = Vec::new();
    for snippet in snippets["snippets"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        // The native picker refuses more than 500 rows.
        .take(500)
    {
        let Some(id) = snippet["id"].as_str().filter(|id| valid_id(id)) else {
            continue;
        };
        entries.insert(
            id.to_string(),
            PanelEntry::Snippet {
                content: snippet["content"].as_str().unwrap_or("").to_string(),
            },
        );
        items.push(json!({
            "id": id,
            "title": clip_title(snippet["title"].as_str().unwrap_or(""), "text"),
            "subtitle": snippet["trigger_key"].as_str().unwrap_or(""),
            "badge": snippet["folder_name"].as_str().unwrap_or(""),
            "kind": snippet["folder_id"].as_str().unwrap_or("default"),
            "pinned": false,
            "full": panel_text(snippet["content"].as_str().unwrap_or("")),
            "count": snippet["content"].as_str().unwrap_or("").chars().count(),
        }));
    }
    let mut chips = vec![json!({"id": "all", "label": "All"})];
    for folder in folders["folders"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
    {
        if let (Some(id), Some(name)) = (folder["id"].as_str(), folder["name"].as_str()) {
            if valid_id(id) && id != "all" && id != "pinned" && chips.len() < 12 {
                chips.push(json!({"id": id, "label": clip_title(name, "text")}));
            }
        }
    }
    let panel = json!({
        "style": "snippets",
        "title": "Snippets",
        "placeholder": "Search names, keywords and text",
        "chips": chips,
        "items": items,
    });
    (panel, entries)
}

/// Everything the launcher panel lists, besides the OfficeKit tools and snippets it is given.
pub struct LauncherSources<'a> {
    pub apps: &'a [InstalledApp],
    /// Item keys opened recently, newest first; they sort ahead of the rest.
    pub recent: &'a [String],
    pub filters: &'a BTreeMap<String, ShortcutSetting>,
    /// The "Go to desktop" rows, empty unless Desktops is on and its space list is available.
    pub desktops: &'a [crate::desktops::LauncherRow],
    /// Which result kinds are listed and which quick-result rows the native panel may compute.
    pub options: LauncherOptions,
}

const LAUNCHER_ITEM_LIMIT: usize = 1000;
const MAX_RECENT_LAUNCHES: usize = 20;

/// Asks the worker to re-read settings after `delay`, so a timed pause ends on time without polling.
fn schedule_refresh_after(delay: Duration) {
    let _ = std::thread::Builder::new()
        .name("officekit-clipboard-pause".into())
        .spawn(move || {
            std::thread::sleep(delay + Duration::from_millis(100));
            send(Event::Refresh);
        });
}

/// Tool ids the web layer opened recently, newest first, so the launcher can list them first.
static WEB_RECENT_TOOLS: std::sync::Mutex<Vec<String>> = std::sync::Mutex::new(Vec::new());

fn is_tool_id(id: &str) -> bool {
    let mut chars = id.chars();
    id.len() <= 120
        && chars
            .next()
            .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && chars
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '_' | '-'))
}

/// Replaces the web layer's recent tool list; ids that are not tool ids are dropped.
fn set_web_recent_tools(ids: &[String]) {
    let valid: Vec<String> = ids
        .iter()
        .filter(|id| is_tool_id(id))
        .take(MAX_RECENT_LAUNCHES)
        .cloned()
        .collect();
    if let Ok(mut recent) = WEB_RECENT_TOOLS.lock() {
        *recent = valid;
    }
}

/// Recent launcher keys, newest first: what was launched natively, then tools opened in the app.
fn combined_recent(native: &[String]) -> Vec<String> {
    let mut combined: Vec<String> = native.to_vec();
    if let Ok(web) = WEB_RECENT_TOOLS.lock() {
        for id in web.iter() {
            let key = format!("tool-{id}");
            if !combined.contains(&key) {
                combined.push(key);
            }
        }
    }
    combined
}

/// The web layer reports the tools the user opened most recently.
#[tauri::command]
pub fn launcher_recent_tools(ids: Vec<String>) {
    set_web_recent_tools(&ids);
}

/// Lookup key for an application: stable between opens so recency can follow it.
fn app_key(name: &str, taken: &HashMap<String, PanelEntry>) -> String {
    let slug: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '_'
            }
        })
        .take(100)
        .collect();
    let mut key = format!("app-{slug}");
    let mut suffix = 2;
    while taken.contains_key(&key) {
        key = format!("app-{slug}-{suffix}");
        suffix += 1;
    }
    key
}

/// "tool|<catalog icon>|<category>" so the native row can draw the tool's own symbol in its
/// category colour. A missing or odd icon name or category keeps the plain "tool" wrench.
fn tool_icon(icon: Option<&str>, category: &str) -> String {
    let icon_ok = |name: &str| {
        !name.is_empty()
            && name.len() <= 48
            && name
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    };
    match icon {
        Some(name) if icon_ok(name) && !category.contains('|') && category.len() <= 64 => {
            format!("tool|{name}|{category}")
        }
        _ => "tool".to_string(),
    }
}

/// The subtitle of a Go to row: its desktop number, or why Go to cannot run from the launcher.
fn desktop_row_subtitle(row: &crate::desktops::LauncherRow) -> String {
    match row.reason {
        None if row.fullscreen => "Full-screen app".to_string(),
        None => format!("Desktop {}", row.index),
        Some(refusal) => refusal.subtitle(row.index),
    }
}

/// Plain names, groups, other words people type and the drawings of the tools, written by
/// scripts/build-launcher-tools.mjs from the window's own catalogue (ui/look).
const LAUNCHER_TOOLS_SOURCE: &str = include_str!("../launcher-tools.json");

pub(crate) fn launcher_tool_list() -> &'static Value {
    static TOOLS: OnceLock<Value> = OnceLock::new();
    TOOLS.get_or_init(|| serde_json::from_str(LAUNCHER_TOOLS_SOURCE).unwrap_or(Value::Null))
}

/// A tool's drawing as SVG text, or nothing for a tool the list does not know.
fn tool_art(id: &str) -> &'static str {
    let list = launcher_tool_list();
    list["tools"][id]["art"]
        .as_str()
        .and_then(|key| list["art"][key].as_str())
        .unwrap_or("")
}

/// Builds the launcher panel: installed applications and Mac tools (Finder commands) first, then
/// OfficeKit tools, then snippets. Recently opened rows come before all of them, and the panel
/// keeps that order for ties when it ranks matches, so a Mac app wins a tie with a tool.
pub fn launcher_panel(
    tools: &Value,
    snippets: &Value,
    sources: &LauncherSources,
) -> (Value, HashMap<String, PanelEntry>) {
    let mut entries = HashMap::new();
    let mut items = Vec::new();
    // Tools are collected here and listed after the Mac apps and commands.
    let mut tool_items = Vec::new();
    let options = &sources.options;
    let tool_limit = if options.tools { 300 } else { 0 };
    let listed = launcher_tool_list();
    let words_of = |tool: &Value| {
        let mut words = vec![clip_title(tool["desc"].as_str().unwrap_or(""), "text")];
        let keywords = tool["keywords"].as_array().map(Vec::as_slice);
        words.extend(
            keywords
                .unwrap_or(&[])
                .iter()
                .filter_map(Value::as_str)
                .take(24)
                .map(str::to_string),
        );
        for part in [&tool["name"], &tool["category"]] {
            words.push(clip_title(part.as_str().unwrap_or(""), "text"));
        }
        words.join(" ")
    };
    for tool in tools["tools"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
        .iter()
        .take(tool_limit)
    {
        let Some(id) = tool["id"].as_str().filter(|id| valid_id(id)) else {
            continue;
        };
        let name = tool["name"].as_str().unwrap_or("");
        // A second name for a page that is listed anyway only lends that page its search words.
        if name.is_empty() || listed["same"][id].is_string() {
            continue;
        }
        // Tool, application and snippet ids share one lookup table, so tools get their own prefix.
        let key = format!("tool-{id}");
        entries.insert(key.clone(), PanelEntry::Tool { id: id.to_string() });
        let category = tool["category"].as_str().unwrap_or("");
        let known = &listed["tools"][id];
        // Everything the tool is called or is for stays findable, but none of it is shown.
        let mut searchable = vec![words_of(tool)];
        searchable.extend(known["words"].as_str().map(str::to_string));
        for other in tools["tools"].as_array().into_iter().flatten() {
            if other["id"]
                .as_str()
                .is_some_and(|other| listed["same"][other] == id)
            {
                searchable.push(words_of(other));
            }
        }
        tool_items.push(json!({
            "id": key,
            "title": clip_title(known["name"].as_str().unwrap_or(name), "text"),
            // On a tile the group is under the name, so the short name is enough.
            "short": known["short"].as_str().unwrap_or(""),
            "subtitle": known["group"].as_str().unwrap_or(category),
            "badge": searchable.join(" "),
            "kind": "tool",
            "icon": tool_icon(tool["icon"].as_str(), category),
            "art": tool_art(id),
            "part": known["part"] == true,
            "pinned": false,
        }));
    }
    let apps: &[InstalledApp] = if options.apps { sources.apps } else { &[] };
    for app in apps {
        let key = app_key(&app.name, &entries);
        entries.insert(
            key.clone(),
            PanelEntry::App {
                path: app.path.clone(),
            },
        );
        items.push(json!({
            "id": key,
            "title": clip_title(&app.name, "text"),
            "subtitle": app.path,
            "badge": "",
            "kind": "app",
            "icon": format!("app:{}", app.path),
            "pinned": false,
        }));
    }
    // Finder commands are listed with the applications.
    let commands: &[(&str, &str, &str, &str)] = if options.apps {
        &LAUNCHER_COMMANDS
    } else {
        &[]
    };
    for &(name, title, subtitle, words) in commands {
        let key = format!("command-{name}");
        entries.insert(
            key.clone(),
            PanelEntry::Command {
                name: name.to_string(),
            },
        );
        items.push(json!({
            "id": key,
            "title": title,
            "subtitle": subtitle,
            "badge": words,
            "kind": "command",
            "icon": format!("command-{name}"),
            "pinned": false,
        }));
    }
    items.extend(tool_items);
    let listed_snippets = if options.snippets {
        snippets
    } else {
        &Value::Null
    };
    let (snippet_panel, snippet_entries) = snippets_panel(listed_snippets, &Value::Null);
    for item in snippet_panel["items"]
        .as_array()
        .cloned()
        .unwrap_or_default()
    {
        if items.len() >= LAUNCHER_ITEM_LIMIT {
            break;
        }
        let mut item = item;
        let trigger = item["subtitle"].as_str().unwrap_or("").to_string();
        let folder = item["badge"].as_str().unwrap_or("").to_string();
        item["subtitle"] = json!([trigger, folder]
            .iter()
            .filter(|part| !part.is_empty())
            .cloned()
            .collect::<Vec<_>>()
            .join(" · "));
        item["badge"] = json!("");
        item["kind"] = json!("snippet");
        item["icon"] = json!("snippet");
        if let Some(PanelEntry::Snippet { content }) =
            item["id"].as_str().and_then(|id| snippet_entries.get(id))
        {
            item["detail"] = json!(clip_title(content, "text"));
        }
        // The launcher has no preview: the first line beside the name is enough.
        if let Some(row) = item.as_object_mut() {
            row.remove("full");
            row.remove("count");
        }
        items.push(item);
    }
    // OfficeKit settings are listed with the tools: Enter opens Settings at the row.
    if options.tools {
        for setting in launcher_settings() {
            if items.len() >= LAUNCHER_ITEM_LIMIT {
                break;
            }
            // Row ids allow only letters, digits, '-' and '_', so the dots in a setting id become '_'.
            let key = format!("setting-{}", setting.id.replace('.', "_"));
            entries.insert(
                key.clone(),
                PanelEntry::Setting {
                    id: setting.id.clone(),
                },
            );
            items.push(json!({
                "id": key,
                "title": setting.label,
                "subtitle": setting.category,
                // Not shown in the launcher, but searchable.
                "badge": setting.words,
                "kind": "tool",
                "icon": tool_icon(Some("fa-gear"), "Settings"),
                "pinned": false,
            }));
        }
    }
    // The Go to desktop rows are listed with the tools, and only while Desktops is on.
    let desktop_rows = if options.tools {
        &sources.desktops[..sources.desktops.len().min(LAUNCHER_DESKTOP_LIMIT)]
    } else {
        &[]
    };
    // The window layouts, Quick controls and desktop rows below always fit inside the native item limit.
    let native_rows = if options.tools {
        LAUNCHER_WINDOW_COMMANDS.len() + LAUNCHER_NATIVE_EXTRAS + desktop_rows.len()
    } else {
        0
    };
    items.truncate(LAUNCHER_ITEM_LIMIT - native_rows);
    entries.extend(snippet_entries);
    // Window layouts and the Quick controls panel sit with the tools.
    if options.tools {
        for (layout, title, subtitle, words) in LAUNCHER_WINDOW_COMMANDS {
            let key = format!("command-window-{layout}");
            entries.insert(
                key.clone(),
                PanelEntry::Native {
                    action: crate::window_manager::action_name(layout),
                },
            );
            items.push(json!({
                "id": key,
                "title": title,
                "subtitle": subtitle,
                "badge": words,
                "kind": "command",
                "icon": "command-window",
                "pinned": false,
            }));
        }
        entries.insert(
            "native-meeting-recording".to_string(),
            PanelEntry::Native {
                action: MEETING_RECORDING_ACTION.into(),
            },
        );
        items.push(json!({
            "id": "native-meeting-recording",
            "title": "Start or stop meeting recording",
            "subtitle": "Records the microphone for meeting notes, or stops the recording in progress",
            "badge": "record meeting notes transcript toggle",
            "kind": "tool",
            "icon": "tool",
            "pinned": false,
        }));
        entries.insert(
            "native-quick-controls".to_string(),
            PanelEntry::Native {
                action: "quick-controls".into(),
            },
        );
        items.push(json!({
            "id": "native-quick-controls",
            "title": "OfficeKit Quick controls",
            "subtitle": "Switch Speech, Desktop and menu bar tools on or off",
            "badge": "control center switches settings toggle",
            "kind": "tool",
            "icon": "tool",
            "pinned": false,
        }));
        for row in desktop_rows {
            let key = format!("desktop-{}", row.uuid);
            entries.insert(
                key.clone(),
                PanelEntry::Native {
                    action: format!("desktop:{}", row.uuid),
                },
            );
            items.push(json!({
                "id": key,
                "title": format!("Go to desktop: {}", clip_title(&row.name, "text")),
                "subtitle": desktop_row_subtitle(row),
                "badge": format!("desktop go switch space {}", row.name),
                "kind": "native",
                "icon": "command-desktop",
                "pinned": false,
            }));
        }
    }
    // Recent rows first, newest first; everything else keeps its order.
    let rank = |item: &Value| {
        let id = item["id"].as_str().unwrap_or("");
        sources
            .recent
            .iter()
            .position(|recent| recent == id)
            .unwrap_or(usize::MAX)
    };
    items.sort_by_key(rank);
    for item in items.iter_mut() {
        if rank(item) != usize::MAX {
            item["recent"] = json!(true);
        }
    }
    let start: Vec<String> = listed["start"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(|id| format!("tool-{id}"))
        .filter(|key| entries.contains_key(key))
        .collect();
    let chip = |id: &str, label: &str| {
        let mut chip = json!({"id": id, "label": label});
        if let Some(shortcut) = sources.filters.get(id) {
            chip["keyCode"] = json!(shortcut.key_code);
            chip["modifierMask"] = json!(shortcut.modifier_mask);
        }
        chip
    };
    // A chip is shown only for a kind the launcher lists; "All" is always there.
    let mut chips = vec![chip("all", "All")];
    if options.apps {
        chips.push(chip("app", "Apps"));
    }
    if options.tools {
        chips.push(chip("tool", "Tools"));
    }
    if options.snippets {
        chips.push(chip("snippet", "Snippets"));
    }
    let panel = json!({
        "style": "launcher",
        "title": "Launcher",
        "placeholder": "What do you want to do?",
        "chips": chips,
        // Shown while nothing was opened yet.
        "start": start,
        // The native panel computes these rows itself, so only their switches cross the boundary.
        "quickResults": {
            "calculator": options.calculator,
            "uuid": options.uuid,
            "password": options.password,
            "passwordLength": options.password_length,
            "passwordSymbols": options.password_symbols,
        },
        "items": items,
    });
    (panel, entries)
}

/// Moves `key` to the front of the recent list, dropping repeats and the oldest beyond the limit.
fn remember_launch(recent: &mut Vec<String>, key: &str) {
    recent.retain(|known| known != key);
    recent.insert(0, key.to_string());
    recent.truncate(MAX_RECENT_LAUNCHES);
}

/// Names of `{{variable}}` placeholders that need typed input (everything but the built-ins).
pub fn template_prompt_variables(template: &str) -> Vec<String> {
    let mut names: Vec<String> = Vec::new();
    let mut rest = template;
    while let Some(start) = rest.find("{{") {
        let after = &rest[start + 2..];
        let Some(end) = after.find("}}") else { break };
        let name = &after[..end];
        let valid = !name.is_empty()
            && name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b':' | b'-'));
        if valid {
            let lower = name.to_ascii_lowercase();
            let builtin = lower == "date"
                || lower.starts_with("date:")
                || lower == "time"
                || lower.starts_with("time:")
                || lower == "clipboard"
                || lower == "uuid";
            if !builtin && !names.iter().any(|existing| existing == name) {
                names.push(name.to_string());
            }
            rest = &after[end + 2..];
        } else {
            rest = &rest[start + 2..];
        }
    }
    names
}

pub fn template_uses_clipboard(template: &str) -> bool {
    template.to_ascii_lowercase().contains("{{clipboard}}")
}

/// Keywords that can expand without asking for input, mapped to their snippet template.
pub fn expansion_table(snippets: &Value) -> HashMap<String, String> {
    let mut table = HashMap::new();
    for snippet in snippets["snippets"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or(&[])
    {
        let trigger = snippet["trigger_key"].as_str().unwrap_or("").trim();
        let content = snippet["content"].as_str().unwrap_or("");
        // Imported snippets skip the editor's keyword rules, so the shape is checked again here.
        if trigger.chars().count() < 2
            || trigger.chars().count() > 32
            || trigger.chars().any(char::is_whitespace)
            || content.is_empty()
            || !template_prompt_variables(content).is_empty()
        {
            continue;
        }
        table.insert(trigger.to_string(), content.to_string());
    }
    table
}

// ---------------------------------------------------------------------------
// Native bridge
// ---------------------------------------------------------------------------

#[cfg(target_os = "macos")]
mod native {
    #[allow(dead_code)]
    unsafe extern "C" {
        fn officekit_global_panel_set_callback(callback: extern "C" fn(*const u8, u64, i32));
        fn officekit_global_panel_show(bytes: *const u8, length: u64) -> i32;
        fn officekit_global_panel_update(bytes: *const u8, length: u64) -> i32;
        fn officekit_global_panel_show_drop(bytes: *const u8, length: u64) -> i32;
        fn officekit_global_panel_drop_notice(bytes: *const u8, length: u64);
        fn officekit_global_panel_target_pid() -> i32;
        fn officekit_global_panel_image(
            id: *const u8,
            id_length: u64,
            bytes: *const u8,
            length: u64,
        );
        fn officekit_global_panel_target_is_finder() -> i32;
        fn officekit_global_clipboard_set_callback(
            callback: extern "C" fn(i32, *const u8, u64, *const u8, u64, *const u8, u64),
        );
        fn officekit_global_clipboard_start(bytes: *const u8, length: u64) -> i32;
        fn officekit_global_clipboard_stop();
        fn officekit_global_clipboard_text(output: *mut u8, capacity: u64) -> i64;
        fn officekit_global_paste(kind: i32, bytes: *const u8, length: u64, target_pid: i32)
            -> i32;
        fn officekit_global_prompt(
            bytes: *const u8,
            length: u64,
            target_pid: i32,
            output: *mut u8,
            capacity: u64,
        ) -> i64;
        fn officekit_global_keywords_set_callback(callback: extern "C" fn(*const u8, u64));
        fn officekit_global_keywords_configure(bytes: *const u8, length: u64, enabled: i32) -> i32;
        fn officekit_global_expand(
            trigger: *const u8,
            trigger_length: u64,
            text: *const u8,
            text_length: u64,
        ) -> i32;
    }

    pub fn set_panel_callback(callback: extern "C" fn(*const u8, u64, i32)) {
        unsafe { officekit_global_panel_set_callback(callback) }
    }
    pub fn set_capture_callback(
        callback: extern "C" fn(i32, *const u8, u64, *const u8, u64, *const u8, u64),
    ) {
        unsafe { officekit_global_clipboard_set_callback(callback) }
    }
    pub fn set_keyword_callback(callback: extern "C" fn(*const u8, u64)) {
        unsafe { officekit_global_keywords_set_callback(callback) }
    }
    pub fn panel_show(json: &[u8]) -> bool {
        unsafe { officekit_global_panel_show(json.as_ptr(), json.len() as u64) == 0 }
    }
    pub fn panel_update(json: &[u8]) -> bool {
        unsafe { officekit_global_panel_update(json.as_ptr(), json.len() as u64) == 0 }
    }
    pub fn panel_show_drop(json: &[u8]) -> bool {
        unsafe { officekit_global_panel_show_drop(json.as_ptr(), json.len() as u64) == 0 }
    }
    pub fn panel_drop_notice(message: &str) {
        unsafe { officekit_global_panel_drop_notice(message.as_ptr(), message.len() as u64) }
    }
    pub fn panel_target_pid() -> i32 {
        unsafe { officekit_global_panel_target_pid() }
    }
    /// Hands one image row's PNG to the panel; an empty payload tells it the image could not be loaded.
    pub fn panel_image(id: &str, png: &[u8]) {
        unsafe {
            officekit_global_panel_image(
                id.as_ptr(),
                id.len() as u64,
                png.as_ptr(),
                png.len() as u64,
            )
        }
    }
    pub fn panel_target_is_finder() -> bool {
        unsafe { officekit_global_panel_target_is_finder() == 1 }
    }
    pub fn capture_start(skip_json: &[u8]) -> i32 {
        unsafe { officekit_global_clipboard_start(skip_json.as_ptr(), skip_json.len() as u64) }
    }
    pub fn capture_stop() {
        unsafe { officekit_global_clipboard_stop() }
    }
    pub fn clipboard_text(capacity: usize) -> Option<String> {
        let mut buffer = vec![0u8; capacity];
        let written =
            unsafe { officekit_global_clipboard_text(buffer.as_mut_ptr(), capacity as u64) };
        let length = usize::try_from(written).ok()?;
        buffer.truncate(length);
        String::from_utf8(buffer).ok()
    }
    pub fn paste(kind: i32, payload: &[u8], target_pid: i32) -> i32 {
        unsafe { officekit_global_paste(kind, payload.as_ptr(), payload.len() as u64, target_pid) }
    }
    /// Some(answer JSON) when answered, None when cancelled or unavailable.
    pub fn prompt(names_json: &[u8], target_pid: i32, capacity: usize) -> Option<Vec<u8>> {
        let mut buffer = vec![0u8; capacity];
        let written = unsafe {
            officekit_global_prompt(
                names_json.as_ptr(),
                names_json.len() as u64,
                target_pid,
                buffer.as_mut_ptr(),
                capacity as u64,
            )
        };
        let length = usize::try_from(written).ok()?;
        buffer.truncate(length);
        Some(buffer)
    }
    pub fn keywords_configure(triggers_json: &[u8], enabled: bool) -> i32 {
        unsafe {
            officekit_global_keywords_configure(
                triggers_json.as_ptr(),
                triggers_json.len() as u64,
                i32::from(enabled),
            )
        }
    }
    pub fn expand(trigger: &str, text: &str) -> i32 {
        unsafe {
            officekit_global_expand(
                trigger.as_ptr(),
                trigger.len() as u64,
                text.as_ptr(),
                text.len() as u64,
            )
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    pub fn set_panel_callback(_callback: extern "C" fn(*const u8, u64, i32)) {}
    pub fn set_capture_callback(
        _callback: extern "C" fn(i32, *const u8, u64, *const u8, u64, *const u8, u64),
    ) {
    }
    pub fn set_keyword_callback(_callback: extern "C" fn(*const u8, u64)) {}
    pub fn panel_show(_json: &[u8]) -> bool {
        false
    }
    pub fn panel_update(_json: &[u8]) -> bool {
        false
    }
    pub fn panel_show_drop(_json: &[u8]) -> bool {
        false
    }
    pub fn panel_drop_notice(_message: &str) {}
    pub fn panel_target_pid() -> i32 {
        0
    }
    pub fn panel_image(_id: &str, _png: &[u8]) {}
    pub fn panel_target_is_finder() -> bool {
        false
    }
    pub fn capture_start(_skip_json: &[u8]) -> i32 {
        3
    }
    pub fn capture_stop() {}
    pub fn clipboard_text(_capacity: usize) -> Option<String> {
        None
    }
    pub fn paste(_kind: i32, _payload: &[u8], _target_pid: i32) -> i32 {
        3
    }
    pub fn prompt(_names_json: &[u8], _target_pid: i32, _capacity: usize) -> Option<Vec<u8>> {
        None
    }
    pub fn keywords_configure(_triggers_json: &[u8], _enabled: bool) -> i32 {
        3
    }
    pub fn expand(_trigger: &str, _text: &str) -> i32 {
        3
    }
}

// ---------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------

enum Event {
    Action(String),
    Panel {
        id: String,
        action: i32,
    },
    /// Finder's selection, read for the launcher's `opened`-th opening.
    FinderSelection {
        opened: u64,
        answer: String,
    },
    Capture(Captured),
    Keyword(String),
    Refresh,
}

struct Captured {
    kind: i32,
    payload: Vec<u8>,
    bundle_id: Option<String>,
    app_name: Option<String>,
}

static EVENTS: OnceLock<Mutex<Sender<Event>>> = OnceLock::new();
static QUEUED_CAPTURES: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

fn send(event: Event) -> bool {
    EVENTS
        .get()
        .and_then(|sender| sender.lock().ok())
        .is_some_and(|sender| sender.send(event).is_ok())
}

/// The saved-settings change that switches clipboard history on or off. Off is an open-ended pause,
/// the same one the menu-bar item offers: capture stops and everything already saved stays.
fn history_settings_body(enabled: bool) -> Value {
    if enabled {
        json!({"capture_enabled": true, "capture_pause": "off"})
    } else {
        json!({"capture_pause": "until_resume"})
    }
}

/// Whether the saved settings are capturing what you copy.
fn history_is_on(settings: &Value) -> bool {
    settings["capture_enabled"].as_bool().unwrap_or(true)
        && !settings["capture_paused"].as_bool().unwrap_or(false)
}

/// The newest clips for the launcher's widget, or nothing while history is off.
pub fn newest_clips(app: &AppHandle) -> Option<Value> {
    let store = ClipboardClient::for_app(app);
    let settings = store
        .ok("GET", "/api/clipboard/global-settings", None)
        .ok()?;
    if !settings["settings"]["capture_enabled"]
        .as_bool()
        .unwrap_or(true)
    {
        return None;
    }
    store
        .ok(
            "GET",
            "/api/clipboard/history?limit=100&include_images=false",
            None,
        )
        .ok()
}

/// Clipboard history as Quick controls shows it; unavailable reads as off.
pub fn history_enabled(app: &AppHandle) -> bool {
    ClipboardClient::for_app(app)
        .ok("GET", "/api/clipboard/global-settings", None)
        .map(|value| history_is_on(&value["settings"]))
        .unwrap_or(false)
}

/// Switches clipboard history on or off and tells the watcher right away.
pub fn set_history_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    ClipboardClient::for_app(app)
        .ok(
            "POST",
            "/api/clipboard/global-settings",
            Some(&history_settings_body(enabled)),
        )
        .map_err(|_| "Clipboard history could not be changed".to_string())?;
    send(Event::Refresh);
    Ok(())
}

pub(crate) unsafe fn slice_from<'a>(bytes: *const u8, length: u64) -> &'a [u8] {
    if bytes.is_null() || length == 0 {
        &[]
    } else {
        unsafe { std::slice::from_raw_parts(bytes, length as usize) }
    }
}

/// The launcher's widgets: press one, put one in or take it out, read them again, and the city Weather is for.
const PANEL_ACTION_WIDGET: i32 = 6;
const PANEL_ACTION_WIDGET_TOGGLE: i32 = 7;
const PANEL_ACTION_WIDGETS_READ: i32 = 8;
const PANEL_ACTION_CITY: i32 = 9;

extern "C" fn on_panel_event(bytes: *const u8, length: u64, action: i32) {
    let id = unsafe { slice_from(bytes, length) };
    if id.len()
        <= if action == PANEL_ACTION_CITY {
            1024
        } else {
            128
        }
    {
        if let Ok(id) = std::str::from_utf8(id) {
            send(Event::Panel {
                id: id.to_string(),
                action,
            });
        }
    }
}

/// Paths read from a Finder selection, at most: one more than a batch may hold, so "at most 30" is still reported.
const MAX_DROPPED_PATHS: usize = 31;

extern "C" fn on_capture(
    kind: i32,
    payload: *const u8,
    payload_length: u64,
    bundle: *const u8,
    bundle_length: u64,
    name: *const u8,
    name_length: u64,
) {
    use std::sync::atomic::Ordering;
    if QUEUED_CAPTURES.load(Ordering::Relaxed) >= MAX_QUEUED_CAPTURES {
        return;
    }
    let text = |bytes, length| {
        std::str::from_utf8(unsafe { slice_from(bytes, length) })
            .ok()
            .filter(|value| !value.is_empty())
            .map(str::to_string)
    };
    QUEUED_CAPTURES.fetch_add(1, Ordering::Relaxed);
    let queued = send(Event::Capture(Captured {
        kind,
        payload: unsafe { slice_from(payload, payload_length) }.to_vec(),
        bundle_id: text(bundle, bundle_length),
        app_name: text(name, name_length),
    }));
    if !queued {
        QUEUED_CAPTURES.fetch_sub(1, Ordering::Relaxed);
    }
}

extern "C" fn on_keyword(bytes: *const u8, length: u64) {
    if let Ok(trigger) = std::str::from_utf8(unsafe { slice_from(bytes, length) }) {
        send(Event::Keyword(trigger.to_string()));
    }
}

/// Installs the native callbacks and starts the worker that talks to the sidecar.
pub fn start(app: &AppHandle) {
    let (sender, receiver) = mpsc::channel();
    if EVENTS.set(Mutex::new(sender)).is_err() {
        return;
    }
    native::set_panel_callback(on_panel_event);
    native::set_capture_callback(on_capture);
    native::set_keyword_callback(on_keyword);
    let app = app.clone();
    let _ = std::thread::Builder::new()
        .name("officekit-global-clipboard".into())
        .spawn(move || Worker::new(app).run(receiver));
}

/// Opens the clipboard or snippets panel for a fired shortcut action.
pub fn handle_action(action: &str) {
    send(Event::Action(action.to_string()));
}

/// Re-reads capture settings and snippet keywords and applies them to the native monitors.
pub fn request_refresh() {
    send(Event::Refresh);
}

/// Set while capture is paused, so a capture already in the queue is dropped as well.
static CAPTURE_PAUSED: AtomicBool = AtomicBool::new(false);

/// A timed pause is at most one hour, so a clock jump cannot leave capture off for long.
const MAX_PAUSE_WAIT_SECONDS: f64 = 3600.0;

/// The clipboard panel chip that opens first, for the saved "Panel opens on" choice.
pub fn panel_start_chip(choice: &str) -> &'static str {
    match choice {
        "all" => "all",
        "images" => "image",
        "links" => "link",
        "pinned" => "pinned",
        _ => "text",
    }
}

/// Apps whose copies and typing are never captured: the clipboard list plus the user's
/// "Skip these apps" setting, matched without regard to case and without duplicates.
pub fn capture_skip_list(clipboard_skip: &Value, desktop_skip: &[String]) -> Vec<String> {
    let mut skip: Vec<String> = Vec::new();
    let clipboard = clipboard_skip
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str);
    for id in clipboard.chain(desktop_skip.iter().map(String::as_str)) {
        let id = id.trim();
        let valid = !id.is_empty()
            && id.len() <= 255
            && id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
        if valid && !skip.iter().any(|known| known.eq_ignore_ascii_case(id)) {
            skip.push(id.to_string());
        }
    }
    skip
}

/// How long until a timed capture pause ends; None once it has ended or the end is not a finite time.
pub fn pause_remaining(paused_until: f64, now: f64) -> Option<Duration> {
    let remaining = paused_until - now;
    if !remaining.is_finite() || remaining <= 0.0 {
        return None;
    }
    Some(Duration::from_secs_f64(
        remaining.min(MAX_PAUSE_WAIT_SECONDS),
    ))
}

/// How long to wait before asking again when the store did not answer.
const SETTINGS_RETRY: Duration = Duration::from_secs(5);
static SETTINGS_RETRY_QUEUED: AtomicBool = AtomicBool::new(false);

/// Runs `task` after `delay`, unless one is already waiting. Returns whether it was queued.
fn queue_once(queued: &'static AtomicBool, delay: Duration, task: fn()) -> bool {
    if queued.swap(true, Ordering::SeqCst) {
        return false;
    }
    let started = std::thread::Builder::new()
        .name("officekit-clipboard-retry".into())
        .spawn(move || {
            std::thread::sleep(delay);
            queued.store(false, Ordering::SeqCst);
            task();
        })
        .is_ok();
    if !started {
        queued.store(false, Ordering::SeqCst);
    }
    started
}

#[derive(Debug, PartialEq)]
enum SettingsRead {
    Ready(Value),
    /// No live licence: capture is off until the licence state changes.
    Locked,
    /// No usable answer. Capture stops, because the user may just have paused it, and the settings
    /// are read again shortly. Nothing is lost: saving a copy needs the same store.
    Unavailable,
}

fn read_settings(store: &ClipboardClient) -> SettingsRead {
    match store.ok("GET", "/api/clipboard/global-settings", None) {
        Ok(value) => SettingsRead::Ready(value["settings"].clone()),
        Err(code) if code == "license_required" => SettingsRead::Locked,
        Err(_) => SettingsRead::Unavailable,
    }
}

struct Worker {
    app: AppHandle,
    mode: PanelMode,
    entries: HashMap<String, PanelEntry>,
    keywords: HashMap<String, String>,
    /// Launcher rows opened this session, newest first. Kept in memory only.
    recent: Vec<String>,
    /// The Finder selection last listed in the launcher, checked; handed to the window when a tool is chosen.
    dropped: Vec<std::path::PathBuf>,
    /// Counts launcher openings, so a late Finder answer is matched to the opening it was asked for.
    launcher_opens: u64,
    /// The launcher content last shown, which the Finder selection row is added to.
    launcher_panel: Option<Value>,
}

fn now_seconds() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs_f64())
        .unwrap_or(0.0)
}

impl Worker {
    fn new(app: AppHandle) -> Self {
        Self {
            app,
            mode: PanelMode::default(),
            entries: HashMap::new(),
            keywords: HashMap::new(),
            recent: Vec::new(),
            dropped: Vec::new(),
            launcher_opens: 0,
            launcher_panel: None,
        }
    }

    fn run(mut self, receiver: mpsc::Receiver<Event>) {
        self.refresh();
        while let Ok(event) = receiver.recv() {
            match event {
                Event::Action(action) => self.open_panel(&action),
                Event::Panel { id, action } => self.handle_panel(&id, action),
                Event::FinderSelection { opened, answer } => {
                    self.add_finder_selection(opened, &answer)
                }
                Event::Capture(captured) => {
                    self.store_capture(captured);
                    QUEUED_CAPTURES.fetch_sub(1, std::sync::atomic::Ordering::Relaxed);
                }
                Event::Keyword(trigger) => self.expand(&trigger),
                Event::Refresh => self.refresh(),
            }
        }
    }

    fn sidecar(&self) -> Option<Sidecar> {
        let address = self.app.try_state::<crate::BackendApiAddress>()?.0;
        let token = self.app.try_state::<crate::BackendApiToken>()?.0.clone();
        Some(Sidecar { address, token })
    }

    fn store(&self) -> ClipboardClient {
        ClipboardClient::for_app(&self.app)
    }

    fn notice(&self, code: &str, message: &str) {
        let _ = self.app.emit(
            "global-desktop-notice",
            json!({"code": code, "message": message}),
        );
    }

    fn refresh(&mut self) {
        let store = self.store();
        let enabled = crate::global_desktop::desktop_enabled(&self.app);
        let settings = match read_settings(&store) {
            // A build without the clipboard cannot show or stop it, so it never captures.
            SettingsRead::Ready(_) if !crate::own_routes::has_clipboard() => Value::Null,
            SettingsRead::Ready(settings) => settings,
            SettingsRead::Locked => Value::Null,
            SettingsRead::Unavailable => {
                CAPTURE_PAUSED.store(true, Ordering::Relaxed);
                native::capture_stop();
                native::keywords_configure(b"[]", false);
                queue_once(&SETTINGS_RETRY_QUEUED, SETTINGS_RETRY, || {
                    send(Event::Refresh);
                });
                return;
            }
        };
        // A pause stops the watcher but keeps saved history; a timed pause wakes the worker when it ends.
        let paused = settings["capture_paused"].as_bool().unwrap_or(false);
        CAPTURE_PAUSED.store(paused, Ordering::Relaxed);
        if let Some(remaining) = settings["capture_paused_until"]
            .as_f64()
            .filter(|_| paused)
            .and_then(|until| pause_remaining(until, now_seconds()))
        {
            schedule_refresh_after(remaining);
        }
        crate::workspace_native::set_clipboard_paused_menu(&self.app, paused);
        let capture = enabled && !paused && settings["capture_enabled"].as_bool().unwrap_or(false);
        if capture {
            let skip = serde_json::to_vec(&capture_skip_list(
                &settings["skip_bundle_ids"],
                &crate::global_desktop::skip_apps(&self.app),
            ))
            .unwrap_or_else(|_| b"[]".to_vec());
            native::capture_start(&skip);
        } else {
            native::capture_stop();
        }
        let snippets = store
            .ok("GET", "/api/clipboard/snippets", None)
            .unwrap_or(Value::Null);
        self.keywords = expansion_table(&snippets);
        let triggers: Vec<&String> = self.keywords.keys().collect();
        let expansion = enabled && settings["expansion_enabled"].as_bool().unwrap_or(false);
        let code = native::keywords_configure(
            &serde_json::to_vec(&triggers).unwrap_or_else(|_| b"[]".to_vec()),
            expansion,
        );
        if code == 1 {
            self.notice(
                "accessibility",
                "Allow App control so snippet keywords can expand in other apps.",
            );
        }
    }

    fn store_capture(&self, captured: Captured) {
        if CAPTURE_PAUSED.load(Ordering::Relaxed) {
            return;
        }
        let store = self.store();
        let mut body = json!({
            "source_app": captured.app_name,
            "source_bundle_id": captured.bundle_id,
        });
        if captured.kind == 1 {
            body["text_content"] = json!("");
            body["content_type"] = json!("image");
            body["image_data"] =
                json!(base64::engine::general_purpose::STANDARD.encode(&captured.payload));
        } else if let Ok(text) = String::from_utf8(captured.payload) {
            body["text_content"] = json!(text);
        } else {
            return;
        }
        let _ = store.request("POST", "/api/clipboard/clips", Some(&body));
    }

    fn open_panel(&mut self, action: &str) {
        let store = self.store();
        let built = if action == ACTION_CLIPBOARD_HISTORY {
            self.mode = PanelMode::Clipboard;
            store
                .ok(
                    "GET",
                    "/api/clipboard/history?limit=100&include_images=false",
                    None,
                )
                .map(|history| {
                    let (mut panel, mut entries) = clips_panel(&history, now_seconds());
                    add_dictations(&mut panel, &mut entries, &held_dictations(), now_seconds());
                    let choice = store
                        .ok("GET", "/api/clipboard/global-settings", None)
                        .ok()
                        .and_then(|value| {
                            value["settings"]["panel_default_filter"]
                                .as_str()
                                .map(str::to_string)
                        })
                        .unwrap_or_else(|| "text".to_string());
                    panel["initialChip"] = json!(panel_start_chip(&choice));
                    (panel, entries)
                })
        } else if action == ACTION_SNIPPETS_PANEL {
            self.mode = PanelMode::Snippets;
            store
                .ok("GET", "/api/clipboard/snippets", None)
                .and_then(|snippets| {
                    let folders = store
                        .ok("GET", "/api/clipboard/folders", None)
                        .unwrap_or(Value::Null);
                    Ok(snippets_panel(&snippets, &folders))
                })
        } else if action == ACTION_LAUNCHER {
            self.mode = PanelMode::Launcher;
            let tools = crate::own_routes::launcher_tools();
            let snippets = store
                .ok("GET", "/api/clipboard/snippets", None)
                .unwrap_or(Value::Null);
            let home = self.app.path().home_dir().ok();
            let apps = launcher_apps::installed_apps(home.as_deref());
            let filters = crate::global_desktop::launcher_filters(&self.app);
            let recent = combined_recent(&self.recent);
            let desktop_rows = crate::desktops::launcher_rows_for(&self.app);
            let sources = LauncherSources {
                apps: &apps,
                recent: &recent,
                filters: &filters,
                desktops: &desktop_rows,
                options: crate::global_desktop::launcher_options(&self.app),
            };
            Ok(launcher_panel(&tools, &snippets, &sources))
        } else {
            return;
        };
        match built {
            Ok((mut panel, entries)) => {
                let widgets = (self.mode == PanelMode::Launcher).then(|| self.widgets());
                if let Some(chosen) = &widgets {
                    panel["widgets"] = crate::launcher_widgets::panel(
                        chosen,
                        crate::app_settings::fahrenheit(&self.app),
                    );
                }
                self.entries = entries;
                self.launcher_opens += 1;
                if let Ok(bytes) = serde_json::to_vec(&panel) {
                    let shown = native::panel_show(&bytes);
                    if let (true, Some(chosen)) = (shown, widgets) {
                        crate::launcher_widgets::refresh(&self.app, chosen.shown, chosen.city);
                    }
                    // Over Finder, ask it in the background which files are selected (approved mock 2026-12-07).
                    // Finder is never asked when the launcher opens over another app.
                    if shown && self.mode == PanelMode::Launcher && native::panel_target_is_finder()
                    {
                        let opened = self.launcher_opens;
                        std::thread::spawn(move || {
                            if let Some(answer) = read_finder_selection() {
                                send(Event::FinderSelection { opened, answer });
                            }
                        });
                    }
                }
                self.launcher_panel = Some(panel);
            }
            Err(message) => self.notice("store-unavailable", &message),
        }
    }

    /// Finder's answer for the launcher it was asked for: the "Use N files selected in Finder" row goes first.
    /// An answer for an earlier opening, or after another panel took its place, is dropped.
    fn add_finder_selection(&mut self, opened: u64, answer: &str) {
        if opened != self.launcher_opens || self.mode != PanelMode::Launcher {
            return;
        }
        let (Some((total, paths)), Some(mut panel)) =
            (parse_finder_selection(answer), self.launcher_panel.clone())
        else {
            return;
        };
        let items: Vec<FinderItem> = paths
            .iter()
            .map(|path| {
                let meta = std::fs::symlink_metadata(path).ok();
                FinderItem {
                    name: path
                        .file_name()
                        .map(|name| name.to_string_lossy().into_owned())
                        .unwrap_or_default(),
                    size_bytes: meta.as_ref().map(|meta| meta.len()).unwrap_or(0),
                    is_file: meta.is_some_and(|meta| meta.file_type().is_file()),
                }
            })
            .collect();
        if let Some(rows) = panel["items"].as_array_mut() {
            rows.insert(0, finder_selection_row(total, &items));
        }
        self.entries.insert(
            FINDER_ROW_ID.to_string(),
            PanelEntry::FinderSelection { paths },
        );
        if let Ok(bytes) = serde_json::to_vec(&panel) {
            native::panel_update(&bytes);
        }
    }

    fn refresh_panel(&mut self) {
        // Only clipboard clips can be pinned or deleted from the panel; snippets are edited in the app.
        if self.mode != PanelMode::Clipboard {
            return;
        }
        let store = self.store();
        if let Ok(history) = store.ok(
            "GET",
            "/api/clipboard/history?limit=100&include_images=false",
            None,
        ) {
            let (mut panel, mut entries) = clips_panel(&history, now_seconds());
            add_dictations(&mut panel, &mut entries, &held_dictations(), now_seconds());
            self.entries = entries;
            if let Ok(bytes) = serde_json::to_vec(&panel) {
                native::panel_update(&bytes);
            }
        }
    }

    fn widgets_folder(&self) -> Option<std::path::PathBuf> {
        self.app.path().app_data_dir().ok()
    }

    fn widgets(&self) -> crate::launcher_widgets::Chosen {
        self.widgets_folder()
            .map(|folder| crate::launcher_widgets::load(&folder))
            .unwrap_or_default()
    }

    fn save_widgets(&self, chosen: &crate::launcher_widgets::Chosen) {
        let saved = self
            .widgets_folder()
            .is_some_and(|folder| crate::launcher_widgets::save(&folder, chosen).is_ok());
        if !saved {
            self.notice(
                "widgets-not-saved",
                "The launcher’s widgets could not be saved.",
            );
        }
    }

    fn handle_widgets(&mut self, id: &str, action: i32) {
        use crate::launcher_widgets as widgets;
        if self.mode != PanelMode::Launcher {
            return;
        }
        let mut chosen = self.widgets();
        match action {
            PANEL_ACTION_WIDGETS_READ => {
                let ids = if id == "all" {
                    widgets::WIDGETS
                        .iter()
                        .map(|(id, _)| (*id).to_string())
                        .collect()
                } else {
                    chosen.shown.clone()
                };
                widgets::refresh(&self.app, ids, chosen.city);
            }
            PANEL_ACTION_WIDGET_TOGGLE if widgets::is_widget(id) => {
                chosen.toggle(id);
                self.save_widgets(&chosen);
            }
            PANEL_ACTION_CITY => {
                let Some(city) = serde_json::from_str::<widgets::City>(id)
                    .ok()
                    .and_then(widgets::City::checked)
                else {
                    return;
                };
                if !chosen.shown.iter().any(|shown| shown == "weather") {
                    chosen.toggle("weather");
                }
                chosen.city = Some(city);
                self.save_widgets(&chosen);
                widgets::refresh(&self.app, vec!["weather".into()], chosen.city);
            }
            PANEL_ACTION_WIDGET if widgets::is_widget(id) => self.press_widget(id, chosen),
            _ => {}
        }
    }

    /// What a press on a card does. It acts on what the card showed: the link, clip or player it was made from.
    fn press_widget(&mut self, id: &str, chosen: crate::launcher_widgets::Chosen) {
        use crate::launcher_widgets as widgets;
        let card = widgets::last(id);
        let action = card["action"].as_str().unwrap_or("");
        let link = card["ref"].as_str();
        let open = |arguments: &[&str]| {
            let _ = std::process::Command::new("/usr/bin/open")
                .args(arguments)
                .spawn();
        };
        match id {
            "mac" | "memory" => self.open_tool("system_stats"),
            "disk" => self.open_tool("storage_analyzer"),
            "next" => match (action, link) {
                ("Allow", _) => crate::meeting_calendar::request_permission(),
                ("Open", _) => open(&[crate::ergonomics::CALENDAR_PRIVACY]),
                (_, Some(link)) => {
                    if let Err(message) = crate::ergonomics::open_meeting_link(link) {
                        self.notice("meeting-link", &message);
                    }
                }
                _ => {
                    let _ = crate::ergonomics::open_calendar();
                }
            },
            "play" => match link {
                Some("settings") => open(&[
                    "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
                ]),
                Some(player) => {
                    // "Allow" only asks the app what it plays, which is what brings up the question of macOS.
                    let (app, player, toggle) =
                        (self.app.clone(), player.to_string(), action != "Allow");
                    std::thread::spawn(move || {
                        widgets::run_player(&player, toggle);
                        widgets::refresh(&app, vec!["play".into()], None);
                    });
                }
                None => open(&["-b", "com.apple.Music"]),
            },
            "clip" => match link.filter(|clip| valid_id(clip)) {
                Some(clip) => {
                    self.paste_clip(clip, card["image"] == true, native::panel_target_pid())
                }
                None => self.open_setting("clipboard.history"),
            },
            "break" => self.open_setting("ergonomics.breaks"),
            "record" => self.run_native(MEETING_RECORDING_ACTION),
            _ => widgets::refresh(&self.app, vec![id.to_string()], chosen.city),
        }
    }

    fn handle_panel(&mut self, id: &str, action: i32) {
        if (PANEL_ACTION_WIDGET..=PANEL_ACTION_CITY).contains(&action) {
            return self.handle_widgets(id, action);
        }
        if !valid_id(id) {
            return;
        }
        let Some(entry) = self.entries.get(id).cloned() else {
            return;
        };
        let target = native::panel_target_pid();
        match (entry, action) {
            (PanelEntry::Clip { has_image }, 0 | 1) => self.paste_clip(id, has_image, target),
            (PanelEntry::Clip { has_image: true }, PANEL_ACTION_IMAGE) => self.send_clip_image(id),
            (PanelEntry::Clip { .. }, 2) => {
                let _ = self.store().request(
                    "POST",
                    &format!("/api/clipboard/clips/{id}/pin"),
                    Some(&json!({})),
                );
                self.refresh_panel();
            }
            (PanelEntry::Clip { .. }, 3) => {
                let _ = self
                    .store()
                    .request("DELETE", &format!("/api/clipboard/clips/{id}"), None);
                self.refresh_panel();
            }
            (PanelEntry::Snippet { content }, 0 | 1) => self.insert_snippet(&content, target),
            (PanelEntry::Dictation { text }, 0 | 1) => {
                self.report_paste(native::paste(0, text.as_bytes(), target));
            }
            (PanelEntry::Tool { id: tool }, 0 | 1) => {
                remember_launch(&mut self.recent, id);
                self.open_tool(&tool);
            }
            (PanelEntry::App { path }, 0 | 1) => {
                remember_launch(&mut self.recent, id);
                self.open_app(&path);
            }
            (PanelEntry::Command { name }, 0 | 1) => {
                remember_launch(&mut self.recent, id);
                self.run_command(&name);
            }
            (PanelEntry::Setting { id: setting }, 0 | 1) => {
                remember_launch(&mut self.recent, id);
                self.open_setting(&setting);
            }
            (PanelEntry::Native { action }, 0 | 1) => {
                remember_launch(&mut self.recent, id);
                self.run_native(&action);
            }
            (PanelEntry::DropTool { key }, 0 | 1) => self.open_dropped(&key),
            // The same list a drop shows, with the same checks (a folder gets the drop message).
            (PanelEntry::FinderSelection { paths }, 0 | 1) => self.show_drop(paths),
            _ => {}
        }
    }

    /// The files selected in Finder: the window's drop checks, then the tools that fit them. Only names, sizes and
    /// the count are read. A selection that fails the checks keeps the normal launcher with the message above it.
    fn show_drop(&mut self, paths: Vec<std::path::PathBuf>) {
        // Only the launcher takes files; the clipboard and snippets panels refuse the drag before it gets here.
        if self.mode != PanelMode::Launcher {
            return;
        }
        let paths = match crate::workspace_native::validate_dropped_files(paths) {
            Ok(paths) => paths,
            Err(message) => {
                native::panel_drop_notice(&message);
                return;
            }
        };
        let files: Vec<crate::file_intake_catalogue::DroppedFile> = paths
            .iter()
            .map(|path| crate::file_intake_catalogue::DroppedFile {
                name: path
                    .file_name()
                    .map(|name| name.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                size_bytes: std::fs::metadata(path).map(|meta| meta.len()).unwrap_or(0),
            })
            .collect();
        let mut tools = crate::file_intake_catalogue::catalogue().to_vec();
        if let Some(capabilities) = self
            .sidecar()
            .and_then(|sidecar| sidecar.ok("GET", "/api/media-capabilities", None).ok())
        {
            tools.extend(crate::file_intake_catalogue::media_tools(&capabilities));
        }
        let choices = crate::file_intake_catalogue::drop_choices(&files, &tools);
        let (panel, entries) = drop_panel(&files, &choices);
        // The launcher's own rows stay: Esc in the panel goes back to them without asking again.
        self.entries
            .retain(|id, _| !id.starts_with(DROP_ROW_PREFIX));
        self.entries.extend(entries);
        self.dropped = paths;
        if let Ok(bytes) = serde_json::to_vec(&panel) {
            native::panel_show_drop(&bytes);
        }
    }

    /// Opens the chosen tool in the window with the selected files, through the same file intake as a window drop.
    fn open_dropped(&mut self, key: &str) {
        let paths = std::mem::take(&mut self.dropped);
        self.entries
            .retain(|id, _| !id.starts_with(DROP_ROW_PREFIX));
        if let Some(window) = self.app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        // On a thread of its own: Python may have to start first, and copies are recorded on this one.
        let (app, sidecar, key) = (self.app.clone(), self.sidecar(), key.to_string());
        std::thread::spawn(move || Self::open_in_window(&app, sidecar, paths, &key));
    }

    fn open_in_window(
        app: &tauri::AppHandle,
        sidecar: Option<Sidecar>,
        paths: Vec<std::path::PathBuf>,
        key: &str,
    ) {
        let result = (|| {
            let sidecar = sidecar.ok_or("OfficeKit is still starting. Try again in a moment.")?;
            let grant = app
                .try_state::<crate::workspace_native::NativeGrantToken>()
                .ok_or("OfficeKit is still starting. Try again in a moment.")?
                .0
                .clone();
            let selection = crate::workspace_native::register_file_intake(
                paths,
                sidecar.address,
                &grant,
                &sidecar.token,
            )?;
            app.try_state::<crate::workspace_native::FileIntakeQueue>()
                .ok_or("OfficeKit is still starting. Try again in a moment.")?
                .push_launcher_choice(selection, key)
        })();
        match result {
            Ok(()) => {
                let _ = app.emit("officekit-file-intake", json!({}));
            }
            Err(message) => {
                let _ = app.emit("officekit-file-intake-error", json!({ "message": message }));
            }
        }
    }

    /// Runs a window layout on the window you were using, or opens the Quick controls panel.
    fn run_native(&self, action: &str) {
        if action == "quick-controls" {
            crate::workspace_native::show_quick_controls(&self.app);
            return;
        }
        if action == MEETING_RECORDING_ACTION {
            if let Err(message) = crate::toggle_meeting_recording(&self.app) {
                self.notice("meeting-recording", &message);
            }
            return;
        }
        if let Some(uuid) = action.strip_prefix("desktop:") {
            self.run_desktop(uuid);
            return;
        }
        if crate::window_manager::layout_of(action).is_none() {
            return;
        }
        if !crate::global_desktop::windows_enabled(&self.app) {
            self.notice(
                "window-manager-off",
                "Turn on Window Manager in Quick controls to use window layouts.",
            );
            return;
        }
        // Give focus a moment to return to the window you were using once the panel has closed.
        let action = action.to_string();
        let _ = std::thread::Builder::new()
            .name("officekit-launcher-window".into())
            .spawn(move || {
                std::thread::sleep(Duration::from_millis(150));
                crate::window_runtime::handle_action(&action);
            });
    }

    /// Goes to a desktop from the launcher. A refusal shows its notice; `run_from_launcher` opens the
    /// System Settings pane that fixes a missing permission or shortcut. Notices never name a desktop.
    fn run_desktop(&self, uuid: &str) {
        if let Some((code, message)) = crate::desktops::run_from_launcher(&self.app, uuid) {
            self.notice(code, message);
        }
    }

    /// Runs a built-in Finder command through the fixed script for its name. Finder asks for
    /// confirmation before erasing the Trash, and macOS asks once to let OfficeKit control Finder.
    fn run_command(&self, name: &str) {
        let Some(script) = command_script(name) else {
            return;
        };
        let started = std::process::Command::new("/usr/bin/osascript")
            .arg("-e")
            .arg(script)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .is_ok();
        if !started {
            self.notice(
                "command-failed",
                "OfficeKit could not ask Finder to do that.",
            );
        }
    }

    /// Launches an application the panel listed. The path never comes from the panel itself, only
    /// from the lookup table built when it opened, and is passed as one argument, not through a shell.
    fn open_app(&self, path: &str) {
        let opened = std::process::Command::new("/usr/bin/open")
            .arg(path)
            .status()
            .map(|status| status.success())
            .unwrap_or(false);
        if !opened {
            self.notice(
                "app-open-failed",
                "OfficeKit could not open that application.",
            );
        }
    }

    /// Brings OfficeKit forward and asks the webview to open the tool.
    fn open_tool(&self, id: &str) {
        if !valid_id(id) {
            return;
        }
        if let Some(window) = self.app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        let _ = self.app.emit("launcher-open-tool", json!({ "toolId": id }));
    }

    /// Brings OfficeKit forward and asks the webview to open Settings at one setting.
    fn open_setting(&self, id: &str) {
        if !valid_setting_id(id) {
            return;
        }
        if let Some(window) = self.app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.unminimize();
            let _ = window.set_focus();
        }
        let _ = self
            .app
            .emit("launcher-open-setting", json!({ "settingId": id }));
    }

    fn report_paste(&self, code: i32) {
        match code {
            0 => {}
            1 => self.notice(
                "accessibility",
                "Allow App control so OfficeKit can paste into other apps. The item is on your clipboard.",
            ),
            4 => self.notice("paste-target", "Nothing here accepts a paste. The item is on your clipboard."),
            _ => self.notice("paste-failed", "OfficeKit could not paste. Try copying the item again."),
        }
    }

    /// One image row's PNG for its thumbnail, preview pane or larger view. Nothing about the image is logged.
    fn send_clip_image(&self, id: &str) {
        let png = self
            .store()
            .ok("GET", &format!("/api/clipboard/clips/{id}"), None)
            .ok()
            .and_then(|response| clip_image_png(&response))
            .unwrap_or_default();
        native::panel_image(id, &png);
    }

    fn paste_clip(&self, id: &str, has_image: bool, target: i32) {
        let store = self.store();
        let Ok(response) = store.ok("GET", &format!("/api/clipboard/clips/{id}"), None) else {
            return;
        };
        let clip = &response["clip"];
        let code = if has_image {
            match clip["image_data"]
                .as_str()
                .and_then(|data| base64::engine::general_purpose::STANDARD.decode(data).ok())
            {
                Some(png) => native::paste(1, &png, target),
                None => 3,
            }
        } else {
            native::paste(
                0,
                clip["text_content"].as_str().unwrap_or("").as_bytes(),
                target,
            )
        };
        // The item that was just used goes to the top of the history, whether or not the watcher
        // sees the paste as a new copy.
        if code == 0 {
            let _ = store.ok(
                "POST",
                &format!("/api/clipboard/clips/{id}/use"),
                Some(&json!({})),
            );
        }
        self.report_paste(code);
    }

    fn render(&self, store: &ClipboardClient, template: &str, values: Value) -> Option<String> {
        let clipboard = if template_uses_clipboard(template) {
            native::clipboard_text(MAX_CLIPBOARD_TEXT_BYTES).unwrap_or_default()
        } else {
            String::new()
        };
        let body = json!({"template": template, "values": values, "current_clipboard": clipboard});
        store
            .ok("POST", "/api/clipboard/snippets/render", Some(&body))
            .ok()
            .and_then(|value| value["rendered"].as_str().map(str::to_string))
    }

    fn insert_snippet(&self, content: &str, target: i32) {
        let variables = template_prompt_variables(content);
        let values = if variables.is_empty() {
            json!({})
        } else {
            let names = serde_json::to_vec(&variables).unwrap_or_default();
            match native::prompt(&names, target, MAX_PROMPT_ANSWER_BYTES)
                .and_then(|answer| serde_json::from_slice::<Value>(&answer).ok())
            {
                Some(values) if values.is_object() => values,
                _ => return,
            }
        };
        // Made after the prompt: the licence is checked when the snippet is used, however long that took.
        match self.render(&self.store(), content, values) {
            Some(rendered) if !rendered.is_empty() => {
                self.report_paste(native::paste(0, rendered.as_bytes(), target));
            }
            _ => self.notice("paste-failed", "OfficeKit could not prepare that snippet."),
        }
    }

    fn expand(&self, trigger: &str) {
        let Some(template) = self.keywords.get(trigger) else {
            return;
        };
        let store = self.store();
        let Some(rendered) = self.render(&store, template, json!({})) else {
            return;
        };
        if rendered.is_empty() {
            return;
        }
        if native::expand(trigger, &rendered) == 1 {
            self.notice(
                "accessibility",
                "Allow App control so snippet keywords can expand in other apps.",
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::desktops::GoToRefusal;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[test]
    fn capture_skips_apps_from_the_clipboard_list_and_the_apps_to_skip_setting() {
        let clipboard = json!(["com.1password.1password", "com.apple.Passwords"]);
        let desktop = vec![
            "COM.APPLE.PASSWORDS".to_string(),
            "org.example.Vault".to_string(),
        ];
        assert_eq!(
            capture_skip_list(&clipboard, &desktop),
            vec![
                "com.1password.1password".to_string(),
                "com.apple.Passwords".to_string(),
                "org.example.Vault".to_string(),
            ],
            "the Apps to skip setting joins the clipboard list without case-variant duplicates"
        );
        assert_eq!(
            capture_skip_list(&Value::Null, &desktop),
            desktop,
            "a missing or invalid clipboard list still honors the user's skipped apps"
        );
        assert!(capture_skip_list(&json!("not a list"), &[]).is_empty());
        let junk = json!([1, null, "", "ok.app", "bad id"]);
        assert_eq!(capture_skip_list(&junk, &[]), vec!["ok.app".to_string()]);
    }

    fn serve_once(response: Vec<u8>) -> (SocketAddr, std::thread::JoinHandle<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut request = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let read = stream.read(&mut chunk).unwrap();
                request.extend_from_slice(&chunk[..read]);
                if let Some(boundary) = request.windows(4).position(|w| w == b"\r\n\r\n") {
                    let headers = String::from_utf8_lossy(&request[..boundary]).to_string();
                    let length = headers
                        .lines()
                        .find_map(|line| line.strip_prefix("Content-Length: "))
                        .and_then(|value| value.trim().parse::<usize>().ok())
                        .unwrap_or(0);
                    if request.len() >= boundary + 4 + length {
                        break;
                    }
                }
                if read == 0 {
                    break;
                }
            }
            stream.write_all(&response).unwrap();
            String::from_utf8_lossy(&request).to_string()
        });
        (address, handle)
    }

    fn sidecar(address: SocketAddr) -> Sidecar {
        Sidecar {
            address,
            token: "abc-123".into(),
        }
    }

    fn client(licensed: bool) -> (ClipboardClient, std::path::PathBuf) {
        let directory =
            std::env::temp_dir().join(format!("officekit-client-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&directory).unwrap();
        let store = ClipboardStore::open(&directory.join("clipboard.db")).unwrap();
        let client = ClipboardClient {
            licensed,
            store: Some(std::sync::Arc::new(store)),
        };
        (client, directory)
    }

    #[test]
    fn an_unreadable_store_stops_capture_until_one_later_read_succeeds() {
        let source = include_str!("global_clipboard.rs");
        let branch = source
            .split("SettingsRead::Unavailable => {")
            .nth(1)
            .unwrap();
        let branch = branch.split("return;").next().unwrap();
        for stop in [
            "CAPTURE_PAUSED.store(true",
            "native::capture_stop()",
            "native::keywords_configure(b\"[]\", false)",
            "queue_once(&SETTINGS_RETRY_QUEUED",
        ] {
            assert!(branch.contains(stop), "{stop}");
        }
    }

    #[test]
    fn failed_reads_share_one_pending_retry() {
        static QUEUED: AtomicBool = AtomicBool::new(false);
        static RUNS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let retry = || {
            queue_once(&QUEUED, Duration::from_millis(50), || {
                RUNS.fetch_add(1, Ordering::SeqCst);
            })
        };
        assert!(retry());
        assert!(!retry() && !retry());
        while RUNS.load(Ordering::SeqCst) == 0 {
            std::thread::sleep(Duration::from_millis(5));
        }
        assert!(retry(), "a finished retry makes room for the next");
    }

    #[test]
    fn capture_settings_come_from_the_app_and_follow_the_licence() {
        let (mut client, directory) = client(false);
        assert_eq!(read_settings(&client), SettingsRead::Locked);
        assert_eq!(
            client
                .request(
                    "POST",
                    "/api/clipboard/clips",
                    Some(&json!({"text_content": "x"}))
                )
                .unwrap()
                .0,
            403,
            "nothing is stored without a licence"
        );
        client.licensed = true;
        let SettingsRead::Ready(settings) = read_settings(&client) else {
            panic!("a licensed app reads its settings with no other process running");
        };
        assert_eq!(settings["capture_enabled"], true);
        client.store = None;
        assert_eq!(
            read_settings(&client),
            SettingsRead::Unavailable,
            "a store that cannot be opened is told apart from a locked app"
        );
        std::fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn only_clipboard_requests_go_to_the_clipboard_store() {
        let source = include_str!("global_clipboard.rs");
        let worker = source.split("mod tests {").next().unwrap();
        let calls = regex::Regex::new(
            r#"(\w+)(?:\(\))?\s*\.(?:ok|request)\(\s*"[A-Z]+",\s*(?:&format!\(\s*)?"(/api/[^"]*)""#,
        )
        .unwrap();
        let mut seen = 0;
        for call in calls.captures_iter(worker) {
            let to_store = !call[1].contains("sidecar");
            assert_eq!(
                to_store,
                call[2].starts_with("/api/clipboard/"),
                "{}",
                &call[0]
            );
            seen += 1;
        }
        assert!(seen > 10, "only {seen} calls were checked");
    }

    #[test]
    fn a_licence_change_tells_the_clipboard_worker() {
        let source = include_str!("lib.rs");
        let hook = source.split(".on_change(move |state| {").nth(1).unwrap();
        let hook = hook.split("\n        });").next().unwrap();
        assert!(hook.contains("global_clipboard::request_refresh();"));
    }

    #[test]
    fn request_sends_auth_and_body_and_parses_json() {
        let (address, handle) = serve_once(
            b"HTTP/1.0 200 OK\r\nContent-Type: application/json\r\n\r\n{\"ok\":true}".to_vec(),
        );
        let (status, value) = sidecar(address)
            .request(
                "POST",
                "/api/clipboard/clips",
                Some(&json!({"text_content": "hi"})),
            )
            .unwrap();
        assert_eq!((status, value["ok"].as_bool()), (200, Some(true)));
        let request = handle.join().unwrap();
        assert!(request.starts_with("POST /api/clipboard/clips HTTP/1.0"));
        assert!(request.contains("Authorization: Bearer abc-123"));
        assert!(request.ends_with("{\"text_content\":\"hi\"}"));
    }

    #[test]
    fn request_reports_status_and_tolerates_empty_bodies() {
        let (address, _) = serve_once(b"HTTP/1.0 404 Not Found\r\n\r\n".to_vec());
        assert_eq!(
            sidecar(address).request("GET", "/api/x", None).unwrap(),
            (404, Value::Null)
        );
        let (address, _) = serve_once(b"HTTP/1.0 404 Not Found\r\n\r\n{}".to_vec());
        assert!(sidecar(address).ok("GET", "/api/x", None).is_err());
        let (address, _) = serve_once(b"HTTP/1.0 200 OK\r\n\r\n{\"a\":1}".to_vec());
        assert_eq!(sidecar(address).ok("GET", "/api/x", None).unwrap()["a"], 1);
    }

    #[test]
    fn a_locked_app_reports_license_required_not_a_generic_rejection() {
        let (address, _) = serve_once(
            b"HTTP/1.0 403 Forbidden\r\n\r\n{\"error\":{\"code\":\"license_required\"}}".to_vec(),
        );
        assert_eq!(
            sidecar(address).ok("GET", "/api/x", None).unwrap_err(),
            "license_required"
        );
        let (address, _) =
            serve_once(b"HTTP/1.0 403 Forbidden\r\n\r\n{\"error\":{\"code\":\"other\"}}".to_vec());
        assert_eq!(
            sidecar(address).ok("GET", "/api/x", None).unwrap_err(),
            "The local store rejected the request"
        );
    }

    #[test]
    fn request_rejects_unsafe_targets_tokens_and_malformed_answers() {
        let loopback: SocketAddr = "127.0.0.1:1".parse().unwrap();
        let remote: SocketAddr = "8.8.8.8:80".parse().unwrap();
        assert!(Sidecar {
            address: remote,
            token: "a".into()
        }
        .request("GET", "/api/x", None)
        .is_err());
        assert!(Sidecar {
            address: loopback,
            token: "bad token".into()
        }
        .request("GET", "/api/x", None)
        .is_err());
        assert!(sidecar(loopback).request("GET", "/other", None).is_err());
        assert!(sidecar(loopback).request("GET", "/api/x y", None).is_err());
        assert!(sidecar(loopback)
            .request("GET", "/api/x\r\nHost: evil", None)
            .is_err());
        assert!(
            sidecar(loopback).request("GET", "/api/x", None).is_err(),
            "nothing listens on port 1"
        );
        let (address, _) = serve_once(b"not http".to_vec());
        assert!(sidecar(address).request("GET", "/api/x", None).is_err());
        let (address, _) = serve_once(b"HTTP/1.0 xyz\r\n\r\n".to_vec());
        assert!(sidecar(address).request("GET", "/api/x", None).is_err());
        let (address, _) = serve_once(b"HTTP/1.0 200 OK\r\n\r\n<html>".to_vec());
        assert!(sidecar(address).request("GET", "/api/x", None).is_err());
    }

    #[test]
    fn ids_are_limited_to_safe_path_characters() {
        assert!(valid_id("3f2a-9b"));
        assert!(valid_id("default"));
        assert!(!valid_id(""));
        assert!(!valid_id("a/b"));
        assert!(!valid_id("a b"));
        assert!(!valid_id(&"x".repeat(129)));
    }

    #[test]
    fn age_labels_step_from_now_to_days() {
        assert_eq!(age_label(100.0, 100.0), "now");
        assert_eq!(age_label(100.0, 200.0), "now");
        assert_eq!(age_label(160.0, 100.0), "1m");
        assert_eq!(age_label(100.0 + 3599.0, 100.0), "59m");
        assert_eq!(age_label(100.0 + 7200.0, 100.0), "2h");
        assert_eq!(age_label(100.0 + 3.0 * 86400.0, 100.0), "3d");
    }

    #[test]
    fn titles_collapse_whitespace_clip_long_text_and_label_images() {
        assert_eq!(
            clip_title("  Invoice\n\n2041   due ", "text"),
            "Invoice 2041 due"
        );
        assert_eq!(clip_title("anything", "image"), "Image");
        let long = "word ".repeat(60);
        let title = clip_title(&long, "text");
        assert_eq!(title.chars().count(), MAX_TITLE_CHARS + 1);
        assert!(title.ends_with('…'));
        assert_eq!(
            (
                clip_kind("code"),
                clip_kind("json"),
                clip_kind("link"),
                clip_kind("image")
            ),
            ("text", "text", "link", "image")
        );
    }

    fn dictation(id: &str, text: &str, created_at: f64) -> PanelDictation {
        PanelDictation {
            id: id.into(),
            text: text.into(),
            created_at,
        }
    }

    #[test]
    fn dictations_are_sanitized_sorted_newest_first_and_bounded() {
        let mut items = vec![
            dictation("old", "older", 10.0),
            dictation("bad id", "skipped", 99.0),
            dictation("blank", "   ", 98.0),
            dictation("new", "newer", 20.0),
        ];
        items.push(dictation(
            "long",
            &"x".repeat(MAX_DICTATION_PANEL_CHARS + 5),
            5.0,
        ));
        let kept = sanitize_dictations(items);
        let ids: Vec<&str> = kept.iter().map(|item| item.id.as_str()).collect();
        assert_eq!(ids, ["new", "old", "long"]);
        assert_eq!(kept[2].text.chars().count(), MAX_DICTATION_PANEL_CHARS);
        let many: Vec<PanelDictation> = (0..80)
            .map(|index| dictation(&format!("d{index}"), "text", f64::from(index)))
            .collect();
        let kept = sanitize_dictations(many);
        assert_eq!(kept.len(), MAX_PANEL_DICTATIONS);
        assert_eq!(kept[0].id, "d79");
    }

    #[test]
    fn dictation_tab_adds_a_read_only_chip_and_paste_only_rows() {
        let (mut panel, mut entries) = clips_panel(&json!({"clips": []}), 1000.0);
        add_dictations(
            &mut panel,
            &mut entries,
            &[dictation("t1", "Please   send the\nproposal", 940.0)],
            1000.0,
        );
        let chips = panel["chips"].as_array().unwrap();
        assert_eq!(chips.last().unwrap()["id"], "dictation");
        assert_eq!(chips.last().unwrap()["label"], "Dictation");
        assert_eq!(panel["readOnlyChips"], json!(["dictation"]));
        let row = &panel["items"][0];
        assert_eq!(row["id"], "dictation-t1");
        assert_eq!(row["kind"], "dictation");
        assert_eq!(row["title"], "Please send the proposal");
        assert_eq!(row["badge"], "1m");
        assert_eq!(row["pinned"], false);
        assert_eq!(
            entries["dictation-t1"],
            PanelEntry::Dictation {
                text: "Please   send the\nproposal".into()
            }
        );
    }

    #[test]
    fn clipboard_panel_lists_clips_with_kind_age_pin_and_image_flags() {
        let history = json!({"clips": [
            {"id": "a1", "content_type": "link", "text_content": "https://example.com", "source_app": "Safari", "created_at": 90.0, "pinned": 1},
            {"id": "b2", "content_type": "image", "text_content": "", "has_image": 1, "created_at": 0.0, "pinned": 0},
            {"id": "c3", "content_type": "text", "text_content": "hello", "image_data": "", "created_at": 100.0},
            {"id": "bad/id", "content_type": "text", "text_content": "skipped"},
            {"content_type": "text", "text_content": "no id"},
        ]});
        let (panel, entries) = clips_panel(&history, 100.0);
        let items = panel["items"].as_array().unwrap();
        assert_eq!(items.len(), 3);
        assert_eq!(items[0]["kind"], "link");
        assert_eq!(items[0]["subtitle"], "Safari");
        assert_eq!(items[0]["badge"], "now");
        assert_eq!(items[0]["pinned"], true);
        assert_eq!(items[1]["title"], "Image");
        assert_eq!(items[2]["pinned"], false);
        assert_eq!(entries["b2"], PanelEntry::Clip { has_image: true });
        assert_eq!(entries["c3"], PanelEntry::Clip { has_image: false });
        assert_eq!(panel["chips"].as_array().unwrap().len(), 5);
        let (empty, none) = clips_panel(&Value::Null, 0.0);
        assert!(empty["items"].as_array().unwrap().is_empty() && none.is_empty());
        let with_data = json!({"clips": [{"id": "d4", "content_type": "text", "text_content": "x", "image_data": "AAAA"}]});
        assert_eq!(
            clips_panel(&with_data, 0.0).1["d4"],
            PanelEntry::Clip { has_image: true }
        );
    }

    #[test]
    fn image_rows_are_marked_for_a_lazy_preview_and_text_rows_are_not() {
        let history = json!({"clips": [
            {"id": "img1", "content_type": "image", "text_content": "", "has_image": 1, "source_app": "OfficeKit", "created_at": 40.0},
            {"id": "txt1", "content_type": "text", "text_content": "hello", "created_at": 40.0},
            {"id": "lnk1", "content_type": "link", "text_content": "https://example.com", "created_at": 40.0},
        ]});
        let (panel, _) = clips_panel(&history, 100.0);
        let items = panel["items"].as_array().unwrap();
        assert_eq!(items[0]["preview"], true);
        assert_eq!(items[0]["subtitle"], "OfficeKit");
        assert_eq!(items[0]["badge"], "1m");
        assert_eq!(items[1]["preview"], false);
        assert_eq!(items[2]["preview"], false);
        // The history list never carries image bytes; the panel fetches each one by id.
        assert!(items.iter().all(|item| item.get("image_data").is_none()));
    }

    #[test]
    fn clip_image_png_accepts_only_bounded_png_answers() {
        let encode = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
        let png = [b"\x89PNG\r\n\x1a\n".as_slice(), &[0u8; 16]].concat();
        let answer = json!({"clip": {"image_data": encode(&png)}});
        assert_eq!(clip_image_png(&answer), Some(png.clone()));
        // Not a PNG, not base64, empty, missing, or over the bound: nothing is sent to the panel.
        assert_eq!(
            clip_image_png(&json!({"clip": {"image_data": encode(b"GIF89a....")}})),
            None
        );
        assert_eq!(
            clip_image_png(&json!({"clip": {"image_data": "%%%not base64"}})),
            None
        );
        assert_eq!(clip_image_png(&json!({"clip": {"image_data": ""}})), None);
        assert_eq!(clip_image_png(&json!({"clip": {}})), None);
        assert_eq!(clip_image_png(&Value::Null), None);
        let mut oversized = png.clone();
        oversized.resize(MAX_PANEL_IMAGE_BYTES + 1, 0);
        assert_eq!(
            clip_image_png(&json!({"clip": {"image_data": encode(&oversized)}})),
            None
        );
        let mut largest = png;
        largest.resize(MAX_PANEL_IMAGE_BYTES, 0);
        assert_eq!(
            clip_image_png(&json!({"clip": {"image_data": encode(&largest)}}))
                .map(|bytes| bytes.len()),
            Some(MAX_PANEL_IMAGE_BYTES)
        );
    }

    #[test]
    fn the_image_action_is_distinct_from_paste_pin_and_delete() {
        assert!(![0, 1, 2, 3].contains(&PANEL_ACTION_IMAGE));
    }

    #[test]
    fn snippet_panel_uses_folders_as_chips_and_keeps_templates_for_pasting() {
        let snippets = json!({"snippets": [
            {"id": "s1", "title": "Signature", "content": "Best,\nA", "trigger_key": ";sig", "folder_id": "default", "folder_name": "General"},
            {"id": "s2", "title": "Bug", "content": "Steps", "folder_id": "dev"},
            {"id": "bad id", "title": "skipped"},
        ]});
        let folders = json!({"folders": [
            {"id": "default", "name": "General"}, {"id": "dev", "name": "Dev"},
            {"id": "all", "name": "Sneaky"}, {"id": "pinned", "name": "Sneaky"}, {"id": "bad id", "name": "x"}, {"name": "no id"},
        ]});
        let (panel, entries) = snippets_panel(&snippets, &folders);
        let chips: Vec<&str> = panel["chips"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c["id"].as_str().unwrap())
            .collect();
        assert_eq!(chips, vec!["all", "default", "dev"]);
        let items = panel["items"].as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert_eq!(
            (
                items[0]["subtitle"].as_str(),
                items[0]["badge"].as_str(),
                items[0]["kind"].as_str()
            ),
            (Some(";sig"), Some("General"), Some("default"))
        );
        assert_eq!(items[1]["subtitle"], "");
        assert_eq!(
            entries["s1"],
            PanelEntry::Snippet {
                content: "Best,\nA".into()
            }
        );
        let many: Vec<Value> = (0..20)
            .map(|n| json!({"id": format!("f{n}"), "name": format!("F{n}")}))
            .collect();
        let (capped, _) = snippets_panel(&Value::Null, &json!({"folders": many}));
        assert_eq!(capped["chips"].as_array().unwrap().len(), 12);
    }

    #[test]
    fn template_scanner_finds_only_typed_input_placeholders() {
        assert!(template_prompt_variables("Hello world").is_empty());
        assert!(template_prompt_variables(
            "{{date}} {{time:%H}} {{Clipboard}} {{uuid}} {{DATE:x}}"
        )
        .is_empty());
        assert_eq!(
            template_prompt_variables("Hi {{name}}, {{company}} {{name}}"),
            vec!["name", "company"]
        );
        assert!(template_prompt_variables("{{}} {{bad name}} {{unterminated").is_empty());
        assert_eq!(template_prompt_variables("{{ {{name}}"), vec!["name"]);
        assert!(template_uses_clipboard("Paste {{Clipboard}} here"));
        assert!(!template_uses_clipboard("Nothing"));
    }

    #[test]
    fn expansion_table_skips_blank_long_empty_and_prompting_snippets() {
        let snippets = json!({"snippets": [
            {"trigger_key": ";sig", "content": "Best"},
            {"trigger_key": ";date", "content": "{{date}}"},
            {"trigger_key": ";ask", "content": "Hi {{name}}"},
            {"trigger_key": "  ", "content": "x"},
            {"trigger_key": null, "content": "x"},
            {"trigger_key": ";empty", "content": ""},
            {"trigger_key": "x".repeat(33), "content": "x"},
        ]});
        let table = expansion_table(&snippets);
        let mut keys: Vec<&String> = table.keys().collect();
        keys.sort();
        assert_eq!(keys, vec![";date", ";sig"]);
        assert!(expansion_table(&Value::Null).is_empty());
    }

    fn app(name: &str, path: &str) -> InstalledApp {
        InstalledApp {
            name: name.into(),
            path: path.into(),
        }
    }

    fn sample_tools() -> Value {
        json!({"tools": [
            {"id": "pdf_merge", "name": "Merge PDFs", "category": "PDF & Documents", "desc": "Combine PDFs", "keywords": ["join pdf", "combine pdf"]},
            {"id": "bad id", "name": "Skipped", "category": "x", "desc": ""},
            {"id": "nameless", "name": "", "category": "x", "desc": ""},
        ]})
    }

    fn sample_snippets() -> Value {
        json!({"snippets": [
            {"id": "pdf_merge", "title": "Sig", "trigger_key": ";sig", "content": "Best", "folder_name": "Mail", "folder_id": "mail"},
        ]})
    }

    #[test]
    fn only_the_known_trash_commands_have_a_script() {
        for (name, _, _, _) in LAUNCHER_COMMANDS {
            assert!(command_script(name).is_some_and(|script| script.contains("Finder")));
        }
        assert_eq!(command_script("empty-trash; rm -rf ~"), None);
        assert_eq!(command_script(""), None);
    }

    #[test]
    fn a_launcher_drop_lists_the_tools_that_fit_and_only_those_can_be_opened() {
        use crate::file_intake_catalogue::{catalogue, drop_choices, DroppedFile};
        let files = vec![
            DroppedFile {
                name: "invoice.pdf".into(),
                size_bytes: 1_700_000,
            },
            DroppedFile {
                name: "scan.pdf".into(),
                size_bytes: 1_700_000,
            },
        ];
        let choices = drop_choices(&files, catalogue());
        let (panel, entries) = drop_panel(&files, &choices);
        assert_eq!(panel["style"], "launcher");
        assert_eq!(panel["title"], "Tools for these files");
        assert_eq!(panel["placeholder"], "Filter tools");
        assert_eq!(
            panel["drop"],
            json!({"names": "invoice.pdf, scan.pdf", "meta": "PDF · 2 files · 3.4 MB"})
        );
        assert_eq!(panel["chips"], json!([]));
        assert_eq!(
            panel["quickResults"]["calculator"], false,
            "no sums in a list of tools"
        );
        let items = panel["items"].as_array().unwrap();
        assert_eq!(items.len(), choices.len());
        assert_eq!(items[0]["title"], "Merge PDFs");
        assert_eq!(items[0]["kind"], "tool");
        assert_eq!(items[0]["icon"], "tool|fa-file-pdf|PDF & Documents");
        assert_eq!(
            entries.get("drop-0"),
            Some(&PanelEntry::DropTool {
                key: "pdf_merge".into()
            })
        );
        assert!(items[0]["art"].as_str().unwrap().starts_with("<svg "));
        let compress = items
            .iter()
            .find(|item| item["title"] == "Compress a PDF")
            .unwrap();
        assert_eq!(compress["kind"], "tool-unavailable");
        assert_eq!(
            compress["subtitle"],
            "Takes 1 file · drop just one to use it"
        );
        let compress_id = compress["id"].as_str().unwrap();
        assert!(compress_id.starts_with(DROP_ROW_PREFIX) && valid_id(compress_id));
        assert!(
            !entries.contains_key(compress_id),
            "a dimmed row has nothing to open"
        );
        assert!(entries.keys().all(|id| id.starts_with(DROP_ROW_PREFIX)));
    }

    #[test]
    fn finders_answer_reads_as_a_count_and_absolute_paths_or_as_nothing_selected() {
        let (total, paths) =
            parse_finder_selection("2\n/Users/me/invoice.pdf\n/Users/me/scan.pdf\n").unwrap();
        assert_eq!(total, 2);
        assert_eq!(paths[1], std::path::PathBuf::from("/Users/me/scan.pdf"));
        // Finder lists at most 31 of a larger selection; the count still says how many there are.
        let many = std::iter::once("45".to_string())
            .chain((0..31).map(|n| format!("/Users/me/{n}.pdf")))
            .collect::<Vec<_>>()
            .join("\n");
        let (total, paths) = parse_finder_selection(&many).unwrap();
        assert_eq!((total, paths.len()), (45, MAX_DROPPED_PATHS));
        assert_eq!(parse_finder_selection("0"), None, "nothing selected");
        assert_eq!(parse_finder_selection("1\nrelative.pdf"), None);
        assert_eq!(parse_finder_selection("Finder got an error"), None);
        assert_eq!(parse_finder_selection(""), None);
    }

    #[test]
    fn the_finder_row_names_the_files_and_says_when_a_folder_is_selected() {
        let pdf = |name: &str, size_bytes| FinderItem {
            name: name.to_string(),
            size_bytes,
            is_file: true,
        };
        let row = finder_selection_row(
            2,
            &[pdf("invoice.pdf", 1_400_000), pdf("scan.pdf", 2_000_000)],
        );
        assert_eq!(row["id"], FINDER_ROW_ID);
        assert_eq!(row["kind"], "finder");
        assert_eq!(row["title"], "Use 2 files selected in Finder");
        assert_eq!(
            row["subtitle"],
            "invoice.pdf, scan.pdf · PDF · 2 files · 3.4 MB"
        );

        assert_eq!(
            finder_selection_row(1, &[pdf("a.pdf", 10)])["title"],
            "Use 1 file selected in Finder"
        );

        let folder = FinderItem {
            name: "Receipts".to_string(),
            size_bytes: 0,
            is_file: false,
        };
        let row = finder_selection_row(2, &[pdf("a.pdf", 10), folder]);
        assert_eq!(row["title"], "Use 2 items selected in Finder");
        assert_eq!(row["subtitle"], "a.pdf, Receipts · includes a folder");
    }

    #[test]
    fn tool_icons_carry_the_catalog_icon_and_category_or_fall_back_to_the_wrench() {
        assert_eq!(
            tool_icon(Some("fa-file-zipper"), "PDF & Documents"),
            "tool|fa-file-zipper|PDF & Documents"
        );
        assert_eq!(tool_icon(None, "Images"), "tool");
        assert_eq!(tool_icon(Some(""), "Images"), "tool");
        assert_eq!(tool_icon(Some("fa-x|y"), "Images"), "tool");
        assert_eq!(tool_icon(Some("Fa-Key"), "Images"), "tool");
        assert_eq!(tool_icon(Some("fa-key"), "A|B"), "tool");
        assert_eq!(tool_icon(Some(&"a".repeat(49)), "Images"), "tool");
        let tools = json!({"tools": [
            {"id": "pdf_compress", "name": "Compress PDF", "category": "PDF & Documents", "desc": "", "icon": "fa-file-zipper"},
        ]});
        let filters = crate::global_desktop::default_launcher_filters();
        let sources = LauncherSources {
            apps: &[],
            recent: &[],
            filters: &filters,
            desktops: &[],
            options: LauncherOptions::default(),
        };
        let (panel, _) = launcher_panel(&tools, &Value::Null, &sources);
        let tool_row = panel["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["id"] == "tool-pdf_compress")
            .unwrap();
        assert_eq!(tool_row["icon"], "tool|fa-file-zipper|PDF & Documents");
    }

    #[test]
    fn clipboard_history_switch_maps_to_the_saved_pause_setting() {
        assert_eq!(
            history_settings_body(false),
            json!({"capture_pause": "until_resume"})
        );
        assert_eq!(
            history_settings_body(true),
            json!({"capture_enabled": true, "capture_pause": "off"})
        );
        assert!(history_is_on(
            &json!({"capture_enabled": true, "capture_paused": false})
        ));
        assert!(!history_is_on(
            &json!({"capture_enabled": true, "capture_paused": true})
        ));
        assert!(!history_is_on(
            &json!({"capture_enabled": false, "capture_paused": false})
        ));
        assert!(
            history_is_on(&json!({})),
            "a fresh store captures by default"
        );
    }

    #[test]
    fn launcher_lists_window_layouts_and_quick_controls_with_tools() {
        let filters = crate::global_desktop::default_launcher_filters();
        let sources = LauncherSources {
            apps: &[],
            recent: &[],
            filters: &filters,
            desktops: &[],
            options: LauncherOptions::default(),
        };
        let (panel, entries) = launcher_panel(&Value::Null, &Value::Null, &sources);
        let items = panel["items"].as_array().unwrap();
        let windows: Vec<&Value> = items
            .iter()
            .filter(|item| {
                item["id"]
                    .as_str()
                    .unwrap_or("")
                    .starts_with("command-window-")
            })
            .collect();
        assert_eq!(windows.len(), LAUNCHER_WINDOW_COMMANDS.len());
        assert_eq!(windows[0]["title"], "Left half");
        assert_eq!(windows[0]["kind"], "command");
        assert_eq!(
            entries["command-window-left-half"],
            PanelEntry::Native {
                action: "window.left-half".into()
            }
        );
        for (layout, ..) in LAUNCHER_WINDOW_COMMANDS {
            assert!(
                crate::window_manager::layout_of(&crate::window_manager::action_name(layout))
                    .is_some(),
                "{layout} must be a real layout"
            );
        }
        let controls = items
            .iter()
            .find(|item| item["id"] == "native-quick-controls")
            .expect("Quick controls is listed");
        let meeting = items
            .iter()
            .find(|item| item["id"] == "native-meeting-recording")
            .expect("Meeting recording is listed");
        assert_eq!(meeting["title"], "Start or stop meeting recording");
        assert_eq!(
            entries["native-meeting-recording"],
            PanelEntry::Native {
                action: MEETING_RECORDING_ACTION.into()
            }
        );
        assert_eq!(controls["title"], "OfficeKit Quick controls");
        assert_eq!(controls["kind"], "tool");
        assert_eq!(
            entries["native-quick-controls"],
            PanelEntry::Native {
                action: "quick-controls".into()
            }
        );
    }

    #[test]
    fn launcher_hides_window_layouts_and_quick_controls_when_tools_are_hidden() {
        let filters = crate::global_desktop::default_launcher_filters();
        let mut options = LauncherOptions::default();
        options.tools = false;
        let sources = LauncherSources {
            apps: &[],
            recent: &[],
            filters: &filters,
            desktops: &[],
            options,
        };
        let (panel, entries) = launcher_panel(&Value::Null, &Value::Null, &sources);
        let ids: Vec<&str> = panel["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|item| item["id"].as_str())
            .collect();
        assert!(!ids.iter().any(|id| id.starts_with("command-window-")
            || *id == "native-quick-controls"
            || *id == "native-meeting-recording"));
        assert!(!entries
            .values()
            .any(|entry| matches!(entry, PanelEntry::Native { .. })));
    }

    #[test]
    fn launcher_lists_tools_apps_then_snippets_with_distinct_lookup_keys() {
        let filters = crate::global_desktop::default_launcher_filters();
        let apps = [app("Safari", "/Applications/Safari.app")];
        let sources = LauncherSources {
            apps: &apps,
            recent: &[],
            filters: &filters,
            desktops: &[],
            options: LauncherOptions::default(),
        };
        let (panel, entries) = launcher_panel(&sample_tools(), &sample_snippets(), &sources);
        let items = panel["items"].as_array().unwrap();
        assert_eq!(
            items.len(),
            5 + launcher_settings().len() + LAUNCHER_WINDOW_COMMANDS.len() + LAUNCHER_NATIVE_EXTRAS
        );
        // Mac apps and Finder commands come first, then OfficeKit tools, then snippets.
        assert_eq!(items[0]["id"], "app-safari");
        assert_eq!(items[0]["kind"], "app");
        assert_eq!(items[0]["subtitle"], "/Applications/Safari.app");
        assert_eq!(items[0]["icon"], "app:/Applications/Safari.app");
        assert_eq!(items[1]["id"], "command-open-trash");
        assert_eq!(items[1]["kind"], "command");
        assert_eq!(items[2]["title"], "Empty Trash");
        assert_eq!(items[3]["id"], "tool-pdf_merge");
        assert_eq!(items[3]["kind"], "tool");
        assert_eq!(items[3]["title"], "Merge PDFs");
        assert_eq!(items[3]["short"], "Merge", "a tile sits over its group");
        assert_eq!(
            items[3]["subtitle"], "PDF",
            "the window's group, not the catalogue's"
        );
        assert!(items[3]["art"].as_str().unwrap().starts_with("<svg "));
        let words = items[3]["badge"].as_str().unwrap();
        assert!(
            words.starts_with("Combine PDFs join pdf combine pdf"),
            "description and aliases stay searchable"
        );
        assert!(words.contains("PDF & Documents") && words.contains("together"));
        assert_eq!(items[4]["detail"], "Best", "a snippet row shows its text");
        assert_eq!(items[3]["icon"], "tool");
        assert_eq!(
            entries["command-empty-trash"],
            PanelEntry::Command {
                name: "empty-trash".into()
            }
        );
        assert_eq!(items[4]["kind"], "snippet");
        assert_eq!(items[4]["subtitle"], ";sig · Mail");
        assert_eq!(items[4]["badge"], "");
        assert_eq!(
            entries["tool-pdf_merge"],
            PanelEntry::Tool {
                id: "pdf_merge".into()
            }
        );
        assert_eq!(
            entries["app-safari"],
            PanelEntry::App {
                path: "/Applications/Safari.app".into()
            }
        );
        assert!(matches!(entries["pdf_merge"], PanelEntry::Snippet { .. }));
        assert_eq!(panel["style"], "launcher");
        assert_eq!(
            panel["title"], "Launcher",
            "the header must not repeat OfficeKit"
        );
        let (empty, none) = launcher_panel(
            &Value::Null,
            &Value::Null,
            &LauncherSources {
                apps: &[],
                recent: &[],
                filters: &filters,
                desktops: &[],
                options: LauncherOptions::default(),
            },
        );
        // With no tools, apps or snippets, only OfficeKit's own rows remain: the two Finder commands,
        // the settings, the window layouts and Quick controls.
        let ids: Vec<&str> = empty["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids[..2], ["command-open-trash", "command-empty-trash"]);
        assert_eq!(
            ids.len(),
            2 + launcher_settings().len() + LAUNCHER_WINDOW_COMMANDS.len() + LAUNCHER_NATIVE_EXTRAS
        );
        assert_eq!(ids.last(), Some(&"native-quick-controls"));
        assert_eq!(none.len(), ids.len());
    }

    #[test]
    fn launcher_chips_carry_the_users_filter_keys() {
        let mut filters = crate::global_desktop::default_launcher_filters();
        filters.insert(
            "tool".into(),
            ShortcutSetting {
                key_code: 17,
                modifier_mask: 0b0011,
            },
        );
        filters.remove("snippet");
        let sources = LauncherSources {
            apps: &[],
            recent: &[],
            filters: &filters,
            desktops: &[],
            options: LauncherOptions::default(),
        };
        let (panel, _) = launcher_panel(&Value::Null, &Value::Null, &sources);
        let chips = panel["chips"].as_array().unwrap();
        let ids: Vec<&str> = chips
            .iter()
            .map(|chip| chip["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, vec!["all", "app", "tool", "snippet"]);
        assert_eq!(chips[0]["keyCode"], 18);
        assert_eq!(chips[0]["modifierMask"], 1);
        assert_eq!(chips[2]["keyCode"], 17);
        assert_eq!(chips[2]["modifierMask"], 3);
        assert!(
            chips[3].get("keyCode").is_none(),
            "an unbound filter has no key"
        );
    }

    #[test]
    fn launcher_puts_recent_rows_first_newest_first() {
        let filters = crate::global_desktop::default_launcher_filters();
        let apps = [
            app("Mail", "/Applications/Mail.app"),
            app("Safari", "/Applications/Safari.app"),
        ];
        let recent = vec!["app-safari".to_string(), "tool-pdf_merge".to_string()];
        let sources = LauncherSources {
            apps: &apps,
            recent: &recent,
            filters: &filters,
            desktops: &[],
            options: LauncherOptions::default(),
        };
        let (panel, _) = launcher_panel(&sample_tools(), &sample_snippets(), &sources);
        let ids: Vec<&str> = panel["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["id"].as_str().unwrap())
            .collect();
        // The window layouts and Quick controls follow these rows.
        assert_eq!(
            ids[..6],
            [
                "app-safari",
                "tool-pdf_merge",
                "app-mail",
                "command-open-trash",
                "command-empty-trash",
                "pdf_merge"
            ]
        );
        let recent: Vec<bool> = panel["items"].as_array().unwrap()[..3]
            .iter()
            .map(|item| item["recent"] == true)
            .collect();
        assert_eq!(recent, [true, true, false]);
        // A Mac with nothing opened yet starts on the common tasks.
        assert_eq!(
            panel["start"],
            json!(["tool-pdf_merge"]),
            "only listed tools"
        );
    }

    #[test]
    fn the_launcher_shows_one_row_for_two_names_of_the_same_page() {
        let filters = crate::global_desktop::default_launcher_filters();
        let tools = json!({"tools": [
            {"id": "system_info", "name": "System Information", "category": "System", "desc": "Model and chip", "keywords": ["computer specs"]},
            {"id": "system_resources", "name": "CPU & Memory Overview", "category": "System", "desc": "Live CPU"},
            {"id": "pdf_even_pages", "name": "Even Pages", "category": "PDF & Documents", "desc": ""},
            {"id": "brand_new", "name": "Brand New", "category": "System", "desc": "Not drawn yet", "icon": "fa-key"},
        ]});
        let sources = LauncherSources {
            apps: &[],
            recent: &[],
            filters: &filters,
            desktops: &[],
            options: LauncherOptions::default(),
        };
        let (panel, entries) = launcher_panel(&tools, &Value::Null, &sources);
        let items = panel["items"].as_array().unwrap();
        let find = |id: &str| items.iter().find(|item| item["id"] == id);
        assert!(find("tool-system_info").is_none());
        let mac = find("tool-system_resources").unwrap();
        assert_eq!(mac["title"], "About this Mac");
        assert!(mac["badge"].as_str().unwrap().contains("computer specs"));
        assert!(entries.contains_key("tool-system_resources"));
        // A name that opens part of a page says so, so the full list can leave it out.
        assert_eq!(find("tool-pdf_even_pages").unwrap()["part"], true);
        assert_eq!(
            find("tool-pdf_even_pages").unwrap()["title"],
            "Keep even pages"
        );
        // A tool the drawings do not know yet still has its catalogue name, category and symbol.
        let new = find("tool-brand_new").unwrap();
        assert_eq!(new["title"], "Brand New");
        assert_eq!(new["subtitle"], "System");
        assert_eq!(new["icon"], "tool|fa-key|System");
        assert_eq!(new["art"], "");
    }

    #[test]
    fn web_recent_tools_are_validated_bounded_and_listed_after_native_launches() {
        assert!(is_tool_id("pdf_merge"));
        assert!(is_tool_id("a.b-c_9"));
        for bad in ["", "-x", "Upper", "has space", "a/b", &"a".repeat(121)] {
            assert!(!is_tool_id(bad), "{bad}");
        }
        let many: Vec<String> = (0..40).map(|n| format!("tool{n}")).collect();
        set_web_recent_tools(&many);
        assert_eq!(combined_recent(&[]).len(), MAX_RECENT_LAUNCHES);
        set_web_recent_tools(&[
            "pdf_merge".to_string(),
            "bad id".to_string(),
            "image_resize".to_string(),
        ]);
        let native = vec!["app-safari".to_string(), "tool-image_resize".to_string()];
        assert_eq!(
            combined_recent(&native),
            vec!["app-safari", "tool-image_resize", "tool-pdf_merge"]
        );
        set_web_recent_tools(&[]);
    }

    #[test]
    fn launcher_app_keys_stay_unique_and_valid() {
        let filters = crate::global_desktop::default_launcher_filters();
        let apps = [
            app("Notes", "/Applications/Notes.app"),
            app("notes!", "/Applications/Utilities/notes!.app"),
            app("Ünïcode App", "/Applications/Ünïcode App.app"),
        ];
        let sources = LauncherSources {
            apps: &apps,
            recent: &[],
            filters: &filters,
            desktops: &[],
            options: LauncherOptions::default(),
        };
        let (panel, entries) = launcher_panel(&Value::Null, &Value::Null, &sources);
        let ids: Vec<&str> = panel["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| item["id"].as_str().unwrap())
            .collect();
        // Three apps, the two built-in Finder commands, the settings, the window layouts and Quick controls.
        let native =
            launcher_settings().len() + LAUNCHER_WINDOW_COMMANDS.len() + LAUNCHER_NATIVE_EXTRAS;
        assert_eq!(ids.len(), 5 + native);
        assert_eq!(entries.len(), 5 + native);
        assert!(ids.iter().all(|id| valid_id(id)), "{ids:?}");
    }

    #[test]
    fn the_bundled_settings_list_parses_with_valid_ids_and_category_labels() {
        let settings = launcher_settings();
        assert!(settings.len() > 40, "the shared list holds every setting");
        let trim = settings
            .iter()
            .find(|setting| setting.id == "clipboard.trim")
            .expect("Trim copied text is listed");
        assert_eq!(trim.label, "Trim copied text");
        assert_eq!(trim.category, "Setting · Clipboard & snippets");
        assert!(trim.words.contains("whitespace"), "{}", trim.words);
        assert!(settings.iter().all(|setting| valid_setting_id(&setting.id)));
        let mut ids: Vec<&str> = settings.iter().map(|setting| setting.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), settings.len(), "setting ids are unique");
    }

    #[test]
    fn a_broken_settings_list_gives_no_rows_and_bad_rows_are_skipped() {
        assert!(parse_settings_index("").is_empty());
        assert!(parse_settings_index("window.X = {not json};").is_empty());
        let source = r#"window.OFFICEKIT_SETTINGS_INDEX = {"categories": {"general": "General"}, "settings": [
            {"id": "general.ok", "category": "general", "label": "Fine", "help": "h", "keywords": ["k"]},
            {"id": "Bad Id", "category": "general", "label": "Skipped"},
            {"id": "general.nolabel", "category": "general", "label": ""},
            {"id": "other.unknown", "category": "nope", "label": "Unknown category"}
        ]};"#;
        let parsed = parse_settings_index(source);
        assert_eq!(
            parsed
                .iter()
                .map(|setting| setting.id.as_str())
                .collect::<Vec<_>>(),
            ["general.ok", "other.unknown"]
        );
        assert_eq!(parsed[0].category, "Setting · General");
        assert_eq!(parsed[0].words, "h k setting settings");
        assert_eq!(parsed[1].category, "Setting · Settings");
        assert!(!valid_setting_id("../etc"));
        assert!(!valid_setting_id(&"a".repeat(81)));
    }

    #[test]
    fn settings_rows_open_their_setting_and_follow_the_tools_switch() {
        let filters = crate::global_desktop::default_launcher_filters();
        let mut sources = LauncherSources {
            apps: &[],
            recent: &[],
            filters: &filters,
            desktops: &[],
            options: LauncherOptions::default(),
        };
        let (panel, entries) = launcher_panel(&Value::Null, &Value::Null, &sources);
        let row = panel["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|item| item["id"] == "setting-clipboard_trim")
            .expect("the trim setting is a launcher row");
        assert_eq!(row["title"], "Trim copied text");
        assert_eq!(row["subtitle"], "Setting · Clipboard & snippets");
        assert_eq!(row["kind"], "tool");
        assert!(row["badge"].as_str().unwrap().contains("spaces"));
        assert_eq!(
            entries["setting-clipboard_trim"],
            PanelEntry::Setting {
                id: "clipboard.trim".into()
            }
        );
        sources.options.tools = false;
        let (panel, entries) = launcher_panel(&Value::Null, &Value::Null, &sources);
        assert!(panel["items"]
            .as_array()
            .unwrap()
            .iter()
            .all(|item| !item["id"].as_str().unwrap().starts_with("setting-")));
        assert!(!entries.contains_key("setting-clipboard_trim"));
    }

    #[test]
    fn launcher_never_exceeds_the_native_item_limit() {
        let filters = crate::global_desktop::default_launcher_filters();
        let apps: Vec<InstalledApp> = (0..400)
            .map(|n| app(&format!("App{n}"), &format!("/Applications/App{n}.app")))
            .collect();
        let tools = json!({"tools": (0..300)
            .map(|n| json!({"id": format!("t{n}"), "name": format!("Tool {n}"), "category": "c", "desc": "d"}))
            .collect::<Vec<_>>()});
        let snippets = json!({"snippets": (0..450)
            .map(|n| json!({"id": format!("s{n}"), "title": format!("Snip {n}"), "trigger_key": format!(";s{n}"), "content": "x"}))
            .collect::<Vec<_>>()});
        let sources = LauncherSources {
            apps: &apps,
            recent: &[],
            filters: &filters,
            desktops: &[],
            options: LauncherOptions::default(),
        };
        let (panel, _) = launcher_panel(&tools, &snippets, &sources);
        assert_eq!(panel["items"].as_array().unwrap().len(), 1000);

        // Go to desktop rows count inside the same limit, and are capped at LAUNCHER_DESKTOP_LIMIT.
        let desktops: Vec<_> = (0..40)
            .map(|n| desktop_row(&format!("Desk {n}"), n + 1, None))
            .collect();
        let sources = LauncherSources {
            apps: &apps,
            recent: &[],
            filters: &filters,
            desktops: &desktops,
            options: LauncherOptions::default(),
        };
        let (panel, _) = launcher_panel(&tools, &snippets, &sources);
        let items = panel["items"].as_array().unwrap();
        assert_eq!(items.len(), 1000);
        assert_eq!(
            items.iter().filter(|item| item["kind"] == "native").count(),
            LAUNCHER_DESKTOP_LIMIT
        );
        assert!(items
            .iter()
            .any(|item| item["id"] == "native-quick-controls"));
    }

    fn desktop_row(
        name: &str,
        index: u32,
        reason: Option<crate::desktops::GoToRefusal>,
    ) -> crate::desktops::LauncherRow {
        crate::desktops::LauncherRow {
            uuid: format!("6b2f4c1e-0a1b-4c2d-8e3f-{index:012}"),
            name: name.into(),
            index,
            fullscreen: index == 0,
            reason,
        }
    }

    #[test]
    fn a_full_screen_app_row_says_so_instead_of_a_desktop_number() {
        assert_eq!(
            desktop_row_subtitle(&desktop_row("Chrome", 0, None)),
            "Full-screen app"
        );
        assert_eq!(
            desktop_row_subtitle(&desktop_row("Design", 3, None)),
            "Desktop 3"
        );
    }

    #[test]
    fn launcher_lists_go_to_rows_with_their_reasons_and_native_actions() {
        let filters = crate::global_desktop::default_launcher_filters();
        let desktops = [
            desktop_row("Mail & calendar", 1, None),
            desktop_row("Design", 3, None),
            desktop_row("Research", 4, Some(GoToRefusal::ShortcutOff)),
            desktop_row("Notes", 5, Some(GoToRefusal::Accessibility)),
            desktop_row("Ideas", 6, Some(GoToRefusal::ShortcutChanged)),
            desktop_row("Archive", 12, Some(GoToRefusal::OutOfRange)),
        ];
        let sources = LauncherSources {
            apps: &[],
            recent: &[],
            filters: &filters,
            desktops: &desktops,
            options: LauncherOptions::default(),
        };
        let (panel, entries) = launcher_panel(&Value::Null, &Value::Null, &sources);
        let items = panel["items"].as_array().unwrap();
        let rows: Vec<&Value> = items
            .iter()
            .filter(|item| item["id"].as_str().unwrap_or("").starts_with("desktop-"))
            .collect();
        assert_eq!(rows.len(), desktops.len());
        let design = rows
            .iter()
            .find(|item| item["title"] == "Go to desktop: Design")
            .expect("Design is listed");
        assert_eq!(design["subtitle"], "Desktop 3");
        assert_eq!(design["kind"], "native");
        assert_eq!(design["icon"], "command-desktop");
        assert_eq!(design["badge"], "desktop go switch space Design");
        let subtitle = |name: &str| {
            rows.iter()
                .find(|item| item["title"] == format!("Go to desktop: {name}"))
                .map(|item| item["subtitle"].as_str().unwrap().to_string())
                .unwrap()
        };
        assert_eq!(
            subtitle("Research"),
            "Shortcut off · Return opens Keyboard settings"
        );
        assert_eq!(
            subtitle("Notes"),
            "App control is off · Return opens System Settings"
        );
        assert_eq!(
            subtitle("Ideas"),
            "Shortcut changed · Return opens Keyboard settings"
        );
        assert_eq!(
            subtitle("Archive"),
            "Desktop 12 · no shortcut past desktop 9"
        );
        for row in &desktops {
            assert_eq!(
                entries[&format!("desktop-{}", row.uuid)],
                PanelEntry::Native {
                    action: format!("desktop:{}", row.uuid)
                }
            );
        }
    }

    #[test]
    fn launcher_lists_no_go_to_rows_when_none_are_given_or_tools_are_hidden() {
        let filters = crate::global_desktop::default_launcher_filters();
        let desktops = [desktop_row("Design", 3, None)];
        let none = LauncherSources {
            apps: &[],
            recent: &[],
            filters: &filters,
            desktops: &[],
            options: LauncherOptions::default(),
        };
        let (panel, entries) = launcher_panel(&Value::Null, &Value::Null, &none);
        assert!(!panel["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|item| item["id"].as_str().unwrap_or("").starts_with("desktop-")));
        assert!(!entries.keys().any(|key| key.starts_with("desktop-")));

        let mut options = LauncherOptions::default();
        options.tools = false;
        let hidden = LauncherSources {
            apps: &[],
            recent: &[],
            filters: &filters,
            desktops: &desktops,
            options,
        };
        let (_, entries) = launcher_panel(&Value::Null, &Value::Null, &hidden);
        assert!(!entries.keys().any(|key| key.starts_with("desktop-")));
    }

    #[test]
    fn remembering_a_launch_moves_it_to_the_front_without_repeats_and_is_bounded() {
        let mut recent = vec!["a".to_string(), "b".to_string()];
        remember_launch(&mut recent, "b");
        assert_eq!(recent, vec!["b", "a"]);
        for n in 0..30 {
            remember_launch(&mut recent, &format!("k{n}"));
        }
        assert_eq!(recent.len(), MAX_RECENT_LAUNCHES);
        assert_eq!(recent[0], "k29");
    }

    #[test]
    fn imported_keywords_must_be_two_characters_without_whitespace() {
        let snippets = json!({"snippets": [
            {"trigger_key": "a", "content": "x"},
            {"trigger_key": ";a b", "content": "x"},
            {"trigger_key": ";a", "content": "x"},
        ]});
        let table = expansion_table(&snippets);
        assert_eq!(table.keys().collect::<Vec<_>>(), vec![";a"]);
    }

    #[test]
    fn only_exact_builtin_names_skip_the_placeholder_prompt() {
        assert_eq!(
            template_prompt_variables("{{dateOfBirth}} {{timezone}} {{date:%Y}} {{time}} {{uuid}}"),
            vec!["dateOfBirth", "timezone"]
        );
    }

    #[test]
    fn the_clipboard_panel_opens_on_the_chip_the_user_chose() {
        assert_eq!(panel_start_chip("text"), "text");
        assert_eq!(panel_start_chip("all"), "all");
        assert_eq!(panel_start_chip("images"), "image");
        assert_eq!(panel_start_chip("links"), "link");
        assert_eq!(panel_start_chip("pinned"), "pinned");
        // Anything unexpected falls back to the default, Text.
        assert_eq!(panel_start_chip("videos"), "text");
        assert_eq!(panel_start_chip(""), "text");
    }

    #[test]
    fn a_timed_pause_has_a_bounded_wait_and_an_ended_pause_has_none() {
        assert_eq!(
            pause_remaining(1_900.0, 1_000.0),
            Some(Duration::from_secs(900))
        );
        assert_eq!(pause_remaining(1_000.0, 1_000.0), None);
        assert_eq!(pause_remaining(999.0, 1_000.0), None);
        // A far-future end time waits at most an hour, so a clock change cannot strand the watcher.
        assert_eq!(
            pause_remaining(1.0e12, 1_000.0),
            Some(Duration::from_secs(3600))
        );
        assert_eq!(pause_remaining(f64::NAN, 1_000.0), None);
        assert_eq!(pause_remaining(f64::INFINITY, 1_000.0), None);
    }

    #[test]
    fn launcher_result_kinds_can_be_switched_off_individually() {
        let filters = crate::global_desktop::default_launcher_filters();
        let apps = [app("Safari", "/Applications/Safari.app")];
        let snippets = sample_snippets();
        let listed = |options: LauncherOptions| {
            let sources = LauncherSources {
                apps: &apps,
                recent: &[],
                filters: &filters,
                desktops: &[],
                options,
            };
            let (panel, _) = launcher_panel(&sample_tools(), &snippets, &sources);
            let kinds: Vec<String> = panel["items"]
                .as_array()
                .unwrap()
                .iter()
                .map(|item| item["kind"].as_str().unwrap().to_string())
                .collect();
            let chips: Vec<String> = panel["chips"]
                .as_array()
                .unwrap()
                .iter()
                .map(|chip| chip["id"].as_str().unwrap().to_string())
                .collect();
            (kinds, chips)
        };
        let (all_kinds, all_chips) = listed(LauncherOptions::default());
        assert!(
            all_kinds.iter().any(|kind| kind == "app")
                && all_kinds.iter().any(|kind| kind == "tool")
        );
        assert_eq!(all_chips, vec!["all", "app", "tool", "snippet"]);

        let no_apps = listed(LauncherOptions {
            apps: false,
            ..LauncherOptions::default()
        });
        // Window layouts are commands that sit with the tools, so only the apps are gone.
        assert!(no_apps.0.iter().all(|kind| kind != "app"));
        assert_eq!(no_apps.1, vec!["all", "tool", "snippet"]);

        let tools_only = listed(LauncherOptions {
            apps: false,
            snippets: false,
            ..LauncherOptions::default()
        });
        assert!(tools_only
            .0
            .iter()
            .all(|kind| kind == "tool" || kind == "command"));
        assert_eq!(tools_only.1, vec!["all", "tool"]);

        let nothing = listed(LauncherOptions {
            apps: false,
            tools: false,
            snippets: false,
            ..LauncherOptions::default()
        });
        assert!(nothing.0.is_empty());
        assert_eq!(nothing.1, vec!["all"]);
    }

    #[test]
    fn the_quick_result_switches_are_passed_to_the_native_panel() {
        let filters = crate::global_desktop::default_launcher_filters();
        let sources = LauncherSources {
            apps: &[],
            recent: &[],
            filters: &filters,
            desktops: &[],
            options: LauncherOptions {
                calculator: false,
                uuid: true,
                password: false,
                ..LauncherOptions::default()
            },
        };
        let (panel, _) = launcher_panel(&sample_tools(), &sample_snippets(), &sources);
        assert_eq!(
            panel["quickResults"],
            json!({"calculator": false, "uuid": true, "password": false, "passwordLength": 20, "passwordSymbols": "!@#$%&*?-_+="})
        );
    }
}
