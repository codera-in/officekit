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
use super::settings::{self, CaptureBarSettings, CaptureBarSettingsUpdate, PrivacySettings};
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
    /// Identity of `current` when the card adopted or last wrote it. A file is replaced or
    /// removed only while it is still this file (see `owns`).
    current_id: Option<FileId>,
    /// The path the capture first had; Restore puts the original back here.
    original_path: PathBuf,
    backup: Option<PathBuf>,
    /// Size of `current`, for display.
    dims: Option<(u32, u32)>,
    /// Size of the original. Every transform runs on the original, so Downscale scales this.
    original_dims: Option<(u32, u32)>,
    error: Option<CaptureError>,
    /// The Privacy row reads Mask PII: every transform masks first (MP-3). It changes only
    /// with the file, so a failed job leaves it as it was (MP-8).
    privacy: bool,
    /// The last transform chosen for the card (auto-compress, then each format, compression or
    /// menu choice). The Privacy row re-runs it from the original with or without the mask.
    recipe: Option<MediaAction>,
    /// "7 items masked" and "1 face, 1 code", from the committed job's counts (P-001: only
    /// on evidence).
    mask_summary: Option<MaskSummary>,
    /// The Privacy choice a running job is applying, so the row and the working text show it.
    pending_privacy: Option<bool>,
    /// Copy text's word on the card ("Reading text…", "Copied 3 lines of text"). It is the
    /// card's message only while the state has none of its own, and clears on the next action.
    text_note: Option<String>,
    /// A Copy text request is running; a second one on this card is ignored until it ends.
    reading_text: bool,
}

/// What one card job asks for.
#[derive(Debug, Clone, PartialEq, Eq)]
enum CardRequest {
    /// A format, compression or right-click transform.
    Transform(MediaAction),
    /// The Privacy row: Mask PII (`true`) or Off.
    Privacy(bool),
    /// Auto-compress on a new capture (`None` when auto-compress is off).
    Auto(Option<MediaAction>),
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
        // One no-follow observation gives the size, type and identity the card adopts.
        let Ok(metadata) = std::fs::symlink_metadata(&path) else {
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
                    current_id: FileId::from_metadata(&metadata),
                    original_path: path.clone(),
                    backup: None,
                    dims: None,
                    original_dims: None,
                    error: None,
                    privacy: false,
                    recipe: None,
                    mask_summary: None,
                    pending_privacy: None,
                    text_note: None,
                    reading_text: false,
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
        if !owns(&info, Policy::AutoKeep) {
            return self.finish(id, Err(CaptureError::Changed));
        }
        let backup = match originals::backup(&self.originals_dir(), id, &info.original_path) {
            Ok(path) => path,
            Err(error) => return self.finish(id, Err(error)),
        };
        // The copy is the adopted file only if that file was there, unchanged, throughout.
        if !owns(&info, Policy::AutoKeep) || !backup_matches(&backup, &info) {
            let _ = std::fs::remove_file(&backup);
            return self.finish(id, Err(CaptureError::Changed));
        }
        let privacy = self.settings().privacy;
        let info = {
            let mut inner = lock(&self.inner);
            let Some(entry) = inner.info.get_mut(&id) else {
                return;
            };
            entry.backup = Some(backup);
            // "Mask every new screenshot": the card says "Masking personal details…".
            entry.pending_privacy = privacy.mask_new.then_some(true);
            entry.clone()
        };
        if privacy.mask_new {
            self.render(id);
        }
        let (next, result) = card_job(&self.sidecar, &privacy, &info, &CardRequest::Auto(action));
        self.store(id, next);
        self.finish(id, result);
    }

    /// Runs one card request on its own job thread and reports the result.
    fn run_card(self: &Arc<Self>, id: Uuid, request: CardRequest) {
        let Some(info) = lock(&self.inner).info.get(&id).cloned() else {
            return;
        };
        let privacy = self.settings().privacy;
        let (next, result) = card_job(&self.sidecar, &privacy, &info, &request);
        self.store(id, next);
        self.finish(id, result);
    }

    /// Puts a finished job's card info in place, unless the card closed meanwhile.
    fn store(&self, id: Uuid, next: CardInfo) {
        store_card_info(&mut lock(&self.inner).info, id, next);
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
        let cleared = clear_card_note(&mut lock(&self.inner).info, id, action);
        if cleared {
            self.render(id);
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
                    let Some(info) = lock(&runtime.inner).info.get(&id).cloned() else {
                        return;
                    };
                    let (next, result) = restore_card(&info);
                    runtime.store(id, next);
                    runtime.finish(id, result);
                });
            }
            "edit" | "crop" => {
                // Reading and encoding up to 64 MiB must not hold up the ordered panel events.
                let (runtime, crop) = (self.clone(), action == "crop");
                std::thread::spawn(move || runtime.open_editor(id, crop));
            }
            "settings" => {
                crate::show_main_window(&self.app);
                let _ = self.app.emit("capture-bar-settings", ());
            }
            COPY_TEXT_ACTION => {
                // Not a card job: the card's state, file and sizes stay as they are.
                let start = start_copy_text(&mut lock(&self.inner).info, id);
                if start == TextStart::Ignored {
                    return;
                }
                self.render(id);
                let TextStart::Read(source) = start else {
                    return;
                };
                let runtime = self.clone();
                std::thread::spawn(move || {
                    // `expected` is the count just read, so the copy replaces whatever is on
                    // the clipboard now; the marker it adds makes the clipboard watcher skip it.
                    // One retry covers another app copying in between.
                    let note = copy_text(&runtime.sidecar, source.as_deref(), |text| {
                        (0..2).any(|_| clipboard_set_text(text, clipboard_change_count()).is_some())
                    });
                    if let Some(entry) = lock(&runtime.inner).info.get_mut(&id) {
                        end_text_read(entry, note);
                    }
                    runtime.render(id);
                });
            }
            // Handled entirely by the panel (pasteboard, Save panel, Finder, Quick Look).
            "copy" | "save" | "finder" | "quicklook" | "compare" => {}
            other => {
                let request = match media::parse_privacy(other) {
                    Some(on) => CardRequest::Privacy(on),
                    None => match media::parse_action(other) {
                        Some(action) => CardRequest::Transform(action),
                        None => return,
                    },
                };
                if !self.begin_work(id) {
                    return;
                }
                if let CardRequest::Privacy(on) = request {
                    if let Some(entry) = lock(&self.inner).info.get_mut(&id) {
                        entry.pending_privacy = Some(on);
                    }
                    self.render(id);
                }
                let runtime = self.clone();
                std::thread::spawn(move || runtime.run_card(id, request));
            }
        }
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
        crate::show_main_window(&self.app);
        let _ = self.app.emit("capture-bar-edit", payload);
    }

    fn prune(&self) {
        let days = self.settings().keep_originals_days;
        let now = SystemTime::now();
        originals::prune(&self.originals_dir(), now, days);
        originals::prune(&self.clipboard_dir(), now, days);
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
    // Copy text's note never hides why a card failed or was already optimal.
    let message = message
        .map(str::to_string)
        .or_else(|| info.text_note.clone());
    let close_after = settings.close_after_ms().unwrap_or(0);
    let privacy = info.pending_privacy.unwrap_or(info.privacy);
    json!({
        "privacy": if privacy { "mask" } else { "off" },
        "maskSummary": info.mask_summary,
        "masking": info.pending_privacy == Some(true),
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

// --- Copy text -----------------------------------------------------------------------

const READING_TEXT: &str = "Reading text…";
const NO_TEXT: &str = "No text found";
const TEXT_UNAVAILABLE: &str = "Text reading isn't available";
const TEXT_FAILED: &str = "Couldn't read the text";
/// The text was read but the clipboard refused it: say so, not that the reading failed.
const TEXT_NOT_COPIED: &str = "Couldn't copy the text";
/// A mask is still being applied: the current file still shows what it will hide.
const TEXT_WAIT_FOR_MASK: &str = "Wait for masking to finish";

/// The action File › Copy text and ⌘T send (`captureBarFileMenu` in macos-capture-bar-logic.swift).
const COPY_TEXT_ACTION: &str = "copy-text";

/// How a Copy text press starts on a card.
#[derive(Debug, Clone, PartialEq, Eq)]
enum TextStart {
    /// No such card, or a read is already running: nothing changes.
    Ignored,
    /// The card only says why it cannot read yet (a mask is being applied).
    Noted,
    /// A read starts on this file (None: no file the reader can take).
    Read(Option<PathBuf>),
}

/// Copy text pressed on card `id`: what to do, with the card's note already set.
fn start_copy_text(info: &mut HashMap<Uuid, CardInfo>, id: Uuid) -> TextStart {
    let Some(entry) = info.get_mut(&id) else {
        return TextStart::Ignored;
    };
    if masking_in_progress(entry) {
        entry.text_note = Some(TEXT_WAIT_FOR_MASK.to_string());
        return TextStart::Noted;
    }
    if !begin_text_read(entry) {
        return TextStart::Ignored;
    }
    TextStart::Read(text_source(entry))
}

/// A finished job's info for card `id`, keeping Copy text's fields (see `store_job_info`).
fn store_card_info(info: &mut HashMap<Uuid, CardInfo>, id: Uuid, next: CardInfo) {
    if let Some(entry) = info.get_mut(&id) {
        store_job_info(entry, next);
    }
}

/// Any action but a passive one clears card `id`'s Copy text note; true when it changed.
fn clear_card_note(info: &mut HashMap<Uuid, CardInfo>, id: Uuid, action: &str) -> bool {
    info.get_mut(&id)
        .is_some_and(|entry| clear_text_note(entry, action))
}

/// Starts a Copy text on the card. False while one is already running: the caller does nothing.
fn begin_text_read(info: &mut CardInfo) -> bool {
    if info.reading_text {
        return false;
    }
    info.reading_text = true;
    info.text_note = Some(READING_TEXT.to_string());
    true
}

/// Ends a Copy text with what the card says about it.
fn end_text_read(info: &mut CardInfo, note: String) {
    info.reading_text = false;
    info.text_note = Some(note);
}

/// The next action clears Copy text's note. Hover, the menu opening or closing, and Copy text
/// itself are not actions on the image, and a running read keeps its "Reading text…".
/// True when the note changed (the card is drawn again).
fn clear_text_note(info: &mut CardInfo, action: &str) -> bool {
    let passive = matches!(
        action,
        "hover-enter" | "hover-leave" | "menu-open" | "menu-close" | COPY_TEXT_ACTION
    );
    if passive || info.reading_text || info.text_note.is_none() {
        return false;
    }
    info.text_note = None;
    true
}

/// Puts a finished job's card info in place but keeps Copy text's own fields: the job's info
/// was cloned when it started, and a read may have begun or ended since.
fn store_job_info(entry: &mut CardInfo, mut next: CardInfo) {
    next.text_note = entry.text_note.take();
    next.reading_text = entry.reading_text;
    *entry = next;
}

/// The image Copy text reads: the card's current file (masked when Privacy is on). After a
/// convert to a format the text reader does not take (AVIF, HEIC, PDF), an unmasked card reads
/// its original instead; a masked card never does, since its original holds what the mask hides.
fn text_source(info: &CardInfo) -> Option<PathBuf> {
    // Until the mask is applied, the current file is still the unmasked capture.
    if masking_in_progress(info) {
        return None;
    }
    let fallbacks = if info.privacy {
        [None, None]
    } else {
        [info.backup.as_ref(), Some(&info.original_path)]
    };
    std::iter::once(Some(&info.current))
        .chain(fallbacks)
        .flatten()
        .find(|path| media::text_upload_type(path).is_some())
        .cloned()
}

/// A mask is being applied to this card right now.
fn masking_in_progress(info: &CardInfo) -> bool {
    info.pending_privacy == Some(true)
}

/// "Copied 1 line of text", "Copied 3 lines of text".
fn copied_note(lines: usize) -> String {
    format!(
        "Copied {lines} {} of text",
        if lines == 1 { "line" } else { "lines" }
    )
}

/// Reads the text in `source` and puts it on the clipboard with `set_clipboard`; returns what
/// the card says. The text itself is never logged or kept.
fn copy_text(
    sidecar: &Sidecar,
    source: Option<&Path>,
    set_clipboard: impl FnOnce(&str) -> bool,
) -> String {
    let Some(source) = source else {
        return TEXT_FAILED.to_string();
    };
    match sidecar.read_text(source) {
        Ok(read) if read.text.trim().is_empty() => NO_TEXT.to_string(),
        Ok(read) => {
            if !set_clipboard(&read.text) {
                return TEXT_NOT_COPIED.to_string();
            }
            // A reader that sent text without line boxes still gets an honest count.
            let lines = if read.lines > 0 {
                read.lines
            } else {
                read.text
                    .lines()
                    .filter(|line| !line.trim().is_empty())
                    .count()
            };
            copied_note(lines)
        }
        Err(media::TextError::Unavailable) => TEXT_UNAVAILABLE.to_string(),
        Err(media::TextError::Failed) => TEXT_FAILED.to_string(),
    }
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

/// The media operations for a card's action; sizes come from the original (CR-2).
fn job_operations(action: &MediaAction, info: &CardInfo) -> Option<Vec<Value>> {
    // Transforms run on the original, so its format decides what Lossless can do.
    let format = normalize_ext(&extension_of(&info.original_path));
    media::operations_for(action, info.original_dims, &format)
}

/// Runs one card request from the original backup and returns the card's next info with the
/// result `finish` reports. The Privacy flag, recipe and summary change only with the file, so
/// a failed job leaves them as they were: a failed Mask PII leaves the row at Off (MP-8).
///
/// While the flag is on, every job starts with `image-pii-mask` (MP-3): each transform runs
/// from the unmasked original, so the mask has to be part of every one of them.
fn card_job(
    sidecar: &Sidecar,
    privacy: &PrivacySettings,
    info: &CardInfo,
    request: &CardRequest,
) -> (CardInfo, Result<Option<u64>, CaptureError>) {
    let mut next = info.clone();
    next.pending_privacy = None;
    let (recipe, mask_on, policy) = match request {
        CardRequest::Transform(action) => (Some(action.clone()), info.privacy, Policy::Menu),
        CardRequest::Privacy(on) => (info.recipe.clone(), *on, Policy::Menu),
        CardRequest::Auto(action) => (
            action.clone(),
            privacy.mask_new,
            action.as_ref().map_or(Policy::AutoKeep, auto_policy),
        ),
    };
    if !mask_on && recipe.is_none() {
        return match request {
            // Off with nothing to re-run is the untouched original.
            CardRequest::Privacy(false) => restore_card(info),
            // Auto-compress is off: the screenshot stays as it is.
            _ => (next, Ok(None)),
        };
    }
    let Some(source) = info.backup.clone() else {
        return (next, Err(CaptureError::OriginalMissing));
    };
    let input_len = match std::fs::metadata(&source) {
        Ok(metadata) => metadata.len(),
        Err(_) => return (next, Err(CaptureError::OriginalMissing)),
    };
    let mask = mask_on.then(|| media::mask_operation(privacy));
    let job = match run_job(sidecar, &source, info, recipe.as_ref(), mask) {
        Ok(job) => job,
        Err(error) => return (next, Err(mask_error(mask_on, error))),
    };
    let counts = job.counts;
    let nothing_found = counts.is_some_and(|counts| !counts.found());
    // Nothing to mask: Mask PII (or a new card with only the mask to run) keeps the file it has.
    let keep = mask_on
        && nothing_found
        && (matches!(request, CardRequest::Privacy(true)) || recipe.is_none());
    // A masked result must always be written; an automatic one still never overwrites a file
    // that changed meanwhile (§5).
    let policy = if mask_on && !nothing_found && policy == Policy::AutoShrink {
        Policy::AutoKeep
    } else {
        policy
    };
    let written = if keep {
        Ok(None)
    } else {
        write_result(&source, input_len, info, &job, policy)
    };
    let written = match written {
        Ok(written) => written,
        Err(error) => return (next, Err(mask_error(mask_on, error))),
    };
    next.privacy = mask_on;
    next.recipe = recipe;
    next.mask_summary = if mask_on {
        counts.map(|counts| mask_summary(&counts))
    } else {
        None
    };
    let result = match written {
        Some(file) => {
            next.current = file.target;
            next.current_len = file.len;
            next.current_id = file.id;
            next.dims = file.dims;
            Ok(Some(file.len))
        }
        None if keep => Ok(Some(info.current_len)),
        None => Ok(None),
    };
    (next, result)
}

/// A job that included the mask failed: the card says "Couldn't mask — original kept".
fn mask_error(mask_on: bool, error: CaptureError) -> CaptureError {
    if mask_on && error == CaptureError::CompressFailed {
        CaptureError::MaskFailed
    } else {
        error
    }
}

/// Puts the backup back under the original name. The card returns to the plain original:
/// Privacy Off, no recipe, no summary.
fn restore_card(info: &CardInfo) -> (CardInfo, Result<Option<u64>, CaptureError>) {
    let mut next = info.clone();
    next.pending_privacy = None;
    let restored = info
        .backup
        .clone()
        .ok_or(CaptureError::OriginalMissing)
        .and_then(|backup| restore_files(info, &backup))
        .and_then(|published| {
            std::fs::metadata(&info.original_path)
                .map(|metadata| (published, metadata.len()))
                .map_err(|_| CaptureError::OriginalMissing)
        });
    match restored {
        Ok((published, len)) => {
            next.current = info.original_path.clone();
            next.current_len = len;
            next.current_id = published;
            next.dims = image_dims(&info.original_path);
            next.privacy = false;
            next.recipe = None;
            next.mask_summary = None;
            (next, Ok(Some(len)))
        }
        Err(error) => (next, Err(error)),
    }
}

/// One job's output, before anything is written.
struct JobResult {
    bytes: Vec<u8>,
    extension: String,
    /// What the mask covered; `None` without the mask or when the counts were not reported.
    counts: Option<media::MaskCounts>,
}

/// Runs the recipe on `source`, with the mask first when it is on.
fn run_job(
    sidecar: &Sidecar,
    source: &Path,
    info: &CardInfo,
    recipe: Option<&MediaAction>,
    mask: Option<Value>,
) -> Result<JobResult, CaptureError> {
    let masked = mask.is_some();
    let counts_of = |output: &media::JobOutput| {
        masked
            .then(|| media::MaskCounts::from_attributes(&output.attributes))
            .flatten()
    };
    let extension_from = |output: &media::JobOutput| {
        Path::new(&output.output_name)
            .extension()
            .and_then(|ext| ext.to_str())
            .map(str::to_ascii_lowercase)
            .unwrap_or_else(|| extension_of(source))
    };
    if recipe == Some(&MediaAction::Convert("heic")) {
        // HEIC is converted natively with `sips`; a masked HEIC masks first, to a temporary file.
        let Some(mask) = mask else {
            return Ok(JobResult {
                bytes: convert_heic(source)?,
                extension: "heic".into(),
                counts: None,
            });
        };
        let output = sidecar.run(source, vec![mask])?;
        let temporary = std::env::temp_dir().join(format!(
            "officekit-capture-mask-{}.{}",
            Uuid::new_v4(),
            extension_from(&output)
        ));
        std::fs::write(&temporary, &output.bytes).map_err(|_| CaptureError::Io)?;
        let bytes = convert_heic(&temporary);
        let _ = std::fs::remove_file(&temporary);
        return Ok(JobResult {
            bytes: bytes?,
            extension: "heic".into(),
            counts: counts_of(&output),
        });
    }
    let recipe_ops = match recipe {
        None => Vec::new(),
        Some(MediaAction::Pipeline(pipeline)) => sidecar.pipeline(*pipeline)?,
        Some(other) => job_operations(other, info).ok_or(CaptureError::CompressFailed)?,
    };
    let operations = media::with_mask(mask, recipe_ops).ok_or(CaptureError::CompressFailed)?;
    if operations.is_empty() {
        return Err(CaptureError::CompressFailed);
    }
    let output = sidecar.run(source, operations)?;
    Ok(JobResult {
        extension: extension_from(&output),
        counts: counts_of(&output),
        bytes: output.bytes,
    })
}

/// The file a job wrote and what the card records about it.
struct Written {
    target: PathBuf,
    len: u64,
    id: Option<FileId>,
    dims: Option<(u32, u32)>,
}

/// Replaces the card's file with a job's output, or `None` when auto-compress made nothing
/// smaller.
fn write_result(
    source: &Path,
    input_len: u64,
    info: &CardInfo,
    job: &JobResult,
    policy: Policy,
) -> Result<Option<Written>, CaptureError> {
    let same_format =
        normalize_ext(&job.extension) == normalize_ext(&extension_of(&info.original_path));
    let unchanged = policy == Policy::Menu || same_contents(&info.current, source);
    match replace_decision(
        policy,
        same_format,
        input_len,
        job.bytes.len() as u64,
        unchanged,
    ) {
        Replace::Discard => return Ok(None),
        Replace::Changed => return Err(CaptureError::Changed),
        Replace::Write => {}
    }
    let (target, id) = commit(info, &job.bytes, &job.extension, same_format, policy)?;
    let dims = image_dims(&target);
    Ok(Some(Written {
        target,
        len: job.bytes.len() as u64,
        id,
        dims,
    }))
}

/// The card's words about a mask, all on its meta line: `head` ("7 items masked", "No
/// personal details found"), in green when something was `found`, then `detail` ("1 face,
/// 1 code", "No face or code check"). The dimensions line stays dimensions only: it is
/// 176 pt wide and cut off the longer details (review round 1, UX-3).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
struct MaskSummary {
    head: String,
    detail: Option<String>,
    found: bool,
}

/// The mask summary from the committed job's counts.
fn mask_summary(counts: &media::MaskCounts) -> MaskSummary {
    let plural = |n: u64, one: &str, many: &str| format!("{n} {}", if n == 1 { one } else { many });
    let mut extras = Vec::new();
    if counts.faces > 0 {
        extras.push(plural(counts.faces, "face", "faces"));
    }
    // Barcodes as well as QR codes (Settings: "Also mask QR codes and barcodes").
    if counts.codes > 0 {
        extras.push(plural(counts.codes, "code", "codes"));
    }
    let mut details = Vec::new();
    let head = if !counts.found() {
        // With the fallback only text was checked, and the shorter head leaves room for the
        // note on the meta line.
        if counts.degraded {
            "No details found"
        } else {
            "No personal details found"
        }
        .to_string()
    } else if counts.text > 0 {
        if !extras.is_empty() {
            details.push(extras.join(", "));
        }
        format!("{} masked", plural(counts.text, "item", "items"))
    } else {
        format!("{} masked", extras.join(", "))
    };
    if counts.degraded {
        details.push("No face or code check".to_string());
    }
    MaskSummary {
        head,
        detail: (!details.is_empty()).then(|| details.join(" · ")),
        found: counts.found(),
    }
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
/// the editor cannot open (AVIF, HEIC, PDF), the backed-up original is used instead, except on
/// a masked card, whose original holds the details it hides (MP-3).
fn editor_source(info: &CardInfo) -> Option<(PathBuf, &'static str)> {
    let fallbacks = if info.privacy {
        [None, None]
    } else {
        [info.backup.as_ref(), Some(&info.original_path)]
    };
    let mime_of = |path: &Path| {
        let extension = normalize_ext(&extension_of(path));
        EDITOR_FORMATS
            .iter()
            .find(|(format, _)| *format == extension)
            .map(|(_, mime)| *mime)
    };
    std::iter::once(Some(&info.current))
        .chain(fallbacks)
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

/// Which file a card wrote: device and inode say it is the same file, size and modification
/// time say nobody has written to it since. Read without following symlinks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct FileId {
    dev: u64,
    ino: u64,
    len: u64,
    modified: Option<SystemTime>,
}

impl FileId {
    fn of(path: &Path) -> Option<Self> {
        Self::from_metadata(&std::fs::symlink_metadata(path).ok()?)
    }

    #[cfg(unix)]
    fn from_metadata(metadata: &std::fs::Metadata) -> Option<Self> {
        use std::os::unix::fs::MetadataExt;
        metadata.is_file().then(|| FileId {
            dev: metadata.dev(),
            ino: metadata.ino(),
            len: metadata.len(),
            modified: metadata.modified().ok(),
        })
    }

    #[cfg(not(unix))]
    fn from_metadata(_metadata: &std::fs::Metadata) -> Option<Self> {
        None
    }

    fn same_file(&self, other: &FileId) -> bool {
        self.dev == other.dev && self.ino == other.ino
    }
}

/// Whether the card's file is still the one the card wrote. Automatic actions need it
/// untouched; a Menu action (the user asked for it) may write over the user's own edit of
/// that file, but never over a different file that took its name.
fn owns(info: &CardInfo, policy: Policy) -> bool {
    is_cards(info, policy, &info.current)
}

/// `owns` for a file that is (now) at `path`, such as one just moved to a private name.
fn is_cards(info: &CardInfo, policy: Policy, path: &Path) -> bool {
    let (Some(recorded), Some(now)) = (info.current_id, FileId::of(path)) else {
        return false;
    };
    match policy {
        Policy::Menu => recorded.same_file(&now),
        Policy::AutoShrink | Policy::AutoKeep => recorded == now,
    }
}

/// The backup has the adopted file's size (its identity was checked before and after the copy).
fn backup_matches(backup: &Path, info: &CardInfo) -> bool {
    let len = std::fs::metadata(backup)
        .map(|metadata| metadata.len())
        .ok();
    len.is_some() && len == info.current_id.map(|id| id.len)
}

/// An entry with this name exists, counting symlinks (dangling ones included): an
/// exclusive rename treats them as taken, so the name picker must too.
fn occupied(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_ok()
}

/// Writes a job's result and retires the card's previous file. Returns where it went and
/// the identity of the file that was published there.
///
/// * The card's own file under the wanted name is replaced by an atomic exchange, and the
///   file that came out must be the card's (`replace_if`); otherwise the exchange is undone.
/// * Any other name is created only if free at the moment of the move (`create_prepared`);
///   nothing is overwritten, and the next free name is picked instead.
/// * An automatic action needs the card's file unchanged, checked before staging and again
///   on every publication attempt; otherwise it fails as `Changed` and publishes nothing.
/// * The previous file is removed only after it is moved to a private name and found to be
///   the card's, unchanged (`retire_if`).
/// * Metadata and the marker are set on the staged file, never on a name after publication,
///   and the identity recorded is the staged file's own.
fn commit(
    info: &CardInfo,
    bytes: &[u8],
    extension: &str,
    same_format: bool,
    policy: Policy,
) -> Result<(PathBuf, Option<FileId>), CaptureError> {
    let automatic = policy != Policy::Menu;
    // A same-format result keeps the original's exact name (Shot.JPG stays Shot.JPG).
    let wanted = if same_format {
        info.original_path.clone()
    } else {
        info.original_path.with_extension(extension)
    };
    let metadata_from = owns(info, Policy::Menu).then(|| info.current.clone());
    let published = std::cell::Cell::new(None);
    let prepare = |staged: &Path| -> Result<(), CaptureError> {
        if automatic && !owns(info, policy) {
            return Err(CaptureError::Changed);
        }
        if let Some(from) = &metadata_from {
            originals::copy_metadata(from, staged);
        }
        originals::set_marker(staged);
        published.set(FileId::of(staged));
        Ok(())
    };
    let target = if wanted == info.current && owns(info, policy) {
        let expected = |displaced: &Path| is_cards(info, policy, displaced);
        originals::replace_if(
            &info.current,
            bytes,
            output_decodes,
            &prepare,
            &expected,
            &RealFs,
        )?;
        info.current.clone()
    } else {
        publish_free(&wanted, bytes, &prepare)?
    };
    if target != info.current {
        retire(info);
    }
    Ok((target, published.get()))
}

/// Removes the card's previous file only if it is still the card's, unchanged.
fn retire(info: &CardInfo) {
    if owns(info, Policy::AutoKeep) {
        let expected = |moved: &Path| is_cards(info, Policy::AutoKeep, moved);
        originals::retire_if(&info.current, &expected, &RealFs);
    }
}

/// Creates `wanted`, or the first free name beside it, never overwriting anything.
fn publish_free(
    wanted: &Path,
    bytes: &[u8],
    prepare: originals::Prepare,
) -> Result<PathBuf, CaptureError> {
    let dir = wanted.parent().unwrap_or(Path::new("/"));
    let name = wanted
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(CaptureError::Io)?;
    for _ in 0..PUBLISH_ATTEMPTS {
        let candidate = filters::unique_path(dir, name, occupied);
        match originals::create_prepared(&candidate, bytes, output_decodes, prepare, &RealFs) {
            Err(CaptureError::NameTaken) => continue,
            other => return other.map(|()| candidate),
        }
    }
    Err(CaptureError::NameTaken)
}

/// Puts the backup back under the original name. The original's name is replaced only when
/// it is still the card's file (checked on the displaced file, `replace_if`), created when
/// free, and otherwise refused with `NameTaken`. A converted file is removed only while it is
/// the card's, unchanged (`retire_if`). Returns the identity of the restored file.
fn restore_files(info: &CardInfo, backup: &Path) -> Result<Option<FileId>, CaptureError> {
    let bytes = originals::read_backup(backup)?;
    let metadata_from = owns(info, Policy::Menu).then(|| info.current.clone());
    let published = std::cell::Cell::new(None);
    let mark = |staged: &Path| -> Result<(), CaptureError> {
        if let Some(from) = &metadata_from {
            originals::copy_metadata(from, staged);
        }
        originals::set_marker(staged);
        published.set(FileId::of(staged));
        Ok(())
    };
    if info.current == info.original_path && occupied(&info.original_path) {
        if !owns(info, Policy::Menu) {
            return Err(CaptureError::NameTaken);
        }
        let expected = |displaced: &Path| is_cards(info, Policy::Menu, displaced);
        return match originals::replace_if(
            &info.original_path,
            &bytes,
            |_| true,
            &mark,
            &expected,
            &RealFs,
        ) {
            Err(CaptureError::Changed) => Err(CaptureError::NameTaken),
            other => other.map(|()| published.get()),
        };
    }
    originals::create_prepared(&info.original_path, &bytes, |_| true, &mark, &RealFs)?;
    if info.current != info.original_path {
        retire(info);
    }
    Ok(published.get())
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
            current_id: None,
            original_path: PathBuf::from(original),
            backup: Some(PathBuf::from("/data/capture-originals/id.png")),
            dims: Some((400, 200)),
            original_dims: Some((2880, 1800)),
            error: None,
            privacy: false,
            recipe: None,
            mask_summary: None,
            pending_privacy: None,
            text_note: None,
            reading_text: false,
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
        for source in [Feed::Shortcut, Feed::Folder, Feed::Clipboard] {
            assert!(
                !source_live(&settings, source, true),
                "{source:?} off with the bar"
            );
        }
        // Trim copied text is a clipboard setting: it keeps running with the capture bar off,
        // and stops only when it is turned off itself (or the licence locks).
        assert!(source_live(&settings, Feed::Trim, true));
        assert!(!source_live(&settings, Feed::Trim, false));
        settings.trim_copied_text = false;
        assert!(!source_live(&settings, Feed::Trim, true));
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
            close_after_seconds: Some(120),
            ..Default::default()
        }));
        let (next, _) = next_settings(
            &current,
            CaptureBarSettingsUpdate {
                close_after_seconds: Some(120),
                ..Default::default()
            },
            |_| Ok(()),
        )
        .unwrap();
        assert_eq!(next.close_after_seconds, 120);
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
    fn a_taken_original_name_has_its_own_message() {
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

    /// A folder holding the card's file (`current`, written with `contents` and adopted by
    /// the card) and the original's backup.
    fn commit_fixture(
        current: &str,
        original: &str,
        contents: &[u8],
    ) -> (PathBuf, PathBuf, CardInfo) {
        let dir = std::env::temp_dir().join(format!("officekit-commit-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let backup = dir.join("backup.bin");
        std::fs::write(&backup, b"ORIGINAL").unwrap();
        let mut card = info(
            dir.join(current).to_str().unwrap(),
            dir.join(original).to_str().unwrap(),
        );
        std::fs::write(&card.current, contents).unwrap();
        card.current_id = FileId::of(&card.current);
        card.backup = Some(backup.clone());
        (dir, backup, card)
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir)
            .unwrap()
            .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
            .collect();
        names.sort();
        names
    }

    /// Replaces the card's file with a different file (new inode) under the same name.
    fn replace_with_unrelated(path: &Path, contents: &[u8]) {
        std::fs::remove_file(path).unwrap();
        std::fs::write(path, contents).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn an_automatic_commit_replaces_the_cards_unchanged_file_in_place() {
        let (dir, _, card) = commit_fixture("Shot.png", "Shot.png", b"ORIGINAL");
        let png = one_pixel_png();
        let target = commit(&card, &png, "png", true, Policy::AutoShrink)
            .unwrap()
            .0;
        assert_eq!(target, card.current);
        assert_eq!(std::fs::read(&target).unwrap(), png);
        assert!(originals::xattr_names(&target)
            .iter()
            .any(|name| name.contains("officekit")));
        assert_eq!(
            names(&dir),
            vec!["Shot.png", "backup.bin"],
            "no temporary left"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn an_automatic_commit_never_touches_a_file_edited_since_the_card_wrote_it() {
        let (dir, _, card) = commit_fixture("Shot.png", "Shot.png", b"ORIGINAL");
        std::fs::write(&card.current, b"EDITED, LONGER").unwrap();
        for (extension, same_format) in [("png", true), ("webp", false)] {
            let policy = if same_format {
                Policy::AutoShrink
            } else {
                Policy::AutoKeep
            };
            let result = commit(&card, &one_pixel_png(), extension, same_format, policy);
            assert_eq!(result, Err(CaptureError::Changed));
        }
        assert_eq!(std::fs::read(&card.current).unwrap(), b"EDITED, LONGER");
        assert_eq!(names(&dir), vec!["Shot.png", "backup.bin"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_menu_action_writes_over_the_users_edit_of_the_cards_own_file() {
        let (dir, _, card) = commit_fixture("Shot.png", "Shot.png", b"ORIGINAL");
        std::fs::write(&card.current, b"EDITED IN PLACE").unwrap(); // same inode
        let png = one_pixel_png();
        let target = commit(&card, &png, "png", true, Policy::Menu).unwrap().0;
        assert_eq!(target, card.current);
        assert_eq!(std::fs::read(&target).unwrap(), png);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_menu_action_never_overwrites_or_removes_a_different_file_that_took_the_name() {
        let (dir, _, card) = commit_fixture("Shot.png", "Shot.png", b"ORIGINAL");
        replace_with_unrelated(&card.current, b"UNRELATED");
        let png = one_pixel_png();
        let same = commit(&card, &png, "png", true, Policy::Menu).unwrap().0;
        assert_ne!(same, card.current);
        let converted = commit(&card, &png, "webp", false, Policy::Menu).unwrap().0;
        assert_eq!(converted, dir.join("Shot.webp"));
        assert_eq!(std::fs::read(&card.current).unwrap(), b"UNRELATED");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_result_back_in_the_original_format_never_overwrites_an_unrelated_file_there() {
        // Shot.png was converted to Shot.webp; the user then saved an unrelated Shot.png.
        let (dir, _, card) = commit_fixture("Shot.webp", "Shot.png", b"WEBP");
        std::fs::write(&card.original_path, b"UNRELATED").unwrap();
        let png = one_pixel_png();
        let target = commit(&card, &png, "png", true, Policy::Menu).unwrap().0;
        assert_ne!(target, card.original_path);
        assert_eq!(target.extension().unwrap(), "png");
        assert_eq!(std::fs::read(&card.original_path).unwrap(), b"UNRELATED");
        assert_eq!(std::fs::read(&target).unwrap(), png);
        assert!(
            !card.current.exists(),
            "the card's own superseded WebP is retired"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_second_convert_to_the_cards_format_replaces_its_own_file() {
        let (dir, _, card) = commit_fixture("Shot.webp", "Shot.png", b"WEBP");
        let bytes = one_pixel_png();
        let target = commit(&card, &bytes, "webp", false, Policy::Menu)
            .unwrap()
            .0;
        assert_eq!(target, card.current);
        assert_eq!(names(&dir), vec!["Shot.webp", "backup.bin"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_convert_skips_a_name_held_by_a_dangling_symlink() {
        let (dir, _, card) = commit_fixture("Shot.png", "Shot.png", b"ORIGINAL");
        std::os::unix::fs::symlink(dir.join("nowhere"), dir.join("Shot.webp")).unwrap();
        let target = commit(&card, &one_pixel_png(), "webp", false, Policy::AutoKeep)
            .unwrap()
            .0;
        assert_ne!(target, dir.join("Shot.webp"));
        assert_eq!(target.extension().unwrap(), "webp");
        assert!(std::fs::symlink_metadata(dir.join("Shot.webp"))
            .unwrap()
            .file_type()
            .is_symlink());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn restore_after_a_convert_keeps_a_file_that_took_the_converted_name() {
        let (dir, backup, card) = commit_fixture("Shot.webp", "Shot.png", b"WEBP");
        replace_with_unrelated(&card.current, b"UNRELATED");
        restore_files(&card, &backup).unwrap();
        assert_eq!(std::fs::read(&card.original_path).unwrap(), b"ORIGINAL");
        assert_eq!(std::fs::read(&card.current).unwrap(), b"UNRELATED");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn restore_after_a_convert_retires_the_cards_own_converted_file() {
        let (dir, backup, card) = commit_fixture("Shot.webp", "Shot.png", b"WEBP");
        restore_files(&card, &backup).unwrap();
        assert_eq!(std::fs::read(&card.original_path).unwrap(), b"ORIGINAL");
        assert_eq!(names(&dir), vec!["Shot.png", "backup.bin"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn restore_refuses_an_original_name_that_another_file_now_has() {
        let (dir, backup, card) = commit_fixture("Shot.webp", "Shot.png", b"WEBP");
        std::fs::write(&card.original_path, b"UNRELATED").unwrap();
        assert_eq!(
            restore_files(&card, &backup).map(|_| ()),
            Err(CaptureError::NameTaken)
        );
        assert_eq!(std::fs::read(&card.original_path).unwrap(), b"UNRELATED");
        assert_eq!(std::fs::read(&card.current).unwrap(), b"WEBP");
        // Same name, different file: the card's own file was replaced by someone else's.
        let (dir2, backup2, card2) = commit_fixture("Shot.png", "Shot.png", b"MINE");
        replace_with_unrelated(&card2.current, b"THEIRS");
        assert_eq!(
            restore_files(&card2, &backup2).map(|_| ()),
            Err(CaptureError::NameTaken)
        );
        assert_eq!(std::fs::read(&card2.current).unwrap(), b"THEIRS");
        let _ = std::fs::remove_dir_all(dir);
        let _ = std::fs::remove_dir_all(dir2);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn restore_in_place_puts_the_original_back_over_the_cards_file() {
        let (dir, backup, card) = commit_fixture("Shot.png", "Shot.png", b"COMPRESSED");
        restore_files(&card, &backup).unwrap();
        assert_eq!(std::fs::read(&card.current).unwrap(), b"ORIGINAL");
        let (dir2, backup2, card2) = commit_fixture("Shot.png", "Shot.png", b"X");
        std::fs::remove_file(&card2.current).unwrap();
        restore_files(&card2, &backup2).unwrap();
        assert_eq!(std::fs::read(&card2.current).unwrap(), b"ORIGINAL");
        let _ = std::fs::remove_dir_all(dir);
        let _ = std::fs::remove_dir_all(dir2);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_same_format_result_keeps_the_exact_original_name() {
        let (dir, _, card) = commit_fixture("Shot.JPG", "Shot.JPG", b"ORIGINAL");
        let (target, _) =
            commit(&card, &one_pixel_png(), "jpeg", true, Policy::AutoShrink).unwrap();
        assert_eq!(target, card.current);
        assert_eq!(names(&dir), vec!["Shot.JPG", "backup.bin"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_recorded_identity_is_the_published_files_own() {
        let (dir, _, card) = commit_fixture("Shot.png", "Shot.png", b"ORIGINAL");
        let (target, published) =
            commit(&card, &one_pixel_png(), "webp", false, Policy::AutoKeep).unwrap();
        assert!(published.is_some());
        assert_eq!(published, FileId::of(&target));
        let (dir2, backup2, card2) = commit_fixture("Shot.webp", "Shot.png", b"WEBP");
        let restored = restore_files(&card2, &backup2).unwrap();
        assert_eq!(restored, FileId::of(&card2.original_path));
        let _ = std::fs::remove_dir_all(dir);
        let _ = std::fs::remove_dir_all(dir2);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_backup_must_be_the_adopted_file() {
        let (dir, backup, card) = commit_fixture("Shot.png", "Shot.png", b"ORIGINAL");
        assert!(
            backup_matches(&backup, &card),
            "same size as the adopted file"
        );
        std::fs::write(&backup, b"SOMETHING ELSE").unwrap();
        assert!(!backup_matches(&backup, &card));
        assert!(!backup_matches(&dir.join("missing"), &card));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn file_identity_tracks_the_same_file_and_its_changes() {
        let (dir, _, card) = commit_fixture("Shot.png", "Shot.png", b"ORIGINAL");
        assert!(owns(&card, Policy::AutoKeep) && owns(&card, Policy::Menu));
        std::fs::write(&card.current, b"EDITED").unwrap();
        assert!(
            !owns(&card, Policy::AutoKeep),
            "an edit ends automatic ownership"
        );
        assert!(
            owns(&card, Policy::Menu),
            "the same file stays the card's for Menu actions"
        );
        replace_with_unrelated(&card.current, b"OTHER");
        assert!(!owns(&card, Policy::Menu));
        let unrecorded = CardInfo {
            current_id: None,
            ..card.clone()
        };
        assert!(!owns(&unrecorded, Policy::Menu));
        assert!(!occupied(&dir.join("free.png")));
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

    // --- Mask PII (MP-1 … MP-3, MP-8, MP-11) ----------------------------------------------

    fn counts(text: u64, faces: u64, codes: u64, degraded: bool) -> media::MaskCounts {
        media::MaskCounts {
            text,
            faces,
            codes,
            degraded,
        }
    }

    #[test]
    fn the_mask_summary_says_what_was_covered_and_what_was_not_checked() {
        for (counts, expected) in [
            (counts(7, 1, 1, false), "7 items masked · 1 face, 1 code"),
            (counts(1, 0, 0, false), "1 item masked"),
            (counts(2, 0, 3, false), "2 items masked · 3 codes"),
            (counts(0, 2, 0, false), "2 faces masked"),
            (counts(0, 0, 0, false), "No personal details found"),
            (
                counts(3, 0, 0, true),
                "3 items masked · No face or code check",
            ),
            (
                counts(0, 0, 0, true),
                "No details found · No face or code check",
            ),
        ] {
            assert_eq!(
                joined_summary(&mask_summary(&counts)),
                expected,
                "{counts:?}"
            );
        }
    }

    /// The summary as one line, the way the card used to receive it, so the expected text
    /// above is unchanged: head, then the detail after " · ".
    fn joined_summary(summary: &MaskSummary) -> String {
        std::iter::once(summary.head.clone())
            .chain(summary.detail.clone())
            .collect::<Vec<_>>()
            .join(" · ")
    }

    #[test]
    fn the_mask_summary_splits_its_head_from_the_detail_and_flags_a_count() {
        assert_eq!(
            mask_summary(&counts(7, 1, 1, false)),
            MaskSummary {
                head: "7 items masked".into(),
                detail: Some("1 face, 1 code".into()),
                found: true,
            }
        );
        assert_eq!(
            mask_summary(&counts(0, 0, 0, true)),
            MaskSummary {
                head: "No details found".into(),
                detail: Some("No face or code check".into()),
                found: false,
            }
        );
        assert_eq!(
            mask_summary(&counts(0, 2, 0, false)),
            MaskSummary {
                head: "2 faces masked".into(),
                detail: None,
                found: true,
            }
        );
        // `found` is green exactly when the head is a count, as the card decided before.
        for text in 0..3 {
            for faces in 0..3 {
                for codes in 0..3 {
                    for degraded in [false, true] {
                        let summary = mask_summary(&counts(text, faces, codes, degraded));
                        let starts_with_digit = summary
                            .head
                            .chars()
                            .next()
                            .is_some_and(|c| c.is_ascii_digit());
                        assert_eq!(summary.found, starts_with_digit, "{summary:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn a_failed_mask_has_its_own_message() {
        assert_eq!(
            CaptureError::MaskFailed.message(),
            "Couldn't mask — original kept"
        );
    }

    #[test]
    fn card_view_reports_the_privacy_row_and_the_mask_summary() {
        let settings = CaptureBarSettings::default();
        let plain = card_view(
            &card(CardState::Ready, Some(4_000)),
            &info("/Desktop/Shot.png", "/Desktop/Shot.png"),
            0,
            &settings,
            &[],
            0,
        );
        assert_eq!(plain["privacy"], "off");
        assert_eq!(plain["maskSummary"], Value::Null);
        assert_eq!(plain["masking"], false);

        let mut masked = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        masked.privacy = true;
        masked.mask_summary = Some(mask_summary(&counts(7, 1, 1, false)));
        let view = card_view(
            &card(CardState::Ready, Some(4_000)),
            &masked,
            0,
            &settings,
            &[],
            0,
        );
        assert_eq!(view["privacy"], "mask");
        assert_eq!(
            view["maskSummary"],
            json!({"head": "7 items masked", "detail": "1 face, 1 code", "found": true})
        );

        // While a privacy job runs, the row shows the choice being applied.
        let mut pending = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        pending.pending_privacy = Some(true);
        let working = card_view(
            &card(CardState::Compressing, None),
            &pending,
            0,
            &settings,
            &[],
            0,
        );
        assert_eq!(working["privacy"], "mask");
        assert_eq!(working["masking"], true);
        masked.pending_privacy = Some(false);
        let turning_off = card_view(
            &card(CardState::Compressing, None),
            &masked,
            0,
            &settings,
            &[],
            0,
        );
        assert_eq!(turning_off["privacy"], "off");
        assert_eq!(turning_off["masking"], false);
    }

    #[test]
    fn a_masked_card_never_opens_the_unmasked_original_in_the_editor() {
        let mut avif = info("/Desktop/Shot.avif", "/Desktop/Shot.png");
        avif.privacy = true;
        assert_eq!(editor_source(&avif), None, "no fallback to the backup");
        let mut png = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        png.privacy = true;
        assert_eq!(
            editor_source(&png),
            Some((PathBuf::from("/Desktop/Shot.png"), "image/png"))
        );
    }

    const PIPELINE: &str = "4f2a7c1e-8d3b-4e5f-9a6b-7c8d9e0f1a2b";

    /// A fake sidecar: every job is ready with `state`, reports `attributes`, and returns a
    /// real PNG. The image pipeline holds `pipeline_ops`.
    fn fake_sidecar(
        state: &'static str,
        attributes: Value,
        pipeline_ops: Vec<Value>,
    ) -> (Sidecar, Arc<Mutex<Vec<media::fake_sidecar::Seen>>>) {
        use media::fake_sidecar::{json_body, save_pipelines, stub};
        let png = one_pixel_png();
        let (mut sidecar, seen) = stub(Arc::new(move |method, path| match (method, path) {
            ("POST", "/api/file-selections") => json_body(json!({ "id": "sel-1" })),
            ("GET", "/api/file-selections/sel-1") => {
                json_body(json!({ "files": [{ "id": "file-1" }] }))
            }
            ("DELETE", "/api/file-selections/sel-1") => (204, Vec::new()),
            ("POST", "/api/media-jobs") => json_body(json!({ "id": "job-1" })),
            ("GET", "/api/media-jobs/job-1") => json_body(json!({
                "state": state,
                "items": [{ "artifactId": "art-1", "outputName": "Shot.png", "attributes": attributes.clone() }],
            })),
            ("GET", "/api/media-artifacts/art-1") => (200, png.clone()),
            _ => (404, b"{}".to_vec()),
        }));
        if !pipeline_ops.is_empty() {
            save_pipelines(
                &mut sidecar,
                json!([{ "id": PIPELINE, "name": "Web", "media": "image",
                    "operations": pipeline_ops, "state": "paused" }]),
            );
        }
        (sidecar, seen)
    }

    fn found() -> Value {
        json!({"maskedText": 7, "maskedFaces": 1, "maskedCodes": 1, "degraded": false})
    }

    /// A card adopted from Shot.png whose backup holds `original`, after auto-compress chose
    /// Balanced.
    fn masked_card_fixture(original: &[u8]) -> (PathBuf, CardInfo) {
        let (dir, backup, mut card) = commit_fixture("Shot.png", "Shot.png", original);
        std::fs::write(&backup, original).unwrap();
        card.current_len = original.len() as u64;
        card.recipe = Some(MediaAction::Optimize(media::Preset::Balanced));
        (dir, card)
    }

    fn mask_op() -> Value {
        media::mask_operation(&settings::PrivacySettings::default())
    }

    fn starts_with_mask(ops: &[Value]) -> bool {
        ops.first() == Some(&mask_op())
    }

    /// MP-3: once the row reads Mask PII, every later transform on the card masks first,
    /// because each runs from the original backup. Off and Restore return the unmasked image.
    #[cfg(target_os = "macos")]
    #[test]
    fn every_transform_after_mask_pii_masks_first_until_off_or_restore() {
        let pipeline_ops = vec![json!({ "operationId": "image-optimize", "options": {} })];
        let (sidecar, seen) = fake_sidecar("ready", found(), pipeline_ops.clone());
        let (dir, mut card) = masked_card_fixture(b"ORIGINAL SCREENSHOT");
        let privacy = settings::PrivacySettings::default();
        let jobs = || media::fake_sidecar::job_operations(&seen);

        let (next, result) = card_job(&sidecar, &privacy, &card, &CardRequest::Privacy(true));
        assert!(result.is_ok(), "{result:?}");
        card = next;
        assert!(card.privacy);
        assert_eq!(
            jobs().last().unwrap(),
            &vec![
                mask_op(),
                json!({"operationId":"image-optimize","options":{"quality":82,"lossyPng":true}})
            ],
            "the mask, then the card's recipe"
        );
        assert_eq!(
            card.mask_summary.as_ref().map(joined_summary).as_deref(),
            Some("7 items masked · 1 face, 1 code")
        );
        assert_eq!(std::fs::read(&card.current).unwrap(), one_pixel_png());

        let actions = [
            "compression:smallest",
            "compression:lossless",
            "compression:balanced",
            "convert:jpeg",
            "convert:webp",
            "convert:avif",
            "convert:png",
            "convert:heic",
            "downscale:75",
            "downscale:50",
            "downscale:25",
            "fit:500000",
            "fit:10000000",
            "strip",
            "aggressive",
        ];
        for action in actions
            .iter()
            .map(|a| a.to_string())
            .chain([format!("pipeline:{PIPELINE}")])
        {
            let request = CardRequest::Transform(media::parse_action(&action).unwrap());
            let before = jobs().len();
            let (next, result) = card_job(&sidecar, &privacy, &card, &request);
            assert!(result.is_ok(), "{action}: {result:?}");
            card = next;
            let all = jobs();
            assert_eq!(all.len(), before + 1, "{action} ran one job");
            assert!(
                starts_with_mask(all.last().unwrap()),
                "{action} masked first"
            );
            assert!(card.privacy, "{action} keeps the row at Mask PII");
            assert!(card.mask_summary.is_some(), "{action}");
            if action == "convert:heic" {
                // QA-4: HEIC has its own path (mask to a temporary file, then `sips`).
                assert_eq!(all.last().unwrap(), &vec![mask_op()], "the mask ran alone");
                assert_eq!(extension_of(&card.current), "heic");
                assert_eq!(
                    image_dims(&card.current),
                    Some((1, 1)),
                    "the HEIC written decodes to the fake sidecar's masked pixels"
                );
            }
        }
        assert_eq!(
            jobs().last().unwrap(),
            &[vec![mask_op()], pipeline_ops.clone()].concat(),
            "a saved pipeline is masked too"
        );
        assert_eq!(
            card.recipe,
            Some(MediaAction::Pipeline(Uuid::parse_str(PIPELINE).unwrap()))
        );

        // Off re-runs the last recipe without the mask.
        let (next, result) = card_job(&sidecar, &privacy, &card, &CardRequest::Privacy(false));
        assert!(result.is_ok(), "{result:?}");
        card = next;
        assert!(!card.privacy);
        assert_eq!(card.mask_summary, None);
        assert_eq!(jobs().last().unwrap(), &pipeline_ops, "no mask after Off");
        let (next, _) = card_job(
            &sidecar,
            &privacy,
            &card,
            &CardRequest::Transform(MediaAction::Strip),
        );
        card = next;
        assert!(!starts_with_mask(jobs().last().unwrap()));

        // Mask again, then Restore: the original comes back and the row returns to Off.
        let (next, _) = card_job(&sidecar, &privacy, &card, &CardRequest::Privacy(true));
        card = next;
        assert!(card.privacy);
        let (next, result) = restore_card(&card);
        assert!(result.is_ok(), "{result:?}");
        card = next;
        assert!(!card.privacy);
        assert_eq!(card.mask_summary, None);
        assert_eq!(card.recipe, None);
        assert_eq!(
            std::fs::read(&card.current).unwrap(),
            b"ORIGINAL SCREENSHOT"
        );
        // With no recipe, Mask PII runs the mask alone.
        let (next, _) = card_job(&sidecar, &privacy, &card, &CardRequest::Privacy(true));
        assert_eq!(jobs().last().unwrap(), &vec![mask_op()]);
        // And Off with no recipe puts the untouched original back without a job.
        let before = jobs().len();
        let (off, result) = card_job(&sidecar, &privacy, &next, &CardRequest::Privacy(false));
        assert!(result.is_ok(), "{result:?}");
        assert_eq!(jobs().len(), before, "no job");
        assert!(!off.privacy);
        assert_eq!(std::fs::read(&off.current).unwrap(), b"ORIGINAL SCREENSHOT");
        let _ = std::fs::remove_dir_all(dir);
    }

    /// An image of `width` x `height` in `format` ("png", "heic"), made from the one-pixel PNG
    /// with `sips`, so it decodes and differs in size from the fake sidecar's 1 x 1 output.
    #[cfg(target_os = "macos")]
    fn sized_image(width: u32, height: u32, format: &str) -> Vec<u8> {
        let dir = std::env::temp_dir().join(format!("officekit-sized-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let source = dir.join("one.png");
        std::fs::write(&source, one_pixel_png()).unwrap();
        let out = dir.join(format!("sized.{format}"));
        let status = std::process::Command::new("/usr/bin/sips")
            .args(["-z", &height.to_string(), &width.to_string()])
            .args(["-s", "format", format])
            .arg(&source)
            .arg("--out")
            .arg(&out)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap();
        assert!(status.success(), "sips made the {format} fixture");
        let bytes = std::fs::read(&out).unwrap();
        let _ = std::fs::remove_dir_all(dir);
        bytes
    }

    /// QA-4 (MP-3): Convert to HEIC on a masked card converts the masked image, never the
    /// original. The original is a real 2 x 3 PNG, so converting it instead would also succeed.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_masked_card_converted_to_heic_writes_the_masked_pixels_not_the_original() {
        let (sidecar, seen) = fake_sidecar("ready", found(), Vec::new());
        let privacy = settings::PrivacySettings::default();
        let heic = CardRequest::Transform(media::parse_action("convert:heic").unwrap());
        let (dir, card) = masked_card_fixture(&sized_image(2, 3, "png"));

        // Unmasked, the HEIC is the original's 2 x 3 pixels: the sizes tell the two apart.
        let (plain, result) = card_job(&sidecar, &privacy, &card, &heic);
        assert!(result.is_ok(), "{result:?}");
        assert_eq!(image_dims(&plain.current), Some((2, 3)));
        assert!(
            media::fake_sidecar::job_operations(&seen).is_empty(),
            "sips alone"
        );

        let mut masked = card.clone();
        masked.privacy = true;
        let (next, result) = card_job(&sidecar, &privacy, &masked, &heic);
        assert!(result.is_ok(), "{result:?}");
        assert_eq!(
            media::fake_sidecar::job_operations(&seen),
            vec![vec![mask_op()]],
            "the mask ran, then sips converted its output"
        );
        assert_eq!(extension_of(&next.current), "heic");
        assert_eq!(
            image_dims(&next.current),
            Some((1, 1)),
            "the HEIC decodes to the masked pixels, not the 2 x 3 original"
        );
        assert!(next.privacy && next.mask_summary.is_some());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// QA-4 (MP-2): masking a card whose original is HEIC. The mask's output is PNG (HEIC
    /// reaches the sidecar as PNG), so the card points at a new Shot.png holding the masked
    /// pixels, and the unmasked Shot.heic is retired from the folder; only the private backup
    /// keeps the original.
    #[cfg(target_os = "macos")]
    #[test]
    fn masking_a_heic_card_points_it_at_the_masked_png() {
        let (sidecar, _seen) = fake_sidecar("ready", found(), Vec::new());
        let privacy = settings::PrivacySettings::default();
        let original = sized_image(2, 3, "heic");
        let (dir, backup, mut card) = commit_fixture("Shot.heic", "Shot.heic", &original);
        std::fs::write(&backup, &original).unwrap();
        card.current_len = original.len() as u64;

        let (next, result) = card_job(&sidecar, &privacy, &card, &CardRequest::Privacy(true));
        assert!(result.is_ok(), "{result:?}");
        assert!(next.privacy);
        assert_eq!(
            next.current,
            dir.join("Shot.png"),
            "the card points at the masked PNG"
        );
        assert_eq!(std::fs::read(&next.current).unwrap(), one_pixel_png());
        assert_eq!(
            names(&dir),
            vec!["Shot.png", "backup.bin"],
            "the unmasked HEIC is gone from the folder"
        );
        assert_eq!(
            std::fs::read(&backup).unwrap(),
            original,
            "the backup keeps it"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn the_privacy_settings_shape_the_mask_operation_every_job_sends() {
        let privacy = settings::PrivacySettings {
            mask_style: settings::MaskStyle::Box,
            mask_faces: false,
            mask_barcodes: false,
            mask_new: false,
        };
        assert_eq!(
            media::mask_operation(&privacy)["options"],
            json!({"style":"box","faces":false,"barcodes":false})
        );
    }

    /// MP-8: a failed mask keeps the file, and the row returns to Off.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_failed_mask_keeps_the_file_and_turns_the_row_back_off() {
        let (sidecar, _) = fake_sidecar("failed", found(), vec![]);
        let (dir, card) = masked_card_fixture(b"ORIGINAL SCREENSHOT");
        let before = std::fs::read(&card.current).unwrap();
        let (next, result) = card_job(
            &sidecar,
            &settings::PrivacySettings::default(),
            &card,
            &CardRequest::Privacy(true),
        );
        assert_eq!(result, Err(CaptureError::MaskFailed));
        assert!(!next.privacy, "the row returns to Off");
        assert_eq!(next.mask_summary, None);
        assert_eq!(next.pending_privacy, None);
        assert_eq!(std::fs::read(&card.current).unwrap(), before);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// A job that would pass the 8-operation limit with the mask is refused before the sidecar
    /// runs anything.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_pipeline_with_no_room_for_the_mask_is_refused_before_any_job() {
        let full = vec![json!({ "operationId": "image-optimize", "options": {} }); 8];
        let (sidecar, seen) = fake_sidecar("ready", found(), full);
        let (dir, mut card) = masked_card_fixture(b"ORIGINAL SCREENSHOT");
        card.recipe = Some(MediaAction::Pipeline(Uuid::parse_str(PIPELINE).unwrap()));
        let (next, result) = card_job(
            &sidecar,
            &settings::PrivacySettings::default(),
            &card,
            &CardRequest::Privacy(true),
        );
        assert_eq!(result, Err(CaptureError::MaskFailed));
        assert!(!next.privacy);
        assert!(media::fake_sidecar::job_operations(&seen).is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    /// MP-8: nothing found keeps the current file, says so, and keeps the row at Mask PII.
    #[cfg(target_os = "macos")]
    #[test]
    fn nothing_found_keeps_the_file_and_says_so() {
        let none = json!({"maskedText": 0, "maskedFaces": 0, "maskedCodes": 0, "degraded": false, "no_op": true});
        let (sidecar, _) = fake_sidecar("ready", none, vec![]);
        let (dir, card) = masked_card_fixture(b"ORIGINAL SCREENSHOT");
        let before = std::fs::read(&card.current).unwrap();
        let (next, result) = card_job(
            &sidecar,
            &settings::PrivacySettings::default(),
            &card,
            &CardRequest::Privacy(true),
        );
        assert_eq!(result, Ok(Some(card.current_len)));
        assert!(next.privacy, "later actions stay protected");
        assert_eq!(
            next.mask_summary.as_ref().map(joined_summary).as_deref(),
            Some("No personal details found")
        );
        assert_eq!(
            std::fs::read(&card.current).unwrap(),
            before,
            "not rewritten"
        );
        assert_eq!(next.current_id, card.current_id);
        let _ = std::fs::remove_dir_all(dir);
    }

    /// "Mask every new screenshot": auto-compress masks first and always keeps the masked
    /// result, even when it is not smaller.
    #[cfg(target_os = "macos")]
    #[test]
    fn mask_every_new_screenshot_masks_before_auto_compress_and_always_writes() {
        let (sidecar, seen) = fake_sidecar("ready", found(), vec![]);
        // A tiny original, so the masked PNG is larger: AutoShrink would discard it.
        let (dir, mut card) = masked_card_fixture(b"TINY");
        card.recipe = None;
        let auto = CardRequest::Auto(Some(MediaAction::Optimize(media::Preset::Balanced)));
        let off = settings::PrivacySettings::default();
        let (plain, result) = card_job(&sidecar, &off, &card, &auto);
        assert_eq!(
            result,
            Ok(None),
            "without the mask a larger result is discarded"
        );
        assert!(!plain.privacy);
        assert_eq!(
            plain.recipe,
            Some(MediaAction::Optimize(media::Preset::Balanced))
        );
        assert!(!starts_with_mask(
            media::fake_sidecar::job_operations(&seen).last().unwrap()
        ));

        let on = settings::PrivacySettings {
            mask_new: true,
            ..settings::PrivacySettings::default()
        };
        let (next, result) = card_job(&sidecar, &on, &card, &auto);
        assert_eq!(result, Ok(Some(one_pixel_png().len() as u64)));
        assert!(next.privacy, "the new card's row reads Mask PII");
        assert!(starts_with_mask(
            media::fake_sidecar::job_operations(&seen).last().unwrap()
        ));
        assert_eq!(std::fs::read(&next.current).unwrap(), one_pixel_png());
        let _ = std::fs::remove_dir_all(dir);
    }

    // --- Copy text -------------------------------------------------------------------

    fn text_sidecar(
        status: u16,
        body: Value,
    ) -> (Sidecar, Arc<Mutex<Vec<media::fake_sidecar::Seen>>>) {
        media::fake_sidecar::stub(Arc::new(move |method, path| match (method, path) {
            ("POST", "/api/image-texts") => (status, body.to_string().into_bytes()),
            _ => (404, b"{}".to_vec()),
        }))
    }

    fn text_lines(lines: &[&str]) -> Value {
        json!({
            "text": lines.join("\n"),
            "lines": lines.iter().map(|line| json!({ "text": line, "x": 0, "y": 0, "width": 1, "height": 1 })).collect::<Vec<_>>(),
            "width": 10, "height": 10, "language": "en", "engine": "vision",
        })
    }

    /// A card file on disk, so the reader has bytes to upload.
    fn text_card() -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("officekit-copy-text-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("Shot.png");
        std::fs::write(&file, one_pixel_png()).unwrap();
        (dir, file)
    }

    /// Runs Copy text against the stub and returns the note and what reached the clipboard.
    fn run_copy_text(status: u16, body: Value) -> (String, Option<String>) {
        let (sidecar, _) = text_sidecar(status, body);
        let (dir, file) = text_card();
        let mut clipboard = None;
        let note = copy_text(&sidecar, Some(&file), |text| {
            clipboard = Some(text.to_string());
            true
        });
        let _ = std::fs::remove_dir_all(dir);
        (note, clipboard)
    }

    #[test]
    fn copy_text_puts_the_text_on_the_clipboard_and_counts_the_lines() {
        let (note, clipboard) =
            run_copy_text(200, text_lines(&["Invoice 42", "Total 9.99", "Paid"]));
        assert_eq!(note, "Copied 3 lines of text");
        assert_eq!(clipboard.as_deref(), Some("Invoice 42\nTotal 9.99\nPaid"));
        let (note, clipboard) = run_copy_text(200, text_lines(&["Hello"]));
        assert_eq!(note, "Copied 1 line of text", "singular");
        assert_eq!(clipboard.as_deref(), Some("Hello"));
        assert_eq!(copied_note(0), "Copied 0 lines of text");
        assert_eq!(copied_note(2), "Copied 2 lines of text");
        // Text without line boxes is still counted by its lines.
        let (note, _) = run_copy_text(200, json!({ "text": "a\n\nb", "lines": [] }));
        assert_eq!(note, "Copied 2 lines of text");
    }

    #[test]
    fn copy_text_with_nothing_to_read_leaves_the_clipboard_alone() {
        for empty in ["", "  \n\t "] {
            let (note, clipboard) = run_copy_text(
                200,
                json!({ "text": empty, "lines": [], "width": 1, "height": 1 }),
            );
            assert_eq!(note, "No text found", "{empty:?}");
            assert_eq!(clipboard, None);
        }
    }

    #[test]
    fn copy_text_says_when_reading_is_unavailable_or_failed() {
        let (note, clipboard) = run_copy_text(503, json!({ "code": "TEXT_READING_UNAVAILABLE" }));
        assert_eq!(note, "Text reading isn't available");
        assert_eq!(clipboard, None);
        for (status, body) in [
            (422, json!({ "code": "INVALID_IMAGE" })),
            (500, json!({ "detail": "boom" })),
            (503, json!({ "code": "BUSY" })),
        ] {
            let (note, clipboard) = run_copy_text(status, body);
            assert_eq!(note, "Couldn't read the text", "{status}");
            assert_eq!(clipboard, None);
        }
        // A clipboard that refuses the text is a failure, not "Copied", and not a failed read.
        let (sidecar, _) = text_sidecar(200, text_lines(&["x"]));
        let (dir, file) = text_card();
        assert_eq!(
            copy_text(&sidecar, Some(&file), |_| false),
            "Couldn't copy the text"
        );
        // No readable image at all.
        assert_eq!(
            copy_text(&sidecar, None, |_| true),
            "Couldn't read the text"
        );
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn copy_text_on_a_sidecar_that_never_answers_times_out_with_a_failure() {
        let (sidecar, _) = media::fake_sidecar::stub(Arc::new(|_, _| {
            std::thread::sleep(Duration::from_secs(3));
            (200, b"{}".to_vec())
        }));
        let (dir, file) = text_card();
        let started = Instant::now();
        assert_eq!(
            copy_text(&sidecar, Some(&file), |_| true),
            "Couldn't read the text"
        );
        assert!(started.elapsed() < Duration::from_secs(3));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn a_second_copy_text_is_ignored_until_the_first_finishes() {
        let mut card = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        assert!(begin_text_read(&mut card));
        assert_eq!(card.text_note.as_deref(), Some("Reading text…"));
        assert!(!begin_text_read(&mut card), "one read at a time");
        end_text_read(&mut card, "Copied 2 lines of text".into());
        assert!(!card.reading_text);
        assert_eq!(card.text_note.as_deref(), Some("Copied 2 lines of text"));
        assert!(
            begin_text_read(&mut card),
            "a new read after the first ends"
        );
    }

    #[test]
    fn the_text_note_shows_only_when_the_state_has_no_message_of_its_own() {
        let settings = CaptureBarSettings::default();
        let mut noted = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        noted.text_note = Some("Copied 3 lines of text".into());
        let view = |state, info: &CardInfo| {
            card_view(&card(state, None), info, 0, &settings, &[], 0)["message"].clone()
        };
        assert_eq!(view(CardState::Ready, &noted), "Copied 3 lines of text");
        assert_eq!(
            view(CardState::Compressing, &noted),
            "Copied 3 lines of text"
        );
        assert_eq!(view(CardState::AlreadyOptimal, &noted), "Already optimal");
        noted.error = Some(CaptureError::Changed);
        assert_eq!(
            view(CardState::Failed, &noted),
            CaptureError::Changed.message()
        );
        let plain = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        assert_eq!(view(CardState::Ready, &plain), Value::Null);
    }

    #[test]
    fn the_text_note_clears_on_the_next_action_but_not_on_hover_or_the_menu() {
        let mut card = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        card.text_note = Some("No text found".into());
        for passive in [
            "hover-enter",
            "hover-leave",
            "menu-open",
            "menu-close",
            "copy-text",
        ] {
            assert!(!clear_text_note(&mut card, passive), "{passive}");
            assert!(card.text_note.is_some(), "{passive}");
        }
        for action in [
            "copy",
            "convert:webp",
            "restore",
            "privacy:mask",
            "edit",
            "save",
        ] {
            card.text_note = Some("No text found".into());
            assert!(clear_text_note(&mut card, action), "{action}");
            assert_eq!(card.text_note, None, "{action}");
            assert!(!clear_text_note(&mut card, action), "nothing left to clear");
        }
        // A running read keeps its "Reading text…" until it ends.
        assert!(begin_text_read(&mut card));
        assert!(!clear_text_note(&mut card, "convert:webp"));
        assert_eq!(card.text_note.as_deref(), Some("Reading text…"));
    }

    #[test]
    fn a_job_that_finishes_keeps_the_cards_copy_text_state() {
        let mut entry = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        let mut next = entry.clone();
        next.current = PathBuf::from("/Desktop/Shot.webp");
        // A read began after the job cloned the card's info.
        assert!(begin_text_read(&mut entry));
        store_job_info(&mut entry, next.clone());
        assert_eq!(entry.current, PathBuf::from("/Desktop/Shot.webp"));
        assert!(entry.reading_text);
        assert_eq!(entry.text_note.as_deref(), Some("Reading text…"));
        // A read that ended first keeps its note.
        end_text_read(&mut entry, "Copied 1 line of text".into());
        let mut stale = next;
        stale.reading_text = true;
        stale.text_note = Some("Reading text…".into());
        store_job_info(&mut entry, stale);
        assert!(!entry.reading_text);
        assert_eq!(entry.text_note.as_deref(), Some("Copied 1 line of text"));
    }

    /// QA-2: the card-map steps handle_action and store run for Copy text, in the order they run.
    #[test]
    fn copy_text_on_the_card_map_starts_once_survives_a_racing_job_and_clears_on_the_next_action() {
        let id = Uuid::new_v4();
        let mut cards = HashMap::from([(id, info("/Desktop/Shot.png", "/Desktop/Shot.png"))]);
        assert_eq!(
            start_copy_text(&mut HashMap::new(), id),
            TextStart::Ignored,
            "no card"
        );
        // A finished convert's info was cloned before the read began.
        let stale = cards[&id].clone();
        assert_eq!(
            start_copy_text(&mut cards, id),
            TextStart::Read(Some(PathBuf::from("/Desktop/Shot.png")))
        );
        assert_eq!(cards[&id].text_note.as_deref(), Some("Reading text…"));
        assert_eq!(
            start_copy_text(&mut cards, id),
            TextStart::Ignored,
            "a second press while reading"
        );
        store_card_info(&mut cards, id, stale);
        assert!(
            cards[&id].reading_text,
            "a job finishing mid-read keeps the read"
        );
        assert_eq!(
            start_copy_text(&mut cards, id),
            TextStart::Ignored,
            "so a second read cannot start"
        );
        assert!(!clear_card_note(&mut cards, id, "hover-enter"));
        end_text_read(cards.get_mut(&id).unwrap(), copied_note(3));
        for passive in [
            "hover-enter",
            "hover-leave",
            "menu-open",
            "menu-close",
            COPY_TEXT_ACTION,
        ] {
            assert!(
                !clear_card_note(&mut cards, id, passive),
                "{passive} keeps the note"
            );
        }
        assert!(clear_card_note(&mut cards, id, "convert:webp"));
        assert_eq!(cards[&id].text_note, None);
        // While a mask is applied, the card says to wait and nothing is read.
        cards.get_mut(&id).unwrap().pending_privacy = Some(true);
        assert_eq!(start_copy_text(&mut cards, id), TextStart::Noted);
        assert_eq!(
            cards[&id].text_note.as_deref(),
            Some("Wait for masking to finish")
        );
        assert!(!cards[&id].reading_text);
    }

    /// The action name the Swift menu and ⌘T send is the one handle_action matches.
    #[test]
    fn the_swift_copy_text_menu_sends_the_action_rust_handles() {
        let swift = include_str!("../../macos-capture-bar-logic.swift");
        assert!(swift.contains(&format!("(\"Copy text\", \"{COPY_TEXT_ACTION}\", \"t\")")));
        assert!(swift.contains(&format!("\"t\": \"{COPY_TEXT_ACTION}\"")));
    }

    #[test]
    fn copy_text_reads_the_current_file_and_never_an_unmasked_original() {
        let plain = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        assert_eq!(
            text_source(&plain),
            Some(PathBuf::from("/Desktop/Shot.png"))
        );
        // A convert the reader cannot take falls back to the backed-up original.
        let converted = info("/Desktop/Shot.heic", "/Desktop/Shot.png");
        assert_eq!(
            text_source(&converted),
            Some(PathBuf::from("/data/capture-originals/id.png"))
        );
        // A masked card reads only its masked file.
        let mut masked = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        masked.privacy = true;
        assert_eq!(
            text_source(&masked),
            Some(PathBuf::from("/Desktop/Shot.png"))
        );
        let mut masked_heic = info("/Desktop/Shot.heic", "/Desktop/Shot.png");
        masked_heic.privacy = true;
        assert_eq!(text_source(&masked_heic), None);
        let mut masking = info("/Desktop/Shot.avif", "/Desktop/Shot.png");
        masking.pending_privacy = Some(true);
        assert_eq!(text_source(&masking), None, "a mask in progress counts");
        // While the mask is being applied, even a readable current file is still unmasked.
        let mut masking_png = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        masking_png.pending_privacy = Some(true);
        assert!(masking_in_progress(&masking_png));
        assert_eq!(
            text_source(&masking_png),
            None,
            "the unmasked capture is never read"
        );
        // Turning the mask off keeps reading the masked file until the job ends.
        let mut unmasking = info("/Desktop/Shot.png", "/Desktop/Shot.png");
        unmasking.privacy = true;
        unmasking.pending_privacy = Some(false);
        assert!(!masking_in_progress(&unmasking));
        assert_eq!(
            text_source(&unmasking),
            Some(PathBuf::from("/Desktop/Shot.png"))
        );
    }
}
