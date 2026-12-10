# Screenshot capture bar

Version: 1.3.4 · Mask PII: the hover card is 300 × 368 pt with a `Privacy: Off | Mask PII` row and ⌘M (see `docs/hld/screenshot-mask-pii.md`), 2026-12-10. Earlier: 1.3.3 · PR #10 review round 3: in-place replace by atomic exchange (RENAME_SWAP) checked on the displaced file, retirement by private move then check, identity from the staged file, backup bound to the adopted file; §5 and §8 describe one replacement contract, 2026-11-28. Earlier: 1.3.2 · PR #10 review round 2: file ownership by identity (device, inode, size, modified time) replaces the hidden-claim commit; Restore and Convert conflicts described separately; cleanup routes keep no native deadline, 2026-11-28. Earlier: 1.3.1 · PR #10 review: no-overwrite commit — automatic actions claim the card file before replacing it, new names and restores are created only if free at the moment of the move, 2026-11-28. Earlier: 1.3.0 · PR #9 review: card capture exclusion is best effort (macOS 15+ may still capture it), restore refuses a reused name, Lossless per format, decode check on results, request deadlines, 2026-11-28. Earlier: 1.2.0 · 2026-11-28 · Review round 1: busy-card refusal in the state machine, ordered panel events, original-based Downscale, shared clipboard skip list with clipboard history, licence pause, as-built settings list and extra hover keys (see §1a and §3). Earlier: 1.1.0 · As built: `image-optimize` gains opt-in `lossyPng` (PNG palette quantization), the folder watcher polls the folder's modification time instead of adding `notify`, the Media Toolkit clipboard loop pauses instead of being removed, HEIC conversion uses `sips`, and auto-compress refuses a file changed meanwhile. Earlier: 1.0.0 · Approved mock `design/mocks/screenshot-capture-bar.html` (owner: "mock approved.."); option A, native panel (ADR in `docs/ARCHITECTURE.md`). Acceptance: `docs/PRD.md` → Screenshot capture bar acceptance (AC-1 … AC-12).

## 1. Problem and scope

After a screenshot, people want a smaller file and a quick next step (copy, save, convert, edit) without leaving the app they are in. Today the OfficeKit shortcut brings the whole main window forward, and ⌘⇧3/4/5 screenshots and copied images get nothing.

In scope: a floating preview card per capture; hover detail card with Copy/Edit and shortcuts; auto-close; native right-click menu; auto-compress with a 7-day original backup; three capture sources; trimming whitespace from copied plain text; a Capture bar settings section in the Screenshot tool. macOS only.

Out of scope (v1): AirDrop, upload/Dropshare, Shortcuts, shelf, video/PDF captures, Windows/Linux.

No tenancy, database or hosted service: this is a single-user local desktop feature. Settings belong to the local macOS user.

## 1a. Approved UI (owner "mock approved..", 2026-11-28; the mock file was removed after approval)

- **Default card (0 buttons):** only the screenshot, 220×138, in the chosen corner, with a pill "412 KB −77%" (or "Compressing…"). A 3 pt blue line counts down the auto-close. Older captures stack away from the corner at 176×110, up to 3.
- **Hover (2 buttons):** the card grows in place, anchored to the corner, to a 300 pt detail card: image, name, format badge, "1.8 MB → 412 KB −77%", dimensions, **Copy** (primary) and **Edit**, × to dismiss, and the shortcut legend (⌘C Copy · ⌘S Save as · ⌘E Edit · ⌘K Crop · ⌘A Aggressive · ⌘Z Restore · Space Quick Look · ⌘⌫ Dismiss). The timer pauses and restarts in full on leave. Since 2026-12-10 the card is 300 × 368 pt with a third segmented row, `Privacy: Off | Mask PII` (⌘M); see `docs/hld/screenshot-mask-pii.md`.
- **Right-click (0 buttons, native menu):** Dismiss, Restore original, Quick Look, Compare with original · File: Save as…, Copy to clipboard, Show in Finder · Edit: Open in Screenshot Editor, Crop and resize… · Transform: Aggressive optimisation, Downscale ›, Compression ›, Convert to ›, Fit under size › · Advanced: Strip metadata, Run pipeline › (hidden with no image pipelines) · Capture bar settings….
- **Settings (0 buttons):** a Capture bar section in the Screenshot tool with switches (Show the capture bar, OfficeKit capture shortcut, macOS screenshots, Images copied to the clipboard, Trim copied text) and selects (Auto-compress, Close the preview after 6/3/10 s/Never, Keep originals 7/1/30 days), plus a corner segment. Every change saves immediately. As built (1.2.0, accepted in review): the Auto-compress select lists "Compress, keep format", one "Compress and convert to JPEG / WebP / AVIF / HEIC" entry per format (no PNG entry, which would repeat "keep format"), one "Run pipeline: <name>" entry per saved image pipeline (owner: "Run a saved pipeline"), and "Off — just show the preview", in place of the mock's single "Compress and convert to…" plus a follow-up picker. The shortcut row's hint names the shortcut chosen on the same screen. With the bar off, every other row dims. The section is hidden off macOS.
- **Extra hover keys (owner, 2026-11-28: "Keep them"):** ⌘F Show in Finder and ⌘1/⌘2/⌘3 Convert to JPEG/WebP/AVIF, beside the legend's keys. Older cards rest at 0.85 opacity. A failed or "Already optimal" card's pill truncates to the card width; the hover card shows the full message.
- Sharing (AirDrop, Dropshare, Shortcuts) is deliberately left out.

## 2. Components

```
macOS sources                     Rust  src-tauri/src/capture_bar/ (module)       Python sidecar (unchanged)
─────────────                     ─────────────────────────────────              ───────────────────────────
OfficeKit shortcut ─┐             runtime.rs  CaptureBarRuntime                   POST   /api/file-selections
Screenshot folder ──┼─► Capture ─►  settings.rs (capture-bar.json)                 POST   /api/media-jobs
  (mtime poll 400 ms)│  events      stack.rs CardStack ── step(now, event) ─► fx   GET    /api/media-jobs/{id}
Clipboard watcher ──┘               originals.rs (App Support, 0600, 7 days)       GET    /api/media-artifacts/{id}
  (changeCount, 500 ms)             media.rs Sidecar (job client)                  DELETE /api/file-selections/{id}
                                    sources.rs · filters.rs (pure)
                                         │  show / update / close (JSON over C FFI)
                                         ▼
                                  Swift  src-tauri/macos-capture-bar.swift
                                    CaptureBarPanel (NSPanel, non-activating) per card
                                    hover tracking · NSMenu · QLPreviewPanel · drag-out · NSSavePanel
                                         │  user action (JSON over C callback)
                                         └──────────────► Rust handles it ──► effects
Main webview: Screenshot tool → Capture bar settings section (0 buttons); "Edit" opens the existing Screenshot Editor.
```

- **Rust owns state and decisions.** Every card lives in one `CardStack` inside `CaptureBarRuntime`. Timer, hover pause, menu pause, stacking limit and dismissal are one pure function `step(stack, now, event) -> Vec<Effect>`, unit-tested at each boundary (P-001).
- **Swift only draws and reports.** It receives a bounded `CardView` JSON (id, image path, labels, sizes, state, timer fraction, menu model) and sends back `{cardId, action}`. It never decides when to close.
- **Media work reuses the queue.** The file is registered through the existing native `file-selections` grant (as `register_media_drop` does), then a normal typed job runs `image-optimize` / `image-convert` / `image-resize` / `image-fit-size` / `image-strip-metadata` or a saved pipeline's operations. No new Python routes. One engine change: PNG `image-optimize` was lossless only (a re-save that barely shrinks a screenshot), so it gains an opt-in `lossyPng` option that palette-quantizes like pngquant (256 colours at quality ≥ 82, 128 at ≥ 60, dithered, alpha kept). The Media Toolkit does not set it, so its behaviour is unchanged. HEIC output is not an `image-convert` target, so Convert to › HEIC uses macOS `sips`.

## 3. Capture sources

| Source | Detection | Loop guard |
|---|---|---|
| OfficeKit shortcut | `screenshot_capture` keeps running `screencapture -i`. With the bar on, the capture is saved into the screenshot folder as `Screenshot YYYY-MM-DD at HH.MM.SS.png` and a card opens instead of the main window. Bar off: unchanged behaviour. | The folder watcher ignores a path the shortcut path already announced. |
| Screenshot folder | Every 400 ms the folder from `com.apple.screencapture` `location` (else `~/Desktop`) is checked for a new modification time, and listed only when it changed or a file is still settling (no new dependency). Files there at start are never reported. A file counts when it is new, PNG/JPEG/HEIC/TIFF, not hidden, carries `kMDItemIsScreenCapture`, and its size is stable across two reads 250 ms apart. Location re-read on settings change and every 60 s. | Files OfficeKit writes get the xattr `app.officekit.capture-bar` and are skipped. |
| Clipboard | One native watcher polls `NSPasteboard.changeCount` every 500 ms (pixels read only after a change). Image → private temp file → card. Plain text → trim (§5). | Items OfficeKit writes carry the pasteboard type `app.officekit.capture-bar`. |

The Media Toolkit's own opt-in clipboard monitoring (JavaScript, in the main window) stays as it is, but pauses while the capture bar owns the clipboard (`capture_bar_owns_clipboard`), so one image is never compressed twice; its screen then says "Copied images go to the capture bar". The capture bar's watcher is native, so it also works while the window is hidden.

Clipboard history (`macos-global.swift`) is a second native pasteboard poller. The two share one skip list, `globalConcealedPasteboardTypes` in `macos-global-logic.swift`: history ignores writes carrying `app.officekit.capture-bar` (a trimmed text or a compressed image put back), and the capture bar ignores concealed, transient and auto-generated writes, which covers a clipboard-history paste and password managers. History therefore keeps what the user copied (untrimmed); what pastes next is the trimmed text.

**Review round 1 changes (1.2.0):** a second action on a busy card is refused inside `stack::step` (`Working` on a `Compressing` card is a no-op), so the menu and the keys get one answer; panel events go through one ordered worker; Downscale scales the original's dimensions; each replace uses its own temporary name and keeps the user's permissions, screen-capture flag and Finder tags; the file-selection grant is released after each job; a saved settings file with out-of-range values loads the defaults; the bar takes no new captures and trims nothing while the licence is not Active (owner: "Pause it"); off macOS the runtime does not start.

## 4. Card lifecycle

```
captured ─► Compressing (timer not running) ─► Ready (timer runs) ─► closed
                 │ failure ─► Failed ("Couldn't compress — original kept", timer runs)
hover enter ─► paused ; hover leave ─► full delay restarts ; menu open ─► paused until it closes
4th card ─► oldest closes ; Esc / ⌘⌫ / × ─► closes now ; closeAfter = Never ─► no timer
```

Closing a card only hides it; files and the backup stay. Card state lives in the card; ending a card goes through one `close_card` path.

## 5. Behaviours

- **Auto-compress (default):** `image-optimize` (quality 82) in the same format. A result that is not smaller is discarded and the card shows "Already optimal". Other choices: compress and convert to a format; run a saved image pipeline; off.
- **Replace safely (P-002):** copy the original to `~/Library/Application Support/OfficeKit/capture-originals/<cardId>.<ext>` (0600) first, only while the adopted file is still there unchanged; write the result to a private sibling temp file; verify it fully decodes; set the metadata and the "done" xattr on that temp file (P-003); then publish it as §8 describes. Any failure before publication leaves the user's file untouched and removes the temp file. Ownership, the identity checks and what happens on a conflict are defined once, in §8. A file over 64 MiB gets a card saying "File is over 64 MB" and is not processed.
- **Restore original:** copies the backup back byte-identical and refreshes the card.
- **Transforms:** each menu item runs one typed operation **on the backed-up original**, then replaces the result, so ⌘Z always returns the original. Compression submenu maps to `image-optimize` presets (Lossless / Balanced 82 / Smallest 60 adaptive); Aggressive = Smallest.
- **Clipboard cards:** the compressed image is written back to the clipboard (with the marker) automatically; Save as writes it to a file.
- **Edit / Crop and resize:** open the main window's Screenshot Editor with the result (Crop selects the crop tool).
- **Trim copied text:** only when the pasteboard holds plain text and nothing richer (no RTF/HTML/file URL). Leading/trailing Unicode whitespace is removed; inner text kept; whitespace-only copies are left alone; at most 1 MiB is examined. Written back with the marker type so it is not processed twice.
- **Pruning:** originals older than the setting (1 / 7 / 30 days) are deleted at launch and hourly.

## 6. Contract surface

No new HTTP routes. New native commands (see `API-CONTRACT.md` → Native Tauri IPC commands); a fourth, `capture_bar_owns_clipboard → boolean`, lets the Media Toolkit clipboard loop pause:

| Command | Input | Output | Errors |
|---|---|---|---|
| `capture_bar_settings` | none | `CaptureBarSettings` | — |
| `capture_bar_settings_save` | `CaptureBarSettingsUpdate` (strict, camelCase, unknown fields rejected) | `CaptureBarSettings` | fixed message per invalid field; nothing saved |
| `capture_bar_screenshot_folder` | none | `{displayPath}` (`~/Desktop` form) | `"The screenshot folder could not be read"` |

`CaptureBarSettings`: `{version:1, enabled:bool, sources:{shortcut:bool, folder:bool, clipboard:bool}, autoAction:{kind:"compress"} | {kind:"convert", format:"png"|"jpeg"|"webp"|"avif"|"heic"} | {kind:"pipeline", pipelineId:uuid} | {kind:"off"}, closeAfterSeconds:3|6|10|0, keepOriginalsDays:1|7|30, corner:"top-left"|"top-right"|"bottom-left"|"bottom-right", trimCopiedText:bool}`. Defaults: everything off, compress, 6, 7, bottom-right, trim off. Stored in `capture-bar.json` beside the other app settings; an unreadable file falls back to defaults without being overwritten.

All three commands are classified `Paid` in `license_gate.rs`, like `screenshot_capture`.

## 7. Pitfalls check

- **P-001:** card state is in `Card`; one `close_card`; the timer is the pure `step` function with tests for 0 s, delay − 1 ms, delay, hover pause/resume, menu pause, Never.
- **P-002:** backup first, replace last; failure paths tested with an injected failing writer; a card always closes whatever the save outcome.
- **P-003:** the processed xattr and "done" state are set only after the output is verified.

## 8. Privacy and bounds

Local only. No paths or contents in logs (fixed messages only). 64 MiB input cap; 3 cards max; clipboard text examined up to 1 MiB; backups private (0600) and time-limited. The panel sets `sharingType = .none`, which asks macOS to leave it out of recordings and screen shares; on macOS 15 and later ScreenCaptureKit may ignore it, so this is best effort and checked by hand (TESTING checklist item 6). A job result replaces a file only after it fully decodes (ImageIO; a PDF needs a page and its end marker). Every sidecar request has a 20 s deadline. Restore refuses when another file now has the original's name. Writes never replace or remove a file the card does not own. The card records the identity of the file it adopted or last wrote (device, inode, size, modification time). An automatic action needs that identity unchanged, or it fails as "changed" and touches nothing; a Menu action may write over the user's own edit of that same file (same inode) but never over a different file that took its name, which gets the result under a free name instead. The card's own file is replaced by an atomic exchange (`renamex_np` with `RENAME_SWAP`), and the file that came out is checked: if it is not the card's, the exchange is undone and nothing is lost. The previous file is removed only after it is moved to a private name and found there to be the card's, unchanged; a different file is put back under its name, or a free visible name beside it. Metadata and the marker are set on the staged file before the move, and the identity the card records is the staged file's own. The backup is taken only while the adopted file is there unchanged and must match its size. What remains is an edit written through a handle another app opened earlier, in the instant between the last check and the system call. **Convert** (and any result under a new name) is created with an exclusive rename (`renamex_np` with `RENAME_EXCL`) and picks the next free name when the wanted one is taken, counting symlinks. **Restore** puts the original back under its original name only: it replaces that name when it is still the card's file, creates it when free, and otherwise fails with "Another file now has the original's name", leaving both files as they are. File-intake grants have a 20 s deadline; state-changing routes such as storage cleanup keep none. Lossless is pixel-exact: PNG re-packs, WebP re-encodes losslessly, and the menu hides it for JPEG, AVIF and HEIC.

## 9. Test strategy

Rust unit tests (state machine, filters, trim, settings DTO, replace/backup/restore with a temp dir, prune). Python: none new (existing media tests cover operations). Playwright: Capture bar settings section renders, saves, and shows 0 buttons. Manual installed-Mac checklist (focus never stolen, hover keys, drag-out, menu, Quick Look, Spaces/full-screen, multi-monitor corner) in `docs/TESTING.md`.
