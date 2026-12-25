# Screenshot capture bar — LLD

Version: 1.1.2 · Note on test files of the 1.0.190 window named here, 2026-12-25. Earlier: 1.1.1 · 2026-11-28 · As built — see "As-built changes" at the end. Earlier: 1.0.0 · Implements `docs/hld/screenshot-capture-bar.md` (HLD §n) and `API-CONTRACT.md` → Screenshot capture bar (C-1 `capture_bar_settings`, C-2 `capture_bar_settings_save`, C-3 `capture_bar_screenshot_folder`).

Test files (2026-12-25): tests named here that are no longer in the tree were the 1.0.190 window's. They were migrated to the redesigned window and deleted; `docs/parity/test-migration/README.md` lists each one with the test files that hold its cases now.

## File map

| # | Path | Change | Ref |
|---|---|---|---|
| 1 | `src-tauri/src/capture_bar/settings.rs` (new) | `CaptureBarSettings`, `CaptureBarSettingsUpdate` (serde strict, validated `apply`), load/save `capture-bar.json` (atomic write, defaults on unreadable file, never overwrite it) | C-1, C-2, HLD §6 |
| 2 | `src-tauri/src/capture_bar/stack.rs` (new) | `Card`, `CardState {Compressing, Ready, Failed, AlreadyOptimal}`, `CardStack`, `Event {Captured, Compressed, Failed, HoverEnter, HoverLeave, MenuOpen, MenuClose, Dismiss, Tick}`, `Effect {Show, Update, Close, RunJob, …}`, pure `step(&mut CardStack, now_ms, Event) -> Vec<Effect>`; `MAX_CARDS = 3` | HLD §4, P-001 |
| 3 | `src-tauri/src/capture_bar/filters.rs` (new) | `is_candidate(path, meta) -> bool` (extension, hidden, size bounds), `has_our_marker(xattrs)`, `is_screen_capture(xattrs)`, `trim_copied_text(&str) -> Option<String>` (None when unchanged or whitespace-only), `screenshot_file_name(now)` | HLD §3, §5 |
| 4 | `src-tauri/src/capture_bar/originals.rs` (new) | `backup(card_id, path)`, `replace_verified(path, bytes, decode_ok)`, `restore(card_id, path)`, `prune(dir, now, days)`; writer trait so tests inject a failing write | HLD §5, P-002, P-003 |
| 5 | `src-tauri/src/capture_bar/media.rs` (new) | `operations_for(AutoAction or MenuAction) -> Vec<Value>` (typed op JSON: `image-optimize {quality}`, `image-convert {targetFormat}`, `image-resize`, `image-fit-size`, `image-strip-metadata`, pipeline run); `run_job(sidecar, native_token, path, ops) -> Result<Vec<u8>, CaptureError>` via `file-selections` → `media-jobs` → poll (350 ms, 60 s cap) → artifact | HLD §2, §5 |
| 6 | `src-tauri/src/capture_bar/sources.rs` (new) | folder watcher (`notify` FSEvents, stability check, location from `com.apple.screencapture`), clipboard watcher thread (changeCount 500 ms, image/text branches, marker type), shortcut entry `on_capture(path)` | HLD §3 |
| 7 | `src-tauri/src/capture_bar/mod.rs` (new) | `CaptureBarRuntime` (Mutex<CardStack>, settings, sidecar), effect executor, Swift callback `capture_bar_action(json)`, tick thread (100 ms while any card is visible), Tauri commands C-1…C-3 | all |
| 8 | `src-tauri/macos-capture-bar.swift` (new) | `CaptureBarPanel: NSPanel` per card; preview / detail views; `NSTrackingArea` hover → `canBecomeKey` only while hovered; key equivalents ⌘C ⌘S ⌘E ⌘K ⌘A ⌘Z ⌘D Space ⌘⌫ Esc; `NSMenu` from the menu model; `QLPreviewPanel`; `NSDraggingSource` file drag; `NSSavePanel`; C exports `officekit_capture_bar_show/update/close`, callback registration | HLD §2 |
| 9 | `src-tauri/build.rs` | compile + rerun-if-changed for `macos-capture-bar.swift` | — |
| 10 | `src-tauri/Cargo.toml` | `notify = "8"` (macOS FSEvents backend); `objc2-app-kit` features `NSPasteboardItem`, `NSImage` if needed | — |
| 11 | `src-tauri/src/lib.rs` | `screenshot_capture`: when bar enabled + shortcut source on, save into the screenshot folder and hand to `capture_bar::on_capture`; register commands; manage runtime at setup; start/stop sources on settings change | HLD §3 |
| 12 | `src-tauri/src/license_gate.rs` | classify C-1…C-3 as `Paid`; gate test rows | HLD §6 |
| 13 | `src-tauri/src/workspace_native.rs` | expose a crate-visible `register_selection(paths, …)` reused by `media.rs` (no behaviour change for drops) | HLD §2 |
| 14 | `assets/officekit-media.js` | remove JS clipboard polling; Automations clipboard toggle calls `capture_bar_settings_save({sources:{clipboard}})`; bypass-once kept via a native flag | HLD §3 |
| 15 | `index.html`, `assets/officekit-screenshot.js` | Capture bar settings section in the Screenshot tool per mock (toggles, selects, corner segment; 0 buttons); listen for `capture-bar-edit` to load a file into the editor (Crop selects crop tool) | AC-11 |
| 16 | `API-CONTRACT.md` | new Screenshot capture bar section (C-1…C-3, DTO) — 1.97.2 → 1.98.0 | — |
| 17 | docs | `docs/TOOL-GUIDE.md`, `docs/TESTING.md` (installed-Mac checklist), `docs/hld/media-toolkit.md` (clipboard watcher moved native), `docs/VERSION-HISTORY.md` rows; `DESIGN_SYSTEM.md` floating card note; delete `design/mocks/screenshot-capture-bar.html` and keep the decision in `review/…/requirements.md` + this LLD | AGENTS.md |

## Interfaces

```rust
pub struct Card { id: Uuid, source: Source, path: PathBuf, input_bytes: u64, output_bytes: Option<u64>,
                  state: CardState, shown_at_ms: u64, deadline_ms: Option<u64>, hovered: bool, menu_open: bool }
pub fn step(stack: &mut CardStack, now_ms: u64, event: Event, close_after_ms: Option<u64>) -> Vec<Effect>;
pub fn trim_copied_text(text: &str) -> Option<String>;
pub fn replace_verified(target: &Path, bytes: &[u8], w: &dyn Writer) -> Result<(), CaptureError>;
```

Swift ⇄ Rust: `CardView {id, imagePath, name, format, sizeLabel, savingLabel, dims, state, timerFraction, corner, index, menu:[MenuItem]}`; action `{cardId, action: "copy"|"save"|"edit"|"crop"|"aggressive"|"restore"|"quicklook"|"compare"|"dismiss"|"hover-enter"|"hover-leave"|"menu-open"|"menu-close"|"convert:<fmt>"|"downscale:<pct>"|"compression:<preset>"|"fit:<bytes>"|"strip"|"pipeline:<uuid>"|"finder"|"settings"}`. Rust validates every action string against the allowlist and the card id against the stack; unknown → ignored.

## Error handling

`CaptureError` → fixed card messages: "Couldn't compress — original kept", "File is over 64 MB", "File changed while compressing", "Screenshot folder unavailable", "Original no longer available". Never a path or OS error text.

## Test plan hooks (Rust unless noted)

- `stack`: timer closes exactly at delay, not at delay − 1 ms; hover pauses, leave restarts full delay; menu pauses; Never has no deadline; 4th card closes oldest; dismiss closes only that card; Failed card still auto-closes; compressing card has no deadline.
- `filters`: extensions, hidden files, marker skip, screen-capture flag; trim cases (leading, trailing, both, inner kept, whitespace-only → None, NBSP/tabs/CRLF, 1 MiB bound).
- `originals`: backup then replace; injected failing write leaves original byte-identical and no temp file; restore byte-identical; prune boundaries; larger result discarded.
- `settings`: defaults; each invalid field refuses the whole update; unknown field rejected; unreadable file → defaults, file untouched.
- `media::operations_for`: every menu action maps to a valid typed op JSON (checked against `/api/media-capabilities` ids in a Python contract test `tests/test_capture_bar_ops_unittest.py`).
- `license_gate`: C-1…C-3 Paid.
- Playwright `ui-tests/screenshot-capture-bar.spec.mjs`: section renders, toggles save via mocked invoke, button count 0.
- Manual: `docs/TESTING.md` installed-Mac checklist.

## As-built changes (1.1.0)

- `src-tauri/src/capture_bar/runtime.rs` (new) holds `CaptureBarRuntime`, the effect executor, the tick, folder, clipboard and prune loops, the Swift callback and the four commands. `mod.rs` only declares the modules. Tauri commands are registered as `capture_bar::runtime::*`.
- `src-tauri/macos-capture-clipboard.swift` (new) is a pasteboard bridge: change count, kind (plain text only / image / other), copy and set text with a change-count guard, save the image as PNG, and set the image with the marker type.
- No `notify` dependency. `sources.rs` polls the folder's mtime every 400 ms and lists it only on change. Cargo gains `libc` (xattrs) and the `uuid` `serde` feature.
- `officekit/engines/engine_media_models.py` and `engine_media_optimizer.py`: `image-optimize` option `lossyPng` (strict bool) quantizes PNG input. Tests: `tests/test_media_optimizer_unittest.py` (`lossy_png` cases) and `tests/test_capture_bar_ops_unittest.py` (every operation `media.rs` sends validates).
- `assets/officekit-media.js`: the clipboard loop skips while `capture_bar_owns_clipboard` is true (row 14 changed from "remove the loop").
- `assets/officekit-capture-bar.js` (new) holds the settings section (row 15). `index.html` listens for `capture-bar-edit` (loads the capture into the editor; Crop selects the crop tool) and `capture-bar-settings`.
- `src-tauri/src/license_gate.rs`: the classification test now scans module folders too, so commands under `src/capture_bar/` are covered.
- `CaptureError`: `TooLarge` shows on a card for files over 64 MiB; `Changed` stops auto-compress from overwriting a file edited meanwhile. `FolderUnavailable` was dropped.
- 1.1.1 (simplify pass): the card shows before anything slow runs. Dimensions (PNG IHDR header, `sips` fallback) and the pipeline list are read on the compress thread. `media.rs` registers the file through `workspace_native::register_file_intake` (row 13: reused as-is, not a new helper). The first originals prune runs on the prune thread, not at launch. `CaptureBarSettings::{shortcut_on, folder_on, clipboard_on, trim_on}` hold the "bar on and source on" rule.

## Checkpoint commits

1. `feat(capture-bar): settings DTO and store` (1, 16) · 2. `feat(capture-bar): card state machine and filters` (2, 3) · 3. `feat(capture-bar): originals and media job client` (4, 5, 13) · 4. `feat(capture-bar): folder, clipboard and shortcut sources` (6, 7, 10, 11, 12, 14) · 5. `feat(capture-bar): native floating panel` (8, 9) · 6. `feat(capture-bar): Screenshot tool settings section` (15) · 7. `docs(capture-bar): guide, testing checklist, version history` (17).
