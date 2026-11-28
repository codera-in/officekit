//! Wires the capture bar together: sources → `CardStack` → effects (panel, media jobs).
//!
//! All card state lives in `Inner` behind one mutex; a card's extra data (`CardInfo`) is
//! dropped only when `step` emits `Effect::Close` for it (pitfall P-001).

use serde_json::{json, Value};
use std::collections::HashMap;
use std::ffi::{c_char, CStr, CString};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager};
use uuid::Uuid;

use super::filters;
use super::media::{self, MediaAction, Sidecar};
use super::originals::{self, CaptureError, RealFs};
use super::settings::{self, CaptureBarSettings, CaptureBarSettingsUpdate};
use super::sources::{self, ClipboardAction, FolderScan, PasteboardKind};
use super::stack::{self, CardStack, CardState, Effect, Event, Source};

const TICK: Duration = Duration::from_millis(100);
const FOLDER_POLL: Duration = Duration::from_millis(400);
const CLIPBOARD_POLL: Duration = Duration::from_millis(500);
const LOCATION_REFRESH: Duration = Duration::from_secs(60);
const PRUNE_EVERY: Duration = Duration::from_secs(3600);

#[cfg(target_os = "macos")]
extern "C" {
    fn officekit_capture_bar_register(callback: extern "C" fn(*const c_char));
    fn officekit_capture_bar_show(json: *const c_char);
    fn officekit_capture_bar_close(id: *const c_char);
    fn officekit_capture_clipboard_change_count() -> i64;
    fn officekit_capture_clipboard_kind() -> i32;
    fn officekit_capture_clipboard_copy_text(buffer: *mut u8, capacity: usize) -> isize;
    fn officekit_capture_clipboard_set_text(text: *const c_char, expected: i64) -> i64;
    fn officekit_capture_clipboard_save_image(path: *const c_char, expected_count: i64) -> i32;
    fn officekit_capture_clipboard_set_image(path: *const c_char) -> i32;
    fn officekit_capture_bar_output_decodes(bytes: *const u8, length: usize) -> i32;
}

/// The check a job's output must pass before it replaces a file: a known signature, then a
/// full decode by macOS (a truncated PNG with a valid header fails here).
fn output_decodes(bytes: &[u8]) -> bool {
    if !looks_like_image(bytes) || !container_complete(bytes) {
        return false;
    }
    #[cfg(target_os = "macos")]
    {
        unsafe { officekit_capture_bar_output_decodes(bytes.as_ptr(), bytes.len()) == 1 }
    }
    #[cfg(not(target_os = "macos"))]
    {
        true
    }
}

/// Per-card data the pure stack does not need.
#[derive(Debug, Clone)]
struct CardInfo {
    /// The file the card currently shows (changes when a convert writes a new extension).
    current: PathBuf,
    /// Size of `current`, kept here so a render never touches the disk.
    current_len: u64,
    /// The path the capture first had; Restore puts the original back here.
    original_path: PathBuf,
    backup: Option<PathBuf>,
    /// Size of `current`, for display.
    dims: Option<(u32, u32)>,
    /// Size of the original. Every transform runs on the original, so Downscale scales this.
    original_dims: Option<(u32, u32)>,
    error: Option<CaptureError>,
}

#[derive(Default)]
struct Inner {
    stack: CardStack,
    info: HashMap<Uuid, CardInfo>,
    pipelines: Vec<(String, String)>,
}

pub struct CaptureBarRuntime {
    app: tauri::AppHandle,
    data_dir: PathBuf,
    home: PathBuf,
    settings: Mutex<CaptureBarSettings>,
    inner: Mutex<Inner>,
    folder: Mutex<FolderScan>,
    sidecar: Sidecar,
    licensed: Licensed,
    started: Instant,
}

pub type Licensed = Box<dyn Fn() -> bool + Send + Sync>;

static RUNTIME: OnceLock<Arc<CaptureBarRuntime>> = OnceLock::new();

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub fn runtime() -> Option<Arc<CaptureBarRuntime>> {
    RUNTIME.get().cloned()
}

/// Starts the capture bar at app launch (macOS only; a no-op elsewhere).
/// `licensed` answers "is the licence Active now"; the bar takes no new captures while it is not.
pub fn start(app: &tauri::AppHandle, sidecar: Sidecar, licensed: Licensed) {
    if !cfg!(target_os = "macos") {
        return;
    }
    let (Ok(data_dir), Ok(home)) = (app.path().app_data_dir(), app.path().home_dir()) else {
        return;
    };
    let runtime = Arc::new(CaptureBarRuntime {
        app: app.clone(),
        settings: Mutex::new(settings::load(&data_dir)),
        data_dir,
        home,
        inner: Mutex::new(Inner::default()),
        folder: Mutex::new(FolderScan::default()),
        sidecar,
        licensed,
        started: Instant::now(),
    });
    if RUNTIME.set(runtime.clone()).is_err() {
        return;
    }
    #[cfg(target_os = "macos")]
    unsafe {
        officekit_capture_bar_register(panel_action);
    }
    // Each loop runs its body before sleeping, so the first prune happens off the launch path.
    spawn_loop("officekit-capture-tick", TICK, |rt| rt.tick());
    spawn_loop("officekit-capture-folder", FOLDER_POLL, folder_loop());
    spawn_loop(
        "officekit-capture-clipboard",
        CLIPBOARD_POLL,
        clipboard_loop(),
    );
    spawn_loop("officekit-capture-prune", PRUNE_EVERY, |rt| rt.prune());
}

fn spawn_loop(
    name: &str,
    every: Duration,
    mut body: impl FnMut(&Arc<CaptureBarRuntime>) + Send + 'static,
) {
    let _ = std::thread::Builder::new()
        .name(name.into())
        .spawn(move || loop {
            if let Some(runtime) = runtime() {
                body(&runtime);
            }
            std::thread::sleep(every);
        });
}

impl CaptureBarRuntime {
    fn now_ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }

    pub fn settings(&self) -> CaptureBarSettings {
        lock(&self.settings).clone()
    }

    pub fn save_settings(
        &self,
        update: CaptureBarSettingsUpdate,
    ) -> Result<CaptureBarSettings, String> {
        let mut current = lock(&self.settings);
        let (next, folder_changed) = next_settings(&current, update, |next| {
            settings::save(&self.data_dir, next)
        })?;
        *current = next.clone();
        drop(current);
        if folder_changed {
            lock(&self.folder).reset();
        }
        Ok(next)
    }

    fn originals_dir(&self) -> PathBuf {
        self.data_dir.join("capture-originals")
    }

    fn clipboard_dir(&self) -> PathBuf {
        self.data_dir.join("capture-clipboard")
    }

    pub fn screenshot_folder(&self) -> PathBuf {
        #[cfg(target_os = "macos")]
        {
            sources::screenshot_location(&self.home)
        }
        #[cfg(not(target_os = "macos"))]
        {
            self.home.join("Desktop")
        }
    }

    pub fn display_folder(&self) -> String {
        sources::display_path(&self.screenshot_folder(), &self.home)
    }

    /// True when the OfficeKit capture shortcut should feed the bar.
    pub fn owns_shortcut(&self) -> bool {
        self.live(Feed::Shortcut)
    }

    /// True when the native clipboard watcher handles images (the Media Toolkit loop pauses).
    pub fn owns_clipboard(&self) -> bool {
        self.live(Feed::Clipboard)
    }

    fn live(&self, source: Feed) -> bool {
        source_live(&lock(&self.settings), source, (self.licensed)())
    }

    /// Where an OfficeKit shortcut capture is written; the folder watcher will not report it.
    pub fn shortcut_target(&self) -> PathBuf {
        let dir = self.screenshot_folder();
        let now = chrono::Local::now();
        use chrono::{Datelike, Timelike};
        let name = filters::screenshot_file_name(
            now.year(),
            now.month(),
            now.day(),
            now.hour(),
            now.minute(),
            now.second(),
        );
        let path = filters::unique_path(&dir, &name, |candidate| candidate.exists());
        lock(&self.folder).claim(&path);
        path
    }

    /// A new capture from any source.
    pub fn capture(self: &Arc<Self>, source: Source, path: PathBuf) {
        let Ok(metadata) = std::fs::metadata(&path) else {
            return;
        };
        // Oversize files still get a card, which shows "File is over 64 MB".
        if !metadata.is_file() || metadata.len() == 0 {
            return;
        }
        // Nothing slow runs before the card shows: dimensions and the pipeline list are
        // read on the compress thread (`run_auto`).
        let id = Uuid::new_v4();
        let effects = {
            let mut inner = lock(&self.inner);
            inner.info.insert(
                id,
                CardInfo {
                    current: path.clone(),
                    current_len: metadata.len(),
                    original_path: path.clone(),
                    backup: None,
                    dims: None,
                    original_dims: None,
                    error: None,
                },
            );
            let effects = stack::step(
                &mut inner.stack,
                self.now_ms(),
                self.settings().close_after_ms(),
                Event::Captured {
                    id,
                    source,
                    path,
                    input_bytes: metadata.len(),
                },
            );
            if effects.is_empty() {
                inner.info.remove(&id);
            }
            effects
        };
        self.apply(effects);
    }

    /// Marks the card busy. False when it is already busy (or gone): the caller starts nothing.
    fn begin_work(self: &Arc<Self>, id: Uuid) -> bool {
        let effects = {
            let mut inner = lock(&self.inner);
            stack::step(
                &mut inner.stack,
                self.now_ms(),
                self.settings().close_after_ms(),
                Event::Working(id),
            )
        };
        let accepted = !effects.is_empty();
        self.apply(effects);
        accepted
    }

    fn event(self: &Arc<Self>, event: Event) {
        let effects = {
            let mut inner = lock(&self.inner);
            stack::step(
                &mut inner.stack,
                self.now_ms(),
                self.settings().close_after_ms(),
                event,
            )
        };
        self.apply(effects);
    }

    fn tick(self: &Arc<Self>) {
        if lock(&self.inner).stack.cards().is_empty() {
            return;
        }
        self.event(Event::Tick);
    }

    fn apply(self: &Arc<Self>, effects: Vec<Effect>) {
        for effect in effects {
            match effect {
                Effect::Show(id) | Effect::Update(id) => self.render(id),
                Effect::Close(id) => {
                    lock(&self.inner).info.remove(&id);
                    panel_close(id);
                }
                Effect::Compress(id) => {
                    let action = media::auto_action(&self.settings().auto_action);
                    let runtime = self.clone();
                    std::thread::spawn(move || runtime.run_auto(id, action));
                }
            }
        }
    }

    fn render(&self, id: Uuid) {
        let settings = self.settings();
        let view = {
            let inner = lock(&self.inner);
            let cards = inner.stack.cards();
            let Some(position) = cards.iter().position(|card| card.id == id) else {
                return;
            };
            let card = &cards[position];
            let Some(info) = inner.info.get(&id) else {
                return;
            };
            card_view(
                card,
                info,
                cards.len() - 1 - position,
                &settings,
                &inner.pipelines,
                self.now_ms(),
            )
        };
        panel_show(&view);
    }

    fn run_auto(self: &Arc<Self>, id: Uuid, action: Option<MediaAction>) {
        let Some(path) = lock(&self.inner)
            .info
            .get(&id)
            .map(|info| info.original_path.clone())
        else {
            return;
        };
        let dims = image_dims(&path);
        let pipelines = self.sidecar.image_pipelines();
        let Some(info) = ({
            let mut inner = lock(&self.inner);
            inner.pipelines = pipelines;
            inner.info.get_mut(&id).map(|info| {
                info.dims = dims;
                info.original_dims = dims;
                info.clone()
            })
        }) else {
            return;
        };
        self.render(id);
        let too_large = std::fs::metadata(&info.original_path)
            .map_or(true, |metadata| metadata.len() > filters::MAX_INPUT_BYTES);
        if too_large {
            return self.finish(id, Err(CaptureError::TooLarge));
        }
        let backup = match originals::backup(&self.originals_dir(), id, &info.original_path) {
            Ok(path) => path,
            Err(error) => return self.finish(id, Err(error)),
        };
        if let Some(entry) = lock(&self.inner).info.get_mut(&id) {
            entry.backup = Some(backup.clone());
        }
        let Some(action) = action else {
            return self.finish(id, Ok(None));
        };
        let result = self.transform(id, &backup, &info, &action, auto_policy(&action));
        self.finish(id, result);
    }

    /// Runs one media action on the original (`source`) and replaces the card's file.
    /// Returns the new size, or `None` when the result was not smaller (auto-compress only).
    fn transform(
        &self,
        id: Uuid,
        source: &Path,
        info: &CardInfo,
        action: &MediaAction,
        policy: Policy,
    ) -> Result<Option<u64>, CaptureError> {
        let input_len = std::fs::metadata(source)
            .map_err(|_| CaptureError::OriginalMissing)?
            .len();
        let (bytes, extension) = match action {
            MediaAction::Convert("heic") => (convert_heic(source)?, "heic".to_string()),
            _ => {
                let operations = match action {
                    MediaAction::Pipeline(pipeline) => self.sidecar.pipeline(*pipeline)?,
                    other => job_operations(other, info).ok_or(CaptureError::CompressFailed)?,
                };
                let output = self.sidecar.run(source, operations)?;
                let extension = Path::new(&output.output_name)
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .map(str::to_ascii_lowercase)
                    .unwrap_or_else(|| extension_of(source));
                (output.bytes, extension)
            }
        };
        let same_format =
            normalize_ext(&extension) == normalize_ext(&extension_of(&info.original_path));
        let unchanged = policy == Policy::Menu || same_contents(&info.current, source);
        match replace_decision(
            policy,
            same_format,
            input_len,
            bytes.len() as u64,
            unchanged,
        ) {
            Replace::Discard => return Ok(None),
            Replace::Changed => return Err(CaptureError::Changed),
            Replace::Write => {}
        }
        let target = commit(info, source, &bytes, &extension, same_format, policy)?;
        originals::set_marker(&target);
        let dims = image_dims(&target);
        if let Some(entry) = lock(&self.inner).info.get_mut(&id) {
            entry.current = target.clone();
            entry.current_len = bytes.len() as u64;
            entry.dims = dims;
        }
        Ok(Some(bytes.len() as u64))
    }

    fn finish(self: &Arc<Self>, id: Uuid, result: Result<Option<u64>, CaptureError>) {
        let (state, output) = match result {
            Ok(Some(bytes)) => (CardState::Ready, Some(bytes)),
            Ok(None) => (CardState::AlreadyOptimal, None),
            Err(error) => {
                if let Some(entry) = lock(&self.inner).info.get_mut(&id) {
                    entry.error = Some(error);
                }
                (CardState::Failed, None)
            }
        };
        let write_back = {
            let inner = lock(&self.inner);
            inner
                .stack
                .get(id)
                .filter(|card| writes_back_to_clipboard(card.source, state))
                .and_then(|_| inner.info.get(&id).map(|info| info.current.clone()))
        };
        if let Some(path) = write_back {
            clipboard_set_image(&path);
        }
        self.event(Event::Finished {
            id,
            state,
            output_bytes: output,
        });
    }

    /// An action reported by the panel.
    fn handle_action(self: &Arc<Self>, id: Uuid, action: &str) {
        if lock(&self.inner).stack.get(id).is_none() {
            return;
        }
        match action {
            "hover-enter" => self.event(Event::HoverEnter(id)),
            "hover-leave" => self.event(Event::HoverLeave(id)),
            "menu-open" => self.event(Event::MenuOpen(id)),
            "menu-close" => self.event(Event::MenuClose(id)),
            "dismiss" => self.event(Event::Dismiss(id)),
            "restore" => {
                if !self.begin_work(id) {
                    return;
                }
                let runtime = self.clone();
                std::thread::spawn(move || {
                    let result = runtime.restore(id);
                    runtime.finish(id, result.map(Some));
                });
            }
            "edit" | "crop" => {
                // Reading and encoding up to 64 MiB must not hold up the ordered panel events.
                let (runtime, crop) = (self.clone(), action == "crop");
                std::thread::spawn(move || runtime.open_editor(id, crop));
            }
            "settings" => {
                show_main(&self.app);
                let _ = self.app.emit("capture-bar-settings", ());
            }
            // Handled entirely by the panel (pasteboard, Save panel, Finder, Quick Look).
            "copy" | "save" | "finder" | "quicklook" | "compare" => {}
            other => {
                let Some(media_action) = media::parse_action(other) else {
                    return;
                };
                if !self.begin_work(id) {
                    return;
                }
                let runtime = self.clone();
                std::thread::spawn(move || {
                    let Some(info) = lock(&runtime.inner).info.get(&id).cloned() else {
                        return;
                    };
                    let result = match info.backup.clone() {
                        Some(backup) => {
                            runtime.transform(id, &backup, &info, &media_action, Policy::Menu)
                        }
                        None => Err(CaptureError::OriginalMissing),
                    };
                    runtime.finish(id, result);
                });
            }
        }
    }

    fn restore(&self, id: Uuid) -> Result<u64, CaptureError> {
        let info = lock(&self.inner)
            .info
            .get(&id)
            .cloned()
            .ok_or(CaptureError::OriginalMissing)?;
        let backup = info.backup.clone().ok_or(CaptureError::OriginalMissing)?;
        if restore_blocked(&info.original_path, &info.current, |path| path.exists()) {
            return Err(CaptureError::NameTaken);
        }
        if info.current == info.original_path {
            originals::restore(&backup, &info.original_path, &RealFs)?;
        } else {
            // The original's name is not the card's file any more: create it, never replace
            // a file another app put there after the check above.
            originals::restore_new(&backup, &info.original_path, &RealFs)?;
        }
        if info.current != info.original_path && info.current.exists() {
            originals::copy_metadata(&info.current, &info.original_path);
            let _ = std::fs::remove_file(&info.current);
        }
        originals::set_marker(&info.original_path);
        let len = std::fs::metadata(&info.original_path)
            .map(|metadata| metadata.len())
            .map_err(|_| CaptureError::OriginalMissing)?;
        let dims = image_dims(&info.original_path);
        if let Some(entry) = lock(&self.inner).info.get_mut(&id) {
            entry.current = info.original_path.clone();
            entry.current_len = len;
            entry.dims = dims;
        }
        Ok(len)
    }

    fn open_editor(&self, id: Uuid, crop: bool) {
        let Some((path, mime)) = lock(&self.inner).info.get(&id).and_then(editor_source) else {
            return;
        };
        let Some(bytes) = read_bounded(&path, filters::MAX_INPUT_BYTES) else {
            return;
        };
        use base64::Engine;
        let payload = json!({
            "image": base64::engine::general_purpose::STANDARD.encode(bytes),
            "name": path.file_name().and_then(|name| name.to_str()).unwrap_or("Screenshot.png"),
            "mime": mime,
            "tool": if crop { "crop" } else { "edit" },
        });
        show_main(&self.app);
        let _ = self.app.emit("capture-bar-edit", payload);
    }

    fn prune(&self) {
        let days = self.settings().keep_originals_days;
        let now = SystemTime::now();
        originals::prune(&self.originals_dir(), now, days);
        originals::prune(&self.clipboard_dir(), now, days);
    }
}

fn show_main(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn folder_loop() -> impl FnMut(&Arc<CaptureBarRuntime>) + Send + 'static {
    let mut location: Option<(PathBuf, Instant)> = None;
    let mut last_modified: Option<SystemTime> = None;
    move |runtime| {
        if !runtime.live(Feed::Folder) {
            location = None;
            last_modified = None;
            return;
        }
        let stale = location
            .as_ref()
            .map_or(true, |(_, read_at)| read_at.elapsed() > LOCATION_REFRESH);
        if stale {
            let dir = runtime.screenshot_folder();
            if location.as_ref().map(|(old, _)| old) != Some(&dir) {
                lock(&runtime.folder).reset();
                last_modified = None;
            }
            location = Some((dir, Instant::now()));
        }
        let Some((dir, _)) = location.clone() else {
            return;
        };
        let modified = std::fs::metadata(&dir)
            .and_then(|metadata| metadata.modified())
            .ok();
        let has_pending = lock(&runtime.folder).has_pending();
        if modified == last_modified && !has_pending {
            return;
        }
        last_modified = modified;
        let Some(entries) = sources::list_dir(&dir) else {
            return;
        };
        let ready =
            lock(&runtime.folder).observe(&dir, &entries, |path| originals::xattr_names(path));
        for path in ready {
            runtime.capture(Source::Folder, path);
        }
    }
}

fn clipboard_loop() -> impl FnMut(&Arc<CaptureBarRuntime>) + Send + 'static {
    let mut last: Option<i64> = None;
    move |runtime| {
        let (images, trim) = {
            let licensed = (runtime.licensed)();
            let settings = lock(&runtime.settings);
            (
                source_live(&settings, Feed::Clipboard, licensed),
                source_live(&settings, Feed::Trim, licensed),
            )
        };
        if !images && !trim {
            last = None;
            return;
        }
        let count = clipboard_change_count();
        let (baseline, changed) = clipboard_tick(last, count);
        last = baseline;
        if !changed {
            return;
        }
        match sources::clipboard_step(clipboard_kind(), trim, images) {
            ClipboardAction::Nothing => {}
            ClipboardAction::TrimText => {
                if let Some(text) = clipboard_text()
                    .as_deref()
                    .and_then(filters::trim_copied_text)
                {
                    if let Some(new_count) = clipboard_set_text(&text, count) {
                        last = Some(new_count);
                    }
                }
            }
            ClipboardAction::CaptureImage => {
                let dir = runtime.clipboard_dir();
                if std::fs::create_dir_all(&dir).is_err() {
                    return;
                }
                let stamp = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map(|elapsed| elapsed.as_secs())
                    .unwrap_or_default();
                let path = dir.join(clipboard_file_name(stamp, Uuid::new_v4()));
                if clipboard_save_image(&path, count) {
                    runtime.capture(Source::Clipboard, path);
                }
            }
        }
    }
}

fn card_view(
    card: &stack::Card,
    info: &CardInfo,
    index: usize,
    settings: &CaptureBarSettings,
    pipelines: &[(String, String)],
    now_ms: u64,
) -> Value {
    let current_len = info.current_len;
    let extension = extension_of(&info.current);
    let detail = match card.output_bytes {
        Some(output) => format!(
            "{} → {}",
            filters::human_size(card.input_bytes),
            filters::human_size(output)
        ),
        None => filters::human_size(current_len),
    };
    let saving = card
        .output_bytes
        .and_then(|output| filters::saving_label(card.input_bytes, output));
    let (state, message) = match card.state {
        CardState::Compressing => ("compressing", None),
        CardState::Ready => ("ready", None),
        CardState::AlreadyOptimal => ("optimal", Some("Already optimal")),
        CardState::Failed => (
            "failed",
            Some(
                info.error
                    .map_or(CaptureError::CompressFailed.message(), |error| {
                        error.message()
                    }),
            ),
        ),
    };
    let close_after = settings.close_after_ms().unwrap_or(0);
    json!({
        "id": card.id.to_string(),
        "imagePath": info.current,
        "originalPath": info.backup,
        "name": info.current.file_name().and_then(|name| name.to_str()).unwrap_or_default(),
        "format": extension.to_ascii_uppercase(),
        "sizeLabel": filters::human_size(current_len),
        "savingLabel": saving,
        "detailSize": detail,
        "dims": info.dims.map(|(w, h)| format!("{w} × {h}")).unwrap_or_default(),
        "state": state,
        "message": message,
        "timerMs": stack::remaining_ms(card, now_ms).unwrap_or(0),
        "closeAfterMs": close_after,
        "corner": settings.corner,
        "index": index,
        "currentFormat": normalize_ext(&extension),
        "losslessAvailable": media::lossless_supported(&normalize_ext(&extension_of(&info.original_path))),
        "pipelines": pipelines.iter().map(|(id, name)| json!({"id": id, "name": name})).collect::<Vec<_>>(),
    })
}

#[derive(Clone, Copy, Debug)]
enum Feed {
    Shortcut,
    Folder,
    Clipboard,
    Trim,
}

/// Whether a feed is live now: its own switch, the master switch, and an Active
/// licence (owner, 2026-11-28: "Pause it"). The one place this rule lives (P-004).
fn source_live(settings: &CaptureBarSettings, feed: Feed, licensed: bool) -> bool {
    licensed
        && match feed {
            Feed::Shortcut => settings.shortcut_on(),
            Feed::Folder => settings.folder_on(),
            Feed::Clipboard => settings.clipboard_on(),
            Feed::Trim => settings.trim_on(),
        }
}

/// Validates and persists an update. Nothing changes in memory unless the file was written
/// (pitfall P-002); the flag says whether the folder watcher must take a new baseline.
fn next_settings(
    current: &CaptureBarSettings,
    update: CaptureBarSettingsUpdate,
    save: impl FnOnce(&CaptureBarSettings) -> Result<(), String>,
) -> Result<(CaptureBarSettings, bool), String> {
    let mut next = current.clone();
    next.apply(update)?;
    save(&next)?;
    let folder_changed =
        next.sources.folder != current.sources.folder || next.enabled != current.enabled;
    Ok((next, folder_changed))
}

/// What to do with a job's output.
#[derive(Debug, PartialEq, Eq)]
enum Replace {
    /// Auto-compress made nothing smaller: keep the screenshot as it is ("Already optimal").
    Discard,
    /// The screenshot changed on disk while the job ran: never overwrite it.
    Changed,
    Write,
}

/// Who asked for the job, which decides what may replace the user's file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Policy {
    /// A menu or hover action: the user asked for exactly this result.
    Menu,
    /// Auto-compress in the same format: keep the result only when it is smaller.
    AutoShrink,
    /// Auto convert or saved pipeline: keep the result even when larger (owner, 2026-11-28:
    /// "Keep the converted file").
    AutoKeep,
}

/// Auto jobs never replace a file whose contents changed since the job started (`unchanged`
/// compares the bytes, not only the size). Menu actions always write.
fn replace_decision(
    policy: Policy,
    same_format: bool,
    input_len: u64,
    output_len: u64,
    unchanged: bool,
) -> Replace {
    if policy == Policy::Menu {
        return Replace::Write;
    }
    if policy == Policy::AutoShrink && same_format && output_len >= input_len {
        return Replace::Discard;
    }
    if !unchanged {
        return Replace::Changed;
    }
    Replace::Write
}

/// The auto policy for an action: only plain compression is shrink-only.
fn auto_policy(action: &MediaAction) -> Policy {
    match action {
        MediaAction::Optimize(_) => Policy::AutoShrink,
        _ => Policy::AutoKeep,
    }
}

/// True when `current` still holds exactly the bytes of `original` (bounded reads).
fn same_contents(current: &Path, original: &Path) -> bool {
    match (
        read_bounded(current, filters::MAX_INPUT_BYTES),
        read_bounded(original, filters::MAX_INPUT_BYTES),
    ) {
        (Some(a), Some(b)) => a == b,
        _ => false,
    }
}

/// Where a convert writes: the original's name with the new extension, reusing the card's
/// current file when it already has that name, otherwise a free name beside it.
fn convert_target(
    original: &Path,
    current: &Path,
    extension: &str,
    exists: impl Fn(&Path) -> bool,
) -> PathBuf {
    let stem = original
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or("Screenshot");
    let name = format!("{stem}.{extension}");
    let dir = original.parent().unwrap_or(Path::new("/"));
    let candidate = dir.join(&name);
    if candidate == current {
        candidate
    } else {
        filters::unique_path(dir, &name, exists)
    }
}

/// The media operations for a card's action; sizes come from the original (CR-2).
fn job_operations(action: &MediaAction, info: &CardInfo) -> Option<Vec<Value>> {
    // Transforms run on the original, so its format decides what Lossless can do.
    let format = normalize_ext(&extension_of(&info.original_path));
    media::operations_for(action, info.original_dims, &format)
}

/// Only a clipboard card that finished with a new file puts that file back on the clipboard.
fn writes_back_to_clipboard(source: Source, state: CardState) -> bool {
    source == Source::Clipboard && state == CardState::Ready
}

/// One clipboard poll: the new baseline, and whether the content changed since the last one.
/// The first poll only records the baseline, so whatever was copied before is never read.
fn clipboard_tick(last: Option<i64>, count: i64) -> (Option<i64>, bool) {
    (Some(count), last.is_some_and(|previous| previous != count))
}

/// File name for a clipboard capture; unique per capture, so two copies in one second both show.
fn clipboard_file_name(stamp_secs: u64, id: Uuid) -> String {
    let short = id.simple().to_string();
    format!("Clipboard {stamp_secs} {}.png", &short[..8])
}

/// Formats the Screenshot Editor opens.
const EDITOR_FORMATS: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpeg", "image/jpeg"),
    ("webp", "image/webp"),
];

/// The file Edit and Crop hand to the editor, with its MIME type. After a convert to a format
/// the editor cannot open (AVIF, HEIC, PDF), the backed-up original is used instead.
fn editor_source(info: &CardInfo) -> Option<(PathBuf, &'static str)> {
    let mime_of = |path: &Path| {
        let extension = normalize_ext(&extension_of(path));
        EDITOR_FORMATS
            .iter()
            .find(|(format, _)| *format == extension)
            .map(|(_, mime)| *mime)
    };
    [
        Some(&info.current),
        info.backup.as_ref(),
        Some(&info.original_path),
    ]
    .into_iter()
    .flatten()
    .find_map(|path| mime_of(path).map(|mime| (path.clone(), mime)))
}

fn extension_of(path: &Path) -> String {
    path.extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("png")
        .to_ascii_lowercase()
}

/// `jpg`/`jpeg` and `tif`/`tiff` are one format.
pub fn normalize_ext(extension: &str) -> String {
    match extension.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => "jpeg".into(),
        "tif" | "tiff" => "tiff".into(),
        other => other.into(),
    }
}

/// Recognises the image containers the media engine emits.
/// How many times a new name is re-picked when another app takes it between the pick and
/// the move.
const PUBLISH_ATTEMPTS: usize = 3;

/// Writes a job's result and retires the card's previous file. Returns where it went.
///
/// * The card's own file (same name, same format) is replaced in place.
/// * Any other name — a convert, or a return to the original format after a convert — is
///   created only if free at the moment of the move; a file another app put there is never
///   overwritten, and a fresh free name is picked instead.
/// * Automatic actions first move the card's file aside and check it still matches the
///   original, so an edit saved at any point is kept: it is either seen as a change, or it
///   lands as a new file that the commit refuses to replace.
fn commit(
    info: &CardInfo,
    source: &Path,
    bytes: &[u8],
    extension: &str,
    same_format: bool,
    policy: Policy,
) -> Result<PathBuf, CaptureError> {
    let owned = same_format && info.current == info.original_path;
    let claim = if policy == Policy::Menu {
        None
    } else {
        Some(claim_unchanged(&info.current, source)?)
    };
    let published = if owned && claim.is_none() {
        originals::replace_verified(&info.current, bytes, output_decodes, &RealFs)
            .map(|()| info.current.clone())
    } else {
        publish_free(info, bytes, extension, same_format)
    };
    match (published, claim) {
        (Ok(target), Some(claim)) => {
            originals::copy_metadata(&claim, &target);
            let _ = std::fs::remove_file(&claim);
            Ok(target)
        }
        (Ok(target), None) => {
            if target != info.current && info.current.exists() {
                originals::copy_metadata(&info.current, &target);
                let _ = std::fs::remove_file(&info.current);
            }
            Ok(target)
        }
        // The card's name was taken while it was claimed: that is the user's new save.
        // The claimed copy matches the backup, so it is dropped.
        (Err(CaptureError::NameTaken), Some(claim)) if owned => {
            let _ = std::fs::remove_file(&claim);
            Err(CaptureError::Changed)
        }
        (Err(error), Some(claim)) => {
            release_claim(&claim, &info.current);
            Err(error)
        }
        (Err(error), None) => Err(error),
    }
}

/// Publishes to a name that is not the card's own file, never overwriting one.
fn publish_free(
    info: &CardInfo,
    bytes: &[u8],
    extension: &str,
    same_format: bool,
) -> Result<PathBuf, CaptureError> {
    // A same-format result keeps the original's spelling of the extension (jpg, not jpeg).
    let name_extension = if same_format {
        extension_of(&info.original_path)
    } else {
        extension.to_string()
    };
    let owned = same_format && info.current == info.original_path;
    for _ in 0..PUBLISH_ATTEMPTS {
        let candidate = if owned {
            info.original_path.clone()
        } else {
            convert_target(
                &info.original_path,
                &info.current,
                &name_extension,
                |path| path.exists(),
            )
        };
        match originals::create_verified(&candidate, bytes, output_decodes, &RealFs) {
            Err(CaptureError::NameTaken) if !owned => continue,
            other => return other.map(|()| candidate),
        }
    }
    Err(CaptureError::NameTaken)
}

/// Moves the card's file to a hidden name beside it and checks it still matches `source`.
/// Nothing else writes the hidden name, so what was checked is what the commit retires.
fn claim_unchanged(current: &Path, source: &Path) -> Result<PathBuf, CaptureError> {
    let name = current
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(CaptureError::Io)?;
    let claim = current.with_file_name(format!(
        ".{name}.{}.officekit-claim",
        Uuid::new_v4().simple()
    ));
    crate::workspace_native::publish_new(current, &claim).map_err(|_| CaptureError::Changed)?;
    if same_contents(&claim, source) {
        return Ok(claim);
    }
    release_claim(&claim, current);
    Err(CaptureError::Changed)
}

/// Puts a claimed file back under its name; if that name was taken meanwhile, under a free
/// visible name beside it, so the user's file is never left hidden.
fn release_claim(claim: &Path, current: &Path) {
    if crate::workspace_native::publish_new(claim, current).is_ok() {
        return;
    }
    let dir = current.parent().unwrap_or(Path::new("/"));
    let name = current
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("Screenshot.png");
    for _ in 0..PUBLISH_ATTEMPTS {
        let free = filters::unique_path(dir, name, |path| path.exists());
        if crate::workspace_native::publish_new(claim, &free).is_ok() {
            return;
        }
    }
}

/// The format's own end marker or declared length is present, so a cut-off file is refused
/// even where a lenient decoder would still draw it. HEIC/AVIF and TIFF rely on the decode.
fn container_complete(bytes: &[u8]) -> bool {
    const PNG_END: &[u8] = b"IEND\xAE\x42\x60\x82";
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return bytes.ends_with(PNG_END);
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        let tail = &bytes[bytes.len().saturating_sub(16)..];
        return tail.windows(2).any(|pair| pair == [0xFF, 0xD9]);
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let declared = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]) as usize;
        return declared + 8 == bytes.len() || declared + 9 == bytes.len();
    }
    if bytes.starts_with(b"%PDF-") {
        let tail = &bytes[bytes.len().saturating_sub(1024)..];
        return tail.windows(5).any(|window| window == b"%%EOF");
    }
    true
}

/// After a convert the card's file has a new name; a different file saved under the original
/// name since then must not be overwritten by Restore.
fn restore_blocked(original: &Path, current: &Path, exists: impl Fn(&Path) -> bool) -> bool {
    original != current && exists(original)
}

/// Reads at most `limit` bytes; a file longer than that (even one that grew) is refused
/// without allocating it.
fn read_bounded(path: &Path, limit: u64) -> Option<Vec<u8>> {
    use std::io::Read;
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= limit).then_some(bytes)
}

pub fn looks_like_image(bytes: &[u8]) -> bool {
    bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || bytes.starts_with(&[0xFF, 0xD8, 0xFF])
        || (bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP")
        || (bytes.len() >= 12 && &bytes[4..8] == b"ftyp")
        || bytes.starts_with(b"%PDF-")
        || bytes.starts_with(b"II*\0")
        || bytes.starts_with(b"MM\0*")
}

/// Parses `sips -g pixelWidth -g pixelHeight` output.
pub fn parse_sips_dims(output: &str) -> Option<(u32, u32)> {
    let value = |key: &str| {
        output
            .lines()
            .find_map(|line| line.trim().strip_prefix(key))
            .and_then(|rest| rest.trim().parse::<u32>().ok())
    };
    Some((value("pixelWidth:")?, value("pixelHeight:")?))
}

/// Width and height from a PNG's IHDR chunk (the first 24 bytes).
pub fn png_dims(header: &[u8]) -> Option<(u32, u32)> {
    if header.len() < 24 || !header.starts_with(b"\x89PNG\r\n\x1a\n") || &header[12..16] != b"IHDR"
    {
        return None;
    }
    let read = |at: usize| {
        u32::from_be_bytes([header[at], header[at + 1], header[at + 2], header[at + 3]])
    };
    Some((read(16), read(20))).filter(|(width, height)| *width > 0 && *height > 0)
}

fn image_dims(path: &Path) -> Option<(u32, u32)> {
    // Screenshots are PNG: read the header rather than starting a process.
    let mut header = [0u8; 24];
    if let Ok(mut file) = std::fs::File::open(path) {
        use std::io::Read;
        if file.read_exact(&mut header).is_ok() {
            if let Some(dims) = png_dims(&header) {
                return Some(dims);
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        let output = std::process::Command::new("/usr/bin/sips")
            .args(["-g", "pixelWidth", "-g", "pixelHeight"])
            .arg(path)
            .stderr(std::process::Stdio::null())
            .output()
            .ok()?;
        parse_sips_dims(&String::from_utf8_lossy(&output.stdout))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        None
    }
}

fn convert_heic(source: &Path) -> Result<Vec<u8>, CaptureError> {
    #[cfg(target_os = "macos")]
    {
        let out = std::env::temp_dir().join(format!("officekit-capture-{}.heic", Uuid::new_v4()));
        let status = std::process::Command::new("/usr/bin/sips")
            .args(["-s", "format", "heic"])
            .arg(source)
            .arg("--out")
            .arg(&out)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        let bytes = std::fs::read(&out);
        let _ = std::fs::remove_file(&out);
        match (status, bytes) {
            (Ok(status), Ok(bytes)) if status.success() && !bytes.is_empty() => Ok(bytes),
            _ => Err(CaptureError::CompressFailed),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = source;
        Err(CaptureError::CompressFailed)
    }
}

// --- Native panel bridge -------------------------------------------------------------

extern "C" fn panel_action(json: *const c_char) {
    if json.is_null() {
        return;
    }
    let text = unsafe { CStr::from_ptr(json) }
        .to_string_lossy()
        .into_owned();
    if text.len() > 4096 {
        return;
    }
    let Ok(value) = serde_json::from_str::<Value>(&text) else {
        return;
    };
    let (Some(id), Some(action)) = (
        value["cardId"]
            .as_str()
            .and_then(|id| Uuid::parse_str(id).ok()),
        value["action"].as_str().map(str::to_string),
    ) else {
        return;
    };
    // One ordered worker: hover-enter is always applied before the hover-leave that follows it.
    // Slow actions start their own job thread from `handle_action`, so the queue never stalls.
    static PANEL_EVENTS: OnceLock<std::sync::mpsc::Sender<(Uuid, String)>> = OnceLock::new();
    let sender = PANEL_EVENTS.get_or_init(|| {
        let (sender, receiver) = std::sync::mpsc::channel::<(Uuid, String)>();
        let _ = std::thread::Builder::new()
            .name("officekit-capture-panel".into())
            .spawn(move || {
                for (id, action) in receiver {
                    if let Some(runtime) = runtime() {
                        runtime.handle_action(id, &action);
                    }
                }
            });
        sender
    });
    let _ = sender.send((id, action));
}

fn panel_show(view: &Value) {
    #[cfg(target_os = "macos")]
    if let Ok(text) = CString::new(view.to_string()) {
        unsafe { officekit_capture_bar_show(text.as_ptr()) };
    }
    #[cfg(not(target_os = "macos"))]
    let _ = view;
}

fn panel_close(id: Uuid) {
    #[cfg(target_os = "macos")]
    if let Ok(text) = CString::new(id.to_string()) {
        unsafe { officekit_capture_bar_close(text.as_ptr()) };
    }
    #[cfg(not(target_os = "macos"))]
    let _ = id;
}

// --- Native clipboard bridge ---------------------------------------------------------

fn clipboard_change_count() -> i64 {
    #[cfg(target_os = "macos")]
    unsafe {
        officekit_capture_clipboard_change_count()
    }
    #[cfg(not(target_os = "macos"))]
    0
}

fn clipboard_kind() -> PasteboardKind {
    #[cfg(target_os = "macos")]
    {
        match unsafe { officekit_capture_clipboard_kind() } {
            1 => PasteboardKind::PlainText,
            2 => PasteboardKind::Image,
            _ => PasteboardKind::Other,
        }
    }
    #[cfg(not(target_os = "macos"))]
    PasteboardKind::Other
}

fn clipboard_text() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        let mut buffer = vec![0u8; filters::MAX_TRIM_BYTES];
        let length =
            unsafe { officekit_capture_clipboard_copy_text(buffer.as_mut_ptr(), buffer.len()) };
        if length < 0 {
            return None;
        }
        buffer.truncate(length as usize);
        String::from_utf8(buffer).ok()
    }
    #[cfg(not(target_os = "macos"))]
    None
}

fn clipboard_set_text(text: &str, expected: i64) -> Option<i64> {
    #[cfg(target_os = "macos")]
    {
        let text = CString::new(text).ok()?;
        let count = unsafe { officekit_capture_clipboard_set_text(text.as_ptr(), expected) };
        (count >= 0).then_some(count)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (text, expected);
        None
    }
}

fn path_cstring(path: &Path) -> Option<CString> {
    CString::new(path.to_str()?).ok()
}

/// Saves the clipboard image only if the pasteboard is still the one classified at
/// `expected_count` (a newer, possibly concealed, item is never written).
fn clipboard_save_image(path: &Path, expected_count: i64) -> bool {
    #[cfg(target_os = "macos")]
    {
        path_cstring(path).is_some_and(|path| {
            let saved =
                unsafe { officekit_capture_clipboard_save_image(path.as_ptr(), expected_count) };
            saved == 1
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (path, expected_count);
        false
    }
}

fn clipboard_set_image(path: &Path) {
    #[cfg(target_os = "macos")]
    if let Some(path) = path_cstring(path) {
        unsafe { officekit_capture_clipboard_set_image(path.as_ptr()) };
    }
    #[cfg(not(target_os = "macos"))]
    let _ = path;
}

// --- Tauri commands (API-CONTRACT.md → Screenshot capture bar) ----------------------

#[tauri::command]
pub fn capture_bar_settings() -> Result<CaptureBarSettings, String> {
    runtime()
        .map(|runtime| runtime.settings())
        .ok_or_else(|| "The capture bar is available on macOS".to_string())
}

#[tauri::command]
pub fn capture_bar_settings_save(
    update: CaptureBarSettingsUpdate,
) -> Result<CaptureBarSettings, String> {
    runtime()
        .ok_or_else(|| "The capture bar is available on macOS".to_string())?
        .save_settings(update)
}

#[tauri::command]
pub fn capture_bar_screenshot_folder() -> Result<Value, String> {
    let unreadable = || "The screenshot folder could not be read".to_string();
    let runtime = runtime().ok_or_else(unreadable)?;
    if !runtime.screenshot_folder().is_dir() {
        return Err(unreadable());
    }
    Ok(json!({ "displayPath": runtime.display_folder() }))
}

#[tauri::command]
pub fn capture_bar_owns_clipboard() -> bool {
    runtime().is_some_and(|runtime| runtime.owns_clipboard())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn info(current: &str, original: &str) -> CardInfo {
        CardInfo {
            current: PathBuf::from(current),
            current_len: 4_000,
            original_path: PathBuf::from(original),
            backup: Some(PathBuf::from("/data/capture-originals/id.png")),
            dims: Some((400, 200)),
            original_dims: Some((2880, 1800)),
            error: None,
        }
    }

    fn card(state: CardState, output: Option<u64>) -> stack::Card {
        stack::Card {
            id: Uuid::nil(),
            source: Source::Folder,
            path: PathBuf::from("/Desktop/Shot.png"),
            input_bytes: 10_000,
            output_bytes: output,
            state,
            deadline_ms: Some(5_000),
            hovered: false,
            menu_open: false,
        }
    }

    #[test]
    fn a_locked_licence_pauses_every_source_and_trimming() {
        let mut settings = CaptureBarSettings {
            enabled: true,
            trim_copied_text: true,
            ..Default::default()
        };
        settings.sources.shortcut = true;
        settings.sources.folder = true;
        settings.sources.clipboard = true;
        for source in [Feed::Shortcut, Feed::Folder, Feed::Clipboard, Feed::Trim] {
            assert!(source_live(&settings, source, true), "{source:?} on");
            assert!(!source_live(&settings, source, false), "{source:?} paused");
        }
        settings.enabled = false;
        for source in [Feed::Shortcut, Feed::Folder, Feed::Clipboard, Feed::Trim] {
            assert!(
                !source_live(&settings, source, true),
                "{source:?} off with the bar"
            );
        }
    }

    #[test]
    fn a_settings_save_that_fails_to_write_changes_nothing() {
        let current = CaptureBarSettings::default();
        let update = CaptureBarSettingsUpdate {
            enabled: Some(true),
            ..Default::default()
        };
        assert_eq!(
            next_settings(&current, update, |_| Err("disk full".into())),
            Err("disk full".to_string())
        );
        let invalid = CaptureBarSettingsUpdate {
            close_after_seconds: Some(999),
            ..Default::default()
        };
        let mut saved = false;
        assert!(next_settings(&current, invalid, |_| {
            saved = true;
            Ok(())
        })
        .is_err());
        assert!(!saved, "an invalid update is never written");
    }

    #[test]
    fn the_folder_watcher_resets_only_when_its_source_or_the_master_switch_changes() {
        let current = CaptureBarSettings::default();
        let changed = |update: CaptureBarSettingsUpdate| {
            next_settings(&current, update, |_| Ok(())).unwrap().1
        };
        assert!(changed(CaptureBarSettingsUpdate {
            enabled: Some(true),
            ..Default::default()
        }));
        assert!(changed(CaptureBarSettingsUpdate {
            sources: Some(settings::SourcesUpdate {
                folder: Some(true),
                ..Default::default()
            }),
            ..Default::default()
        }));
        assert!(!changed(CaptureBarSettingsUpdate {
            close_after_seconds: Some(10),
            ..Default::default()
        }));
        let (next, _) = next_settings(
            &current,
            CaptureBarSettingsUpdate {
                close_after_seconds: Some(10),
                ..Default::default()
            },
            |_| Ok(()),
        )
        .unwrap();
        assert_eq!(next.close_after_seconds, 10);
    }

    #[test]
    fn auto_compress_discards_a_same_format_result_that_is_not_smaller() {
        let shrink = Policy::AutoShrink;
        assert_eq!(
            replace_decision(shrink, true, 1_000, 1_000, true),
            Replace::Discard
        );
        assert_eq!(
            replace_decision(shrink, true, 1_000, 1_200, true),
            Replace::Discard
        );
        assert_eq!(
            replace_decision(shrink, true, 1_000, 999, true),
            Replace::Write
        );
    }

    #[test]
    fn auto_compress_keeps_a_larger_converted_file_the_owner_chose() {
        // Owner, 2026-11-28: "Keep the converted file" even when it is bigger.
        assert_eq!(
            replace_decision(Policy::AutoShrink, false, 1_000, 5_000, true),
            Replace::Write
        );
    }

    #[test]
    fn a_saved_pipeline_keeps_a_larger_result_in_the_same_format() {
        // A PNG → PNG pipeline that grows the file is still what the owner asked for.
        assert_eq!(
            replace_decision(Policy::AutoKeep, true, 1_000, 5_000, true),
            Replace::Write
        );
        let pipeline = MediaAction::Pipeline(Uuid::nil());
        assert_eq!(auto_policy(&pipeline), Policy::AutoKeep);
        assert_eq!(auto_policy(&MediaAction::Convert("webp")), Policy::AutoKeep);
        assert_eq!(
            auto_policy(&MediaAction::Optimize(media::Preset::Balanced)),
            Policy::AutoShrink
        );
    }

    #[test]
    fn auto_compress_never_overwrites_a_file_that_changed_meanwhile() {
        for policy in [Policy::AutoShrink, Policy::AutoKeep] {
            assert_eq!(
                replace_decision(policy, true, 1_000, 500, false),
                Replace::Changed
            );
            assert_eq!(
                replace_decision(policy, false, 1_000, 500, false),
                Replace::Changed
            );
        }
    }

    #[test]
    fn an_edit_that_keeps_the_size_still_counts_as_changed() {
        let dir = std::env::temp_dir().join(format!("officekit-capture-same-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let (original, current) = (dir.join("backup.png"), dir.join("Shot.png"));
        std::fs::write(&original, b"AAAA").unwrap();
        std::fs::write(&current, b"AAAA").unwrap();
        assert!(same_contents(&current, &original));
        std::fs::write(&current, b"AABA").unwrap();
        assert!(
            !same_contents(&current, &original),
            "same length, different bytes"
        );
        assert!(!same_contents(&dir.join("gone.png"), &original));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_never_overwrites_a_new_file_under_the_original_name() {
        let (original, converted) = (Path::new("/s/Shot.png"), Path::new("/s/Shot.webp"));
        assert!(restore_blocked(original, converted, |_| true));
        assert!(!restore_blocked(original, converted, |_| false));
        assert!(
            !restore_blocked(original, original, |_| true),
            "same file is restored"
        );
        assert_eq!(
            CaptureError::NameTaken.message(),
            "Another file now has the original's name"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn only_an_output_that_fully_decodes_may_replace_a_file() {
        use base64::Engine;
        let png = base64::engine::general_purpose::STANDARD
            .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
            .unwrap();
        assert!(output_decodes(&png), "a whole PNG decodes");
        assert!(
            !output_decodes(&png[..png.len() - 20]),
            "a truncated PNG with a valid header does not"
        );
        assert!(
            !output_decodes(b"\x89PNG\r\n\x1a\ngarbage"),
            "a signature alone is not enough"
        );
        assert!(!output_decodes(b""));
    }

    fn one_pixel_png() -> Vec<u8> {
        use base64::Engine;
        base64::engine::general_purpose::STANDARD
            .decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==")
            .unwrap()
    }

    /// A folder with the original's backup, plus a card for `current` / `original` in it.
    fn commit_fixture(current: &str, original: &str) -> (PathBuf, PathBuf, CardInfo) {
        let dir = std::env::temp_dir().join(format!("officekit-commit-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let backup = dir.join("backup.png");
        std::fs::write(&backup, b"ORIGINAL").unwrap();
        let mut card = info(
            dir.join(current).to_str().unwrap(),
            dir.join(original).to_str().unwrap(),
        );
        card.backup = Some(backup.clone());
        (dir, backup, card)
    }

    fn hidden_files(dir: &Path) -> Vec<String> {
        std::fs::read_dir(dir)
            .unwrap()
            .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
            .filter(|name| name.starts_with('.'))
            .collect()
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn an_automatic_commit_never_overwrites_an_edit_saved_before_it() {
        let (dir, backup, card) = commit_fixture("Shot.png", "Shot.png");
        std::fs::write(&card.current, b"EDITED!!").unwrap(); // same size as the original
        let result = commit(
            &card,
            &backup,
            &one_pixel_png(),
            "png",
            true,
            Policy::AutoShrink,
        );
        assert_eq!(result, Err(CaptureError::Changed));
        assert_eq!(std::fs::read(&card.current).unwrap(), b"EDITED!!");
        assert!(hidden_files(&dir).is_empty(), "{:?}", hidden_files(&dir));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn an_automatic_commit_replaces_an_unchanged_file_and_leaves_nothing_behind() {
        let (dir, backup, card) = commit_fixture("Shot.png", "Shot.png");
        std::fs::write(&card.current, b"ORIGINAL").unwrap();
        let png = one_pixel_png();
        let target = commit(&card, &backup, &png, "png", true, Policy::AutoShrink).unwrap();
        assert_eq!(target, card.current);
        assert_eq!(std::fs::read(&target).unwrap(), png);
        assert!(hidden_files(&dir).is_empty(), "{:?}", hidden_files(&dir));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn an_automatic_convert_keeps_an_edit_and_writes_no_new_file() {
        let (dir, backup, card) = commit_fixture("Shot.png", "Shot.png");
        std::fs::write(&card.current, b"EDITED").unwrap();
        let webp_bytes = one_pixel_png(); // any decodable image; the name is what matters
        let result = commit(&card, &backup, &webp_bytes, "webp", false, Policy::AutoKeep);
        assert_eq!(result, Err(CaptureError::Changed));
        assert_eq!(std::fs::read(&card.current).unwrap(), b"EDITED");
        assert!(!dir.join("Shot.webp").exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_result_back_in_the_original_format_never_overwrites_an_unrelated_file_there() {
        // Shot.png was converted to Shot.webp; the user then saved an unrelated Shot.png.
        let (dir, backup, card) = commit_fixture("Shot.webp", "Shot.png");
        std::fs::write(&card.current, b"WEBP").unwrap();
        std::fs::write(&card.original_path, b"UNRELATED").unwrap();
        let png = one_pixel_png();
        let target = commit(&card, &backup, &png, "png", true, Policy::Menu).unwrap();
        assert_ne!(target, card.original_path);
        assert_eq!(target.extension().unwrap(), "png");
        assert_eq!(std::fs::read(&card.original_path).unwrap(), b"UNRELATED");
        assert_eq!(std::fs::read(&target).unwrap(), png);
        assert!(
            !card.current.exists(),
            "the card's superseded WebP is retired"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_released_claim_whose_name_was_taken_stays_visible() {
        let dir = std::env::temp_dir().join(format!("officekit-claim-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let (current, claim) = (
            dir.join("Shot.png"),
            dir.join(".Shot.png.x.officekit-claim"),
        );
        std::fs::write(&claim, b"MINE").unwrap();
        std::fs::write(&current, b"THEIRS").unwrap();
        release_claim(&claim, &current);
        assert_eq!(std::fs::read(&current).unwrap(), b"THEIRS");
        assert!(!claim.exists());
        let kept: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|entry| std::fs::read(entry.ok()?.path()).ok())
            .collect();
        assert!(kept.contains(&b"MINE".to_vec()));
        assert!(hidden_files(&dir).is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_cut_off_container_is_refused_before_any_decode() {
        let mut png = b"\x89PNG\r\n\x1a\n...IDAT...".to_vec();
        assert!(!container_complete(&png));
        png.extend_from_slice(b"\0\0\0\0IEND\xAE\x42\x60\x82");
        assert!(container_complete(&png));
        assert!(container_complete(&[
            0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 0xFF, 0xD9
        ]));
        assert!(!container_complete(&[0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4]));
        let mut webp = b"RIFF\0\0\0\0WEBPVP8 data".to_vec();
        let declared = (webp.len() - 8) as u32;
        webp[4..8].copy_from_slice(&declared.to_le_bytes());
        assert!(container_complete(&webp));
        assert!(!container_complete(&webp[..webp.len() - 2]));
        assert!(container_complete(b"%PDF-1.7 ... %%EOF\n"));
        assert!(!container_complete(b"%PDF-1.7 ... cut"));
    }

    #[test]
    fn reading_for_the_editor_refuses_a_file_over_the_limit() {
        let dir = std::env::temp_dir().join(format!("officekit-capture-read-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("Shot.png");
        std::fs::write(&file, b"12345").unwrap();
        assert_eq!(read_bounded(&file, 5).as_deref(), Some(&b"12345"[..]));
        assert_eq!(read_bounded(&file, 4), None);
        assert_eq!(read_bounded(&dir.join("missing.png"), 5), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn menu_actions_always_write() {
        assert_eq!(
            replace_decision(Policy::Menu, true, 1_000, 5_000, false),
            Replace::Write
        );
    }

    #[test]
    fn a_convert_uses_the_original_name_with_the_new_extension() {
        let original = Path::new("/Desktop/Shot.png");
        assert_eq!(
            convert_target(original, original, "webp", |_| false),
            PathBuf::from("/Desktop/Shot.webp")
        );
    }

    #[test]
    fn a_second_convert_to_the_same_format_reuses_the_cards_file() {
        let original = Path::new("/Desktop/Shot.png");
        let current = Path::new("/Desktop/Shot.webp");
        assert_eq!(
            convert_target(original, current, "webp", |_| true),
            PathBuf::from("/Desktop/Shot.webp")
        );
    }

    #[test]
    fn a_convert_never_overwrites_someone_elses_file() {
        let original = Path::new("/Desktop/Shot.png");
        let target = convert_target(original, original, "jpeg", |path| {
            path == Path::new("/Desktop/Shot.jpeg")
        });
        assert_ne!(target, PathBuf::from("/Desktop/Shot.jpeg"));
        assert_eq!(target.parent(), Some(Path::new("/Desktop")));
        assert_eq!(
            target.extension().and_then(|ext| ext.to_str()),
            Some("jpeg")
        );
    }

    #[test]
    fn downscale_scales_the_original_not_the_last_result() {
        let card = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        let first = job_operations(&MediaAction::Downscale(50), &card).unwrap();
        let mut after = card.clone();
        after.dims = Some((1440, 900));
        let second = job_operations(&MediaAction::Downscale(50), &after).unwrap();
        assert_eq!(
            first, second,
            "two 50 % downscales both give half the original"
        );
        assert_eq!(first[0]["options"]["maxWidth"], 1440);
        assert_eq!(first[0]["options"]["maxHeight"], 900);
    }

    #[test]
    fn only_a_ready_clipboard_card_writes_back() {
        assert!(writes_back_to_clipboard(
            Source::Clipboard,
            CardState::Ready
        ));
        for state in [
            CardState::Compressing,
            CardState::Failed,
            CardState::AlreadyOptimal,
        ] {
            assert!(!writes_back_to_clipboard(Source::Clipboard, state));
        }
        assert!(!writes_back_to_clipboard(Source::Folder, CardState::Ready));
        assert!(!writes_back_to_clipboard(
            Source::Shortcut,
            CardState::Ready
        ));
    }

    #[test]
    fn the_first_clipboard_poll_only_records_the_baseline() {
        assert_eq!(clipboard_tick(None, 7), (Some(7), false));
        assert_eq!(clipboard_tick(Some(7), 7), (Some(7), false));
        assert_eq!(clipboard_tick(Some(7), 8), (Some(8), true));
    }

    #[test]
    fn two_clipboard_captures_in_one_second_get_different_names() {
        let first = clipboard_file_name(100, Uuid::new_v4());
        let second = clipboard_file_name(100, Uuid::new_v4());
        assert_ne!(first, second);
        assert!(first.starts_with("Clipboard 100 ") && first.ends_with(".png"));
        assert!(filters::is_candidate_name(Path::new(&first)));
    }

    #[test]
    fn edit_opens_the_current_file_or_falls_back_to_the_original() {
        let png = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        assert_eq!(
            editor_source(&png),
            Some((PathBuf::from("/Desktop/Shot.png"), "image/png"))
        );
        let webp = info("/Desktop/Shot.webp", "/Desktop/Shot.png");
        assert_eq!(
            editor_source(&webp),
            Some((PathBuf::from("/Desktop/Shot.webp"), "image/webp"))
        );
        let jpg = info("/Desktop/Shot.JPG", "/Desktop/Shot.png");
        assert_eq!(
            editor_source(&jpg).map(|(_, mime)| mime),
            Some("image/jpeg")
        );
        let avif = info("/Desktop/Shot.avif", "/Desktop/Shot.png");
        assert_eq!(
            editor_source(&avif),
            Some((PathBuf::from("/data/capture-originals/id.png"), "image/png"))
        );
        let mut nothing = info("/Desktop/Shot.pdf", "/Desktop/Shot.heic");
        nothing.backup = None;
        assert_eq!(editor_source(&nothing), None);
    }

    #[test]
    fn card_view_describes_each_state_for_the_panel() {
        let settings = CaptureBarSettings::default();
        let pipelines = vec![("p1".to_string(), "Web".to_string())];
        let ready = card_view(
            &card(CardState::Ready, Some(4_000)),
            &info("/Desktop/Shot.png", "/Desktop/Shot.png"),
            1,
            &settings,
            &pipelines,
            2_000,
        );
        assert_eq!(ready["state"], "ready");
        assert_eq!(ready["message"], Value::Null);
        assert_eq!(ready["name"], "Shot.png");
        assert_eq!(ready["format"], "PNG");
        assert_eq!(ready["currentFormat"], "png");
        assert_eq!(ready["losslessAvailable"], true);
        assert_eq!(ready["dims"], "400 × 200");
        assert_eq!(ready["index"], 1);
        assert_eq!(ready["timerMs"], 3_000);
        assert_eq!(
            ready["closeAfterMs"],
            settings.close_after_ms().unwrap_or(0)
        );
        assert_eq!(
            ready["corner"],
            serde_json::to_value(settings.corner).unwrap()
        );
        assert_eq!(ready["pipelines"], json!([{ "id": "p1", "name": "Web" }]));
        assert_eq!(
            ready["detailSize"],
            format!(
                "{} → {}",
                filters::human_size(10_000),
                filters::human_size(4_000)
            )
        );
        assert_eq!(
            ready["savingLabel"],
            json!(filters::saving_label(10_000, 4_000))
        );
        assert_eq!(ready["originalPath"], "/data/capture-originals/id.png");

        let compressing = card_view(
            &card(CardState::Compressing, None),
            &info("/Desktop/Shot.png", "/Desktop/Shot.png"),
            0,
            &settings,
            &[],
            0,
        );
        assert_eq!(compressing["state"], "compressing");
        assert_eq!(compressing["detailSize"], filters::human_size(4_000));
        assert_eq!(compressing["savingLabel"], Value::Null);

        let optimal = card_view(
            &card(CardState::AlreadyOptimal, None),
            &info("/Desktop/Shot.png", "/Desktop/Shot.png"),
            0,
            &settings,
            &[],
            0,
        );
        assert_eq!(optimal["state"], "optimal");
        assert_eq!(optimal["message"], "Already optimal");

        for error in [
            CaptureError::TooLarge,
            CaptureError::CompressFailed,
            CaptureError::Changed,
            CaptureError::OriginalMissing,
            CaptureError::Io,
        ] {
            let mut failed_info = info("/Desktop/Shot.png", "/Desktop/Shot.png");
            failed_info.error = Some(error);
            let failed = card_view(
                &card(CardState::Failed, None),
                &failed_info,
                0,
                &settings,
                &[],
                0,
            );
            assert_eq!(failed["state"], "failed");
            assert_eq!(failed["message"], error.message());
        }
        let unknown = card_view(
            &card(CardState::Failed, None),
            &info("/Desktop/Shot.png", "/Desktop/Shot.png"),
            0,
            &settings,
            &[],
            0,
        );
        assert_eq!(unknown["message"], CaptureError::CompressFailed.message());
    }

    #[test]
    fn sips_dimensions_parse_and_reject_garbage() {
        let output = "/tmp/a.png\n  pixelWidth: 2880\n  pixelHeight: 1800\n";
        assert_eq!(parse_sips_dims(output), Some((2880, 1800)));
        assert_eq!(parse_sips_dims("pixelWidth: x\npixelHeight: 3"), None);
        assert_eq!(parse_sips_dims(""), None);
    }

    #[test]
    fn png_dimensions_come_from_the_ihdr_header() {
        let mut header = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        header.extend_from_slice(&2880u32.to_be_bytes());
        header.extend_from_slice(&1800u32.to_be_bytes());
        assert_eq!(png_dims(&header), Some((2880, 1800)));
        assert_eq!(png_dims(&header[..20]), None);
        let mut not_ihdr = header.clone();
        not_ihdr[12..16].copy_from_slice(b"tEXt");
        assert_eq!(png_dims(&not_ihdr), None);
        let mut zero = header.clone();
        zero[16..20].copy_from_slice(&0u32.to_be_bytes());
        assert_eq!(png_dims(&zero), None);
        assert_eq!(png_dims(&[0xFF, 0xD8, 0xFF, 0xE0]), None);
    }

    #[test]
    fn image_signatures_are_recognised_and_text_is_not() {
        assert!(looks_like_image(b"\x89PNG\r\n\x1a\nrest"));
        assert!(looks_like_image(&[0xFF, 0xD8, 0xFF, 0xE0]));
        assert!(looks_like_image(b"RIFF\0\0\0\0WEBPVP8 "));
        assert!(looks_like_image(b"\0\0\0\x1cftypavif"));
        assert!(looks_like_image(b"%PDF-1.7"));
        assert!(!looks_like_image(b"<html>"));
        assert!(!looks_like_image(b""));
    }

    #[test]
    fn jpeg_and_tiff_spellings_are_one_format() {
        assert_eq!(normalize_ext("JPG"), "jpeg");
        assert_eq!(normalize_ext("jpeg"), "jpeg");
        assert_eq!(normalize_ext("tif"), "tiff");
        assert_eq!(normalize_ext("png"), "png");
    }
}
