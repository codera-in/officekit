# Copy text (OCR) — low-level design

**Version:** 1.0.0 · New: files, interfaces and tests for Copy text, 2026-12-13. Design: [docs/hld/ocr-copy-text.md](../hld/ocr-copy-text.md).

## Files

| Path | Change |
| --- | --- |
| `src-tauri/macos-vision-ocr.swift` | `--text` mode: accurate recognition, language correction, automatic language; `lineRect`, `dominantLanguageCode`, `encodeTextOutput` (4 MiB cap). Output `{width, height, lines[{text, x, y, width, height}], language}`. |
| `officekit/engines/engine_macos_ocr.py` | `recognize_text(image, …)` runs the helper with `--text` (30 s); `parse_text_output` validates keys, sizes and boxes. |
| `officekit/engines/engine_image_text.py` | `read_image_text(content, recognizers=None)`: open (EXIF, 40 MP cap), run the reader chain, group words into lines (`SAME_LINE_OVERLAP` 0.5), clamp boxes, apply the text and line caps. `ImageTextRecognitionUnavailable`, `ImageTextRecognitionError`. |
| `officekit/routes/image.py` | `POST /api/image-texts` in a threadpool; `ImageText`/`ImageTextLine` models; 503/422/415/413 mapping; body limit. |
| `officekit/mcp/registry.py`, `assets/agent-skill/SKILL.md`, `docs/MCP-AGENT-SUPPORT.md` | `image read-text`. |
| `assets/officekit-image-text.js` | `officekitImageText`: `readImageText(blob, fetch)`, `validResult`, `languageName`, `summary`, `chosenText`, `UNAVAILABLE`, `FAILED`. |
| `assets/officekit-screenshot-text.js` | `officekitScreenshotCopyText`: `activate`, `deactivate`, `copy`, `choose`, `lineAt`, `linesIn`, `state`. Overlay canvas `#screenshot-text-overlay`; capture-phase pointer and key handlers; staleness check on `original` and `operations`. |
| `index.html` | Rail button `#screenshot-tool-copy-text` (scan-frame SVG), strip `#screenshot-strip-text`, dock group `#screenshot-text-actions`, shortcut sheet row G, script tags; `officekitScreenshotSetTool` ends Copy text. |
| `assets/officekit-screenshot-remove-bg.js` | Remove background ends Copy text before it starts. |
| `assets/officekit-slice-image.js`, `assets/officekit-slice-image.css` | View `image-text` (Inspect), drop and paste, editable result, Copy text and Download .txt. |
| `officekit/tool_catalog/image.py` | Search entry `image_text` with OCR keywords and the `ok-scan-text` icon. |
| `assets/officekit.input.css` | `.fa-solid.ok-scan-text` draws the scan-frame icon with a CSS mask wherever a catalogue icon is shown. |
| `src-tauri/src/capture_bar/media.rs` | `Sidecar::read_text`: multipart POST (64 MiB file, 45 s, 8 MiB reply); `TextError::{Unavailable, Failed}`. |
| `src-tauri/src/capture_bar/runtime.rs` | `copy-text` action on its own thread; `CardInfo.text_note`, `reading_text`; `copy_text` messages. |
| `src-tauri/macos-capture-bar-logic.swift`, `src-tauri/macos-capture-bar.swift` | `captureBarFileMenu` with Copy text; ⌘T while hovered; the card shows its message. |
| `scripts/build-ui-assets.mjs` | Ships the two new scripts. |

## Errors

| Case | Route | Editor | Images | Capture bar |
| --- | --- | --- | --- | --- |
| No reader | 503 | Hint "Text reading isn't available on this Mac.", tool leaves | Dock error, same text | "Text reading isn't available" |
| Unreadable image or reader failure | 422 | Hint with the route's message | Dock error | "Couldn't read the text" |
| No text | 200, no lines | "No text found in this image.", Copy text disabled | Same, both buttons disabled | "No text found" |
| Clipboard refused | — | "Clipboard access failed." | Same | "Couldn't copy the text" |

## Tests

- Swift: `node scripts/run-macos-vision-ocr-tests.mjs` (arguments, line boxes, language, output cap, an end-to-end `--text` run); `node scripts/run-macos-capture-bar-tests.mjs` (menu order, ⌘T, notes).
- Python: `tests/test_image_text_unittest.py` (engine, parser, runner, real helper when built, route, DTO bounds); `tests/mcp_tool_coverage_unittest.py`.
- Rust: `cargo test capture_bar` (multipart body, limits, 503 mapping, clipboard refusal, timeout, notes).
- Node: `tests/image-text.test.mjs` (client contract and errors, editor tool behaviour, markup, Images view and its button counts) and the pinned lists in `tests/image-tools-ui.test.mjs`, `tests/search-only-catalogue.test.mjs`, `tests/screenshot-editor-ui.test.mjs`, `tests/screenshot-frame.test.mjs`.
- Browser: `ui-tests/image-text.spec.mjs` (route faked) and `ui-tests/remove-background.spec.mjs` (rail order).
