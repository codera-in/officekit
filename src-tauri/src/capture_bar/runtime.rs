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
    fn officekit_capture_clipboard_save_image(path: *const c_char) -> i32;
    fn officekit_capture_clipboard_set_image(path: *const c_char) -> i32;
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
    dims: Option<(u32, u32)>,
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
    started: Instant,
}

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
pub fn start(app: &tauri::AppHandle, sidecar: Sidecar) {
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
        let mut next = current.clone();
        next.apply(update)?;
        settings::save(&self.data_dir, &next)?;
        let folder_changed =
            next.sources.folder != current.sources.folder || next.enabled != current.enabled;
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
        lock(&self.settings).shortcut_on()
    }

    /// True when the native clipboard watcher handles images (the Media Toolkit loop pauses).
    pub fn owns_clipboard(&self) -> bool {
        lock(&self.settings).clipboard_on()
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
        let result = self.transform(id, &backup, &info, &action, true);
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
        only_if_smaller: bool,
    ) -> Result<Option<u64>, CaptureError> {
        let input_len = std::fs::metadata(source)
            .map_err(|_| CaptureError::OriginalMissing)?
            .len();
        let (bytes, extension) = match action {
            MediaAction::Convert("heic") => (convert_heic(source)?, "heic".to_string()),
            _ => {
                let operations = match action {
                    MediaAction::Pipeline(pipeline) => self.sidecar.pipeline(*pipeline)?.0,
                    other => {
                        media::operations(other, info.dims).ok_or(CaptureError::CompressFailed)?
                    }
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
        if only_if_smaller && same_format && bytes.len() as u64 >= input_len {
            return Ok(None);
        }
        // Auto-compress never overwrites a screenshot that was edited or moved meanwhile.
        if only_if_smaller {
            let current_len = std::fs::metadata(&info.current).map(|metadata| metadata.len());
            if current_len.ok() != Some(input_len) {
                return Err(CaptureError::Changed);
            }
        }
        let target = if same_format {
            info.original_path.clone()
        } else {
            let name = format!(
                "{}.{}",
                info.original_path
                    .file_stem()
                    .and_then(|stem| stem.to_str())
                    .unwrap_or("Screenshot"),
                extension
            );
            let dir = info.original_path.parent().unwrap_or(Path::new("/"));
            let candidate = dir.join(&name);
            if candidate == info.current {
                candidate
            } else {
                filters::unique_path(dir, &name, |path| path.exists())
            }
        };
        originals::replace_verified(&target, &bytes, looks_like_image, &RealFs)?;
        originals::set_marker(&target);
        // A convert writes a new file; the old one is removed (the original stays backed up).
        if target != info.current && info.current.exists() {
            let _ = std::fs::remove_file(&info.current);
        }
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
        let clipboard_card = {
            let inner = lock(&self.inner);
            inner
                .stack
                .get(id)
                .filter(|card| matches!(card.source, Source::Clipboard))
                .and_then(|_| inner.info.get(&id).map(|info| info.current.clone()))
        };
        if let (Some(path), CardState::Ready) = (clipboard_card, state) {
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
                self.event(Event::Working(id));
                let runtime = self.clone();
                std::thread::spawn(move || {
                    let result = runtime.restore(id);
                    runtime.finish(id, result.map(Some));
                });
            }
            "edit" | "crop" => self.open_editor(id, action == "crop"),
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
                self.event(Event::Working(id));
                let runtime = self.clone();
                std::thread::spawn(move || {
                    let info = lock(&runtime.inner).info.get(&id).cloned();
                    let result = match info {
                        Some(info) => match info.backup.clone() {
                            Some(backup) => {
                                runtime.transform(id, &backup, &info, &media_action, false)
                            }
                            None => Err(CaptureError::OriginalMissing),
                        },
                        None => return,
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
        originals::restore(&backup, &info.original_path, &RealFs)?;
        originals::set_marker(&info.original_path);
        if info.current != info.original_path && info.current.exists() {
            let _ = std::fs::remove_file(&info.current);
        }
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
        let Some(path) = lock(&self.inner)
            .info
            .get(&id)
            .map(|info| info.current.clone())
        else {
            return;
        };
        let Ok(bytes) = std::fs::read(&path) else {
            return;
        };
        if bytes.len() as u64 > filters::MAX_INPUT_BYTES {
            return;
        }
        use base64::Engine;
        let payload = json!({
            "image": base64::engine::general_purpose::STANDARD.encode(bytes),
            "name": path.file_name().and_then(|name| name.to_str()).unwrap_or("Screenshot.png"),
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
        if !lock(&runtime.settings).folder_on() {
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
            let settings = lock(&runtime.settings);
            (settings.clipboard_on(), settings.trim_on())
        };
        if !images && !trim {
            last = None;
            return;
        }
        let count = clipboard_change_count();
        let Some(previous) = last.replace(count) else {
            return;
        };
        if previous == count {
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
                let path = dir.join(format!("Clipboard {stamp}.png"));
                if clipboard_save_image(&path) {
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
        "pipelines": pipelines.iter().map(|(id, name)| json!({"id": id, "name": name})).collect::<Vec<_>>(),
    })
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
    if let Some(runtime) = runtime() {
        std::thread::spawn(move || runtime.handle_action(id, &action));
    }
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

fn clipboard_save_image(path: &Path) -> bool {
    #[cfg(target_os = "macos")]
    {
        path_cstring(path).is_some_and(
            |path| unsafe { officekit_capture_clipboard_save_image(path.as_ptr()) } == 1,
        )
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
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
    let runtime = runtime().ok_or_else(|| "The screenshot folder could not be read".to_string())?;
    Ok(json!({ "displayPath": runtime.display_folder() }))
}

#[tauri::command]
pub fn capture_bar_owns_clipboard() -> bool {
    runtime().is_some_and(|runtime| runtime.owns_clipboard())
}

#[cfg(test)]
mod tests {
    use super::*;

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
