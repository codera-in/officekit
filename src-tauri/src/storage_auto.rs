//! Automatic storage check (UI/UX item 9): Settings › Storage, the weekly check the menu-bar
//! process runs while the Mac is idle and on power, and the macOS notification when it is worth
//! cleaning. It only checks and tells; nothing is ever removed without the person confirming in
//! the Storage analyser (PRD 2026-10-14).
//!
//! The rules are pure functions so they can be tested without a Mac, a clock or the sidecar.

use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, Runtime};

pub const SETTINGS_FILE: &str = "storage-settings.json";
pub const STATE_FILE: &str = "storage-auto-state.json";
const MAX_FILE_BYTES: u64 = 256 * 1024;
const VERSION: u32 = 1;
/// The Mac counts as idle after five minutes without keyboard or mouse input.
pub const IDLE_SECONDS: f64 = 300.0;
pub const DAY_SECONDS: u64 = 86_400;
/// At most one notification a week.
pub const NOTIFY_INTERVAL_SECONDS: u64 = 7 * DAY_SECONDS;
/// "Or under 20 GB, whichever comes first."
pub const FREE_FLOOR_BYTES: u64 = 20_000_000_000;
/// A dismissed finding is shown again only when it is this much worse.
pub const RENOTIFY_DELTA_BYTES: u64 = 5_000_000_000;
/// After a check that could not finish (busy, woke up, on battery), wait before trying again.
pub const RETRY_SECONDS: u64 = 6 * 3600;
const TICK: Duration = Duration::from_secs(5 * 60);
const FIRST_TICK: Duration = Duration::from_secs(2 * 60);
const POLL: Duration = Duration::from_secs(5);
const CHECK_TIMEOUT_SECONDS: u64 = 10 * 60;
pub const FREQUENCY_CHOICES: [u32; 3] = [1, 7, 30];
pub const FREE_PERCENT_CHOICES: [u32; 4] = [5, 10, 15, 20];
pub const SAFE_GB_CHOICES: [u32; 4] = [5, 10, 20, 50];
pub const AGE_CHOICES: [u32; 5] = [30, 60, 90, 180, 365];
pub const MAX_SKIP_FOLDERS: usize = 32;
/// The quick-access event that asks the web layer to open the Storage analyser.
pub const BADGE_EVENT: &str = "storage-badge";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    #[default]
    System,
    Home,
}

impl Scope {
    fn as_str(self) -> &'static str {
        match self {
            Scope::System => "system",
            Scope::Home => "home",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct StorageSettings {
    pub version: u32,
    /// On by default, weekly.
    pub auto_check: bool,
    pub frequency_days: u32,
    /// Notify when free space is under this share of the disk (or under 20 GB).
    pub free_percent: u32,
    /// …or when more than this many GB can be freed safely.
    pub safe_gb: u32,
    pub scope: Scope,
    pub older_than_days: u32,
    pub skip_folders: Vec<String>,
}

impl Default for StorageSettings {
    fn default() -> Self {
        Self {
            version: VERSION,
            auto_check: true,
            frequency_days: 7,
            free_percent: 10,
            safe_gb: 10,
            scope: Scope::System,
            older_than_days: 90,
            skip_folders: Vec::new(),
        }
    }
}

/// A normalised absolute folder: no `..`, no NUL, not the root.
pub fn valid_folder(path: &str) -> bool {
    let candidate = Path::new(path);
    path.len() <= 4096
        && !path.contains('\0')
        && candidate.is_absolute()
        && path != "/"
        && !path.ends_with('/')
        && candidate
            .components()
            .all(|part| matches!(part, Component::RootDir | Component::Normal(_)))
}

impl StorageSettings {
    pub fn validate(&self) -> Result<(), String> {
        if self.version != VERSION {
            return Err("Unsupported storage settings version".into());
        }
        if !FREQUENCY_CHOICES.contains(&self.frequency_days) {
            return Err("Check daily, weekly or monthly".into());
        }
        if !FREE_PERCENT_CHOICES.contains(&self.free_percent) {
            return Err("Choose 5, 10, 15 or 20 percent".into());
        }
        if !SAFE_GB_CHOICES.contains(&self.safe_gb) {
            return Err("Choose 5, 10, 20 or 50 GB".into());
        }
        if !AGE_CHOICES.contains(&self.older_than_days) {
            return Err("Choose 30, 60, 90, 180 or 365 days".into());
        }
        if self.skip_folders.len() > MAX_SKIP_FOLDERS
            || !self.skip_folders.iter().all(|folder| valid_folder(folder))
        {
            return Err("Choose up to 32 folders to skip".into());
        }
        Ok(())
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Summary {
    pub capacity_bytes: u64,
    pub free_bytes: u64,
    pub safe_bytes: u64,
    pub your_files_bytes: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Finding {
    pub safe_bytes: u64,
    pub free_bytes: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct AutoState {
    /// Storage was opened once, which reads the folders macOS asks about. Until then nothing is checked, or
    /// macOS would ask for Desktop and Downloads while the person did something else.
    pub opened: bool,
    pub last_check_at: Option<u64>,
    pub last_attempt_at: Option<u64>,
    pub last_notified_at: Option<u64>,
    /// What "Not now" was pressed on; the same finding is not shown again.
    pub dismissed: Option<Finding>,
    /// The amount shown as a badge until the Storage analyser is opened.
    pub badge_bytes: Option<u64>,
    pub last_summary: Option<Summary>,
}

/// True when a check is due: auto-check is on, Storage was opened once, the chosen interval has passed since the last
/// finished check, and a check that could not finish is not retried for six hours.
pub fn check_due(settings: &StorageSettings, state: &AutoState, now: u64) -> bool {
    settings.auto_check
        && (state.opened || state.last_check_at.is_some())
        && state.last_check_at.is_none_or(|last| {
            now.saturating_sub(last) >= u64::from(settings.frequency_days) * DAY_SECONDS
        })
        && state
            .last_attempt_at
            .is_none_or(|last| now.saturating_sub(last) >= RETRY_SECONDS)
}

/// The idle and power gate: only on power, and only after five minutes without input. An
/// unknown idle time keeps the gate shut. Checked before and during a check, so waking the Mac
/// or unplugging it stops the check.
pub fn gate_open(idle_seconds: Option<f64>, on_power: bool) -> bool {
    on_power && idle_seconds.is_some_and(|idle| idle.is_finite() && idle >= IDLE_SECONDS)
}

/// `pmset -g batt` names the power source on its first line.
pub fn on_power_report(report: &str) -> bool {
    report
        .lines()
        .next()
        .is_some_and(|line| line.contains("'AC Power'"))
}

/// Worth a notification: free space under the chosen share or under 20 GB, or more than the
/// chosen amount can be freed safely. "Your files" (duplicates, photos, downloads) never count.
pub fn worth_notifying(settings: &StorageSettings, summary: &Summary) -> bool {
    if summary.capacity_bytes == 0 {
        return false;
    }
    let low_share = u128::from(summary.free_bytes) * 100
        < u128::from(summary.capacity_bytes) * u128::from(settings.free_percent);
    let low_floor = summary.free_bytes < FREE_FLOOR_BYTES;
    let freeable = summary.safe_bytes > u64::from(settings.safe_gb) * 1_000_000_000;
    low_share || low_floor || freeable
}

/// A dismissed finding stays quiet until it is materially worse: 5 GB more to free, or 5 GB
/// less free space.
pub fn dismissed_covers(dismissed: Option<Finding>, summary: &Summary) -> bool {
    dismissed.is_some_and(|finding| {
        summary.safe_bytes < finding.safe_bytes.saturating_add(RENOTIFY_DELTA_BYTES)
            && summary.free_bytes.saturating_add(RENOTIFY_DELTA_BYTES) > finding.free_bytes
    })
}

pub fn should_notify(
    settings: &StorageSettings,
    state: &AutoState,
    summary: &Summary,
    now: u64,
) -> bool {
    settings.auto_check
        && worth_notifying(settings, summary)
        && state
            .last_notified_at
            .is_none_or(|last| now.saturating_sub(last) >= NOTIFY_INTERVAL_SECONDS)
        && !dismissed_covers(state.dismissed, summary)
}

/// "43 GB", "31.6 GB": decimal gigabytes, one decimal under 100 GB.
pub fn format_gb(bytes: u64) -> String {
    let gb = bytes as f64 / 1_000_000_000.0;
    if gb >= 100.0 {
        format!("{gb:.0} GB")
    } else {
        format!("{gb:.1} GB")
    }
}

/// The notification text: amounts only, never file names.
pub fn notification_text(summary: &Summary) -> (String, String) {
    let used = summary.capacity_bytes.saturating_sub(summary.free_bytes);
    let percent = if summary.capacity_bytes == 0 {
        0
    } else {
        ((u128::from(used) * 100 + u128::from(summary.capacity_bytes) / 2)
            / u128::from(summary.capacity_bytes)) as u64
    };
    let title = format!("Your Mac is {percent}% full");
    let body = if summary.safe_bytes >= 1_000_000_000 {
        format!(
            "{} can be freed safely: build data, caches and more.",
            format_gb(summary.safe_bytes)
        )
    } else {
        format!(
            "{} free. Open OfficeKit to see what is using space.",
            format_gb(summary.free_bytes)
        )
    };
    (title, body)
}

/// The scan request the sidecar receives. Paths come only from saved settings and the native
/// folder picker, never from the web layer.
pub fn scan_body(settings: &StorageSettings, background: bool, folder: Option<&str>) -> Value {
    let mut body = json!({
        "olderThanDays": settings.older_than_days,
        "scope": settings.scope.as_str(),
        "skipFolders": settings.skip_folders,
        "background": background,
    });
    if let Some(folder) = folder {
        body["folder"] = json!(folder);
    }
    body
}

/// A notification button: 1 = Review (or the banner), 2 = Not now (or dismissed).
pub fn apply_response(state: &mut AutoState, action: i32) {
    if action == 2 {
        state.dismissed = state.last_summary.map(|summary| Finding {
            safe_bytes: summary.safe_bytes,
            free_bytes: summary.free_bytes,
        });
    }
}

fn read_json<T: for<'de> Deserialize<'de> + Default>(path: &Path) -> T {
    let Ok(metadata) = std::fs::metadata(path) else {
        return T::default();
    };
    if metadata.len() > MAX_FILE_BYTES {
        return T::default();
    }
    std::fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    let parent = path.parent().ok_or("Could not save storage settings")?;
    std::fs::create_dir_all(parent).map_err(|_| "Could not save storage settings")?;
    let bytes = serde_json::to_vec_pretty(value).map_err(|_| "Could not save storage settings")?;
    let temporary = parent.join(format!(
        ".{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("x")
    ));
    std::fs::write(&temporary, bytes).map_err(|_| "Could not save storage settings")?;
    std::fs::rename(&temporary, path).map_err(|_| "Could not save storage settings".into())
}

pub fn load_settings(dir: &Path) -> StorageSettings {
    let settings: StorageSettings = read_json(&dir.join(SETTINGS_FILE));
    if settings.validate().is_ok() {
        settings
    } else {
        StorageSettings::default()
    }
}

pub fn save_settings(dir: &Path, settings: &StorageSettings) -> Result<(), String> {
    settings.validate()?;
    write_json(&dir.join(SETTINGS_FILE), settings)
}

pub fn load_state(dir: &Path) -> AutoState {
    read_json(&dir.join(STATE_FILE))
}

pub fn save_state(dir: &Path, state: &AutoState) -> Result<(), String> {
    write_json(&dir.join(STATE_FILE), state)
}

/// A settings save from the web layer may change every choice, but it can only remove skipped
/// folders; adding one goes through the native folder picker.
pub fn merge_from_web(
    saved: &StorageSettings,
    incoming: StorageSettings,
) -> Result<StorageSettings, String> {
    incoming.validate()?;
    if !incoming
        .skip_folders
        .iter()
        .all(|folder| saved.skip_folders.contains(folder))
    {
        return Err("Add folders to skip with the folder picker".into());
    }
    Ok(incoming)
}

pub fn add_skip_folder(settings: &mut StorageSettings, folder: &str) -> Result<(), String> {
    if !valid_folder(folder) {
        return Err("Choose a folder on this Mac".into());
    }
    if settings
        .skip_folders
        .iter()
        .any(|existing| existing == folder)
    {
        return Ok(());
    }
    if settings.skip_folders.len() >= MAX_SKIP_FOLDERS {
        return Err("Choose up to 32 folders to skip".into());
    }
    settings.skip_folders.push(folder.to_string());
    Ok(())
}

fn data_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|_| "Storage settings are unavailable".to_string())
}

fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0)
}

// ---- Settings › Storage commands -------------------------------------------------------------

#[tauri::command]
pub fn storage_settings_get<R: Runtime>(app: AppHandle<R>) -> Result<StorageSettings, String> {
    Ok(load_settings(&data_dir(&app)?))
}

#[tauri::command]
pub fn storage_settings_set<R: Runtime>(
    app: AppHandle<R>,
    settings: StorageSettings,
) -> Result<StorageSettings, String> {
    let dir = data_dir(&app)?;
    let merged = merge_from_web(&load_settings(&dir), settings)?;
    save_settings(&dir, &merged)?;
    Ok(merged)
}

#[tauri::command]
pub async fn storage_skip_folder_add<R: Runtime>(
    app: AppHandle<R>,
) -> Result<StorageSettings, String> {
    use tauri_plugin_dialog::DialogExt;
    let dir = data_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let picked = app
            .dialog()
            .file()
            .set_title("Choose a folder the storage check should skip")
            .blocking_pick_folder();
        let mut settings = load_settings(&dir);
        let Some(picked) = picked else {
            return Ok(settings);
        };
        let path = picked
            .into_path()
            .map_err(|_| "Choose a folder on this Mac".to_string())?;
        add_skip_folder(&mut settings, &path.to_string_lossy())?;
        save_settings(&dir, &settings)?;
        Ok(settings)
    })
    .await
    .map_err(|_| "The folder picker is unavailable".to_string())?
}

/// What the last check found safe to clean up, for the launcher's widget.
pub fn last_reclaimable<R: Runtime>(app: &AppHandle<R>) -> Option<u64> {
    let state = load_state(&data_dir(app).ok()?);
    state.last_summary.map(|summary| summary.safe_bytes)
}

/// The badge amount for the sidebar, and when the last automatic check finished.
#[tauri::command]
pub fn storage_auto_status<R: Runtime>(app: AppHandle<R>) -> Result<Value, String> {
    let state = load_state(&data_dir(&app)?);
    Ok(json!({"badgeBytes": state.badge_bytes, "lastCheckAt": state.last_check_at}))
}

/// Opening the Storage analyser clears the badge, and lets the automatic checks begin.
#[tauri::command]
pub fn storage_auto_badge_clear<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    let dir = data_dir(&app)?;
    let mut state = load_state(&dir);
    let first = !std::mem::replace(&mut state.opened, true);
    if state.badge_bytes.take().is_some() || first {
        save_state(&dir, &state)?;
    }
    Ok(())
}

/// Empties the Trash through Finder, after the person confirmed in the Storage analyser.
/// This is the only permanent step, and it is never automatic.
#[tauri::command]
pub async fn storage_trash_empty() -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        tauri::async_runtime::spawn_blocking(|| {
            let status = std::process::Command::new("/usr/bin/osascript")
                .args(["-e", "tell application \"Finder\" to empty trash"])
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status()
                .map_err(|_| "Finder could not empty the Trash".to_string())?;
            if !status.success() {
                return Err("Finder could not empty the Trash. Allow OfficeKit to control Finder in System Settings › Privacy & Security › Automation.".into());
            }
            Ok(json!({"state": "emptied"}))
        })
        .await
        .map_err(|_| "Finder could not empty the Trash".to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Empty the Trash from your file manager".into())
    }
}

// ---- The automatic check ---------------------------------------------------------------------

pub struct Sidecar {
    pub address: std::net::SocketAddr,
    pub api_token: String,
    pub native_token: String,
}

fn agent() -> ureq::Agent {
    ureq::Agent::new_with_config(
        ureq::config::Config::builder()
            .max_redirects(0)
            .timeout_global(Some(crate::backend::with_start(30)))
            .build(),
    )
}

fn valid_scan_id(value: &str) -> bool {
    uuid::Uuid::parse_str(value).is_ok_and(|id| id.to_string() == value)
}

fn start_scan(sidecar: &Sidecar, body: Value) -> Result<String, String> {
    let value: Value = agent()
        .post(format!("http://{}/api/storage-scans", sidecar.address))
        .header("Authorization", &format!("Bearer {}", sidecar.api_token))
        .header("X-OfficeKit-Native-Grant", &sidecar.native_token)
        .send_json(body)
        .map_err(|_| "Storage check could not start".to_string())?
        .into_body()
        .with_config()
        .limit(1024 * 1024)
        .read_json()
        .map_err(|_| "Storage check could not start".to_string())?;
    let id = value["id"].as_str().unwrap_or_default().to_string();
    if valid_scan_id(&id) {
        Ok(id)
    } else {
        Err("Storage check could not start".into())
    }
}

fn scan_summary(sidecar: &Sidecar, id: &str) -> Result<(String, Summary), String> {
    let value: Value = agent()
        .get(format!(
            "http://{}/api/storage-scans/{id}/summary",
            sidecar.address
        ))
        .header("Authorization", &format!("Bearer {}", sidecar.api_token))
        .call()
        .map_err(|_| "Storage check is unavailable".to_string())?
        .into_body()
        .with_config()
        .limit(64 * 1024)
        .read_json()
        .map_err(|_| "Storage check is unavailable".to_string())?;
    let number = |key: &str| value[key].as_u64().unwrap_or(0);
    Ok((
        value["state"].as_str().unwrap_or("failed").to_string(),
        Summary {
            capacity_bytes: number("capacityBytes"),
            free_bytes: number("freeBytes"),
            safe_bytes: number("safeBytes"),
            your_files_bytes: number("yourFilesBytes"),
        },
    ))
}

fn cancel_scan(sidecar: &Sidecar, id: &str) {
    let _ = agent()
        .delete(format!("http://{}/api/storage-scans/{id}", sidecar.address))
        .header("Authorization", &format!("Bearer {}", sidecar.api_token))
        .call();
}

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn officekit_user_activity_idle_seconds() -> f64;
    fn officekit_storage_notify(
        title: *const std::ffi::c_char,
        body: *const std::ffi::c_char,
    ) -> i32;
    fn officekit_storage_notify_set_callback(callback: extern "C" fn(i32));
}

fn idle_seconds() -> Option<f64> {
    #[cfg(target_os = "macos")]
    {
        let value = unsafe { officekit_user_activity_idle_seconds() };
        value.is_finite().then_some(value)
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

fn on_power() -> bool {
    std::process::Command::new("/usr/bin/pmset")
        .args(["-g", "batt"])
        .output()
        .ok()
        .filter(|output| output.status.success())
        .is_some_and(|output| on_power_report(&String::from_utf8_lossy(&output.stdout)))
}

fn gate_now() -> bool {
    gate_open(idle_seconds(), on_power())
}

/// Runs one background check. `Ok(None)` when it was stopped (wake, battery, timeout).
fn run_check(sidecar: &Sidecar, settings: &StorageSettings) -> Result<Option<Summary>, String> {
    let id = start_scan(sidecar, scan_body(settings, true, None))?;
    let started = unix_now();
    loop {
        std::thread::sleep(POLL);
        if !gate_now() || unix_now().saturating_sub(started) > CHECK_TIMEOUT_SECONDS {
            cancel_scan(sidecar, &id);
            return Ok(None);
        }
        let (state, summary) = scan_summary(sidecar, &id)?;
        match state.as_str() {
            "ready" => return Ok(Some(summary)),
            "queued" | "running" => continue,
            _ => return Ok(None),
        }
    }
}

#[cfg(target_os = "macos")]
static NOTIFY_APP: std::sync::OnceLock<(AppHandle, PathBuf)> = std::sync::OnceLock::new();

#[cfg(target_os = "macos")]
extern "C" fn on_notification_response(action: i32) {
    let Some((app, dir)) = NOTIFY_APP.get() else {
        return;
    };
    let mut state = load_state(dir);
    apply_response(&mut state, action);
    let _ = save_state(dir, &state);
    if action == 1 {
        crate::show_main_window(app);
        let _ = app.emit(
            "quick-access",
            json!({"action":"drawer-open","tool":"storage"}),
        );
    }
}

fn notify(title: &str, body: &str) -> bool {
    #[cfg(target_os = "macos")]
    {
        let (Ok(title), Ok(body)) = (std::ffi::CString::new(title), std::ffi::CString::new(body))
        else {
            return false;
        };
        unsafe { officekit_storage_notify(title.as_ptr(), body.as_ptr()) == 0 }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (title, body);
        false
    }
}

fn tick(app: &AppHandle, dir: &Path, sidecar: &Sidecar) {
    let settings = load_settings(dir);
    let mut state = load_state(dir);
    let now = unix_now();
    if !check_due(&settings, &state, now) || !gate_now() {
        return;
    }
    state.last_attempt_at = Some(now);
    let _ = save_state(dir, &state);
    let Ok(Some(summary)) = run_check(sidecar, &settings) else {
        return;
    };
    let now = unix_now();
    state.last_check_at = Some(now);
    state.last_summary = Some(summary);
    if should_notify(&settings, &state, &summary, now) {
        let (title, body) = notification_text(&summary);
        if notify(&title, &body) {
            state.last_notified_at = Some(now);
            state.badge_bytes = Some(summary.safe_bytes);
            let _ = app.emit(BADGE_EVENT, json!({"badgeBytes": summary.safe_bytes}));
        }
    }
    let _ = save_state(dir, &state);
}

/// Starts the weekly check in the menu-bar process, so the window does not need to be open.
/// `allowed` is the licence check: the storage analyser is a paid tool.
pub fn start(app: &AppHandle, sidecar: Sidecar, allowed: Box<dyn Fn() -> bool + Send>) {
    let Ok(dir) = data_dir(app) else {
        return;
    };
    #[cfg(target_os = "macos")]
    {
        if NOTIFY_APP.set((app.clone(), dir.clone())).is_ok() {
            unsafe { officekit_storage_notify_set_callback(on_notification_response) };
        }
    }
    let app = app.clone();
    let _ = std::thread::Builder::new()
        .name("storage-auto-check".into())
        .spawn(move || {
            std::thread::sleep(FIRST_TICK);
            loop {
                if allowed() {
                    tick(&app, &dir, &sidecar);
                }
                std::thread::sleep(TICK);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    const GB: u64 = 1_000_000_000;

    fn summary(capacity: u64, free: u64, safe: u64) -> Summary {
        Summary {
            capacity_bytes: capacity * GB,
            free_bytes: free * GB,
            safe_bytes: safe * GB,
            your_files_bytes: 0,
        }
    }

    #[test]
    fn defaults_are_on_and_weekly_with_the_approved_thresholds() {
        let settings = StorageSettings::default();
        assert!(settings.auto_check);
        assert_eq!(settings.frequency_days, 7);
        assert_eq!(settings.free_percent, 10);
        assert_eq!(settings.safe_gb, 10);
        assert_eq!(settings.scope, Scope::System);
        assert_eq!(settings.older_than_days, 90);
        assert!(settings.validate().is_ok());
    }

    #[test]
    fn a_check_is_due_weekly_and_retries_after_six_hours() {
        let settings = StorageSettings::default();
        let mut state = AutoState::default();
        assert!(
            !check_due(&settings, &state, 1_000),
            "never before Storage was opened: macOS would ask for folders out of nowhere"
        );
        state.opened = true;
        assert!(check_due(&settings, &state, 1_000));
        state.last_check_at = Some(1_000);
        assert!(!check_due(&settings, &state, 1_000 + 6 * DAY_SECONDS));
        assert!(check_due(&settings, &state, 1_000 + 7 * DAY_SECONDS));
        state.last_attempt_at = Some(1_000 + 7 * DAY_SECONDS);
        assert!(!check_due(
            &settings,
            &state,
            1_000 + 7 * DAY_SECONDS + RETRY_SECONDS - 1
        ));
        assert!(check_due(
            &settings,
            &state,
            1_000 + 7 * DAY_SECONDS + RETRY_SECONDS
        ));
        let off = StorageSettings {
            auto_check: false,
            ..StorageSettings::default()
        };
        assert!(!check_due(&off, &AutoState::default(), 1_000));
        let daily = StorageSettings {
            frequency_days: 1,
            ..StorageSettings::default()
        };
        let checked = AutoState {
            last_check_at: Some(0),
            ..AutoState::default()
        };
        assert!(check_due(&daily, &checked, DAY_SECONDS));
    }

    #[test]
    fn the_check_runs_only_when_idle_and_on_power() {
        assert!(gate_open(Some(IDLE_SECONDS), true));
        assert!(gate_open(Some(3_600.0), true));
        assert!(!gate_open(Some(IDLE_SECONDS - 1.0), true), "in use");
        assert!(!gate_open(Some(3_600.0), false), "on battery");
        assert!(!gate_open(None, true), "idle time unknown");
        assert!(!gate_open(Some(f64::NAN), true));
    }

    #[test]
    fn power_source_comes_from_the_first_pmset_line() {
        assert!(on_power_report(
            "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t100%; charged"
        ));
        assert!(!on_power_report(
            "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t80%; discharging"
        ));
        assert!(!on_power_report(""));
    }

    #[test]
    fn notify_when_free_space_is_low_or_enough_can_be_freed_safely() {
        let settings = StorageSettings::default();
        // 9% free of 494 GB but above 20 GB: under 10%.
        assert!(worth_notifying(&settings, &summary(494, 43, 0)));
        // 19 GB free of 2 TB: under the 20 GB floor.
        assert!(worth_notifying(&settings, &summary(2_000, 19, 0)));
        // Plenty free, 10.5 GB safe to free.
        assert!(worth_notifying(
            &settings,
            &Summary {
                safe_bytes: 10_500_000_000,
                ..summary(1_000, 500, 0)
            }
        ));
        // Exactly 10 GB is not "more than 10 GB".
        assert!(!worth_notifying(&settings, &summary(1_000, 500, 10)));
        // Lots of duplicates and old downloads alone never notify.
        assert!(!worth_notifying(
            &settings,
            &Summary {
                your_files_bytes: 400 * GB,
                ..summary(1_000, 500, 1)
            }
        ));
        assert!(!worth_notifying(&settings, &summary(0, 0, 50)));
        let stricter = StorageSettings {
            free_percent: 20,
            safe_gb: 50,
            ..StorageSettings::default()
        };
        assert!(worth_notifying(&stricter, &summary(500, 90, 0)));
        assert!(!worth_notifying(&stricter, &summary(500, 110, 40)));
    }

    #[test]
    fn at_most_weekly_and_never_twice_for_a_dismissed_finding() {
        let settings = StorageSettings::default();
        let finding = summary(494, 43, 31);
        let mut state = AutoState::default();
        assert!(should_notify(&settings, &state, &finding, 100));
        state.last_notified_at = Some(100);
        assert!(!should_notify(
            &settings,
            &state,
            &finding,
            100 + NOTIFY_INTERVAL_SECONDS - 1
        ));
        assert!(should_notify(
            &settings,
            &state,
            &finding,
            100 + NOTIFY_INTERVAL_SECONDS
        ));
        state.last_summary = Some(finding);
        apply_response(&mut state, 2);
        assert_eq!(
            state.dismissed,
            Some(Finding {
                safe_bytes: 31 * GB,
                free_bytes: 43 * GB
            })
        );
        let later = 100 + 3 * NOTIFY_INTERVAL_SECONDS;
        assert!(!should_notify(&settings, &state, &finding, later));
        assert!(!should_notify(
            &settings,
            &state,
            &summary(494, 40, 34),
            later
        ));
        assert!(
            should_notify(&settings, &state, &summary(494, 43, 36), later),
            "5 GB more to free"
        );
        assert!(
            should_notify(&settings, &state, &summary(494, 38, 31), later),
            "5 GB less free"
        );
        let off = StorageSettings {
            auto_check: false,
            ..settings
        };
        assert!(!should_notify(&off, &AutoState::default(), &finding, 0));
    }

    #[test]
    fn review_keeps_the_finding_and_not_now_records_it() {
        let mut state = AutoState {
            last_summary: Some(summary(100, 5, 12)),
            ..AutoState::default()
        };
        apply_response(&mut state, 1);
        assert_eq!(state.dismissed, None);
        apply_response(&mut state, 2);
        assert!(state.dismissed.is_some());
    }

    #[test]
    fn notification_text_has_amounts_and_no_names() {
        let (title, body) = notification_text(&Summary {
            capacity_bytes: 494 * GB,
            free_bytes: 43 * GB,
            safe_bytes: 31_600_000_000,
            your_files_bytes: 17 * GB,
        });
        assert_eq!(title, "Your Mac is 91% full");
        assert_eq!(
            body,
            "31.6 GB can be freed safely: build data, caches and more."
        );
        let (_, low) = notification_text(&summary(256, 12, 0));
        assert_eq!(
            low,
            "12.0 GB free. Open OfficeKit to see what is using space."
        );
        assert_eq!(format_gb(451 * GB), "451 GB");
    }

    #[test]
    fn scan_body_uses_saved_settings_and_only_a_native_folder() {
        let settings = StorageSettings {
            scope: Scope::Home,
            older_than_days: 30,
            skip_folders: vec!["/Users/demo/Projects".into()],
            ..StorageSettings::default()
        };
        assert_eq!(
            scan_body(&settings, true, None),
            json!({"olderThanDays":30,"scope":"home","skipFolders":["/Users/demo/Projects"],"background":true})
        );
        assert_eq!(
            scan_body(&settings, false, Some("/Volumes/Backup"))["folder"],
            json!("/Volumes/Backup")
        );
    }

    #[test]
    fn settings_are_bounded_and_the_web_layer_cannot_add_folders() {
        for bad in [
            StorageSettings {
                frequency_days: 3,
                ..StorageSettings::default()
            },
            StorageSettings {
                free_percent: 50,
                ..StorageSettings::default()
            },
            StorageSettings {
                safe_gb: 0,
                ..StorageSettings::default()
            },
            StorageSettings {
                older_than_days: 7,
                ..StorageSettings::default()
            },
            StorageSettings {
                skip_folders: vec!["relative".into()],
                ..StorageSettings::default()
            },
            StorageSettings {
                skip_folders: vec!["/Users/../etc".into()],
                ..StorageSettings::default()
            },
            StorageSettings {
                version: 2,
                ..StorageSettings::default()
            },
        ] {
            assert!(bad.validate().is_err(), "{bad:?}");
        }
        let mut saved = StorageSettings::default();
        add_skip_folder(&mut saved, "/Users/demo/Projects").unwrap();
        add_skip_folder(&mut saved, "/Users/demo/Projects").unwrap();
        assert_eq!(saved.skip_folders.len(), 1);
        assert!(add_skip_folder(&mut saved, "/").is_err());
        let removed = merge_from_web(
            &saved,
            StorageSettings {
                safe_gb: 20,
                ..StorageSettings::default()
            },
        )
        .unwrap();
        assert!(removed.skip_folders.is_empty());
        assert!(merge_from_web(
            &saved,
            StorageSettings {
                skip_folders: vec!["/etc".into()],
                ..StorageSettings::default()
            }
        )
        .is_err());
        for index in 0..MAX_SKIP_FOLDERS - 1 {
            add_skip_folder(&mut saved, &format!("/Users/demo/f{index}")).unwrap();
        }
        assert!(add_skip_folder(&mut saved, "/Users/demo/one-too-many").is_err());
        assert!(serde_json::from_value::<StorageSettings>(
            json!({"autoCheck":true,"command":"rm"})
        )
        .is_err());
    }

    #[test]
    fn settings_and_state_round_trip_and_bad_files_fall_back_to_defaults() {
        let dir =
            std::env::temp_dir().join(format!("officekit-storage-auto-{}", uuid::Uuid::new_v4()));
        assert_eq!(load_settings(&dir), StorageSettings::default());
        let settings = StorageSettings {
            auto_check: false,
            safe_gb: 20,
            ..StorageSettings::default()
        };
        save_settings(&dir, &settings).unwrap();
        assert_eq!(load_settings(&dir), settings);
        std::fs::write(dir.join(SETTINGS_FILE), b"{\"frequencyDays\":2}").unwrap();
        assert_eq!(load_settings(&dir), StorageSettings::default());
        let state = AutoState {
            last_check_at: Some(5),
            badge_bytes: Some(31 * GB),
            ..AutoState::default()
        };
        save_state(&dir, &state).unwrap();
        assert_eq!(load_state(&dir), state);
        std::fs::write(dir.join(STATE_FILE), b"not json").unwrap();
        assert_eq!(load_state(&dir), AutoState::default());
        let _ = std::fs::remove_dir_all(dir);
    }
}
