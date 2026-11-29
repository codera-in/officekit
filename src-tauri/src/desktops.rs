//! Desktops in the macOS menu bar: the saved names and colours of macOS Spaces, the on/off switch
//! and the banner choice (DK-1, DK-3, DK-4, DK-7).
//!
//! Names and colours are stored here, keyed by a space's UUID, and never leave the Mac. Native code
//! (`macos-desktops.swift`) reads the space list and draws the drawer; Rust validates every change it
//! reports back. The switch itself is slice 3. Outside macOS, and in tests, the `native` module is a
//! stub, so `desktops_go_to` reports `unavailable` and the status has no spaces.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};

const SETTINGS_FILE: &str = "desktops.json";
const MAX_SETTINGS_BYTES: u64 = 16 * 1024;
const MAX_NAMED_DESKTOPS: usize = 128;
const MAX_NAME_CHARS: usize = 32;
const SHORTCUT_COUNT: usize = 9;
const DEFAULT_COLOR: &str = "blue";
const COLORS: [&str; 8] = [
    "blue", "teal", "green", "yellow", "orange", "red", "pink", "purple",
];

/// What is saved: the on/off switch, the banner choice and the names, keyed by space UUID.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopsState {
    pub enabled: bool,
    pub banner: bool,
    pub names: BTreeMap<String, Entry>,
}

impl Default for DesktopsState {
    fn default() -> Self {
        Self {
            enabled: false,
            banner: true,
            names: BTreeMap::new(),
        }
    }
}

/// An empty name means "use the default name"; an empty colour means the default colour.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Entry {
    pub name: String,
    pub color: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ShortcutState {
    On,
    Off,
    Changed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SpaceKind {
    User,
    Fullscreen,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Space {
    pub uuid: String,
    /// The 1-based "Desktop N" number on its display.
    pub index: u32,
    /// The number macOS uses for ⌃N and Go to: user desktops counted across displays in order.
    /// Zero for a full-screen space, which has no number.
    pub global_index: u32,
    pub kind: SpaceKind,
    pub current: bool,
    pub app_name: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Display {
    pub id: String,
    pub name: String,
    pub spaces: Vec<Space>,
}

/// What native code reports about the space list and the system settings it depends on.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceSnapshot {
    pub available: bool,
    pub accessibility: bool,
    pub shortcuts: [ShortcutState; SHORTCUT_COUNT],
    pub displays: Vec<Display>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopStatus {
    pub uuid: String,
    pub index: u32,
    pub global_index: u32,
    pub kind: SpaceKind,
    pub current: bool,
    pub name: String,
    pub color: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayStatus {
    pub id: String,
    pub name: String,
    pub spaces: Vec<DesktopStatus>,
}

/// The merged view the drawer and the Quick controls read.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopsStatus {
    pub enabled: bool,
    pub banner: bool,
    pub available: bool,
    pub accessibility: bool,
    pub displays: Vec<DisplayStatus>,
    pub shortcuts: [ShortcutState; SHORTCUT_COUNT],
}

#[derive(Default)]
pub struct DesktopsRuntime {
    state: Mutex<DesktopsState>,
    directory: Mutex<Option<PathBuf>>,
    snapshot: Mutex<Option<SpaceSnapshot>>,
    /// The merged status last emitted and pushed to native code. Nothing is sent when it is unchanged.
    published: Mutex<Option<DesktopsStatus>>,
}

/// True when the merged status differs from the last one published. The comparison behind `publish`.
pub fn status_changed(last: Option<&DesktopsStatus>, next: &DesktopsStatus) -> bool {
    last != Some(next)
}

/// Turns the code `officekit_desktops_go_to` returns into the reason `plan_go_to` uses. 0 is success;
/// a code not listed here is treated as unavailable.
#[cfg_attr(not(all(target_os = "macos", not(test))), allow(dead_code))]
pub fn go_to_reason(code: i32) -> Result<(), &'static str> {
    match code {
        0 => Ok(()),
        2 => Err("accessibility"),
        3 => Err("out_of_range"),
        4 => Err("shortcut_off"),
        5 => Err("shortcut_changed"),
        _ => Err("unavailable"),
    }
}

/// True for the 8-4-4-4-12 hex form, in either case.
pub fn valid_uuid(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => *byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

/// Trims the name and keeps it when it has 1 to 32 characters and no control characters.
pub fn valid_name(value: &str) -> Result<String, String> {
    let trimmed = value.trim();
    let length = trimmed.chars().count();
    if length == 0 || length > MAX_NAME_CHARS || trimmed.chars().any(char::is_control) {
        return Err("Use 1 to 32 characters with no control characters".into());
    }
    Ok(trimmed.to_string())
}

pub fn valid_color(value: &str) -> bool {
    COLORS.contains(&value)
}

fn key(uuid: &str) -> String {
    uuid.to_ascii_lowercase()
}

impl DesktopsState {
    pub fn set_enabled(&mut self, enabled: bool) {
        self.enabled = enabled;
    }

    pub fn set_banner(&mut self, enabled: bool) {
        self.banner = enabled;
    }

    /// The entry for a UUID, created on first use and refused past the cap.
    fn entry(&mut self, uuid: &str) -> Result<&mut Entry, String> {
        let key = key(uuid);
        if !self.names.contains_key(&key) && self.names.len() >= MAX_NAMED_DESKTOPS {
            return Err("Too many desktops are named".into());
        }
        Ok(self.names.entry(key).or_default())
    }

    pub fn rename(&mut self, uuid: &str, name: &str) -> Result<(), String> {
        let name = valid_name(name)?;
        self.entry(uuid)?.name = name;
        Ok(())
    }

    pub fn set_color(&mut self, uuid: &str, color: &str) -> Result<(), String> {
        if !valid_color(color) {
            return Err("Choose one of the 8 colours".into());
        }
        self.entry(uuid)?.color = color.to_string();
        Ok(())
    }

    /// Drops names whose UUID is no longer listed. A failed or empty read keeps every name, so a
    /// glitch in macOS never wipes what the user named. Returns true when a name was dropped.
    pub fn forget_missing(&mut self, snapshot: &SpaceSnapshot) -> bool {
        if !snapshot.available {
            return false;
        }
        let live: Vec<&Space> = snapshot
            .displays
            .iter()
            .flat_map(|display| display.spaces.iter())
            .collect();
        if live.is_empty() {
            return false;
        }
        let before = self.names.len();
        self.names.retain(|uuid, _| {
            live.iter()
                .any(|space| space.uuid.eq_ignore_ascii_case(uuid))
        });
        self.names.len() != before
    }
}

/// The name a space shows when the user has not named it.
fn default_name(space: &Space) -> String {
    match space.kind {
        SpaceKind::User => format!("Desktop {}", space.index),
        SpaceKind::Fullscreen => space
            .app_name
            .clone()
            .unwrap_or_else(|| "Full-screen app".to_string()),
    }
}

fn desktop_status(space: &Space, state: &DesktopsState) -> DesktopStatus {
    let saved = state
        .names
        .iter()
        .find(|(uuid, _)| uuid.eq_ignore_ascii_case(&space.uuid))
        .map(|(_, entry)| entry);
    // Full-screen spaces are never renamed or coloured, so they always show the app name.
    let (name, color) = match (space.kind, saved) {
        (SpaceKind::User, Some(entry)) => (
            if entry.name.is_empty() {
                default_name(space)
            } else {
                entry.name.clone()
            },
            if entry.color.is_empty() {
                DEFAULT_COLOR.to_string()
            } else {
                entry.color.clone()
            },
        ),
        (SpaceKind::User, None) => (default_name(space), DEFAULT_COLOR.to_string()),
        (SpaceKind::Fullscreen, _) => (default_name(space), DEFAULT_COLOR.to_string()),
    };
    DesktopStatus {
        uuid: space.uuid.clone(),
        index: space.index,
        global_index: space.global_index,
        kind: space.kind,
        current: space.current,
        name,
        color,
    }
}

/// Merges the saved state with the latest native snapshot. Without a snapshot nothing is listed.
pub fn merged_status(state: &DesktopsState, snapshot: Option<&SpaceSnapshot>) -> DesktopsStatus {
    let (available, accessibility, shortcuts, displays) = match snapshot {
        Some(snapshot) if snapshot.available => (
            true,
            snapshot.accessibility,
            snapshot.shortcuts,
            snapshot
                .displays
                .iter()
                .map(|display| DisplayStatus {
                    id: display.id.clone(),
                    name: display.name.clone(),
                    spaces: display
                        .spaces
                        .iter()
                        .map(|space| desktop_status(space, state))
                        .collect(),
                })
                .collect(),
        ),
        Some(snapshot) => (
            false,
            snapshot.accessibility,
            snapshot.shortcuts,
            Vec::new(),
        ),
        None => (
            false,
            false,
            [ShortcutState::Off; SHORTCUT_COUNT],
            Vec::new(),
        ),
    };
    DesktopsStatus {
        enabled: state.enabled,
        banner: state.banner,
        available,
        accessibility,
        displays,
        shortcuts,
    }
}

/// Finds a space that a rename or colour change may touch: a user desktop in the current snapshot.
fn user_space<'a>(snapshot: Option<&'a SpaceSnapshot>, uuid: &str) -> Result<&'a Space, String> {
    let space = snapshot
        .into_iter()
        .flat_map(|snapshot| snapshot.displays.iter())
        .flat_map(|display| display.spaces.iter())
        .find(|space| space.uuid.eq_ignore_ascii_case(uuid))
        .ok_or_else(|| "Choose a desktop from the list".to_string())?;
    match space.kind {
        SpaceKind::User => Ok(space),
        SpaceKind::Fullscreen => Err("Full-screen apps keep their own name".into()),
    }
}

/// Decides whether a switch can run and returns the desktop number to switch to (1 to 9).
/// Each refusal is a reason code the launcher and drawer show.
pub fn plan_go_to(snapshot: Option<&SpaceSnapshot>, uuid: &str) -> Result<u8, &'static str> {
    let snapshot = snapshot
        .filter(|snapshot| snapshot.available)
        .ok_or("unavailable")?;
    if !snapshot.accessibility {
        return Err("accessibility");
    }
    let space = snapshot
        .displays
        .iter()
        .flat_map(|display| display.spaces.iter())
        .find(|space| space.uuid.eq_ignore_ascii_case(uuid))
        .ok_or("unavailable")?;
    if space.kind == SpaceKind::Fullscreen {
        return Err("fullscreen");
    }
    // ⌃N follows macOS's numbering across displays, so the check and the key use the global number.
    if !(1..=SHORTCUT_COUNT as u32).contains(&space.global_index) {
        return Err("out_of_range");
    }
    let number = space.global_index as u8;
    match snapshot.shortcuts[usize::from(number) - 1] {
        ShortcutState::On => Ok(number),
        ShortcutState::Off => Err("shortcut_off"),
        ShortcutState::Changed => Err("shortcut_changed"),
    }
}

/// The System Settings panes the launcher opens for a missing permission or shortcut. They are the
/// same URLs `macos-desktops.swift` opens from the drawer.
pub const ACCESSIBILITY_SETTINGS_URL: &str =
    "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility";
pub const KEYBOARD_SETTINGS_URL: &str =
    "x-apple.systempreferences:com.apple.Keyboard-Settings.extension";

/// One "Go to desktop" row the launcher lists. `reason` is why Go to cannot run from the launcher
/// (the same codes as `plan_go_to`), or None when it can.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LauncherRow {
    pub uuid: String,
    pub name: String,
    /// The desktop's number on its own display, shown as "Desktop N".
    pub index: u32,
    pub reason: Option<&'static str>,
}

/// The launcher's Go to rows: user desktops that are not current on their display. Nothing is listed
/// unless Desktops is on and the space list is available.
pub fn launcher_rows(state: &DesktopsState, snapshot: Option<&SpaceSnapshot>) -> Vec<LauncherRow> {
    let Some(snapshot) = snapshot.filter(|snapshot| state.enabled && snapshot.available) else {
        return Vec::new();
    };
    snapshot
        .displays
        .iter()
        .flat_map(|display| display.spaces.iter())
        .filter(|space| space.kind == SpaceKind::User && !space.current)
        .map(|space| LauncherRow {
            uuid: space.uuid.clone(),
            name: desktop_status(space, state).name,
            index: space.index,
            reason: plan_go_to(Some(snapshot), &space.uuid).err(),
        })
        .collect()
}

/// The launcher's rows from the managed runtime. Before the runtime is managed, the launcher gets
/// no rows and does not touch desktops state.
pub fn launcher_rows_for<R: Runtime>(app: &AppHandle<R>) -> Vec<LauncherRow> {
    let Some(runtime) = app.try_state::<DesktopsRuntime>() else {
        return Vec::new();
    };
    launcher_rows(&read_state(&runtime), read_snapshot(&runtime).as_ref())
}

/// The notice code, the message and the settings pane for a Go to reason the launcher could not run.
/// Messages name no desktop.
pub fn go_to_notice(reason: &str) -> (&'static str, &'static str, Option<&'static str>) {
    match reason {
        "accessibility" => (
            "desktop-accessibility",
            "Allow Accessibility access so OfficeKit can go to a desktop. Accessibility settings are opening.",
            Some(ACCESSIBILITY_SETTINGS_URL),
        ),
        "shortcut_off" => (
            "desktop-shortcut",
            "This desktop's Switch to Desktop shortcut is off. Turn it on in Keyboard settings, which is opening.",
            Some(KEYBOARD_SETTINGS_URL),
        ),
        "shortcut_changed" => (
            "desktop-shortcut",
            "This desktop's shortcut is not Control with its number. Set it back in Keyboard settings, which is opening.",
            Some(KEYBOARD_SETTINGS_URL),
        ),
        "out_of_range" => (
            "desktop-range",
            "Only desktops 1 to 9 have a shortcut, so Go to cannot reach this one.",
            None,
        ),
        "fullscreen" => (
            "desktop-unavailable",
            "Full-screen apps cannot be reached with Go to.",
            None,
        ),
        _ => (
            "desktop-unavailable",
            "OfficeKit could not go to that desktop.",
            None,
        ),
    }
}

/// Opens a System Settings pane, the way the permission links do. Errors are ignored: the notice
/// already says which pane is opening.
pub fn open_settings(url: &str) {
    if cfg!(target_os = "macos") {
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
}

/// The name of the current desktop, for the Quick controls row. The snapshot does not say which
/// screen is active, so the first display's current space is used.
pub fn current_name<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let runtime = app.try_state::<DesktopsRuntime>()?;
    let status = merged_status(&read_state(&runtime), read_snapshot(&runtime).as_ref());
    if !(status.enabled && status.available) {
        return None;
    }
    status
        .displays
        .iter()
        .flat_map(|display| display.spaces.iter())
        .find(|space| space.current)
        .map(|space| space.name.clone())
}

/// Go to for one desktop, from the drawer or the launcher. Returns the reason code when it cannot run.
fn go_to_space(runtime: &DesktopsRuntime, uuid: &str) -> Result<(), String> {
    let snapshot = read_snapshot(runtime);
    let number = plan_go_to(snapshot.as_ref(), uuid).map_err(str::to_string)?;
    native::go_to(number)
}

/// Go to from the launcher. Does not read desktops state unless the runtime is managed.
pub fn launcher_go_to<R: Runtime>(app: &AppHandle<R>, uuid: &str) -> Result<(), String> {
    match app.try_state::<DesktopsRuntime>() {
        Some(runtime) => go_to_space(&runtime, uuid),
        None => Err("unavailable".into()),
    }
}

/// Native reading, drawing and switching. On macOS (not tests) the real module talks to
/// `macos-desktops.swift`; elsewhere and in tests the stub is used and never switches.
#[cfg(not(all(target_os = "macos", not(test))))]
mod native {
    use tauri::{AppHandle, Runtime};

    pub fn start<R: Runtime>(_app: &AppHandle<R>) {}

    pub fn stop() {}

    pub fn update(_model_json: &str) {}

    pub fn go_to(_index: u8) -> Result<(), String> {
        Err("unavailable".into())
    }
}

#[cfg(all(target_os = "macos", not(test)))]
mod native {
    use std::sync::{Once, OnceLock};

    use tauri::{AppHandle, Emitter, Manager, Runtime};

    use super::{ShortcutState, SpaceSnapshot, SHORTCUT_COUNT};

    /// Where the Swift callbacks land. Implemented for every app handle, so the callbacks need no runtime type.
    trait Sink: Send + Sync {
        fn space_list(&self, json: &str);
        fn rename(&self, uuid: &str, name: &str);
        fn color(&self, uuid: &str, color: &str);
        fn banner(&self, enabled: bool);
        fn report(&self);
    }

    static SINK: OnceLock<Box<dyn Sink>> = OnceLock::new();
    static REGISTERED: Once = Once::new();
    /// Names and colours from Swift are checked by the same validators as the commands, and capped here first.
    const MAX_TEXT_BYTES: u64 = 256;
    const MAX_SPACE_LIST_BYTES: u64 = 256 * 1024;

    impl<R: Runtime> Sink for AppHandle<R> {
        fn space_list(&self, json: &str) {
            // A list that does not parse is unavailable, never a crash and never a half-read.
            let snapshot = serde_json::from_str::<SpaceSnapshot>(json).unwrap_or(SpaceSnapshot {
                available: false,
                accessibility: false,
                shortcuts: [ShortcutState::Off; SHORTCUT_COUNT],
                displays: Vec::new(),
            });
            // accept_snapshot publishes the status, and only when it changed.
            let _ = super::accept_snapshot(self, snapshot);
        }

        fn rename(&self, uuid: &str, name: &str) {
            // A change publishes the new status itself.
            let _ = super::rename_space(self, uuid, name);
        }

        fn color(&self, uuid: &str, color: &str) {
            let _ = super::color_space(self, uuid, color);
        }

        fn banner(&self, enabled: bool) {
            let _ = super::banner_set(self, enabled);
        }

        fn report(&self) {
            report_unavailable(self);
        }
    }

    /// The "Report this" link in the drawer's unavailable state. Opens the main window and asks it to
    /// open Help & feedback with the macOS version. No desktop names leave this function.
    fn report_unavailable<R: Runtime>(app: &AppHandle<R>) {
        let version = macos_version();
        let _ = app.emit(
            "quick-access",
            serde_json::json!({"action": "report-desktops", "osVersion": version}),
        );
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }

    /// The macOS product version from `sw_vers`, or "unknown" when it is not a plain dotted number.
    fn macos_version() -> String {
        let output = std::process::Command::new("/usr/bin/sw_vers")
            .arg("-productVersion")
            .output()
            .ok()
            .filter(|output| output.status.success())
            .and_then(|output| String::from_utf8(output.stdout).ok())
            .unwrap_or_default();
        let version = output.trim();
        let plain = !version.is_empty()
            && version.len() <= 20
            && version
                .chars()
                .all(|character| character.is_ascii_digit() || character == '.');
        if plain {
            version.to_string()
        } else {
            "unknown".to_string()
        }
    }

    unsafe extern "C" {
        fn officekit_desktops_set_change_callback(callback: extern "C" fn(*const u8, u64));
        fn officekit_desktops_set_rename_callback(
            callback: extern "C" fn(*const u8, u64, *const u8, u64),
        );
        fn officekit_desktops_set_color_callback(
            callback: extern "C" fn(*const u8, u64, *const u8, u64),
        );
        fn officekit_desktops_set_banner_callback(callback: extern "C" fn(i32));
        fn officekit_desktops_set_report_callback(callback: extern "C" fn());
        fn officekit_desktops_start();
        fn officekit_desktops_stop();
        fn officekit_desktops_update(model: *const u8, length: u64) -> i32;
        fn officekit_desktops_go_to(index: i32) -> i32;
    }

    /// Reads bytes from Swift as UTF-8 text. None for a bad pointer, a bad encoding or an over-long value.
    fn text<'a>(bytes: *const u8, length: u64, cap: u64) -> Option<&'a str> {
        if length == 0 {
            return Some("");
        }
        if bytes.is_null() || length > cap {
            return None;
        }
        let slice = unsafe { std::slice::from_raw_parts(bytes, length as usize) };
        std::str::from_utf8(slice).ok()
    }

    extern "C" fn on_space_list(bytes: *const u8, length: u64) {
        if let Some(sink) = SINK.get() {
            sink.space_list(text(bytes, length, MAX_SPACE_LIST_BYTES).unwrap_or(""));
        }
    }

    extern "C" fn on_rename(uuid: *const u8, uuid_len: u64, name: *const u8, name_len: u64) {
        let (Some(sink), Some(uuid), Some(name)) = (
            SINK.get(),
            text(uuid, uuid_len, MAX_TEXT_BYTES),
            text(name, name_len, MAX_TEXT_BYTES),
        ) else {
            return;
        };
        sink.rename(uuid, name);
    }

    extern "C" fn on_color(uuid: *const u8, uuid_len: u64, color: *const u8, color_len: u64) {
        let (Some(sink), Some(uuid), Some(color)) = (
            SINK.get(),
            text(uuid, uuid_len, MAX_TEXT_BYTES),
            text(color, color_len, MAX_TEXT_BYTES),
        ) else {
            return;
        };
        sink.color(uuid, color);
    }

    extern "C" fn on_banner(enabled: i32) {
        if let Some(sink) = SINK.get() {
            sink.banner(enabled != 0);
        }
    }

    extern "C" fn on_report() {
        if let Some(sink) = SINK.get() {
            sink.report();
        }
    }

    /// Starts the observer and the item. The first call also registers the callbacks, once.
    pub fn start<R: Runtime>(app: &AppHandle<R>) {
        let _ = SINK.set(Box::new(app.clone()));
        REGISTERED.call_once(|| unsafe {
            officekit_desktops_set_change_callback(on_space_list);
            officekit_desktops_set_rename_callback(on_rename);
            officekit_desktops_set_color_callback(on_color);
            officekit_desktops_set_banner_callback(on_banner);
            officekit_desktops_set_report_callback(on_report);
        });
        unsafe { officekit_desktops_start() }
    }

    pub fn stop() {
        unsafe { officekit_desktops_stop() }
    }

    /// Hands the merged status to the drawer. Swift keeps it and redraws what it shows.
    pub fn update(model_json: &str) {
        let _ = unsafe { officekit_desktops_update(model_json.as_ptr(), model_json.len() as u64) };
    }

    /// Asks Swift to go to desktop `index` (its global number). The code is mapped by `go_to_reason`.
    pub fn go_to(index: u8) -> Result<(), String> {
        let code = unsafe { officekit_desktops_go_to(i32::from(index)) };
        super::go_to_reason(code).map_err(str::to_string)
    }
}

/// Reads the saved file. A missing, oversized, corrupt or over-full file gives the defaults.
pub fn load(directory: &Path) -> DesktopsState {
    let path = directory.join(SETTINGS_FILE);
    let Ok(metadata) = std::fs::metadata(&path) else {
        return DesktopsState::default();
    };
    if !metadata.is_file() || metadata.len() > MAX_SETTINGS_BYTES {
        return DesktopsState::default();
    }
    std::fs::read(&path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<DesktopsState>(&bytes).ok())
        .filter(|state| state.names.len() <= MAX_NAMED_DESKTOPS)
        .unwrap_or_default()
}

/// Writes the file atomically. A save that would exceed the 16 KB cap is refused, so the next
/// launch never reads a file it would have to throw away.
pub fn save(directory: &Path, state: &DesktopsState) -> Result<(), String> {
    let failed = || "Could not save Desktops".to_string();
    let bytes = serde_json::to_vec(state).map_err(|_| failed())?;
    if bytes.len() as u64 > MAX_SETTINGS_BYTES {
        return Err("Too many desktop names to save".into());
    }
    std::fs::create_dir_all(directory).map_err(|_| failed())?;
    let temporary = directory.join(format!("{SETTINGS_FILE}.tmp"));
    std::fs::write(&temporary, bytes).map_err(|_| failed())?;
    std::fs::rename(&temporary, directory.join(SETTINGS_FILE)).map_err(|_| failed())
}

/// Loads the saved choice at launch.
pub fn restore(app: &AppHandle) {
    let runtime = app.state::<DesktopsRuntime>();
    let directory = app.path().app_data_dir().ok();
    if let (Some(directory), Ok(mut state)) = (directory.as_ref(), runtime.state.lock()) {
        *state = load(directory);
    }
    if let Ok(mut slot) = runtime.directory.lock() {
        *slot = directory;
    };
    if enabled(app) {
        native::start(app);
    }
}

fn read_state(runtime: &DesktopsRuntime) -> DesktopsState {
    match runtime.state.lock() {
        Ok(state) => state.clone(),
        Err(poisoned) => poisoned.into_inner().clone(),
    }
}

fn read_snapshot(runtime: &DesktopsRuntime) -> Option<SpaceSnapshot> {
    match runtime.snapshot.lock() {
        Ok(snapshot) => snapshot.clone(),
        Err(poisoned) => poisoned.into_inner().clone(),
    }
}

/// Applies one change to a copy, saves it, keeps it, and tells the webviews.
fn change<R: Runtime>(
    app: &AppHandle<R>,
    apply: impl FnOnce(&mut DesktopsState) -> Result<(), String>,
) -> Result<(), String> {
    let runtime = app.state::<DesktopsRuntime>();
    let mut state = runtime
        .state
        .lock()
        .map_err(|_| "Desktops is unavailable".to_string())?;
    let mut next = state.clone();
    apply(&mut next)?;
    if let Ok(directory) = runtime.directory.lock() {
        if let Some(directory) = directory.as_ref() {
            save(directory, &next)?;
        }
    }
    *state = next;
    drop(state);
    publish(app);
    Ok(())
}

/// Emits `desktops-changed` and pushes the model to native code, but only when the merged status
/// differs from the last one published. Called without any lock held.
fn publish<R: Runtime>(app: &AppHandle<R>) {
    let next = status(app);
    let runtime = app.state::<DesktopsRuntime>();
    let changed = {
        let mut last = match runtime.published.lock() {
            Ok(last) => last,
            Err(poisoned) => poisoned.into_inner(),
        };
        let changed = status_changed(last.as_ref(), &next);
        if changed {
            *last = Some(next.clone());
        }
        changed
    };
    if !changed {
        return;
    }
    let _ = app.emit("desktops-changed", next.clone());
    if let Ok(json) = serde_json::to_string(&next) {
        native::update(&json);
    }
}

/// Forgets the last published status, so the next publish sends the model again. Used when the
/// native side starts or stops, because it holds no model of its own while stopped.
fn forget_published<R: Runtime>(app: &AppHandle<R>) {
    if let Ok(mut last) = app.state::<DesktopsRuntime>().published.lock() {
        *last = None;
    }
}

/// Renames a user desktop after checking that it is in the current list.
fn rename_space<R: Runtime>(app: &AppHandle<R>, uuid: &str, name: &str) -> Result<(), String> {
    check_user_space(&app.state::<DesktopsRuntime>(), uuid)?;
    change(app, |state| state.rename(uuid, name))
}

/// Sets the colour of a user desktop after checking that it is in the current list.
fn color_space<R: Runtime>(app: &AppHandle<R>, uuid: &str, color: &str) -> Result<(), String> {
    check_user_space(&app.state::<DesktopsRuntime>(), uuid)?;
    change(app, |state| state.set_color(uuid, color))
}

fn banner_set<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    change(app, |state| {
        state.set_banner(enabled);
        Ok(())
    })
}

pub fn status<R: Runtime>(app: &AppHandle<R>) -> DesktopsStatus {
    let runtime = app.state::<DesktopsRuntime>();
    merged_status(&read_state(&runtime), read_snapshot(&runtime).as_ref())
}

/// Whether the Desktops switch is on. Quick controls reads it.
pub fn enabled<R: Runtime>(app: &AppHandle<R>) -> bool {
    read_state(&app.state::<DesktopsRuntime>()).enabled
}

/// Turns the menu-bar item on or off. Off also forgets the last space list.
pub fn set_enabled<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    // Native code starts with no model, so the first status after a switch is always sent.
    forget_published(app);
    change(app, |state| {
        state.set_enabled(enabled);
        Ok(())
    })?;
    if enabled {
        native::start(app);
    } else {
        native::stop();
        if let Ok(mut slot) = app.state::<DesktopsRuntime>().snapshot.lock() {
            *slot = None;
        }
        publish(app);
    }
    Ok(())
}

/// Quick controls "Disable all" uses this.
pub fn disable<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    set_enabled(app, false)
}

/// Stores a newer space list from native code. A removed desktop has its name forgotten, but only
/// when the list is valid and non-empty.
#[cfg_attr(not(all(target_os = "macos", not(test))), allow(dead_code))]
pub fn accept_snapshot<R: Runtime>(
    app: &AppHandle<R>,
    snapshot: SpaceSnapshot,
) -> Result<(), String> {
    let runtime = app.state::<DesktopsRuntime>();
    let would_forget = {
        let mut probe = read_state(&runtime);
        probe.forget_missing(&snapshot)
    };
    if let Ok(mut slot) = runtime.snapshot.lock() {
        *slot = Some(snapshot.clone());
    }
    if would_forget {
        change(app, |state| {
            state.forget_missing(&snapshot);
            Ok(())
        })?;
    }
    publish(app);
    Ok(())
}

/// A UUID the rename or colour change may use: it must be in the current list and be a user desktop.
fn check_user_space(runtime: &DesktopsRuntime, uuid: &str) -> Result<(), String> {
    if !valid_uuid(uuid) {
        return Err("Choose a desktop from the list".into());
    }
    let snapshot = read_snapshot(runtime);
    user_space(snapshot.as_ref(), uuid).map(|_| ())
}

#[tauri::command]
pub fn desktops_status(app: AppHandle) -> DesktopsStatus {
    status(&app)
}

#[tauri::command]
pub fn desktops_rename(
    app: AppHandle,
    uuid: String,
    name: String,
) -> Result<DesktopsStatus, String> {
    rename_space(&app, &uuid, &name)?;
    Ok(status(&app))
}

#[tauri::command]
pub fn desktops_set_color(
    app: AppHandle,
    uuid: String,
    color: String,
) -> Result<DesktopsStatus, String> {
    color_space(&app, &uuid, &color)?;
    Ok(status(&app))
}

#[tauri::command]
pub fn desktops_set_banner(app: AppHandle, enabled: bool) -> Result<DesktopsStatus, String> {
    banner_set(&app, enabled)?;
    Ok(status(&app))
}

#[tauri::command]
pub fn desktops_go_to(app: AppHandle, uuid: String) -> Result<(), String> {
    go_to_space(&app.state::<DesktopsRuntime>(), &uuid)
}

#[cfg(test)]
mod tests {
    use super::*;

    const UUID_A: &str = "6B2F4C1E-0A1B-4C2D-8E3F-123456789ABC";
    const UUID_B: &str = "11111111-2222-4333-8444-555555555555";
    const UUID_FULL: &str = "99999999-8888-4777-8666-555555555555";

    fn scratch(name: &str) -> PathBuf {
        let directory = std::env::temp_dir().join(format!("officekit-desktops-{name}"));
        let _ = std::fs::remove_dir_all(&directory);
        directory
    }

    /// A user desktop whose global number equals its index, as on a single display.
    fn user(uuid: &str, index: u32, current: bool) -> Space {
        user_numbered(uuid, index, index, current)
    }

    fn user_numbered(uuid: &str, index: u32, global_index: u32, current: bool) -> Space {
        Space {
            uuid: uuid.into(),
            index,
            global_index,
            kind: SpaceKind::User,
            current,
            app_name: None,
        }
    }

    fn fullscreen(uuid: &str, index: u32, app: Option<&str>) -> Space {
        Space {
            uuid: uuid.into(),
            index,
            global_index: 0,
            kind: SpaceKind::Fullscreen,
            current: false,
            app_name: app.map(str::to_string),
        }
    }

    fn snapshot_with(spaces: Vec<Space>) -> SpaceSnapshot {
        SpaceSnapshot {
            available: true,
            accessibility: true,
            shortcuts: [ShortcutState::On; SHORTCUT_COUNT],
            displays: vec![Display {
                id: "display-1".into(),
                name: "Built-in".into(),
                spaces,
            }],
        }
    }

    fn named(name: &str) -> Entry {
        Entry {
            name: name.into(),
            color: "teal".into(),
        }
    }

    #[test]
    fn defaults_are_off_with_the_banner_on_and_no_names() {
        let state = DesktopsState::default();
        assert!(!state.enabled && state.banner && state.names.is_empty());
        let status = merged_status(&state, None);
        assert!(!status.enabled && status.banner && !status.available);
        assert!(status.displays.is_empty());
        assert_eq!(status.shortcuts, [ShortcutState::Off; SHORTCUT_COUNT]);
    }

    #[test]
    fn saved_state_comes_back_after_a_restart() {
        let directory = scratch("roundtrip");
        let mut state = DesktopsState::default();
        state.set_enabled(true);
        state.set_banner(false);
        state.rename(UUID_A, "  Writing  ").unwrap();
        state.set_color(UUID_A, "pink").unwrap();
        save(&directory, &state).unwrap();
        let loaded = load(&directory);
        assert_eq!(loaded, state);
        assert_eq!(loaded.names[&key(UUID_A)].name, "Writing");
        assert!(directory.join(SETTINGS_FILE).exists());
        assert!(!directory.join(format!("{SETTINGS_FILE}.tmp")).exists());
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn a_missing_oversized_corrupt_or_over_full_file_gives_the_defaults() {
        let directory = scratch("bad");
        assert_eq!(load(&directory), DesktopsState::default());
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(directory.join(SETTINGS_FILE), "not json").unwrap();
        assert_eq!(load(&directory), DesktopsState::default());
        std::fs::write(
            directory.join(SETTINGS_FILE),
            vec![b' '; (MAX_SETTINGS_BYTES + 1) as usize],
        )
        .unwrap();
        assert_eq!(load(&directory), DesktopsState::default());
        let mut crowded = DesktopsState::default();
        for index in 0..=MAX_NAMED_DESKTOPS {
            crowded.names.insert(
                format!("{index:08}-0000-4000-8000-000000000000"),
                named("x"),
            );
        }
        std::fs::write(
            directory.join(SETTINGS_FILE),
            serde_json::to_vec(&crowded).unwrap(),
        )
        .unwrap();
        assert_eq!(load(&directory), DesktopsState::default());
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn a_save_that_would_pass_the_size_cap_is_refused() {
        let directory = scratch("too-big");
        let mut state = DesktopsState::default();
        let long = "é".repeat(MAX_NAME_CHARS);
        for index in 0..MAX_NAMED_DESKTOPS {
            state.names.insert(
                format!("{index:08}-0000-4000-8000-000000000000"),
                Entry {
                    name: long.clone(),
                    color: "purple".into(),
                },
            );
        }
        // 128 entries of 32 two-byte characters come to about 16.9 KB, over the 16 KB cap.
        assert!(save(&directory, &state).is_err());
        assert!(!directory.join(SETTINGS_FILE).exists());
        // A short list of the same entries still saves.
        state.names.retain(|index, _| index.starts_with("0000000"));
        assert!(save(&directory, &state).is_ok());
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn names_are_trimmed_and_checked_by_characters_not_bytes() {
        assert_eq!(valid_name("  Mail  ").unwrap(), "Mail");
        assert!(valid_name("").is_err());
        assert!(valid_name("   ").is_err());
        assert!(valid_name(&"a".repeat(32)).is_ok());
        assert!(valid_name(&"a".repeat(33)).is_err());
        // 32 accented letters are 64 bytes but 32 characters, so they are allowed.
        assert_eq!(valid_name(&"é".repeat(32)).unwrap().chars().count(), 32);
        assert!(valid_name(&"é".repeat(33)).is_err());
        // Four-byte emoji count as one character each.
        assert!(valid_name(&"🙂".repeat(32)).is_ok());
        assert!(valid_name("Notes\u{0007}").is_err());
        assert!(valid_name("two\nlines").is_err());
        assert!(valid_name("tab\there").is_err());
    }

    #[test]
    fn colours_are_the_eight_tokens_only() {
        for colour in COLORS {
            assert!(valid_color(colour), "{colour}");
        }
        for colour in ["Blue", "", "cyan", "#ffffff", " red"] {
            assert!(!valid_color(colour), "{colour:?}");
        }
        let mut state = DesktopsState::default();
        assert!(state.set_color(UUID_A, "cyan").is_err());
        assert!(state.names.is_empty());
    }

    #[test]
    fn uuids_use_the_eight_four_four_four_twelve_hex_form_in_either_case() {
        assert!(valid_uuid(UUID_A));
        assert!(valid_uuid(&UUID_A.to_lowercase()));
        assert!(!valid_uuid(""));
        assert!(!valid_uuid("6B2F4C1E0A1B4C2D8E3F123456789ABC"));
        assert!(!valid_uuid("6B2F4C1E-0A1B-4C2D-8E3F-123456789ABG"));
        assert!(!valid_uuid("6B2F4C1E-0A1B-4C2D-8E3F-123456789ABCD"));
        assert!(!valid_uuid("6B2F4C1E_0A1B-4C2D-8E3F-123456789ABC"));
    }

    #[test]
    fn a_rename_of_an_unknown_or_full_screen_space_is_refused() {
        let snapshot = snapshot_with(vec![
            user(UUID_A, 1, true),
            fullscreen(UUID_FULL, 2, Some("Keynote")),
        ]);
        assert!(user_space(Some(&snapshot), UUID_A).is_ok());
        assert!(user_space(Some(&snapshot), &UUID_A.to_lowercase()).is_ok());
        assert_eq!(
            user_space(Some(&snapshot), UUID_FULL).unwrap_err(),
            "Full-screen apps keep their own name"
        );
        assert_eq!(
            user_space(Some(&snapshot), UUID_B).unwrap_err(),
            "Choose a desktop from the list"
        );
        assert!(user_space(None, UUID_A).is_err());
    }

    #[test]
    fn a_rename_is_refused_past_the_cap_but_an_existing_name_can_change() {
        let mut state = DesktopsState::default();
        for index in 0..MAX_NAMED_DESKTOPS {
            state.names.insert(
                format!("{index:08}-0000-4000-8000-000000000000"),
                named("x"),
            );
        }
        assert!(state.rename(UUID_A, "New").is_err());
        let existing = format!("{:08}-0000-4000-8000-000000000000", 0);
        assert!(state.rename(&existing, "Renamed").is_ok());
        assert_eq!(state.names[&existing].name, "Renamed");
    }

    #[test]
    fn forgetting_a_removed_desktop_keeps_names_when_the_read_failed() {
        let mut state = DesktopsState::default();
        state.rename(UUID_A, "Writing").unwrap();
        state.rename(UUID_B, "Mail").unwrap();

        let mut unavailable = snapshot_with(vec![user(UUID_A, 1, true)]);
        unavailable.available = false;
        assert!(!state.forget_missing(&unavailable));
        let empty = snapshot_with(Vec::new());
        assert!(!state.forget_missing(&empty));
        assert_eq!(state.names.len(), 2);

        let reordered = snapshot_with(vec![user(UUID_B, 1, false), user(UUID_A, 2, true)]);
        assert!(
            !state.forget_missing(&reordered),
            "reordering forgets nothing"
        );
        assert_eq!(state.names.len(), 2);

        let removed = snapshot_with(vec![user(UUID_A, 1, true)]);
        assert!(state.forget_missing(&removed));
        assert!(state.names.contains_key(&key(UUID_A)));
        assert!(!state.names.contains_key(&key(UUID_B)));
    }

    #[test]
    fn the_merged_status_uses_default_names_and_app_names_for_full_screen() {
        let mut state = DesktopsState::default();
        state.rename(UUID_A, "Writing").unwrap();
        let snapshot = snapshot_with(vec![
            user(UUID_A, 1, true),
            user(UUID_B, 2, false),
            fullscreen(UUID_FULL, 3, Some("Keynote")),
            fullscreen("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", 4, None),
        ]);
        let status = merged_status(&state, Some(&snapshot));
        assert!(status.available && status.accessibility);
        let spaces = &status.displays[0].spaces;
        assert_eq!(spaces[0].name, "Writing");
        assert_eq!(
            spaces[0].color, "blue",
            "a name without a colour uses the default"
        );
        assert!(spaces[0].current);
        assert_eq!(spaces[1].name, "Desktop 2");
        assert_eq!(spaces[2].name, "Keynote");
        assert_eq!(spaces[3].name, "Full-screen app");
        assert_eq!(spaces[2].kind, SpaceKind::Fullscreen);
    }

    #[test]
    fn an_empty_name_or_colour_in_the_file_falls_back_to_the_defaults() {
        let mut state = DesktopsState::default();
        state.set_color(UUID_A, "red").unwrap();
        let snapshot = snapshot_with(vec![user(UUID_A, 3, false)]);
        let status = merged_status(&state, Some(&snapshot));
        assert_eq!(status.displays[0].spaces[0].name, "Desktop 3");
        assert_eq!(status.displays[0].spaces[0].color, "red");
    }

    #[test]
    fn a_saved_name_follows_its_desktop_when_the_order_changes() {
        let mut state = DesktopsState::default();
        state.rename(UUID_B, "Mail").unwrap();
        let reordered = snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]);
        let status = merged_status(&state, Some(&reordered));
        assert_eq!(status.displays[0].spaces[1].name, "Mail");
        assert_eq!(status.displays[0].spaces[0].name, "Desktop 1");
    }

    #[test]
    fn go_to_reports_each_refusal_reason_from_the_snapshot() {
        let on = snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 9, false)]);
        assert_eq!(plan_go_to(Some(&on), UUID_A), Ok(1));
        assert_eq!(plan_go_to(Some(&on), UUID_B), Ok(9));
        assert_eq!(plan_go_to(Some(&on), UUID_FULL), Err("unavailable"));
        assert_eq!(plan_go_to(None, UUID_A), Err("unavailable"));

        let mut unavailable = on.clone();
        unavailable.available = false;
        assert_eq!(plan_go_to(Some(&unavailable), UUID_A), Err("unavailable"));

        let mut no_access = on.clone();
        no_access.accessibility = false;
        assert_eq!(plan_go_to(Some(&no_access), UUID_A), Err("accessibility"));

        let mut shortcut_off = on.clone();
        shortcut_off.shortcuts[0] = ShortcutState::Off;
        assert_eq!(plan_go_to(Some(&shortcut_off), UUID_A), Err("shortcut_off"));
        assert_eq!(plan_go_to(Some(&shortcut_off), UUID_B), Ok(9));

        let mut changed = on.clone();
        changed.shortcuts[8] = ShortcutState::Changed;
        assert_eq!(plan_go_to(Some(&changed), UUID_B), Err("shortcut_changed"));

        let beyond = snapshot_with(vec![user(UUID_A, 10, false)]);
        assert_eq!(plan_go_to(Some(&beyond), UUID_A), Err("out_of_range"));
        let zero = snapshot_with(vec![user(UUID_A, 0, false)]);
        assert_eq!(plan_go_to(Some(&zero), UUID_A), Err("out_of_range"));

        let full = snapshot_with(vec![fullscreen(UUID_FULL, 2, Some("Keynote"))]);
        assert_eq!(plan_go_to(Some(&full), UUID_FULL), Err("fullscreen"));
    }

    #[test]
    fn go_to_codes_map_to_the_reasons_and_unknown_codes_are_unavailable() {
        assert_eq!(go_to_reason(0), Ok(()));
        assert_eq!(go_to_reason(1), Err("unavailable"));
        assert_eq!(go_to_reason(2), Err("accessibility"));
        assert_eq!(go_to_reason(3), Err("out_of_range"));
        assert_eq!(go_to_reason(4), Err("shortcut_off"));
        assert_eq!(go_to_reason(5), Err("shortcut_changed"));
        assert_eq!(go_to_reason(99), Err("unavailable"));
        assert_eq!(go_to_reason(-1), Err("unavailable"));
    }

    #[test]
    fn go_to_uses_the_global_number_for_the_range_and_the_key() {
        // The second display's first desktop is ⌃2 on a Mac with separate Spaces.
        let mut snapshot = snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]);
        snapshot.displays.push(Display {
            id: "display-2".into(),
            name: "Display 2".into(),
            spaces: vec![user_numbered(UUID_FULL, 1, 3, false)],
        });
        assert_eq!(plan_go_to(Some(&snapshot), UUID_FULL), Ok(3));
        // Desktop 2 of the first display is ⌃2 when Spaces are shared.
        let beyond = snapshot_with(vec![user_numbered(UUID_A, 2, 10, false)]);
        assert_eq!(plan_go_to(Some(&beyond), UUID_A), Err("out_of_range"));
        let within = snapshot_with(vec![user_numbered(UUID_A, 10, 9, false)]);
        assert_eq!(plan_go_to(Some(&within), UUID_A), Ok(9));
    }

    #[test]
    fn the_status_is_published_only_when_it_changed() {
        let state = DesktopsState::default();
        let snapshot = snapshot_with(vec![user(UUID_A, 1, true)]);
        let first = merged_status(&state, Some(&snapshot));
        assert!(status_changed(None, &first), "nothing published yet");
        assert!(
            !status_changed(Some(&first), &first),
            "the same status is not sent again"
        );
        let moved = snapshot_with(vec![user(UUID_A, 1, false), user(UUID_B, 2, true)]);
        let second = merged_status(&state, Some(&moved));
        assert!(status_changed(Some(&first), &second), "a switch is sent");
        let mut renamed_state = state.clone();
        renamed_state.rename(UUID_A, "Writing").unwrap();
        let renamed = merged_status(&renamed_state, Some(&snapshot));
        assert!(status_changed(Some(&first), &renamed), "a rename is sent");
    }

    #[test]
    fn the_global_number_is_in_the_status_for_the_drawer() {
        let state = DesktopsState::default();
        let snapshot = snapshot_with(vec![user_numbered(UUID_A, 2, 5, true)]);
        let status = merged_status(&state, Some(&snapshot));
        assert_eq!(status.displays[0].spaces[0].global_index, 5);
        assert_eq!(status.displays[0].spaces[0].index, 2);
    }

    #[test]
    fn the_native_stub_never_switches() {
        let app = tauri::test::mock_app();
        assert_eq!(native::go_to(1), Err("unavailable".to_string()));
        native::start(app.handle());
        native::stop();
    }

    #[test]
    fn disable_turns_desktops_off_and_keeps_the_names() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::default());
        set_enabled(app.handle(), true).unwrap();
        assert!(enabled(app.handle()));
        change(app.handle(), |state| state.rename(UUID_A, "Writing")).unwrap();
        disable(app.handle()).unwrap();
        assert!(!enabled(app.handle()));
        let runtime = app.state::<DesktopsRuntime>();
        let state = read_state(&runtime);
        assert!(!state.enabled && state.names.contains_key(&key(UUID_A)));
    }

    #[test]
    fn a_stored_snapshot_that_drops_a_name_is_forgotten_by_accept_snapshot() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::default());
        change(app.handle(), |state| {
            state.rename(UUID_A, "Writing")?;
            state.rename(UUID_B, "Mail")
        })
        .unwrap();
        accept_snapshot(app.handle(), snapshot_with(vec![user(UUID_A, 1, true)])).unwrap();
        let state = read_state(&app.state::<DesktopsRuntime>());
        assert!(state.names.contains_key(&key(UUID_A)));
        assert!(!state.names.contains_key(&key(UUID_B)));
        assert!(read_snapshot(&app.state::<DesktopsRuntime>()).is_some());
    }

    fn enabled_state() -> DesktopsState {
        let mut state = DesktopsState::default();
        state.set_enabled(true);
        state
    }

    #[test]
    fn launcher_rows_list_the_other_user_desktops_when_on_and_available() {
        let snapshot = snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]);
        let mut state = enabled_state();
        state.rename(UUID_B, "Design").unwrap();
        assert_eq!(
            launcher_rows(&state, Some(&snapshot)),
            vec![LauncherRow {
                uuid: UUID_B.into(),
                name: "Design".into(),
                index: 2,
                reason: None,
            }]
        );
    }

    #[test]
    fn launcher_rows_are_empty_when_desktops_is_off_or_the_list_is_unavailable() {
        let snapshot = snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]);
        assert!(launcher_rows(&DesktopsState::default(), Some(&snapshot)).is_empty());
        assert!(launcher_rows(&enabled_state(), None).is_empty());
        let mut unavailable = snapshot.clone();
        unavailable.available = false;
        assert!(launcher_rows(&enabled_state(), Some(&unavailable)).is_empty());
    }

    #[test]
    fn launcher_rows_leave_out_the_current_desktop_and_full_screen_spaces() {
        let snapshot = snapshot_with(vec![
            user(UUID_A, 1, true),
            fullscreen(UUID_FULL, 2, Some("Keynote")),
            user(UUID_B, 3, false),
        ]);
        let uuids: Vec<String> = launcher_rows(&enabled_state(), Some(&snapshot))
            .into_iter()
            .map(|row| row.uuid)
            .collect();
        assert_eq!(uuids, vec![UUID_B.to_string()]);
    }

    #[test]
    fn launcher_rows_carry_the_reason_go_to_cannot_run() {
        const UUID_C: &str = "22222222-3333-4444-8555-666666666666";
        let mut snapshot = snapshot_with(vec![
            user(UUID_A, 1, true),
            user(UUID_B, 2, false),
            user(UUID_C, 10, false),
        ]);
        let reasons = |snapshot: &SpaceSnapshot| -> Vec<Option<&'static str>> {
            launcher_rows(&enabled_state(), Some(snapshot))
                .iter()
                .map(|row| row.reason)
                .collect()
        };
        assert_eq!(reasons(&snapshot), vec![None, Some("out_of_range")]);
        snapshot.shortcuts[1] = ShortcutState::Off;
        assert_eq!(
            reasons(&snapshot),
            vec![Some("shortcut_off"), Some("out_of_range")]
        );
        snapshot.shortcuts[1] = ShortcutState::Changed;
        assert_eq!(
            reasons(&snapshot),
            vec![Some("shortcut_changed"), Some("out_of_range")]
        );
        // Accessibility is checked before the shortcut, so a missing permission is the reason for every row.
        snapshot.accessibility = false;
        assert_eq!(
            reasons(&snapshot),
            vec![Some("accessibility"), Some("accessibility")]
        );
    }

    #[test]
    fn go_to_notices_name_the_settings_pane_and_have_no_desktop_name() {
        assert_eq!(
            go_to_notice("accessibility").2,
            Some(ACCESSIBILITY_SETTINGS_URL)
        );
        assert_eq!(go_to_notice("shortcut_off").2, Some(KEYBOARD_SETTINGS_URL));
        assert_eq!(
            go_to_notice("shortcut_changed").2,
            Some(KEYBOARD_SETTINGS_URL)
        );
        assert_eq!(go_to_notice("out_of_range").2, None);
        assert_eq!(go_to_notice("fullscreen").2, None);
        assert_eq!(go_to_notice("unavailable").0, "desktop-unavailable");
        assert_eq!(go_to_notice("anything-else").0, "desktop-unavailable");
        for reason in [
            "accessibility",
            "shortcut_off",
            "shortcut_changed",
            "out_of_range",
            "fullscreen",
            "unavailable",
        ] {
            let (code, message, _) = go_to_notice(reason);
            assert!(code.starts_with("desktop-"));
            assert!(!message.is_empty() && message.chars().count() < 160);
            assert!(!message.contains("Desktop 1") && !message.contains("Writing"));
        }
    }

    #[test]
    fn the_launcher_reads_no_desktops_state_when_the_runtime_is_not_managed() {
        let app = tauri::test::mock_app();
        assert!(launcher_rows_for(app.handle()).is_empty());
        assert_eq!(
            launcher_go_to(app.handle(), UUID_B),
            Err("unavailable".to_string())
        );
        assert_eq!(current_name(app.handle()), None);
    }

    #[test]
    fn launcher_rows_and_current_name_follow_the_managed_runtime() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::default());
        accept_snapshot(
            app.handle(),
            snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]),
        )
        .unwrap();
        assert!(launcher_rows_for(app.handle()).is_empty());
        assert_eq!(current_name(app.handle()), None);
        change(app.handle(), |state| {
            state.set_enabled(true);
            Ok(())
        })
        .unwrap();
        let rows = launcher_rows_for(app.handle());
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].uuid, UUID_B);
        assert_eq!(current_name(app.handle()), Some("Desktop 1".into()));
        // The test build's native stub never switches.
        assert_eq!(
            launcher_go_to(app.handle(), UUID_B),
            Err("unavailable".to_string())
        );
    }
}
