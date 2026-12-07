//! Desktops in the macOS menu bar: the saved names and colours of macOS Spaces, the on/off switch
//! and the banner choice (DK-1, DK-3, DK-4, DK-7).
//!
//! Names and colours are stored here, keyed by a space's UUID, and never leave the Mac. Native code
//! (`macos-desktops.swift`) reads the space list and draws the drawer; Rust validates every list and
//! change it receives. Native code runs only while the switch is on and the licence is Active. Outside
//! macOS, and in tests, the `native` module is a stub, so Go to reports `unavailable` and the status
//! has no spaces.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime};

use crate::license_gate::LICENSE_REQUIRED;

const SETTINGS_FILE: &str = "desktops.json";
/// Present only while native code is starting. Native start reads the desktop list through the private
/// macOS calls before it returns, so a mark still there at launch means the last start ended the process.
const START_MARK_FILE: &str = "desktops.starting";
/// The file format this build reads and writes. A newer file is set aside, never overwritten.
const SETTINGS_VERSION: u32 = 1;
/// Sized for the entry cap: 128 entries of a UUID, a 32-character name of 4-byte characters, a colour
/// and a display identifier come to about 40 KB, so the entry cap is reached before this one.
const MAX_SETTINGS_BYTES: u64 = 64 * 1024;
const MAX_NAMED_DESKTOPS: usize = 128;
const MAX_NAME_CHARS: usize = 32;
const MAX_DISPLAYS: usize = 8;
const MAX_SPACES_PER_DISPLAY: usize = 16;
const MAX_APP_NAME_CHARS: usize = 64;
const MAX_IDENTIFIER_CHARS: usize = 64;
const SHORTCUT_COUNT: usize = 9;
/// Pushes one publish may make while the status keeps changing under it. A publish that reaches the cap
/// forgets the model, so the next publish sends it again.
const MAX_PUBLISH_PUSHES: usize = 8;
/// The colour of a desktop nobody has coloured. It is stored as an empty colour.
const NO_COLOR: &str = "none";
const COLORS: [&str; 8] = [
    "blue", "teal", "green", "yellow", "orange", "red", "pink", "violet",
];
/// Largest model or space list that crosses the native boundary, in either direction.
pub const MAX_NATIVE_PAYLOAD_BYTES: usize = 64 * 1024;

/// What is saved: the file version, the on/off switch, the banner choice and the names, keyed by space UUID.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopsState {
    pub version: u32,
    pub enabled: bool,
    pub banner: bool,
    pub names: BTreeMap<String, Entry>,
}

impl Default for DesktopsState {
    fn default() -> Self {
        Self {
            version: SETTINGS_VERSION,
            enabled: false,
            banner: true,
            names: BTreeMap::new(),
        }
    }
}

/// An empty name means "use the default name"; an empty colour means no colour yet.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Entry {
    pub name: String,
    pub color: String,
    /// The CoreGraphics identifier of the display the desktop was on when it was named. A name is
    /// forgotten only when that display is still listed and the desktop is not.
    pub display: String,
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
    /// The app that owns a full-screen space. The field itself is not serialised, but `default_name`
    /// copies it into the space's name, and that name is what the webviews and the drawer show.
    #[serde(skip_serializing)]
    pub app_name: Option<String>,
}

/// The id and name of a display, shared by the native list and the merged status.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayHeader {
    pub id: String,
    pub name: String,
    /// The CoreGraphics display identifier. Native code sends it; it is not sent to the webviews.
    #[serde(default, skip_serializing)]
    pub identifier: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Display {
    #[serde(flatten)]
    pub header: DisplayHeader,
    pub spaces: Vec<Space>,
}

/// The two flags native code reports: whether the space list can be read, and Accessibility access.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotFlags {
    pub available: bool,
    pub accessibility: bool,
}

/// What native code reports about the space list and the system settings it depends on.
/// `complete` is false when native code cut the list short or skipped a space it does not know;
/// only a complete list may forget a name.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpaceSnapshot {
    #[serde(flatten)]
    pub flags: SnapshotFlags,
    #[serde(default)]
    pub complete: bool,
    pub shortcuts: [ShortcutState; SHORTCUT_COUNT],
    pub displays: Vec<Display>,
}

/// One desktop as the webviews see it: the native space plus its saved name and colour.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopStatus {
    #[serde(flatten)]
    pub space: Space,
    pub name: String,
    pub color: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayStatus {
    #[serde(flatten)]
    pub header: DisplayHeader,
    pub spaces: Vec<DesktopStatus>,
}

/// The merged view the drawer and the Quick controls read.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopsStatus {
    pub enabled: bool,
    pub banner: bool,
    #[serde(flatten)]
    pub flags: SnapshotFlags,
    pub displays: Vec<DisplayStatus>,
    pub shortcuts: [ShortcutState; SHORTCUT_COUNT],
}

/// Answers "is the licence Active now". Desktops runs only while it does.
pub type Licensed = Box<dyn Fn() -> bool + Send + Sync>;

pub struct DesktopsRuntime {
    state: Mutex<DesktopsState>,
    directory: Mutex<Option<PathBuf>>,
    snapshot: Mutex<Option<SpaceSnapshot>>,
    /// The merged status last published. Nothing is pushed when it is unchanged.
    published: Mutex<Option<DesktopsStatus>>,
    /// Held for the length of one change, so two saves never each write a copy missing the other's edit.
    commit: Mutex<()>,
    /// How many native starts are in progress. The start mark is written when it rises from zero and
    /// removed when it returns to zero, so overlapping starts share one mark safely.
    starting: Mutex<usize>,
    licensed: Licensed,
}

impl Default for DesktopsRuntime {
    /// Locked until a licence check says otherwise, so nothing runs by accident.
    fn default() -> Self {
        Self::new(Box::new(|| false))
    }
}

impl DesktopsRuntime {
    pub fn new(licensed: Licensed) -> Self {
        Self {
            state: Mutex::default(),
            directory: Mutex::default(),
            snapshot: Mutex::default(),
            published: Mutex::default(),
            commit: Mutex::default(),
            starting: Mutex::default(),
            licensed,
        }
    }

    #[cfg(test)]
    fn unlocked() -> Self {
        Self::new(Box::new(|| true))
    }

    fn is_licensed(&self) -> bool {
        (self.licensed)()
    }
}

/// Why Go to cannot run. `notice` and `subtitle` are what the launcher shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GoToRefusal {
    Unavailable,
    Accessibility,
    ShortcutOff,
    ShortcutChanged,
    OutOfRange,
    /// The full-screen app's window could not be found (it may have left full screen).
    Fullscreen,
    /// Reaching the full-screen app needs "Move left/right a space" (⌃← / ⌃→), which is off or rebound.
    SpaceArrowsOff,
}

impl GoToRefusal {
    /// Turns the code `officekit_desktops_go_to` returns into a refusal. 0 is success; a code not
    /// listed here is unavailable.
    #[cfg_attr(not(all(target_os = "macos", not(test))), allow(dead_code))]
    pub fn from_code(code: i32) -> Result<(), Self> {
        match code {
            0 => Ok(()),
            2 => Err(Self::Accessibility),
            3 => Err(Self::OutOfRange),
            4 => Err(Self::ShortcutOff),
            5 => Err(Self::ShortcutChanged),
            6 => Err(Self::Fullscreen),
            7 => Err(Self::SpaceArrowsOff),
            _ => Err(Self::Unavailable),
        }
    }

    /// The notice code, its message and the System Settings pane to open (named as
    /// `dictation_permission_settings_url` names it). Messages name no desktop.
    pub fn notice(self) -> (&'static str, &'static str, Option<&'static str>) {
        match self {
            Self::Accessibility => (
                "desktop-accessibility",
                "Allow Accessibility access so OfficeKit can go to a desktop. Accessibility settings are opening.",
                Some("accessibility"),
            ),
            Self::ShortcutOff => (
                "desktop-shortcut",
                "This desktop's Switch to Desktop shortcut is off. Turn it on in Keyboard settings, which is opening.",
                Some("keyboard"),
            ),
            Self::ShortcutChanged => (
                "desktop-shortcut",
                "This desktop's shortcut is not Control with its number. Set it back in Keyboard settings, which is opening.",
                Some("keyboard"),
            ),
            Self::OutOfRange => (
                "desktop-range",
                "Only desktops 1 to 9 have a shortcut, so Go to cannot reach this one.",
                None,
            ),
            Self::Fullscreen => (
                "desktop-unavailable",
                "OfficeKit could not find that app's full-screen window. It may have left full screen.",
                None,
            ),
            Self::SpaceArrowsOff => (
                "desktop-shortcut",
                "Reaching this full-screen app needs the Move left a space and Move right a space shortcuts (Control with an arrow). Turn them on in Keyboard settings, which is opening.",
                Some("keyboard"),
            ),
            Self::Unavailable => (
                "desktop-unavailable",
                "OfficeKit could not go to that desktop.",
                None,
            ),
        }
    }

    /// The launcher row's subtitle for a desktop that Go to cannot reach from the launcher.
    pub fn subtitle(self, index: u32) -> String {
        match self {
            Self::Accessibility => "Accessibility off · Return opens Accessibility settings".into(),
            Self::ShortcutOff => "Shortcut off · Return opens Keyboard settings".into(),
            Self::ShortcutChanged => "Shortcut changed · Return opens Keyboard settings".into(),
            Self::OutOfRange => format!("Desktop {index} · no shortcut past desktop 9"),
            Self::SpaceArrowsOff => {
                "Move a space shortcut off · Return opens Keyboard settings".into()
            }
            Self::Unavailable | Self::Fullscreen => "Unavailable".into(),
        }
    }
}

/// True for the 8-4-4-4-12 hex form, in either case.
pub fn valid_uuid(value: &str) -> bool {
    // The length check keeps the simple and braced forms out; `try_parse` checks the hyphens and digits.
    value.len() == 36 && uuid::Uuid::try_parse(value).is_ok()
}

/// Trims the name and keeps it when it has 1 to 32 Unicode scalars and no control characters. Swift
/// counts the same way (`unicodeScalars`), so both sides refuse the same names.
pub fn valid_name(value: &str) -> Result<String, String> {
    let trimmed = value.trim();
    let length = trimmed.chars().count();
    if length == 0 || length > MAX_NAME_CHARS || trimmed.chars().any(char::is_control) {
        return Err("Use 1 to 32 characters with no control characters".into());
    }
    Ok(trimmed.to_string())
}

/// The eight colours a user can choose. `none` is never chosen, only shown.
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

    /// Records the display a named desktop is on, so a later removal can be told from a display that
    /// is simply not connected.
    pub fn remember_display(&mut self, uuid: &str, display: &str) {
        if let (Some(entry), false) = (self.names.get_mut(&key(uuid)), display.is_empty()) {
            entry.display = display.to_string();
        }
    }

    /// Drops a name only when its desktop is gone from a display that is still listed. A name whose
    /// display is not listed (unplugged, or never recorded) is kept. Returns true when a name was dropped.
    /// Records the display of each name that has none yet, when its desktop is in a complete list. Until
    /// then such a name is kept, so this is what lets a later removal forget it. Returns true when one was recorded.
    pub fn adopt_displays(&mut self, live: &LiveSpaces) -> bool {
        let mut adopted = false;
        for (uuid, entry) in self.names.iter_mut() {
            if entry.display.is_empty() {
                if let Some(display) = live.spaces.get(uuid) {
                    entry.display = display.clone();
                    adopted = true;
                }
            }
        }
        adopted
    }

    pub fn forget_missing(&mut self, live: &LiveSpaces) -> bool {
        let before = self.names.len();
        self.names.retain(|uuid, entry| {
            live.spaces.contains_key(&key(uuid))
                || entry.display.is_empty()
                || !live.displays.contains(&entry.display)
        });
        self.names.len() != before
    }
}

/// What a complete, available list shows: each space's display identifier by lower-case UUID, and the
/// identifiers of the displays listed.
pub struct LiveSpaces {
    spaces: HashMap<String, String>,
    displays: HashSet<String>,
}

/// The spaces of a complete, available list with at least one space. None otherwise: an unavailable,
/// empty, truncated or unknown-type-skipping read must never forget a name.
fn live_spaces(snapshot: &SpaceSnapshot) -> Option<LiveSpaces> {
    if !snapshot.flags.available || !snapshot.complete {
        return None;
    }
    let mut spaces = HashMap::new();
    let mut displays = HashSet::new();
    for display in &snapshot.displays {
        // A display with no desktops in the list is not evidence that its names were removed, so it is
        // not counted as listed.
        if display.spaces.is_empty() {
            continue;
        }
        displays.insert(display.header.identifier.clone());
        for space in &display.spaces {
            spaces.insert(key(&space.uuid), display.header.identifier.clone());
        }
    }
    (!spaces.is_empty()).then_some(LiveSpaces { spaces, displays })
}

/// The space with this UUID in the snapshot, ignoring case. None without a snapshot.
fn find_space<'a>(snapshot: Option<&'a SpaceSnapshot>, uuid: &str) -> Option<&'a Space> {
    snapshot?
        .displays
        .iter()
        .flat_map(|display| display.spaces.iter())
        .find(|space| space.uuid.eq_ignore_ascii_case(uuid))
}

/// The display identifier of the space with this UUID, from the current snapshot.
fn display_identifier(snapshot: Option<&SpaceSnapshot>, uuid: &str) -> Option<String> {
    snapshot?
        .displays
        .iter()
        .find(|display| {
            display
                .spaces
                .iter()
                .any(|space| space.uuid.eq_ignore_ascii_case(uuid))
        })
        // An identifier the display cannot have is treated as unknown, as it is when the list is read.
        .filter(|display| valid_display_identifier(&display.header.identifier))
        .map(|display| display.header.identifier.clone())
}

/// A display identifier is 1 to MAX_IDENTIFIER_CHARS characters long.
fn valid_display_identifier(identifier: &str) -> bool {
    !identifier.is_empty() && identifier.chars().count() <= MAX_IDENTIFIER_CHARS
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
    // Full-screen spaces are never renamed or coloured, so only a user desktop takes its saved entry.
    let (name, color) = match (space.kind, state.names.get(&key(&space.uuid))) {
        (SpaceKind::User, Some(entry)) => (
            if entry.name.is_empty() {
                default_name(space)
            } else {
                entry.name.clone()
            },
            if entry.color.is_empty() {
                NO_COLOR.to_string()
            } else {
                entry.color.clone()
            },
        ),
        _ => (default_name(space), NO_COLOR.to_string()),
    };
    DesktopStatus {
        space: space.clone(),
        name,
        color,
    }
}

/// Merges the saved state with the latest native snapshot. Without a snapshot nothing is listed.
pub fn merged_status(state: &DesktopsState, snapshot: Option<&SpaceSnapshot>) -> DesktopsStatus {
    let (flags, shortcuts, displays) = match snapshot {
        Some(snapshot) if snapshot.flags.available => (
            snapshot.flags,
            snapshot.shortcuts,
            snapshot
                .displays
                .iter()
                .map(|display| DisplayStatus {
                    header: display.header.clone(),
                    spaces: display
                        .spaces
                        .iter()
                        .map(|space| desktop_status(space, state))
                        .collect(),
                })
                .collect(),
        ),
        Some(snapshot) => (
            SnapshotFlags {
                available: false,
                accessibility: snapshot.flags.accessibility,
            },
            snapshot.shortcuts,
            Vec::new(),
        ),
        None => (
            SnapshotFlags::default(),
            [ShortcutState::Off; SHORTCUT_COUNT],
            Vec::new(),
        ),
    };
    DesktopsStatus {
        enabled: state.enabled,
        banner: state.banner,
        flags,
        displays,
        shortcuts,
    }
}

/// Finds a space that a rename or colour change may touch: a user desktop in the current snapshot.
fn user_space<'a>(snapshot: Option<&'a SpaceSnapshot>, uuid: &str) -> Result<&'a Space, String> {
    let space =
        find_space(snapshot, uuid).ok_or_else(|| "Choose a desktop from the list".to_string())?;
    match space.kind {
        SpaceKind::User => Ok(space),
        SpaceKind::Fullscreen => Err("Full-screen apps keep their own name".into()),
    }
}

/// Where Go to takes the user: a numbered desktop (pressing ⌃N), or a full-screen app's space, which has
/// no number. Native code raises that app's full-screen window and macOS switches to its space.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GoToTarget {
    Desktop(u8),
    Fullscreen,
}

/// Decides whether a switch can run and how. Each refusal is a reason the launcher and drawer show.
pub fn plan_go_to(snapshot: Option<&SpaceSnapshot>, uuid: &str) -> Result<GoToTarget, GoToRefusal> {
    let snapshot = snapshot
        .filter(|snapshot| snapshot.flags.available)
        .ok_or(GoToRefusal::Unavailable)?;
    if !snapshot.flags.accessibility {
        return Err(GoToRefusal::Accessibility);
    }
    let space = find_space(Some(snapshot), uuid).ok_or(GoToRefusal::Unavailable)?;
    if space.kind == SpaceKind::Fullscreen {
        // Raising the window needs Accessibility only (checked above); there is no shortcut to check.
        return Ok(GoToTarget::Fullscreen);
    }
    // ⌃N follows macOS's numbering across displays, so the check and the key use the global number.
    if !(1..=SHORTCUT_COUNT as u32).contains(&space.global_index) {
        return Err(GoToRefusal::OutOfRange);
    }
    let number = space.global_index as u8;
    match snapshot.shortcuts[usize::from(number) - 1] {
        ShortcutState::On => Ok(GoToTarget::Desktop(number)),
        ShortcutState::Off => Err(GoToRefusal::ShortcutOff),
        ShortcutState::Changed => Err(GoToRefusal::ShortcutChanged),
    }
}

/// One "Go to desktop" row the launcher lists. `reason` is why Go to cannot run from the launcher,
/// or None when it can.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LauncherRow {
    pub uuid: String,
    pub name: String,
    /// The desktop's number on its own display, shown as "Desktop N". Zero for a full-screen app.
    pub index: u32,
    pub fullscreen: bool,
    pub reason: Option<GoToRefusal>,
}

/// The launcher's Go to rows: desktops and full-screen apps that are not current on their display.
/// Nothing is listed unless Desktops is on and the space list is available.
pub fn launcher_rows(state: &DesktopsState, snapshot: Option<&SpaceSnapshot>) -> Vec<LauncherRow> {
    let Some(snapshot) = snapshot.filter(|snapshot| state.enabled && snapshot.flags.available)
    else {
        return Vec::new();
    };
    snapshot
        .displays
        .iter()
        .flat_map(|display| display.spaces.iter())
        .filter(|space| !space.current)
        .map(|space| LauncherRow {
            uuid: space.uuid.clone(),
            name: desktop_status(space, state).name,
            index: space.index,
            fullscreen: space.kind == SpaceKind::Fullscreen,
            reason: plan_go_to(Some(snapshot), &space.uuid).err(),
        })
        .collect()
}

/// Whether native code should run: the switch is on and the licence is Active.
fn native_should_run(state: &DesktopsState, licensed: bool) -> bool {
    state.enabled && licensed
}

/// The launcher's rows from the managed runtime. Nothing is listed while the switch is off or the
/// licence is not Active, and before the runtime is managed. Otherwise the Accessibility and shortcut
/// states are read again first, so each row's reason is current.
pub fn launcher_rows_for<R: Runtime>(app: &AppHandle<R>) -> Vec<LauncherRow> {
    let Some(runtime) = app.try_state::<DesktopsRuntime>() else {
        return Vec::new();
    };
    if !native_should_run(&read_state(&runtime), runtime.is_licensed()) {
        return Vec::new();
    }
    native::refresh();
    launcher_rows(&read_state(&runtime), read_snapshot(&runtime).as_ref())
}

/// Opens a System Settings pane for a refusal, the way the permission links do. Errors are ignored:
/// the notice already says which pane is opening.
fn open_settings_quietly(pane: &str) {
    if cfg!(target_os = "macos") {
        let _ = crate::open_settings_pane(pane);
    }
}

/// Goes to a desktop from the launcher. Returns the notice (code and message) when it cannot run,
/// and opens the System Settings pane that fixes a missing permission or shortcut. Notices name no
/// desktop. While the licence is not Active it does nothing and returns None. A malformed UUID gets
/// the unavailable notice.
pub fn run_from_launcher<R: Runtime>(
    app: &AppHandle<R>,
    uuid: &str,
) -> Option<(&'static str, &'static str)> {
    if app
        .try_state::<DesktopsRuntime>()
        .is_some_and(|runtime| !runtime.is_licensed())
    {
        return None;
    }
    let refusal = if valid_uuid(uuid) {
        launcher_go_to(app, uuid).err()?
    } else {
        GoToRefusal::Unavailable
    };
    let (code, message, pane) = refusal.notice();
    if let Some(pane) = pane {
        open_settings_quietly(pane);
    }
    Some((code, message))
}

/// The name of the current desktop, for the Quick controls row. The snapshot does not say which
/// screen is active, so the first display's current space is used.
pub fn current_name<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    app.try_state::<DesktopsRuntime>()?;
    let status = status(app);
    if !(status.enabled && status.flags.available) {
        return None;
    }
    status
        .displays
        .iter()
        .flat_map(|display| display.spaces.iter())
        .find(|space| space.space.current)
        .map(|space| space.name.clone())
}

/// Go to for one desktop, from the launcher. Refused while the licence is not Active.
fn go_to_space(runtime: &DesktopsRuntime, uuid: &str) -> Result<(), GoToRefusal> {
    // A launcher action can still run after Desktops was turned off, so the saved switch is checked too.
    if !native_should_run(&read_state(runtime), runtime.is_licensed()) {
        return Err(GoToRefusal::Unavailable);
    }
    // The list is read again first, so a shortcut turned on since the last read is seen.
    native::refresh();
    let snapshot = read_snapshot(runtime);
    match plan_go_to(snapshot.as_ref(), uuid)? {
        GoToTarget::Desktop(number) => native::go_to(number),
        GoToTarget::Fullscreen => native::go_to_fullscreen(uuid),
    }
}

/// Go to from the launcher. Does not read desktops state unless the runtime is managed.
fn launcher_go_to<R: Runtime>(app: &AppHandle<R>, uuid: &str) -> Result<(), GoToRefusal> {
    match app.try_state::<DesktopsRuntime>() {
        Some(runtime) => go_to_space(&runtime, uuid),
        None => Err(GoToRefusal::Unavailable),
    }
}

/// Reads bytes from native code as UTF-8 text no longer than `cap` bytes. None for a bad length, a
/// bad encoding or an over-long value. Plain so the tests can run it on any input.
#[cfg_attr(not(all(target_os = "macos", not(test))), allow(dead_code))]
pub fn text(bytes: &[u8], cap: usize) -> Option<&str> {
    if bytes.len() > cap {
        return None;
    }
    std::str::from_utf8(bytes).ok()
}

/// Turns the space list native code sends into a snapshot. Anything that does not parse is unavailable,
/// and a parsed list is checked by `sanitize_snapshot`.
#[cfg_attr(not(all(target_os = "macos", not(test))), allow(dead_code))]
pub fn parse_space_list(json: &str) -> SpaceSnapshot {
    serde_json::from_str::<SpaceSnapshot>(json)
        .map(sanitize_snapshot)
        .unwrap_or_else(|_| unavailable_snapshot())
}

fn unavailable_snapshot() -> SpaceSnapshot {
    SpaceSnapshot {
        flags: SnapshotFlags::default(),
        complete: false,
        shortcuts: [ShortcutState::Off; SHORTCUT_COUNT],
        displays: Vec::new(),
    }
}

/// Applies the caps and the UUID form to a list from native code. A display or space over a cap, or an
/// invalid entry, is dropped and the list is marked incomplete, so it can never forget a name. The app
/// name of a full-screen space is capped too.
pub fn sanitize_snapshot(snapshot: SpaceSnapshot) -> SpaceSnapshot {
    let mut complete = snapshot.complete;
    if snapshot.displays.len() > MAX_DISPLAYS {
        complete = false;
    }
    let displays = snapshot
        .displays
        .into_iter()
        .take(MAX_DISPLAYS)
        .map(|display| {
            let identifier = &display.header.identifier;
            if !valid_display_identifier(identifier) {
                complete = false;
            }
            let mut spaces = Vec::new();
            for space in display.spaces {
                if !valid_uuid(&space.uuid) {
                    complete = false;
                    continue;
                }
                if spaces.len() == MAX_SPACES_PER_DISPLAY {
                    complete = false;
                    break;
                }
                spaces.push(Space {
                    app_name: space
                        .app_name
                        .map(|name| name.chars().take(MAX_APP_NAME_CHARS).collect()),
                    ..space
                });
            }
            Display {
                header: display.header,
                spaces,
            }
        })
        .collect();
    SpaceSnapshot {
        flags: snapshot.flags,
        complete,
        shortcuts: snapshot.shortcuts,
        displays,
    }
}

/// Native reading, drawing and switching. On macOS (not tests) the real module talks to
/// `macos-desktops.swift`; elsewhere and in tests the stub is used and never switches.
#[cfg(not(all(target_os = "macos", not(test))))]
mod native {
    use tauri::{AppHandle, Runtime};

    use super::GoToRefusal;

    pub fn start<R: Runtime>(_app: &AppHandle<R>) {
        #[cfg(test)]
        {
            STARTS.with(|starts| *starts.borrow_mut() += 1);
            // A test can change the licence while native code starts, as a licence change on another thread can.
            let hook = DURING_START.with(|slot| slot.borrow_mut().take());
            if let Some(hook) = hook {
                hook();
            }
        }
    }

    pub fn stop() {
        #[cfg(test)]
        {
            STOPS.with(|stops| *stops.borrow_mut() += 1);
        }
    }

    /// Returns 0 when the model was accepted, as the macOS side does.
    pub fn update(_model_json: &str) -> i32 {
        #[cfg(test)]
        {
            // A test can make a newer publish land during this push. The push is recorded after the hook
            // runs, so a push that finishes last is the one the native side keeps.
            let hook = DURING_PUSH.with(|slot| slot.borrow_mut().take());
            if let Some(hook) = hook {
                hook();
            }
            PUSHED.with(|pushed| pushed.borrow_mut().push(_model_json.to_string()));
        }
        0
    }

    #[cfg(test)]
    thread_local! {
        /// Every model pushed on this thread, in the order the native side would finish applying them.
        pub static PUSHED: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
        /// Runs once, during the next push.
        pub static DURING_PUSH: std::cell::RefCell<Option<Box<dyn FnOnce()>>> =
            const { std::cell::RefCell::new(None) };
    }

    pub fn refresh() {
        #[cfg(test)]
        {
            REFRESH_CALLS.with(|calls| *calls.borrow_mut() += 1);
        }
    }

    pub fn go_to(_index: u8) -> Result<(), GoToRefusal> {
        #[cfg(test)]
        GO_TO_CALLS.with(|calls| calls.borrow_mut().push(_index));
        Err(GoToRefusal::Unavailable)
    }

    pub fn go_to_fullscreen(_uuid: &str) -> Result<(), GoToRefusal> {
        #[cfg(test)]
        GO_TO_FULLSCREEN_CALLS.with(|calls| calls.borrow_mut().push(_uuid.to_string()));
        Err(GoToRefusal::Unavailable)
    }

    #[cfg(test)]
    thread_local! {
        /// Every desktop number native code was asked to switch to on this thread.
        pub static GO_TO_CALLS: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
        /// Every full-screen space native code was asked to go to on this thread.
        pub static GO_TO_FULLSCREEN_CALLS: std::cell::RefCell<Vec<String>> = const { std::cell::RefCell::new(Vec::new()) };
        /// How many times native code was asked to read the desktops again on this thread.
        pub static REFRESH_CALLS: std::cell::RefCell<u32> = const { std::cell::RefCell::new(0) };
        /// How many times native code was started on this thread.
        pub static STARTS: std::cell::RefCell<u32> = const { std::cell::RefCell::new(0) };
        /// How many times native code was stopped on this thread.
        pub static STOPS: std::cell::RefCell<u32> = const { std::cell::RefCell::new(0) };
        /// Runs once, while the next start is in progress.
        pub static DURING_START: std::cell::RefCell<Option<Box<dyn FnOnce()>>> =
            const { std::cell::RefCell::new(None) };
    }
}

#[cfg(all(target_os = "macos", not(test)))]
mod native {
    use std::sync::{Once, OnceLock};

    use tauri::{AppHandle, Manager, Runtime};

    use super::{GoToRefusal, MAX_NATIVE_PAYLOAD_BYTES};

    /// Where the Swift callbacks land. Implemented for every app handle, so the callbacks need no runtime type.
    trait Sink: Send + Sync {
        fn space_list(&self, json: &str);
        fn rename(&self, uuid: &str, name: &str) -> bool;
        fn color(&self, uuid: &str, color: &str) -> bool;
        fn banner(&self, enabled: bool) -> bool;
        fn report(&self);
        fn licensed(&self) -> bool;
    }

    static SINK: OnceLock<Box<dyn Sink>> = OnceLock::new();
    static REGISTERED: Once = Once::new();
    /// Names and colours from Swift are checked by the same validators as the commands, and capped here first.
    const MAX_TEXT_BYTES: usize = 256;
    /// The return codes the rename and colour callbacks give Swift.
    const ACCEPTED: i32 = 0;
    const REFUSED: i32 = 1;

    impl<R: Runtime> Sink for AppHandle<R> {
        fn space_list(&self, json: &str) {
            // accept_snapshot publishes the status, and only when it changed.
            let _ = super::accept_snapshot(self, super::parse_space_list(json));
        }

        fn rename(&self, uuid: &str, name: &str) -> bool {
            // A change publishes the new status itself.
            super::rename_space(self, uuid, name).is_ok()
        }

        fn color(&self, uuid: &str, color: &str) -> bool {
            super::color_space(self, uuid, color).is_ok()
        }

        fn banner(&self, enabled: bool) -> bool {
            super::banner_set(self, enabled).is_ok()
        }

        fn report(&self) {
            report_unavailable(self);
        }

        fn licensed(&self) -> bool {
            let licensed = self
                .try_state::<super::DesktopsRuntime>()
                .is_some_and(|runtime| runtime.is_licensed());
            if !licensed {
                // The drawer's button handler is still running on the main thread, so the item is
                // stopped from another thread once it returns.
                let app = self.clone();
                std::thread::spawn(move || super::licence_changed(&app));
            }
            licensed
        }
    }

    /// The "Report this" link in the drawer's unavailable state. Opens the main window and asks it to
    /// open Help & feedback with the macOS version. No desktop names leave this function.
    fn report_unavailable<R: Runtime>(app: &AppHandle<R>) {
        let licensed = app
            .try_state::<super::DesktopsRuntime>()
            .is_some_and(|runtime| runtime.is_licensed());
        if !licensed {
            return;
        }
        let version = macos_version();
        let _ = tauri::Emitter::emit(
            app,
            "quick-access",
            serde_json::json!({"action": "report-desktops", "osVersion": version}),
        );
        crate::show_main_window(app);
    }

    /// The macOS product version from `sw_vers`, or "unknown" when it is empty after sanitising.
    fn macos_version() -> String {
        crate::support_ticket::sanitize_field(
            &crate::command_output_field("/usr/bin/sw_vers", &["-productVersion"]),
            "unknown",
            20,
            ".",
        )
    }

    unsafe extern "C" {
        fn officekit_desktops_set_change_callback(callback: extern "C" fn(*const u8, u64));
        fn officekit_desktops_set_rename_callback(
            callback: extern "C" fn(*const u8, u64, *const u8, u64) -> i32,
        );
        fn officekit_desktops_set_color_callback(
            callback: extern "C" fn(*const u8, u64, *const u8, u64) -> i32,
        );
        fn officekit_desktops_set_banner_callback(callback: extern "C" fn(i32) -> i32);
        fn officekit_desktops_set_report_callback(callback: extern "C" fn());
        fn officekit_desktops_set_licensed_callback(callback: extern "C" fn() -> i32);
        fn officekit_desktops_start();
        fn officekit_desktops_stop();
        fn officekit_desktops_refresh();
        fn officekit_desktops_update(model: *const u8, length: u64) -> i32;
        fn officekit_desktops_go_to(index: i32) -> i32;
        fn officekit_desktops_go_to_fullscreen(uuid: *const u8, length: u64) -> i32;
    }

    /// The bytes a callback carries. None when the length is over the cap or the pointer is null for a
    /// non-empty value.
    fn raw_bytes<'a>(bytes: *const u8, length: u64, cap: usize) -> Option<&'a [u8]> {
        if length > cap as u64 {
            return None;
        }
        if bytes.is_null() {
            return (length == 0).then_some(&[]);
        }
        Some(unsafe { std::slice::from_raw_parts(bytes, length as usize) })
    }

    /// Reads the two texts a rename or colour callback carries. Either one failing the cap or the
    /// UTF-8 check drops the whole call.
    fn pair<'a>(first: (*const u8, u64), second: (*const u8, u64)) -> Option<(&'a str, &'a str)> {
        Some((
            super::text(raw_bytes(first.0, first.1, MAX_TEXT_BYTES)?, MAX_TEXT_BYTES)?,
            super::text(
                raw_bytes(second.0, second.1, MAX_TEXT_BYTES)?,
                MAX_TEXT_BYTES,
            )?,
        ))
    }

    extern "C" fn on_space_list(bytes: *const u8, length: u64) {
        if let Some(sink) = SINK.get() {
            let json = raw_bytes(bytes, length, MAX_NATIVE_PAYLOAD_BYTES)
                .and_then(|bytes| super::text(bytes, MAX_NATIVE_PAYLOAD_BYTES))
                .unwrap_or("");
            sink.space_list(json);
        }
    }

    extern "C" fn on_rename(uuid: *const u8, uuid_len: u64, name: *const u8, name_len: u64) -> i32 {
        let (Some(sink), Some((uuid, name))) =
            (SINK.get(), pair((uuid, uuid_len), (name, name_len)))
        else {
            return REFUSED;
        };
        if sink.rename(uuid, name) {
            ACCEPTED
        } else {
            REFUSED
        }
    }

    extern "C" fn on_color(
        uuid: *const u8,
        uuid_len: u64,
        color: *const u8,
        color_len: u64,
    ) -> i32 {
        let (Some(sink), Some((uuid, color))) =
            (SINK.get(), pair((uuid, uuid_len), (color, color_len)))
        else {
            return REFUSED;
        };
        if sink.color(uuid, color) {
            ACCEPTED
        } else {
            REFUSED
        }
    }

    /// Returns 0 while the licence is Active and 1 otherwise. The drawer asks before its Go to.
    extern "C" fn on_licensed() -> i32 {
        match SINK.get() {
            Some(sink) if sink.licensed() => ACCEPTED,
            _ => REFUSED,
        }
    }

    /// Returns 0 when the choice was saved, 1 when it was not, so native code can restore its switch.
    extern "C" fn on_banner(enabled: i32) -> i32 {
        match SINK.get() {
            Some(sink) if sink.banner(enabled != 0) => ACCEPTED,
            _ => REFUSED,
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
            officekit_desktops_set_licensed_callback(on_licensed);
        });
        unsafe { officekit_desktops_start() }
    }

    pub fn stop() {
        unsafe { officekit_desktops_stop() }
    }

    /// Hands the merged status to the drawer. Swift keeps it and redraws what it shows. Returns the
    /// code Swift gives: 0 when accepted.
    pub fn update(model_json: &str) -> i32 {
        unsafe { officekit_desktops_update(model_json.as_ptr(), model_json.len() as u64) }
    }

    /// Asks Swift to read Accessibility and the shortcut states again and send the space list. Swift
    /// does nothing while it is stopped.
    pub fn refresh() {
        unsafe { officekit_desktops_refresh() }
    }

    /// Asks Swift to go to desktop `index` (its global number). The code is mapped by `GoToRefusal::from_code`.
    pub fn go_to(index: u8) -> Result<(), GoToRefusal> {
        let code = unsafe { officekit_desktops_go_to(i32::from(index)) };
        GoToRefusal::from_code(code)
    }

    /// Asks Swift to raise the full-screen window of the app that owns space `uuid`; macOS then
    /// switches to that space. Swift reads the space list again to find the owner.
    pub fn go_to_fullscreen(uuid: &str) -> Result<(), GoToRefusal> {
        let code = unsafe { officekit_desktops_go_to_fullscreen(uuid.as_ptr(), uuid.len() as u64) };
        GoToRefusal::from_code(code)
    }
}

/// The settings file name for a temporary copy: unique per save, so two processes never share one.
fn temporary_name() -> String {
    format!(".desktops-{}.tmp", uuid::Uuid::new_v4())
}

/// Moves an unreadable file aside, so the next save cannot destroy the only copy. The first copy is
/// `desktops.json.bad`; a later one takes the first free `desktops.json.bad.N`, so no copy is replaced.
/// A failed move is reported on stderr and the file stays where it is.
fn set_aside(path: &Path) {
    const MAX_COPIES: u32 = 100;
    let aside = (0..MAX_COPIES)
        .map(|n| match n {
            0 => path.with_file_name(format!("{SETTINGS_FILE}.bad")),
            n => path.with_file_name(format!("{SETTINGS_FILE}.bad.{n}")),
        })
        .find(|candidate| !candidate.exists());
    let Some(aside) = aside else {
        eprintln!("OfficeKit could not set aside the Desktops settings file: no free name");
        return;
    };
    if let Err(error) = std::fs::rename(path, &aside) {
        eprintln!("OfficeKit could not set aside the Desktops settings file: {error}");
    }
}

/// Reads the saved file. A missing file gives the defaults. A file that is unreadable, oversized,
/// corrupt or from a newer version is set aside as `.bad` and the defaults are used. Entries that fail
/// the validators are reset or dropped one by one, so one bad entry does not cost the others.
pub fn load(directory: &Path) -> DesktopsState {
    let path = directory.join(SETTINGS_FILE);
    let Ok(metadata) = std::fs::metadata(&path) else {
        return DesktopsState::default();
    };
    let parsed = if !metadata.is_file() || metadata.len() > MAX_SETTINGS_BYTES {
        None
    } else {
        std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<DesktopsState>(&bytes).ok())
            .filter(|state| {
                state.version <= SETTINGS_VERSION && state.names.len() <= MAX_NAMED_DESKTOPS
            })
    };
    match parsed {
        Some(state) => normalized(state),
        None => {
            set_aside(&path);
            DesktopsState::default()
        }
    }
}

/// Keeps each entry that passes the validators, lower-cases its key, and resets what does not pass.
/// The colour `purple` that earlier builds stored is the violet colour.
fn normalized(mut state: DesktopsState) -> DesktopsState {
    let mut names = BTreeMap::new();
    for (uuid, mut entry) in state.names {
        if !valid_uuid(&uuid) {
            continue;
        }
        entry.name = valid_name(&entry.name).unwrap_or_default();
        if entry.color == "purple" {
            entry.color = "violet".into();
        }
        if !valid_color(&entry.color) {
            entry.color = String::new();
        }
        if entry.display.chars().count() > MAX_IDENTIFIER_CHARS {
            entry.display = String::new();
        }
        names.insert(key(&uuid), entry);
    }
    state.names = names;
    state
}

/// Writes the file atomically: a unique temporary file is written and synced, then renamed over the
/// saved file. A failed write removes the temporary file. A save that would exceed the cap is refused,
/// so the next launch never reads a file it would have to throw away. The directory must exist
/// (`restore` makes it).
pub fn save(directory: &Path, state: &DesktopsState) -> Result<(), String> {
    let failed = || "Could not save Desktops".to_string();
    let bytes = serde_json::to_vec(state).map_err(|_| failed())?;
    if bytes.len() as u64 > MAX_SETTINGS_BYTES {
        return Err("Too many desktop names to save".into());
    }
    let temporary = directory.join(temporary_name());
    let written = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)?;
        file.write_all(&bytes)?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&temporary, directory.join(SETTINGS_FILE))
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    written.map_err(|_| failed())
}

/// Creates the runtime's folder, loads the saved choice and starts native code when it should run.
pub fn restore(app: &AppHandle) {
    let runtime = app.state::<DesktopsRuntime>();
    let directory = app.path().app_data_dir().ok();
    if let Some(directory) = directory.as_ref() {
        let _ = std::fs::create_dir_all(directory);
    }
    if let (Some(directory), Ok(mut state)) = (directory.as_ref(), runtime.state.lock()) {
        *state = load(directory);
    }
    if let Ok(mut slot) = runtime.directory.lock() {
        *slot = directory;
    };
    drop(runtime);
    recover_unfinished_start(app);
    reconcile_native(app);
    watch_licence(app.clone());
}

/// The start mark's path, when the settings folder is known.
fn start_mark(runtime: &DesktopsRuntime) -> Option<PathBuf> {
    let directory = runtime.directory.lock().ok()?.clone()?;
    Some(directory.join(START_MARK_FILE))
}

/// A start that did not finish last time (the private calls ended the process, as a changed signature
/// after a macOS update can) turns the switch off and saves it, so the app does not end the same way at
/// every launch. The user can turn Desktops on again; a start that fails again turns it off again.
/// Returns true when it turned the switch off.
fn recover_unfinished_start<R: Runtime>(app: &AppHandle<R>) -> bool {
    let runtime = app.state::<DesktopsRuntime>();
    let Some(mark) = start_mark(&runtime).filter(|mark| mark.exists()) else {
        return false;
    };
    drop(runtime);
    // The switch is saved off before the mark goes, so a failed save leaves the mark for the next launch.
    let saved = change(app, |state| {
        state.set_enabled(false);
        Ok(())
    })
    .is_ok();
    if saved {
        let _ = std::fs::remove_file(&mark);
    } else {
        // Nothing starts at this launch even so: the switch is turned off in memory.
        let runtime = app.state::<DesktopsRuntime>();
        let mut state = match runtime.state.lock() {
            Ok(state) => state,
            Err(poisoned) => poisoned.into_inner(),
        };
        state.set_enabled(false);
    }
    true
}

/// Counts a native start in. The first one in writes the start mark. Fail-open: without a writable
/// folder the start goes ahead unguarded.
fn begin_start(runtime: &DesktopsRuntime) {
    let mut starting = match runtime.starting.lock() {
        Ok(starting) => starting,
        Err(poisoned) => poisoned.into_inner(),
    };
    if *starting == 0 {
        if let Some(mark) = start_mark(runtime) {
            let _ = std::fs::write(mark, b"");
        }
    }
    *starting += 1;
}

/// Counts a native start out. The last one out removes the start mark: every start's read ran without
/// ending the process.
fn end_start(runtime: &DesktopsRuntime) {
    let mut starting = match runtime.starting.lock() {
        Ok(starting) => starting,
        Err(poisoned) => poisoned.into_inner(),
    };
    *starting = starting.saturating_sub(1);
    if *starting == 0 {
        if let Some(mark) = start_mark(runtime) {
            let _ = std::fs::remove_file(mark);
        }
    }
}

/// Starts or stops native code to match the saved switch and the licence. Every start goes through here.
/// Native start runs outside any lock, so a disable or a lapse can land while it runs: the condition is read
/// again after the start, and native code is stopped when it no longer holds. (A lock held across the start
/// could deadlock: native start waits for the main thread, which can be waiting to save the switch.)
fn reconcile_native<R: Runtime>(app: &AppHandle<R>) {
    let runtime = app.state::<DesktopsRuntime>();
    let should_run = || native_should_run(&read_state(&runtime), runtime.is_licensed());
    if should_run() {
        begin_start(&runtime);
        native::start(app);
        // The start's read ran without ending the process.
        end_start(&runtime);
        if should_run() {
            return;
        }
    }
    native::stop();
    clear_snapshot(&runtime);
    publish(app);
}

/// How often the licence is read again. The licence gate reports a change of its stored state, but not an
/// Active licence passing its expiry time, so this bounds how long the item can outlive the licence.
const LICENCE_RECHECK: std::time::Duration = std::time::Duration::from_secs(60);

/// Reads the licence every `LICENCE_RECHECK` for the life of the app and starts or stops native code
/// when the answer changes.
fn watch_licence(app: AppHandle) {
    std::thread::spawn(move || {
        let runtime = app.state::<DesktopsRuntime>();
        run_licence_watch(
            || {
                std::thread::sleep(LICENCE_RECHECK);
                true
            },
            || runtime.is_licensed(),
            || licence_changed(&app),
        );
    });
}

/// Reads `licensed` once and calls `changed` once, so native code matches the licence however it was
/// started (a licence can lapse between `restore` starting native code and this first read). Then, after
/// each `wait` that returns true, reads `licensed` and calls `changed` when the answer differs from the
/// last one. Stops when `wait` returns false.
fn run_licence_watch(
    mut wait: impl FnMut() -> bool,
    mut licensed: impl FnMut() -> bool,
    mut changed: impl FnMut(),
) {
    // The first read comes before the reconcile: a lapse after it is a change the loop still sees.
    let mut last = licensed();
    changed();
    while wait() {
        let now = licensed();
        if now != last {
            changed();
            last = now;
        }
    }
}

/// Called when the licence changes. Starts native code when Desktops is on and the licence is now
/// Active, and stops it and forgets the space list otherwise.
pub fn licence_changed<R: Runtime>(app: &AppHandle<R>) {
    // The licence gate can report a change before Desktops is set up.
    if app.try_state::<DesktopsRuntime>().is_none() {
        return;
    }
    forget_published(app);
    reconcile_native(app);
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

fn clear_snapshot(runtime: &DesktopsRuntime) {
    if let Ok(mut slot) = runtime.snapshot.lock() {
        *slot = None;
    }
}

/// Applies one change to a copy, saves it, keeps it, and publishes the status. The file is written
/// without the state lock held; `commit` keeps two changes from interleaving.
fn change<R: Runtime>(
    app: &AppHandle<R>,
    apply: impl FnOnce(&mut DesktopsState) -> Result<(), String>,
) -> Result<(), String> {
    let runtime = app.state::<DesktopsRuntime>();
    {
        let _commit = runtime
            .commit
            .lock()
            .map_err(|_| "Desktops is unavailable".to_string())?;
        let mut next = read_state(&runtime);
        apply(&mut next)?;
        if let Ok(directory) = runtime.directory.lock() {
            if let Some(directory) = directory.as_ref() {
                save(directory, &next)?;
            }
        }
        *runtime
            .state
            .lock()
            .map_err(|_| "Desktops is unavailable".to_string())? = next;
    }
    publish(app);
    Ok(())
}

/// Computes the merged status, and when it differs from the last one published, keeps it and pushes it
/// to native code. The status is computed under the `published` lock, so two publishes cannot store an
/// older status after a newer one. Native code is called without that lock, because it may call back
/// into Rust on the main thread. Returns whether the status changed.
fn publish<R: Runtime>(app: &AppHandle<R>) -> bool {
    let runtime = app.state::<DesktopsRuntime>();
    let mut next = {
        let mut last = runtime
            .published
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        let next = status(app);
        if last.as_ref() == Some(&next) {
            return false;
        }
        *last = Some(next.clone());
        next
    };
    // The push runs without the lock, because native code may call back into Rust on the main thread.
    // A status stored while a push is in flight is pushed after it, so native code always ends on the
    // last status, even when the older push lands last.
    for _ in 0..MAX_PUBLISH_PUSHES {
        if !native_should_run(&read_state(&runtime), runtime.is_licensed()) {
            return true;
        }
        let pushed = serde_json::to_string(&next)
            .ok()
            .filter(|json| json.len() <= MAX_NATIVE_PAYLOAD_BYTES)
            .is_some_and(|json| native::update(&json) == 0);
        if !pushed {
            // Native code does not have this model, so the next publish sends it again.
            forget_published(app);
            return true;
        }
        let latest = runtime
            .published
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone();
        match latest {
            Some(latest) if latest != next => next = latest,
            _ => return true,
        }
    }
    // The status kept changing under every push: stop here and send the model again on the next publish.
    forget_published(app);
    true
}

/// Forgets the last published status, so the next publish sends the model again. Used when the
/// native side starts or stops, because it holds no model of its own while stopped.
fn forget_published<R: Runtime>(app: &AppHandle<R>) {
    if let Ok(mut last) = app.state::<DesktopsRuntime>().published.lock() {
        *last = None;
    }
}

/// Renames a user desktop after checking that it is in the current list. The display it is on is
/// recorded with the name.
#[cfg_attr(not(all(target_os = "macos", not(test))), allow(dead_code))]
fn rename_space<R: Runtime>(app: &AppHandle<R>, uuid: &str, name: &str) -> Result<(), String> {
    let runtime = app.state::<DesktopsRuntime>();
    check_user_space(&runtime, uuid)?;
    let display = display_identifier(read_snapshot(&runtime).as_ref(), uuid).unwrap_or_default();
    change(app, |state| {
        state.rename(uuid, name)?;
        state.remember_display(uuid, &display);
        Ok(())
    })
}

/// Sets the colour of a user desktop after checking that it is in the current list.
#[cfg_attr(not(all(target_os = "macos", not(test))), allow(dead_code))]
fn color_space<R: Runtime>(app: &AppHandle<R>, uuid: &str, color: &str) -> Result<(), String> {
    let runtime = app.state::<DesktopsRuntime>();
    check_user_space(&runtime, uuid)?;
    let display = display_identifier(read_snapshot(&runtime).as_ref(), uuid).unwrap_or_default();
    change(app, |state| {
        state.set_color(uuid, color)?;
        state.remember_display(uuid, &display);
        Ok(())
    })
}

/// Sets the banner choice. Refused while the licence is not Active.
#[cfg_attr(not(all(target_os = "macos", not(test))), allow(dead_code))]
fn banner_set<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    if !app.state::<DesktopsRuntime>().is_licensed() {
        return Err(LICENSE_REQUIRED.into());
    }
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

/// Turns the menu-bar item on or off. Turning it on starts native code only while the licence is
/// Active. Off also forgets the last space list.
pub fn set_enabled<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    // Native code starts with no model, so the first status after a switch is always sent.
    forget_published(app);
    change(app, |state| {
        state.set_enabled(enabled);
        Ok(())
    })?;
    reconcile_native(app);
    Ok(())
}

/// Stores a newer space list from native code. A removed desktop has its name forgotten, but only
/// when the list is complete and its display is still listed. The status is published even when the
/// forget cannot be saved, so native code never keeps the previous model.
#[cfg_attr(not(all(target_os = "macos", not(test))), allow(dead_code))]
pub fn accept_snapshot<R: Runtime>(
    app: &AppHandle<R>,
    snapshot: SpaceSnapshot,
) -> Result<(), String> {
    let runtime = app.state::<DesktopsRuntime>();
    // A read that arrives after the switch went off, or without a licence, is a delayed one: it is ignored.
    if !native_should_run(&read_state(&runtime), runtime.is_licensed()) {
        return Ok(());
    }
    let snapshot = sanitize_snapshot(snapshot);
    let live = live_spaces(&snapshot);
    let changes = live.as_ref().is_some_and(|live| {
        let mut probe = read_state(&runtime);
        // Both run on the probe: a display can be recorded and a name forgotten from the same list.
        let adopted = probe.adopt_displays(live);
        let forgot = probe.forget_missing(live);
        adopted || forgot
    });
    if let Ok(mut slot) = runtime.snapshot.lock() {
        *slot = Some(snapshot);
    }
    match live {
        Some(live) if changes => {
            let result = change(app, |state| {
                state.adopt_displays(&live);
                state.forget_missing(&live);
                Ok(())
            });
            if result.is_err() {
                publish(app);
            }
            result
        }
        _ => {
            publish(app);
            Ok(())
        }
    }
}

/// A UUID the rename or colour change may use: Desktops must be licensed, the UUID valid and in the
/// current list, and the space a user desktop.
fn check_user_space(runtime: &DesktopsRuntime, uuid: &str) -> Result<(), String> {
    if !runtime.is_licensed() {
        return Err(LICENSE_REQUIRED.into());
    }
    if !valid_uuid(uuid) {
        return Err("Choose a desktop from the list".into());
    }
    let snapshot = read_snapshot(runtime);
    user_space(snapshot.as_ref(), uuid).map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    const UUID_A: &str = "6B2F4C1E-0A1B-4C2D-8E3F-123456789ABC";
    const UUID_B: &str = "11111111-2222-4333-8444-555555555555";
    const UUID_FULL: &str = "99999999-8888-4777-8666-555555555555";
    const DISPLAY_ONE: &str = "AAAAAAAA-1111-4222-8333-444444444444";
    const DISPLAY_TWO: &str = "BBBBBBBB-1111-4222-8333-444444444444";

    fn scratch(name: &str) -> PathBuf {
        let directory = std::env::temp_dir().join(format!("officekit-desktops-{name}"));
        let _ = std::fs::remove_dir_all(&directory);
        // `save` does not create the folder; `restore` does, so the tests make it the same way.
        std::fs::create_dir_all(&directory).unwrap();
        directory
    }

    /// The forget step `accept_snapshot` runs: nothing is forgotten when the list is unusable.
    fn forget(state: &mut DesktopsState, snapshot: &SpaceSnapshot) -> bool {
        live_spaces(snapshot).is_some_and(|live| state.forget_missing(&live))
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
            flags: SnapshotFlags {
                available: true,
                accessibility: true,
            },
            complete: true,
            shortcuts: [ShortcutState::On; SHORTCUT_COUNT],
            displays: vec![Display {
                header: DisplayHeader {
                    id: "display-1".into(),
                    name: "Built-in".into(),
                    identifier: DISPLAY_ONE.into(),
                },
                spaces,
            }],
        }
    }

    fn named(name: &str) -> Entry {
        Entry {
            name: name.into(),
            color: "teal".into(),
            display: String::new(),
        }
    }

    fn enabled_state() -> DesktopsState {
        let mut state = DesktopsState::default();
        state.set_enabled(true);
        state
    }

    /// A licensed runtime with the switch on, as a managed app has once the user turns Desktops on.
    fn enabled_runtime() -> DesktopsRuntime {
        let runtime = DesktopsRuntime::unlocked();
        *runtime.state.lock().unwrap() = enabled_state();
        runtime
    }

    #[test]
    fn defaults_are_off_with_the_banner_on_and_no_names() {
        let state = DesktopsState::default();
        assert!(!state.enabled && state.banner && state.names.is_empty());
        assert_eq!(state.version, SETTINGS_VERSION);
        let status = merged_status(&state, None);
        assert!(!status.enabled && status.banner && !status.flags.available);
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
        let leftovers = std::fs::read_dir(&directory)
            .unwrap()
            .filter_map(Result::ok)
            .filter(|entry| entry.file_name().to_string_lossy().ends_with(".tmp"))
            .count();
        assert_eq!(leftovers, 0, "a save leaves no temporary file behind");
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn a_missing_oversized_corrupt_or_over_full_file_gives_the_defaults() {
        let directory = scratch("bad");
        assert_eq!(load(&directory), DesktopsState::default());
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
    fn an_unreadable_or_newer_file_is_set_aside_before_the_defaults_are_used() {
        let directory = scratch("set-aside");
        std::fs::write(directory.join(SETTINGS_FILE), "not json").unwrap();
        assert_eq!(load(&directory), DesktopsState::default());
        assert!(!directory.join(SETTINGS_FILE).exists());
        assert_eq!(
            std::fs::read_to_string(directory.join(format!("{SETTINGS_FILE}.bad"))).unwrap(),
            "not json",
            "the unreadable copy is kept"
        );
        // A file from a newer OfficeKit is kept too, not read and overwritten.
        std::fs::write(
            directory.join(SETTINGS_FILE),
            r#"{"version":2,"enabled":true,"names":{}}"#,
        )
        .unwrap();
        assert_eq!(load(&directory), DesktopsState::default());
        assert!(directory.join(format!("{SETTINGS_FILE}.bad")).exists());
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn a_later_set_aside_keeps_the_earlier_copy() {
        let directory = scratch("set-aside-twice");
        std::fs::write(directory.join(SETTINGS_FILE), "not json").unwrap();
        assert_eq!(load(&directory), DesktopsState::default());
        std::fs::write(directory.join(SETTINGS_FILE), "{broken").unwrap();
        assert_eq!(load(&directory), DesktopsState::default());
        let copy = |name: &str| std::fs::read_to_string(directory.join(name)).unwrap();
        assert_eq!(
            copy(&format!("{SETTINGS_FILE}.bad")),
            "not json",
            "the first copy is not replaced"
        );
        assert_eq!(
            copy(&format!("{SETTINGS_FILE}.bad.1")),
            "{broken",
            "the second copy gets a fresh name"
        );
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn bad_entries_in_the_file_are_reset_one_by_one() {
        let directory = scratch("bad-entries");
        std::fs::write(
            directory.join(SETTINGS_FILE),
            format!(
                r#"{{"enabled":true,"banner":true,"names":{{
                    "{UUID_A}":{{"name":"Writing","color":"teal"}},
                    "not-a-uuid":{{"name":"Ghost","color":"teal"}},
                    "{UUID_B}":{{"name":"Bad\u0007name","color":"chartreuse"}},
                    "99999999-8888-4777-8666-555555555555":{{"name":"Old","color":"purple"}}
                }}}}"#
            ),
        )
        .unwrap();
        let loaded = load(&directory);
        assert!(loaded.enabled, "the good settings survive");
        assert_eq!(
            loaded.names.len(),
            3,
            "the key that is not a UUID is dropped"
        );
        assert_eq!(loaded.names[&key(UUID_A)].name, "Writing");
        assert_eq!(loaded.names[&key(UUID_B)].name, "");
        assert_eq!(
            loaded.names[&key(UUID_B)].color,
            "",
            "an unknown colour is reset"
        );
        assert_eq!(
            loaded.names[&key(UUID_FULL)].color,
            "violet",
            "a stored purple becomes violet"
        );
        let _ = std::fs::remove_dir_all(&directory);
    }

    #[test]
    fn a_save_is_refused_only_past_the_byte_cap_and_128_names_fit_under_it() {
        let directory = scratch("too-big");
        let mut state = DesktopsState::default();
        // Thirty-two 4-byte characters, the longest a name can be in bytes, on every desktop.
        let long = "🙂".repeat(MAX_NAME_CHARS);
        for index in 0..MAX_NAMED_DESKTOPS {
            state.names.insert(
                format!("{index:08}-0000-4000-8000-000000000000"),
                Entry {
                    name: long.clone(),
                    color: "violet".into(),
                    display: DISPLAY_ONE.into(),
                },
            );
        }
        assert!(
            save(&directory, &state).is_ok(),
            "128 full names fit the cap"
        );
        assert!(directory.join(SETTINGS_FILE).exists());
        // A display identifier far past any real one pushes the same entries over the cap.
        for entry in state.names.values_mut() {
            entry.display = "x".repeat(1000);
        }
        assert!(save(&directory, &state).is_err());
        assert!(!std::fs::read_dir(&directory)
            .unwrap()
            .filter_map(Result::ok)
            .any(|entry| entry.file_name().to_string_lossy().ends_with(".tmp")));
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
        assert!(valid_name(&"🙂".repeat(33)).is_err());
        assert!(valid_name("Notes\u{0007}").is_err());
        assert!(valid_name("two\nlines").is_err());
        assert!(valid_name("tab\there").is_err());
    }

    #[test]
    fn colours_are_the_eight_tokens_and_none_is_only_shown() {
        for colour in COLORS {
            assert!(valid_color(colour), "{colour}");
        }
        assert!(COLORS.contains(&"violet") && !COLORS.contains(&"purple"));
        for colour in ["Blue", "", "none", "cyan", "#ffffff", " red"] {
            assert!(!valid_color(colour), "{colour:?}");
        }
        let mut state = DesktopsState::default();
        assert!(
            state.set_color(UUID_A, "none").is_err(),
            "no swatch is 'none'"
        );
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
    fn a_rename_or_colour_that_the_command_path_refuses_changes_nothing() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let handle = app.handle();
        accept_snapshot(
            handle,
            snapshot_with(vec![
                user(UUID_A, 1, true),
                fullscreen(UUID_FULL, 2, Some("Keynote")),
            ]),
        )
        .unwrap();
        // A malformed UUID, an unlisted UUID, a full-screen space and an over-long name are refused.
        assert!(rename_space(handle, "not-a-uuid", "Mail").is_err());
        assert!(rename_space(handle, UUID_B, "Mail").is_err());
        assert!(rename_space(handle, UUID_FULL, "Mail").is_err());
        assert!(rename_space(handle, UUID_A, &"a".repeat(33)).is_err());
        assert!(color_space(handle, "not-a-uuid", "red").is_err());
        assert!(color_space(handle, UUID_FULL, "red").is_err());
        assert!(color_space(handle, UUID_A, "cyan").is_err());
        assert!(read_state(&app.state::<DesktopsRuntime>()).names.is_empty());
        // A valid rename of a listed user desktop goes through.
        assert!(rename_space(handle, UUID_A, "Writing").is_ok());
        assert_eq!(
            read_state(&app.state::<DesktopsRuntime>()).names[&key(UUID_A)].name,
            "Writing"
        );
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
        state.remember_display(UUID_A, DISPLAY_ONE);
        state.rename(UUID_B, "Mail").unwrap();
        state.remember_display(UUID_B, DISPLAY_ONE);

        let mut unavailable = snapshot_with(vec![user(UUID_A, 1, true)]);
        unavailable.flags.available = false;
        assert!(!forget(&mut state, &unavailable));
        let empty = snapshot_with(Vec::new());
        assert!(!forget(&mut state, &empty));
        assert_eq!(state.names.len(), 2);

        let reordered = snapshot_with(vec![user(UUID_B, 1, false), user(UUID_A, 2, true)]);
        assert!(
            !forget(&mut state, &reordered),
            "reordering forgets nothing"
        );
        assert_eq!(state.names.len(), 2);

        let removed = snapshot_with(vec![user(UUID_A, 1, true)]);
        assert!(forget(&mut state, &removed));
        assert!(state.names.contains_key(&key(UUID_A)));
        assert!(!state.names.contains_key(&key(UUID_B)));
    }

    #[test]
    fn a_display_with_an_empty_list_keeps_its_names() {
        // A complete list can carry a display with no desktops at all. That display is not evidence
        // that its names were removed.
        let mut state = DesktopsState::default();
        state.rename(UUID_B, "Mail").unwrap();
        state.remember_display(UUID_B, DISPLAY_TWO);
        let snapshot = SpaceSnapshot {
            displays: vec![
                Display {
                    header: DisplayHeader {
                        id: "display-1".into(),
                        name: "Built-in".into(),
                        identifier: DISPLAY_ONE.into(),
                    },
                    spaces: vec![user(UUID_A, 1, true)],
                },
                Display {
                    header: DisplayHeader {
                        id: "display-2".into(),
                        name: "External".into(),
                        identifier: DISPLAY_TWO.into(),
                    },
                    spaces: Vec::new(),
                },
            ],
            ..snapshot_with(Vec::new())
        };
        assert!(!forget(&mut state, &snapshot));
        assert!(state.names.contains_key(&key(UUID_B)));
    }

    #[test]
    fn a_truncated_list_forgets_nothing() {
        // A name past the sixteenth desktop must survive a list cut short by the caps.
        let mut state = DesktopsState::default();
        state.rename(UUID_B, "Design").unwrap();
        state.remember_display(UUID_B, DISPLAY_ONE);
        let mut truncated = snapshot_with(vec![user(UUID_A, 1, true)]);
        truncated.complete = false;
        assert!(!forget(&mut state, &truncated));
        assert!(state.names.contains_key(&key(UUID_B)));
        // The same list marked complete does forget it, which is the removal case.
        truncated.complete = true;
        assert!(forget(&mut state, &truncated));
    }

    #[test]
    fn a_disconnected_display_keeps_the_names_on_it() {
        let mut state = DesktopsState::default();
        state.rename(UUID_A, "Writing").unwrap();
        state.remember_display(UUID_A, DISPLAY_TWO);
        state.rename(UUID_B, "Mail").unwrap();
        state.remember_display(UUID_B, DISPLAY_ONE);
        // Only the first display is listed, as after an undock.
        let undocked = snapshot_with(vec![user(UUID_B, 1, true)]);
        assert!(!forget(&mut state, &undocked));
        assert!(state.names.contains_key(&key(UUID_A)));
        // A desktop removed from the display that is still listed is forgotten.
        let removed = snapshot_with(Vec::new());
        let _ = removed;
        let relisted = snapshot_with(vec![user(UUID_A, 1, true)]);
        assert!(forget(&mut state, &relisted));
        assert!(!state.names.contains_key(&key(UUID_B)));
        assert!(state.names.contains_key(&key(UUID_A)));
    }

    #[test]
    fn a_snapshot_over_the_caps_is_marked_incomplete_and_trimmed() {
        let mut many: Vec<Space> = (0..MAX_SPACES_PER_DISPLAY as u32 + 2)
            .map(|index| {
                user(
                    &format!("{index:08}-0000-4000-8000-000000000000"),
                    index + 1,
                    false,
                )
            })
            .collect();
        many.push(user("not-a-uuid", 99, false));
        let mut snapshot = snapshot_with(many);
        snapshot.displays[0].spaces[0].app_name = Some("x".repeat(200));
        let sanitized = sanitize_snapshot(snapshot);
        assert!(!sanitized.complete);
        assert_eq!(sanitized.displays[0].spaces.len(), MAX_SPACES_PER_DISPLAY);
        assert!(sanitized.displays[0]
            .spaces
            .iter()
            .all(|space| valid_uuid(&space.uuid)));
        assert_eq!(
            sanitized.displays[0].spaces[0]
                .app_name
                .as_deref()
                .map(|name| name.chars().count()),
            Some(MAX_APP_NAME_CHARS),
            "an app name is capped at 64 characters"
        );

        let mut crowded = snapshot_with(vec![user(UUID_A, 1, true)]);
        crowded.displays = (0..MAX_DISPLAYS + 1)
            .map(|index| Display {
                header: DisplayHeader {
                    id: format!("display-{index}"),
                    name: "Display".into(),
                    identifier: DISPLAY_ONE.into(),
                },
                spaces: Vec::new(),
            })
            .collect();
        let sanitized = sanitize_snapshot(crowded);
        assert!(!sanitized.complete);
        assert_eq!(sanitized.displays.len(), MAX_DISPLAYS);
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
        assert!(status.flags.available && status.flags.accessibility);
        let spaces = &status.displays[0].spaces;
        assert_eq!(spaces[0].name, "Writing");
        assert_eq!(
            spaces[0].color, "none",
            "a name without a colour has no colour yet"
        );
        assert!(spaces[0].space.current);
        assert_eq!(spaces[1].name, "Desktop 2");
        assert_eq!(spaces[1].color, "none");
        assert_eq!(spaces[2].name, "Keynote");
        assert_eq!(spaces[3].name, "Full-screen app");
        assert_eq!(spaces[2].space.kind, SpaceKind::Fullscreen);
    }

    #[test]
    fn an_unavailable_snapshot_is_reported_unavailable_and_keeps_the_names() {
        let mut state = DesktopsState::default();
        state.set_enabled(true);
        state.rename(UUID_A, "Writing").unwrap();
        state.remember_display(UUID_A, DISPLAY_ONE);
        let mut unavailable = snapshot_with(vec![user(UUID_A, 1, true)]);
        unavailable.flags = SnapshotFlags {
            available: false,
            accessibility: true,
        };
        let status = merged_status(&state, Some(&unavailable));
        assert!(!status.flags.available, "the item reads unavailable");
        assert!(
            status.flags.accessibility,
            "the reported accessibility is kept"
        );
        assert!(status.displays.is_empty(), "nothing is listed");
        assert!(status.enabled, "the switch stays on");
        assert!(state.names.contains_key(&key(UUID_A)), "names are kept");
    }

    #[test]
    fn accepting_an_unavailable_or_empty_list_keeps_the_names() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let handle = app.handle();
        change(handle, |state| {
            state.rename(UUID_A, "Writing")?;
            state.remember_display(UUID_A, DISPLAY_ONE);
            state.rename(UUID_B, "Mail")?;
            state.remember_display(UUID_B, DISPLAY_ONE);
            Ok(())
        })
        .unwrap();
        let runtime = app.state::<DesktopsRuntime>();
        // The last good list names both desktops.
        accept_snapshot(
            handle,
            snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]),
        )
        .unwrap();
        // An empty list replaces that list and keeps both names.
        accept_snapshot(handle, snapshot_with(Vec::new())).unwrap();
        assert!(
            read_snapshot(&runtime).unwrap().displays[0]
                .spaces
                .is_empty(),
            "the empty list replaced the last one"
        );
        assert_eq!(read_state(&runtime).names.len(), 2);
        // An unavailable list replaces it too and keeps both names.
        let mut unavailable = snapshot_with(Vec::new());
        unavailable.flags.available = false;
        accept_snapshot(handle, unavailable).unwrap();
        assert!(!read_snapshot(&runtime).unwrap().flags.available);
        assert_eq!(
            read_state(&runtime).names.len(),
            2,
            "both names are still there"
        );
    }

    #[test]
    fn the_licence_watch_reports_each_change_and_only_a_change() {
        let mut answers = vec![true, true, false, false, true, true].into_iter();
        let mut waits = 0;
        let mut changes = 0;
        run_licence_watch(
            || {
                waits += 1;
                waits <= 5
            },
            || answers.next().unwrap(),
            || changes += 1,
        );
        // The start reconciles once; then true, false (expired), false, true (renewed), true: two changes.
        assert_eq!(changes, 3);
        assert_eq!(waits, 6);
    }

    #[test]
    fn the_licence_watch_reports_an_expiry_without_a_gate_change() {
        let mut changes = 0;
        let mut first = true;
        let mut answers = vec![true, false].into_iter();
        run_licence_watch(
            || std::mem::replace(&mut first, false),
            || answers.next().unwrap(),
            || changes += 1,
        );
        assert_eq!(
            changes, 2,
            "the start reconciles, and an Active licence that expired by the clock stops the item"
        );
    }

    #[test]
    fn a_licence_that_lapsed_before_the_watch_began_is_acted_on_at_once() {
        // restore started native code while the licence was Active; it lapsed before the watch's first read.
        let mut changes = 0;
        run_licence_watch(|| false, || false, || changes += 1);
        assert_eq!(
            changes, 1,
            "the item is stopped without waiting for a change"
        );
    }

    #[test]
    fn a_launcher_go_to_reads_the_list_again_before_it_plans() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let handle = app.handle();
        accept_snapshot(handle, snapshot_with(vec![user(UUID_B, 2, false)])).unwrap();
        native::REFRESH_CALLS.with(|calls| *calls.borrow_mut() = 0);
        let _ = launcher_go_to(handle, UUID_B);
        assert_eq!(native::REFRESH_CALLS.with(|calls| *calls.borrow()), 1);
    }

    #[test]
    fn a_name_on_a_display_with_an_invalid_identifier_is_saved_without_one() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let handle = app.handle();
        let mut snapshot = snapshot_with(vec![user(UUID_A, 1, true)]);
        snapshot.displays[0].header.identifier = "A".repeat(MAX_IDENTIFIER_CHARS + 1);
        let runtime = app.state::<DesktopsRuntime>();
        *runtime.snapshot.lock().unwrap() = Some(snapshot);
        rename_space(handle, UUID_A, "Writing").unwrap();
        color_space(handle, UUID_A, "red").unwrap();
        assert_eq!(read_state(&runtime).names[&key(UUID_A)].display, "");
    }

    #[test]
    fn a_refused_banner_save_keeps_the_previous_choice() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let runtime = app.state::<DesktopsRuntime>();
        *runtime.directory.lock().unwrap() = Some(PathBuf::from("/nonexistent-officekit-desktops"));
        assert!(banner_set(app.handle(), false).is_err());
        assert!(read_state(&runtime).banner, "the banner stays on");
    }

    #[test]
    fn a_start_that_did_not_finish_leaves_desktops_off_at_the_next_launch() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let directory = scratch("unfinished-start");
        let runtime = app.state::<DesktopsRuntime>();
        *runtime.directory.lock().unwrap() = Some(directory.clone());
        std::fs::write(directory.join(START_MARK_FILE), b"").unwrap();
        assert!(recover_unfinished_start(app.handle()));
        assert!(!read_state(&runtime).enabled, "the switch is off");
        assert!(!load(&directory).enabled, "and saved off");
        assert!(!directory.join(START_MARK_FILE).exists());
        // Native code is not started at this launch.
        native::STARTS.with(|starts| *starts.borrow_mut() = 0);
        reconcile_native(app.handle());
        assert_eq!(native::STARTS.with(|starts| *starts.borrow()), 0);
    }

    #[test]
    fn a_recovery_whose_save_fails_still_starts_nothing_and_keeps_the_mark() {
        use std::os::unix::fs::PermissionsExt;
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let directory = scratch("unfinished-start-unsaved");
        let runtime = app.state::<DesktopsRuntime>();
        *runtime.directory.lock().unwrap() = Some(directory.clone());
        std::fs::write(directory.join(START_MARK_FILE), b"").unwrap();
        // A read-only folder: the save of the switch fails.
        std::fs::set_permissions(&directory, std::fs::Permissions::from_mode(0o555)).unwrap();
        let recovered = recover_unfinished_start(app.handle());
        native::STARTS.with(|starts| *starts.borrow_mut() = 0);
        reconcile_native(app.handle());
        let starts = native::STARTS.with(|starts| *starts.borrow());
        std::fs::set_permissions(&directory, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(recovered);
        assert!(!read_state(&runtime).enabled, "the switch is off in memory");
        assert_eq!(starts, 0, "native code does not start at this launch");
        assert!(
            directory.join(START_MARK_FILE).exists(),
            "the mark stays, so the next launch recovers again"
        );
    }

    #[test]
    fn overlapping_starts_keep_the_mark_until_the_last_one_ends() {
        let runtime = DesktopsRuntime::unlocked();
        let directory = scratch("overlapping-starts");
        *runtime.directory.lock().unwrap() = Some(directory.clone());
        let mark = directory.join(START_MARK_FILE);
        begin_start(&runtime);
        begin_start(&runtime);
        end_start(&runtime);
        assert!(mark.exists(), "the second start is still reading");
        end_start(&runtime);
        assert!(!mark.exists(), "the last start out removes it");
    }

    #[test]
    fn a_launch_after_a_clean_start_keeps_the_switch() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let directory = scratch("clean-start");
        *app.state::<DesktopsRuntime>().directory.lock().unwrap() = Some(directory.clone());
        assert!(!recover_unfinished_start(app.handle()));
        assert!(read_state(&app.state::<DesktopsRuntime>()).enabled);
    }

    #[test]
    fn the_start_mark_is_there_only_while_native_code_starts() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let directory = scratch("start-mark");
        *app.state::<DesktopsRuntime>().directory.lock().unwrap() = Some(directory.clone());
        let mark = directory.join(START_MARK_FILE);
        let seen = std::rc::Rc::new(std::cell::Cell::new(false));
        let during = seen.clone();
        let inside = mark.clone();
        native::DURING_START
            .with(|slot| *slot.borrow_mut() = Some(Box::new(move || during.set(inside.exists()))));
        reconcile_native(app.handle());
        assert!(seen.get(), "the mark is written before the start");
        assert!(!mark.exists(), "and removed once the start returns");
    }

    #[test]
    fn a_licence_change_that_starts_native_code_follows_a_disable_saved_meanwhile() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let handle = app.handle().clone();
        native::DURING_START.with(|slot| {
            *slot.borrow_mut() = Some(Box::new(move || {
                handle
                    .state::<DesktopsRuntime>()
                    .state
                    .lock()
                    .unwrap()
                    .set_enabled(false)
            }))
        });
        native::STOPS.with(|stops| *stops.borrow_mut() = 0);
        licence_changed(app.handle());
        assert_eq!(
            native::STOPS.with(|stops| *stops.borrow()),
            1,
            "the licence watch's start follows the saved switch, which is off"
        );
    }

    #[test]
    fn a_launcher_go_to_after_desktops_was_turned_off_does_nothing() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let handle = app.handle();
        accept_snapshot(handle, snapshot_with(vec![user(UUID_B, 2, false)])).unwrap();
        // Turned off after the launcher listed the row; the snapshot it read is still in hand.
        app.state::<DesktopsRuntime>()
            .state
            .lock()
            .unwrap()
            .set_enabled(false);
        native::GO_TO_CALLS.with(|calls| calls.borrow_mut().clear());
        let _ = launcher_go_to(handle, UUID_B);
        assert!(native::GO_TO_CALLS.with(|calls| calls.borrow().is_empty()));
    }

    #[test]
    fn a_launcher_go_to_a_full_screen_app_raises_its_window_instead_of_pressing_a_key() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let handle = app.handle();
        accept_snapshot(
            handle,
            snapshot_with(vec![
                user(UUID_A, 1, true),
                fullscreen(UUID_FULL, 2, Some("Chrome")),
            ]),
        )
        .unwrap();
        native::GO_TO_CALLS.with(|calls| calls.borrow_mut().clear());
        native::GO_TO_FULLSCREEN_CALLS.with(|calls| calls.borrow_mut().clear());
        let _ = launcher_go_to(handle, UUID_FULL);
        assert!(native::GO_TO_CALLS.with(|calls| calls.borrow().is_empty()));
        assert_eq!(
            native::GO_TO_FULLSCREEN_CALLS.with(|calls| calls.borrow().clone()),
            vec![UUID_FULL.to_string()]
        );
    }

    #[test]
    fn a_disable_saved_while_native_code_starts_leaves_it_stopped() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::unlocked());
        let handle = app.handle().clone();
        // Another call turns the switch off and saves it while this enable is starting native code.
        native::DURING_START.with(|slot| {
            *slot.borrow_mut() = Some(Box::new(move || {
                handle
                    .state::<DesktopsRuntime>()
                    .state
                    .lock()
                    .unwrap()
                    .set_enabled(false)
            }))
        });
        native::STOPS.with(|stops| *stops.borrow_mut() = 0);
        set_enabled(app.handle(), true).unwrap();
        assert_eq!(
            native::STOPS.with(|stops| *stops.borrow()),
            1,
            "native code follows the saved switch, which is off"
        );
    }

    #[test]
    fn a_licence_that_lapses_while_native_code_starts_leaves_it_stopped() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;
        let app = tauri::test::mock_app();
        let licensed = Arc::new(AtomicBool::new(true));
        let checked = licensed.clone();
        app.manage(DesktopsRuntime::new(Box::new(move || {
            checked.load(Ordering::SeqCst)
        })));
        let lapsed = licensed.clone();
        native::DURING_START.with(|slot| {
            *slot.borrow_mut() = Some(Box::new(move || lapsed.store(false, Ordering::SeqCst)))
        });
        set_enabled(app.handle(), true).unwrap();
        assert_eq!(
            native::STOPS.with(|stops| *stops.borrow()),
            1,
            "native code is stopped once the licence has lapsed"
        );
        assert!(app
            .state::<DesktopsRuntime>()
            .snapshot
            .lock()
            .unwrap()
            .is_none());
    }

    #[test]
    fn go_to_reports_each_refusal_reason_from_the_snapshot() {
        use GoToRefusal::*;
        let on = snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 9, false)]);
        use GoToTarget::Desktop;
        assert_eq!(plan_go_to(Some(&on), UUID_A), Ok(Desktop(1)));
        assert_eq!(plan_go_to(Some(&on), UUID_B), Ok(Desktop(9)));
        assert_eq!(plan_go_to(Some(&on), UUID_FULL), Err(Unavailable));
        assert_eq!(plan_go_to(None, UUID_A), Err(Unavailable));

        let mut unavailable = on.clone();
        unavailable.flags.available = false;
        assert_eq!(plan_go_to(Some(&unavailable), UUID_A), Err(Unavailable));

        let mut no_access = on.clone();
        no_access.flags.accessibility = false;
        assert_eq!(plan_go_to(Some(&no_access), UUID_A), Err(Accessibility));

        let mut shortcut_off = on.clone();
        shortcut_off.shortcuts[0] = ShortcutState::Off;
        assert_eq!(plan_go_to(Some(&shortcut_off), UUID_A), Err(ShortcutOff));
        assert_eq!(plan_go_to(Some(&shortcut_off), UUID_B), Ok(Desktop(9)));

        let mut changed = on.clone();
        changed.shortcuts[8] = ShortcutState::Changed;
        assert_eq!(plan_go_to(Some(&changed), UUID_B), Err(ShortcutChanged));

        let beyond = snapshot_with(vec![user(UUID_A, 10, false)]);
        assert_eq!(plan_go_to(Some(&beyond), UUID_A), Err(OutOfRange));
        let zero = snapshot_with(vec![user(UUID_A, 0, false)]);
        assert_eq!(plan_go_to(Some(&zero), UUID_A), Err(OutOfRange));

        // A full-screen app has no ⌃N: Go to raises its window instead, which needs Accessibility only.
        let mut full = snapshot_with(vec![fullscreen(UUID_FULL, 2, Some("Keynote"))]);
        full.shortcuts = [ShortcutState::Off; SHORTCUT_COUNT];
        assert_eq!(
            plan_go_to(Some(&full), UUID_FULL),
            Ok(GoToTarget::Fullscreen)
        );
        full.flags.accessibility = false;
        assert_eq!(plan_go_to(Some(&full), UUID_FULL), Err(Accessibility));
        assert_eq!(GoToRefusal::from_code(6), Err(Fullscreen));
    }

    #[test]
    fn go_to_codes_are_the_command_strings_and_unknown_codes_are_unavailable() {
        use GoToRefusal::*;
        assert_eq!(GoToRefusal::from_code(0), Ok(()));
        assert_eq!(GoToRefusal::from_code(1), Err(Unavailable));
        assert_eq!(GoToRefusal::from_code(2), Err(Accessibility));
        assert_eq!(GoToRefusal::from_code(3), Err(OutOfRange));
        assert_eq!(GoToRefusal::from_code(4), Err(ShortcutOff));
        assert_eq!(GoToRefusal::from_code(5), Err(ShortcutChanged));
        assert_eq!(GoToRefusal::from_code(7), Err(SpaceArrowsOff));
        let (code, message, pane) = SpaceArrowsOff.notice();
        assert_eq!((code, pane), ("desktop-shortcut", Some("keyboard")));
        assert!(message.contains("Move left a space") && message.contains("Move right a space"));
        assert_eq!(
            SpaceArrowsOff.subtitle(3),
            "Move a space shortcut off · Return opens Keyboard settings"
        );
        assert_eq!(GoToRefusal::from_code(99), Err(Unavailable));
        assert_eq!(GoToRefusal::from_code(-1), Err(Unavailable));
    }

    #[test]
    fn go_to_uses_the_global_number_for_the_range_and_the_key() {
        // The second display's first desktop is ⌃2 on a Mac with separate Spaces.
        let mut snapshot = snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]);
        snapshot.displays.push(Display {
            header: DisplayHeader {
                id: "display-2".into(),
                name: "Display 2".into(),
                identifier: DISPLAY_TWO.into(),
            },
            spaces: vec![user_numbered(UUID_FULL, 1, 3, false)],
        });
        assert_eq!(
            plan_go_to(Some(&snapshot), UUID_FULL),
            Ok(GoToTarget::Desktop(3))
        );
        // Desktop 2 of the first display is ⌃2 when Spaces are shared.
        let beyond = snapshot_with(vec![user_numbered(UUID_A, 2, 10, false)]);
        assert_eq!(
            plan_go_to(Some(&beyond), UUID_A),
            Err(GoToRefusal::OutOfRange)
        );
        let within = snapshot_with(vec![user_numbered(UUID_A, 10, 9, false)]);
        assert_eq!(
            plan_go_to(Some(&within), UUID_A),
            Ok(GoToTarget::Desktop(9))
        );
    }

    #[test]
    fn the_status_is_published_only_when_it_changed() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let handle = app.handle();
        accept_snapshot(handle, snapshot_with(vec![user(UUID_A, 1, true)])).unwrap();
        assert!(!publish(handle), "the same status is not published again");
        change(handle, |state| state.rename(UUID_A, "Writing")).unwrap();
        assert!(!publish(handle), "change published the renamed status");
        accept_snapshot(
            handle,
            snapshot_with(vec![user(UUID_A, 1, false), user(UUID_B, 2, true)]),
        )
        .unwrap();
        assert!(!publish(handle), "a switch was published by the accept");
        // A status that native code has not seen is published when it changes.
        let mut state = read_state(&app.state::<DesktopsRuntime>());
        state.set_banner(false);
        *app.state::<DesktopsRuntime>().state.lock().unwrap() = state;
        assert!(publish(handle), "a changed status is published");
    }

    #[test]
    fn the_global_number_is_in_the_status_for_the_drawer() {
        let state = DesktopsState::default();
        let snapshot = snapshot_with(vec![user_numbered(UUID_A, 2, 5, true)]);
        let status = merged_status(&state, Some(&snapshot));
        assert_eq!(status.displays[0].spaces[0].space.global_index, 5);
        assert_eq!(status.displays[0].spaces[0].space.index, 2);
    }

    #[test]
    fn the_wire_format_keeps_its_field_names_and_order() {
        let mut state = DesktopsState::default();
        state.rename(UUID_A, "Writing").unwrap();
        let mut snapshot = snapshot_with(vec![
            user_numbered(UUID_A, 1, 1, true),
            fullscreen(UUID_FULL, 2, Some("Keynote")),
        ]);
        snapshot.shortcuts[0] = ShortcutState::Off;
        let json = serde_json::to_string(&merged_status(&state, Some(&snapshot))).unwrap();
        assert_eq!(
            json,
            concat!(
                r#"{"enabled":false,"banner":true,"available":true,"accessibility":true,"#,
                r#""displays":[{"id":"display-1","name":"Built-in","spaces":["#,
                r#"{"uuid":"6B2F4C1E-0A1B-4C2D-8E3F-123456789ABC","index":1,"globalIndex":1,"kind":"user","current":true,"name":"Writing","color":"none"},"#,
                r#"{"uuid":"99999999-8888-4777-8666-555555555555","index":2,"globalIndex":0,"kind":"fullscreen","current":false,"name":"Keynote","color":"none"}"#,
                r#"]}],"shortcuts":["off","on","on","on","on","on","on","on","on"]}"#,
            )
        );
    }

    #[test]
    fn a_swift_report_fixture_parses_as_an_available_complete_list() {
        // The shape `desktopReportJSON` writes for one display with a full-screen space.
        let json = r#"{"available":true,"accessibility":true,"complete":true,
            "shortcuts":["on","on","off","on","on","on","on","on","on"],
            "displays":[{"identifier":"AAAAAAAA-1111-4222-8333-444444444444","id":"display-1","name":"Display 1",
            "spaces":[
              {"uuid":"6B2F4C1E-0A1B-4C2D-8E3F-123456789ABC","index":1,"globalIndex":1,"kind":"user","current":true,"appName":null},
              {"uuid":"99999999-8888-4777-8666-555555555555","index":2,"globalIndex":0,"kind":"fullscreen","current":false,"appName":"Keynote"}
            ]}]}"#;
        let snapshot = parse_space_list(json);
        assert!(snapshot.flags.available && snapshot.flags.accessibility && snapshot.complete);
        assert_eq!(snapshot.shortcuts[2], ShortcutState::Off);
        assert_eq!(snapshot.displays[0].header.identifier, DISPLAY_ONE);
        assert_eq!(snapshot.displays[0].spaces.len(), 2);
        assert_eq!(
            snapshot.displays[0].spaces[1].app_name.as_deref(),
            Some("Keynote")
        );
    }

    #[test]
    fn garbage_empty_and_wrong_shapes_read_as_unavailable() {
        let unavailable = parse_space_list("");
        assert_eq!(unavailable, unavailable_snapshot());
        assert!(!unavailable.flags.available);
        assert!(!parse_space_list("not json at all").flags.available);
        assert!(!parse_space_list("[]").flags.available);
        // A wrong number of shortcuts, a missing field and a wrong type all fail the whole read.
        let ten = r#"{"available":true,"accessibility":true,"shortcuts":["on","on","on","on","on","on","on","on","on","on"],"displays":[]}"#;
        assert!(!parse_space_list(ten).flags.available);
        let missing = r#"{"accessibility":true,"shortcuts":["on","on","on","on","on","on","on","on","on"],"displays":[]}"#;
        assert!(!parse_space_list(missing).flags.available);
        let wrong = r#"{"available":"yes","accessibility":true,"shortcuts":["on","on","on","on","on","on","on","on","on"],"displays":[]}"#;
        assert!(!parse_space_list(wrong).flags.available);
    }

    #[test]
    fn text_from_native_code_is_capped_and_must_be_utf8() {
        assert_eq!(text(b"Writing", 256), Some("Writing"));
        assert_eq!(text(b"", 256), Some(""));
        assert_eq!(text(&[b'a'; 257], 256), None, "over the cap");
        assert_eq!(text(&[0xff, 0xfe], 256), None, "not UTF-8");
        assert_eq!(
            text("é".as_bytes(), 1),
            None,
            "two bytes over a one-byte cap"
        );
    }

    #[test]
    fn the_native_stub_never_switches() {
        let app = tauri::test::mock_app();
        assert_eq!(native::go_to(1), Err(GoToRefusal::Unavailable));
        assert_eq!(native::update("{}"), 0);
        native::start(app.handle());
        native::refresh();
        native::stop();
    }

    #[test]
    fn disable_turns_desktops_off_and_keeps_the_names() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::unlocked());
        set_enabled(app.handle(), true).unwrap();
        assert!(enabled(app.handle()));
        change(app.handle(), |state| state.rename(UUID_A, "Writing")).unwrap();
        set_enabled(app.handle(), false).unwrap();
        assert!(!enabled(app.handle()));
        let runtime = app.state::<DesktopsRuntime>();
        let state = read_state(&runtime);
        assert!(!state.enabled && state.names.contains_key(&key(UUID_A)));
    }

    #[test]
    fn disable_all_turns_desktops_off_too() {
        assert!(crate::DISABLE_ALL_TOOLS.contains(&"desktops"));
    }

    #[test]
    fn a_stored_snapshot_that_drops_a_name_is_forgotten_by_accept_snapshot() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        change(app.handle(), |state| {
            state.rename(UUID_A, "Writing")?;
            state.remember_display(UUID_A, DISPLAY_ONE);
            state.rename(UUID_B, "Mail")?;
            state.remember_display(UUID_B, DISPLAY_ONE);
            Ok(())
        })
        .unwrap();
        accept_snapshot(app.handle(), snapshot_with(vec![user(UUID_A, 1, true)])).unwrap();
        let state = read_state(&app.state::<DesktopsRuntime>());
        assert!(state.names.contains_key(&key(UUID_A)));
        assert!(!state.names.contains_key(&key(UUID_B)));
        assert!(read_snapshot(&app.state::<DesktopsRuntime>()).is_some());
    }

    #[test]
    fn a_new_snapshot_is_published_even_when_the_forget_cannot_be_saved() {
        let app = tauri::test::mock_app();
        app.manage(enabled_runtime());
        let runtime = app.state::<DesktopsRuntime>();
        *runtime.directory.lock().unwrap() = Some(PathBuf::from("/nonexistent/officekit-desktops"));
        change(app.handle(), |state| {
            state.rename(UUID_B, "Mail")?;
            state.remember_display(UUID_B, DISPLAY_ONE);
            Ok(())
        })
        .unwrap_err();
        // The save of the rename fails too, so set the name in memory and drop the directory again.
        *runtime.state.lock().unwrap() = {
            let mut state = enabled_state();
            state.rename(UUID_B, "Mail").unwrap();
            state.remember_display(UUID_B, DISPLAY_ONE);
            state
        };
        let result = accept_snapshot(app.handle(), snapshot_with(vec![user(UUID_A, 1, true)]));
        assert!(result.is_err(), "the forget could not be saved");
        assert!(!publish(app.handle()), "the snapshot was published already");
        assert!(read_state(&runtime).names.contains_key(&key(UUID_B)));
    }

    #[test]
    fn an_invalid_uuid_in_the_list_is_dropped_and_the_list_is_incomplete() {
        let sanitized = sanitize_snapshot(snapshot_with(vec![
            user("not-a-uuid", 1, true),
            user(UUID_A, 2, false),
        ]));
        let spaces = &sanitized.displays[0].spaces;
        assert_eq!(spaces.len(), 1, "only the valid space is kept");
        assert_eq!(spaces[0].uuid, UUID_A);
        assert!(
            !sanitized.complete,
            "a dropped space makes the list incomplete"
        );
    }

    #[test]
    fn a_delayed_snapshot_after_the_switch_goes_off_is_ignored() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::unlocked());
        set_enabled(app.handle(), true).unwrap();
        set_enabled(app.handle(), false).unwrap();
        accept_snapshot(app.handle(), snapshot_with(vec![user(UUID_A, 1, true)])).unwrap();
        assert!(read_snapshot(&app.state::<DesktopsRuntime>()).is_none());
        assert!(status(app.handle()).displays.is_empty());
    }

    #[test]
    fn a_status_stored_while_a_push_is_in_flight_is_pushed_last() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::unlocked());
        change(app.handle(), |state| {
            state.set_enabled(true);
            Ok(())
        })
        .unwrap();
        // While the first push is in flight, another publish stores and pushes a newer status.
        let handle = app.handle().clone();
        native::DURING_PUSH.with(|slot| {
            *slot.borrow_mut() = Some(Box::new(move || {
                change(&handle, |state| {
                    state.set_banner(false);
                    Ok(())
                })
                .unwrap();
            }));
        });
        native::PUSHED.with(|pushed| pushed.borrow_mut().clear());
        accept_snapshot(app.handle(), snapshot_with(vec![user(UUID_A, 1, true)])).unwrap();
        let newest = serde_json::to_string(&status(app.handle())).unwrap();
        let pushed = native::PUSHED.with(|pushed| pushed.borrow().clone());
        assert_eq!(
            pushed.last(),
            Some(&newest),
            "the native side must end on the newest status, pushes: {pushed:?}"
        );
    }

    #[test]
    fn a_locked_licence_refuses_every_change_native_code_can_make() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::default());
        let handle = app.handle();
        let runtime = app.state::<DesktopsRuntime>();
        *runtime.state.lock().unwrap() = {
            let mut state = enabled_state();
            state.rename(UUID_A, "Writing").unwrap();
            state
        };
        accept_snapshot(
            handle,
            snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]),
        )
        .unwrap();
        assert_eq!(
            rename_space(handle, UUID_A, "Mail"),
            Err(LICENSE_REQUIRED.into())
        );
        assert_eq!(
            color_space(handle, UUID_A, "red"),
            Err(LICENSE_REQUIRED.into())
        );
        assert_eq!(banner_set(handle, false), Err(LICENSE_REQUIRED.into()));
        assert_eq!(go_to_space(&runtime, UUID_B), Err(GoToRefusal::Unavailable));
        let state = read_state(&runtime);
        assert_eq!(
            state.names[&key(UUID_A)].name,
            "Writing",
            "the name is unchanged"
        );
        assert!(state.banner, "the banner choice is unchanged");
        assert!(launcher_rows_for(handle).is_empty(), "no launcher rows");
        assert_eq!(
            run_from_launcher(handle, UUID_B),
            None,
            "the launcher does nothing"
        );
        assert_eq!(run_from_launcher(handle, "not-a-uuid"), None);
    }

    #[test]
    fn an_active_licence_lists_the_launcher_rows_and_allows_changes() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::unlocked());
        let handle = app.handle();
        change(handle, |state| {
            state.set_enabled(true);
            Ok(())
        })
        .unwrap();
        accept_snapshot(
            handle,
            snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]),
        )
        .unwrap();
        assert_eq!(launcher_rows_for(handle).len(), 1);
        assert!(rename_space(handle, UUID_B, "Mail").is_ok());
        assert!(banner_set(handle, false).is_ok());
    }

    #[test]
    fn native_code_runs_only_when_the_switch_is_on_and_the_licence_is_active() {
        let on = enabled_state();
        let off = DesktopsState::default();
        assert!(native_should_run(&on, true));
        assert!(!native_should_run(&on, false), "locked: nothing runs");
        assert!(!native_should_run(&off, true), "off: nothing runs");
        assert!(!native_should_run(&off, false));
    }

    #[test]
    fn a_licence_change_stops_native_code_and_clears_the_space_list() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;
        let licensed = Arc::new(AtomicBool::new(true));
        let app = tauri::test::mock_app();
        let flag = Arc::clone(&licensed);
        app.manage(DesktopsRuntime::new(Box::new(move || {
            flag.load(Ordering::SeqCst)
        })));
        let handle = app.handle();
        change(handle, |state| {
            state.set_enabled(true);
            Ok(())
        })
        .unwrap();
        accept_snapshot(handle, snapshot_with(vec![user(UUID_A, 1, true)])).unwrap();
        assert!(read_snapshot(&app.state::<DesktopsRuntime>()).is_some());
        licensed.store(false, Ordering::SeqCst);
        licence_changed(handle);
        assert!(read_snapshot(&app.state::<DesktopsRuntime>()).is_none());
        // Active again: the switch is still on, so native code runs again and the list comes back.
        licensed.store(true, Ordering::SeqCst);
        licence_changed(handle);
        assert!(!native_should_run(&DesktopsState::default(), true));
    }

    /// A licensed app with the switch on and two desktops listed. The licence flag is returned, so a test
    /// can turn it off without calling `licence_changed`: the listed snapshot is still held.
    fn lapsed_after_a_listing() -> (
        tauri::App<tauri::test::MockRuntime>,
        std::sync::Arc<std::sync::atomic::AtomicBool>,
    ) {
        use std::sync::atomic::{AtomicBool, Ordering};
        let licensed = std::sync::Arc::new(AtomicBool::new(true));
        let app = tauri::test::mock_app();
        let flag = std::sync::Arc::clone(&licensed);
        app.manage(DesktopsRuntime::new(Box::new(move || {
            flag.load(Ordering::SeqCst)
        })));
        let handle = app.handle();
        change(handle, |state| {
            state.set_enabled(true);
            Ok(())
        })
        .unwrap();
        accept_snapshot(
            handle,
            snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]),
        )
        .unwrap();
        assert_eq!(launcher_rows_for(handle).len(), 1, "listed while licensed");
        (app, licensed)
    }

    #[test]
    fn a_lapsed_licence_hides_the_launcher_rows_before_licence_changed_runs() {
        use std::sync::atomic::Ordering;
        let (app, licensed) = lapsed_after_a_listing();
        licensed.store(false, Ordering::SeqCst);
        assert!(
            read_snapshot(&app.state::<DesktopsRuntime>()).is_some(),
            "the snapshot is still held"
        );
        assert!(
            launcher_rows_for(app.handle()).is_empty(),
            "no rows once unlicensed"
        );
    }

    #[test]
    fn a_lapsed_licence_refuses_go_to_for_a_listed_desktop_before_licence_changed_runs() {
        use std::sync::atomic::Ordering;
        let (app, licensed) = lapsed_after_a_listing();
        licensed.store(false, Ordering::SeqCst);
        let runtime = app.state::<DesktopsRuntime>();
        assert_eq!(go_to_space(&runtime, UUID_B), Err(GoToRefusal::Unavailable));
        assert!(
            native::GO_TO_CALLS.with(|calls| calls.borrow().is_empty()),
            "native code is never asked to switch"
        );
    }

    /// Makes every push flip `enabled` in the published status, so each push finds a newer status to send.
    fn flip_the_published_status_during_every_push(
        handle: tauri::AppHandle<tauri::test::MockRuntime>,
    ) {
        native::DURING_PUSH.with(|slot| {
            *slot.borrow_mut() = Some(Box::new(move || {
                let runtime = handle.state::<DesktopsRuntime>();
                let current = runtime.published.lock().unwrap().clone();
                if let Some(mut next) = current {
                    next.enabled = !next.enabled;
                    *runtime.published.lock().unwrap() = Some(next);
                }
                flip_the_published_status_during_every_push(handle.clone());
            }));
        });
    }

    #[test]
    fn a_status_that_never_settles_stops_at_the_push_cap_and_is_sent_again_later() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::unlocked());
        let handle = app.handle();
        change(handle, |state| {
            state.set_enabled(true);
            Ok(())
        })
        .unwrap();
        forget_published(handle);
        native::PUSHED.with(|pushed| pushed.borrow_mut().clear());
        flip_the_published_status_during_every_push(handle.clone());
        assert!(publish(handle));
        let pushes = native::PUSHED.with(|pushed| pushed.borrow().len());
        assert_eq!(pushes, MAX_PUBLISH_PUSHES, "the loop stops at the cap");
        assert!(
            app.state::<DesktopsRuntime>()
                .published
                .lock()
                .unwrap()
                .is_none(),
            "the model is forgotten, so the next publish sends it again"
        );
    }

    #[test]
    fn a_saved_name_with_no_display_takes_its_display_when_its_desktop_is_next_listed() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::unlocked());
        let handle = app.handle();
        change(handle, |state| {
            state.set_enabled(true);
            state.rename(UUID_A, "Writing")
        })
        .unwrap();
        let display_of = |handle: &tauri::AppHandle<tauri::test::MockRuntime>| {
            read_state(&handle.state::<DesktopsRuntime>()).names[&key(UUID_A)]
                .display
                .clone()
        };
        assert_eq!(display_of(handle), "", "saved with no display");
        // Its desktop is not listed yet, so the name is kept.
        accept_snapshot(handle, snapshot_with(vec![user(UUID_B, 1, true)])).unwrap();
        assert_eq!(display_of(handle), "", "kept while nothing is known");
        // Its desktop is listed on the display: the display is recorded.
        accept_snapshot(handle, snapshot_with(vec![user(UUID_A, 1, true)])).unwrap();
        assert_eq!(display_of(handle), DISPLAY_ONE);
        // Now a complete list on that display without it forgets the name, as for any other name.
        accept_snapshot(handle, snapshot_with(vec![user(UUID_B, 1, true)])).unwrap();
        assert!(!read_state(&app.state::<DesktopsRuntime>())
            .names
            .contains_key(&key(UUID_A)));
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
                fullscreen: false,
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
        unavailable.flags.available = false;
        assert!(launcher_rows(&enabled_state(), Some(&unavailable)).is_empty());
    }

    #[test]
    fn launcher_rows_leave_out_the_current_desktop_and_list_full_screen_apps() {
        let snapshot = snapshot_with(vec![
            user(UUID_A, 1, true),
            fullscreen(UUID_FULL, 2, Some("Keynote")),
            user(UUID_B, 3, false),
        ]);
        let rows: Vec<(String, String, bool, Option<GoToRefusal>)> =
            launcher_rows(&enabled_state(), Some(&snapshot))
                .into_iter()
                .map(|row| (row.uuid, row.name, row.fullscreen, row.reason))
                .collect();
        assert_eq!(
            rows,
            vec![
                (UUID_FULL.to_string(), "Keynote".to_string(), true, None),
                (UUID_B.to_string(), "Desktop 3".to_string(), false, None),
            ]
        );
    }

    #[test]
    fn launcher_rows_carry_the_reason_go_to_cannot_run() {
        const UUID_C: &str = "22222222-3333-4444-8555-666666666666";
        let mut snapshot = snapshot_with(vec![
            user(UUID_A, 1, true),
            user(UUID_B, 2, false),
            user(UUID_C, 10, false),
        ]);
        use GoToRefusal::*;
        let reasons = |snapshot: &SpaceSnapshot| -> Vec<Option<GoToRefusal>> {
            launcher_rows(&enabled_state(), Some(snapshot))
                .iter()
                .map(|row| row.reason)
                .collect()
        };
        assert_eq!(reasons(&snapshot), vec![None, Some(OutOfRange)]);
        snapshot.shortcuts[1] = ShortcutState::Off;
        assert_eq!(
            reasons(&snapshot),
            vec![Some(ShortcutOff), Some(OutOfRange)]
        );
        snapshot.shortcuts[1] = ShortcutState::Changed;
        assert_eq!(
            reasons(&snapshot),
            vec![Some(ShortcutChanged), Some(OutOfRange)]
        );
        // Accessibility is checked before the shortcut, so a missing permission is the reason for every row.
        snapshot.flags.accessibility = false;
        assert_eq!(
            reasons(&snapshot),
            vec![Some(Accessibility), Some(Accessibility)]
        );
    }

    #[test]
    fn go_to_notices_name_the_settings_pane_and_have_no_desktop_name() {
        use GoToRefusal::*;
        // The panes are the ones the permission links open, so each must be in the allowlist.
        let pane_url = |pane: Option<&str>| pane.and_then(crate::dictation_permission_settings_url);
        assert_eq!(
            pane_url(Accessibility.notice().2),
            Some("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
        );
        assert_eq!(
            pane_url(ShortcutOff.notice().2),
            Some("x-apple.systempreferences:com.apple.Keyboard-Settings.extension")
        );
        assert_eq!(ShortcutChanged.notice().2, Some("keyboard"));
        assert_eq!(OutOfRange.notice().2, None);
        assert_eq!(Fullscreen.notice().2, None);
        assert_eq!(Unavailable.notice().0, "desktop-unavailable");
        for refusal in [
            Accessibility,
            ShortcutOff,
            ShortcutChanged,
            OutOfRange,
            Fullscreen,
            Unavailable,
        ] {
            let (code, message, _) = refusal.notice();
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
            Err(GoToRefusal::Unavailable)
        );
        assert_eq!(current_name(app.handle()), None);
        assert_eq!(
            run_from_launcher(app.handle(), UUID_B),
            Some((
                "desktop-unavailable",
                "OfficeKit could not go to that desktop."
            ))
        );
    }

    #[test]
    fn a_malformed_uuid_from_the_launcher_shows_the_unavailable_notice() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::unlocked());
        assert_eq!(
            run_from_launcher(app.handle(), "not-a-uuid"),
            Some((
                "desktop-unavailable",
                "OfficeKit could not go to that desktop."
            ))
        );
    }

    #[test]
    fn launcher_rows_and_current_name_follow_the_managed_runtime() {
        let app = tauri::test::mock_app();
        app.manage(DesktopsRuntime::unlocked());
        // While the switch is off, a list is ignored: there are no rows and no current name.
        accept_snapshot(
            app.handle(),
            snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]),
        )
        .unwrap();
        assert!(launcher_rows_for(app.handle()).is_empty());
        assert_eq!(current_name(app.handle()), None);
        set_enabled(app.handle(), true).unwrap();
        accept_snapshot(
            app.handle(),
            snapshot_with(vec![user(UUID_A, 1, true), user(UUID_B, 2, false)]),
        )
        .unwrap();
        let rows = launcher_rows_for(app.handle());
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].uuid, UUID_B);
        assert_eq!(current_name(app.handle()), Some("Desktop 1".into()));
        // The test build's native stub never switches.
        assert_eq!(
            launcher_go_to(app.handle(), UUID_B),
            Err(GoToRefusal::Unavailable)
        );
    }
}
