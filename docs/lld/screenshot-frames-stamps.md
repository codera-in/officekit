# Screenshot editor: click-to-place stamps and gradient frames (LLD)

Version: 1.0.0 · 2026-12-12 · Build plan for `docs/hld/screenshot-frames-stamps.md`, acceptance SF-1 … SF-9.

## File map

| Path | Change | Ref |
|---|---|---|
| `officekit/engines/engine_screenshot_editor.py` | `STAMP_*` and `FRAME_*` constants; `ScreenshotFrameSizeError`; stamp validation takes 1–2 points and `size`; `frame` validated as last op with framed size and work limits; `_draw_stamp` (one painter, scaled by size / 24) replaces both stamp blocks; `apply_frame` with `_frame_gradient`, `_rounded_mask`, `frame_padding`, `frame_corner_radius`. | SF-1, SF-3, SF-7, SF-9 |
| `app.py` | `ScreenshotStampRequest.points` 1–2 and `size`; `ScreenshotFrameRequest`; frame must be last in `ScreenshotEditRequest`. | SF-9 |
| `assets/officekit-screenshot.js` | `STAMP_NAMES`, `STAMP_SIZE_AT_800`, `STAMP_CLICK_TRAVEL`; `officekitScreenshotStampPreset`, `stampOperation`, `stampPadding`; click branch in `finishGesture`; no candidate for Stamp; one-point stamp hit, resize and restyle; Enter places a stamp; `STRIP.stamp = ['stampsize']`, `STRIP.frame = ['frame']`; Size buttons; F shortcut; Frame takes no canvas gesture; `repositionLayers` places the frame backdrop. | SF-1 … SF-5 |
| `assets/officekit-screenshot-frame.js` (new) | Presets, remembered settings, `frameOperation`, swatch strip, backdrop preview, framed size readout, `open` / `reset` / `choose`. | SF-5 … SF-8 |
| `index.html` | Rail button, stamp picker names, `screenshot-strip-stampsize`, `screenshot-strip-frame`, shortcut sheet, `frame: null` state, open-on-tool, validator (frame last, stamp points and size), API client type list, export appends the frame (Copy uses the same list), clear resets it, script tag. | SF-4 … SF-7 |
| `assets/officekit-workspace.js` | `officekitRenderScreenshotExact` re-renders the frame readout and preview. | SF-6 |
| `scripts/build-ui-assets.mjs` | Ships the new script. | — |

## Interfaces

- `stampOperation(stamp, [x, y], size, width, height) → {type:'stamp', stamp, x, y, width, height, points:[[x, y]], size}`; throws "Choose a stamp." / "Click where the stamp should go." / "Choose an image first."
- `officekitScreenshotStampPreset('S'|'M'|'L', shortSide) → px`.
- `officekitScreenshotFrameOperation() → {type:'frame', preset, padding, corners, shadow} | null`.
- `ScreenshotEditorEngine.apply_frame(image, frame, Image, ImageDraw, ImageFilter) → RGB image`.

## Tests

| Test | Covers |
|---|---|
| `tests/test_screenshot_frames_stamps_unittest.py` | Badge size and centre, default size unchanged, every stamp kind, invalid stamps; frame padding, defaults, gradient stops, presets, corners, shadow, transparency, crop + rotate, JPEG/WebP, invalid frames, pixel, side and work limits; HTTP accept/refuse/message. |
| `tests/test_screenshot_editor_unittest.py` | Updated: one point is valid, zero or three are not. |
| `tests/screenshot-objects.test.mjs` | Click places and keeps the tool; checklist; click over a mark; 6 px wander; drag callout with size; presets; `stampOperation` clamps; Size buttons for new and selected stamps; hit, move, resize; Enter; strip, title and hint; Frame gesture-free and F; backdrop re-placed with layers. |
| `tests/screenshot-frame.test.mjs` | Swatches and engine colours match; choose / None; padding, corners, shadow; out-of-date save; no image; remembered and None remembered; bad or blocked storage; reset; preview geometry; readout; export appends the frame (Copy too); validator; API client; markup; dock still Copy and Save; script shipped and wired. |

## Checkpoints

One branch, `feat/screenshot-frames-click-stamps`: engine and API, then the editor, then docs.
