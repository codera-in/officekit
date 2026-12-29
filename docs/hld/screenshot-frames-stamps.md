# Screenshot editor: click-to-place stamps and gradient frames (HLD)

Version: 1.2.1 · A padding, corners or shadow click after an undone frame brings the last preset back, 2026-12-29. Earlier: 1.2.0 · A frame change is one undo step, 2026-12-29. Earlier: 1.1.1 · 2026-12-12 · Review round 1: placed stamps move and resize from their centre and size; the frame preview clears the canvas panel; the work-limit message; follow-up noted for the preview room. Earlier: 1.1.0 · Adds Auto crop (approved mock `screenshot-auto-crop`, SF-10 … SF-12) and the shared current-image helper. Earlier: 1.0.0 · Approved mock `screenshot-frames-stamps` (removed after approval); acceptance SF-1 … SF-9 in `docs/PRD.md` → Screenshot frames and click-to-place stamps acceptance; decision record in `docs/ARCHITECTURE.md` (2026-12-12).

## 1. Problem and scope

- **Stamps did not stamp.** A stamp was only a directional callout: two points, from the badge to a target. A click without a drag was refused ("Draw at least two distinct points."), so choosing ✓ and clicking did nothing.
- **No frames.** There was no way to put a screenshot on a backdrop for sharing.

In scope: a click places a stamp; Size S/M/L for stamps; a Frame tool with nine presets, padding, corners and shadow, included by Copy and Save. Out of scope: custom gradient colours, wallpapers, aspect ratios, and the capture bar's pipelines.

## 2. Current state (before)

- `assets/officekit-screenshot.js`: tools, gestures, hit tests, the options strip (`STRIP`), and operation geometry. `stamp` was in `PATH_MARKS` and went through `pathOperation`, which needs two distinct points.
- `index.html`: rail and strip markup, the editor state (`officekitScreenshot`), the client validator, the API client and Copy/Save (`officekitScreenshotOperationsForExport`).
- `assets/officekit-workspace.js`: `officekitRenderScreenshotExact` renders the preview through the engine.
- `officekit/engines/engine_screenshot_editor.py`: validates and draws every operation; the stamp painter was written twice (1x pass and 3x anti-aliasing pass) for the 24 px badge.
- `app.py`: request models (`ScreenshotStampRequest`, `ScreenshotEditRequest`), and the `/api/screenshot/edit` route. Agents reach it as `screenshot-edit` (`officekit/mcp/registry.py`), whose options come from `ScreenshotEditRequest.operations`.

## 3. Contract surface

`POST /api/screenshot/edit` (API-CONTRACT 1.119.0). No new route.

| Operation | Change |
|---|---|
| `stamp` | `points`: 1 or 2 (was exactly 2). One point draws the badge there; two draw the callout. New optional `size`, the badge diameter, 12–256 px, default 24 (the old fixed size, so existing callouts draw byte for byte as before). |
| `frame` (new) | `preset` (`sunset`, `ocean`, `mint`, `amber`, `sky`, `peach`, `graphite`, `dusk`), `padding` `S`/`M`/`L` (default `M`), `corners` 0/12/24 (default 12), `shadow` boolean (default true). Must be the last operation. |

Errors: every invalid field is the existing generic 422. A frame whose result would pass 40,000 px a side, 40 million pixels or the 60 million pixel work limit is a 422 with its own message: "The framed image would exceed 40 million pixels. Choose a smaller padding or crop first."

No data model or storage change, and no tenancy surface (local, single-user desktop). The remembered frame choice is a per-viewer convenience in `localStorage` (`officekit.screenshot.frame`), read in a try/catch.

## 4. Flows

**Stamp click.** pointerdown with Stamp records the press (no candidate mark, so a click over a mark still stamps). pointerup with ≤ 6 screen px of travel → `stampOperation(stamp, press point, size)` → one-point op with a box of the badge plus 2 px, clamped to the frame → `commit` (one undo step) → tool stays Stamp. More travel → the callout path as before, with `size`.

**Frame.** Choosing Frame (or F) calls `officekitOpenScreenshotFrame`, which applies the remembered choice if the image has no frame. Swatches, Padding, Corners and Shadow call `choose`, which updates `officekitScreenshot.frame`, remembers the choice, marks an earlier saved file out of date and re-renders. Each change pushes `{ framed: true, frame: <before> }` on the undo stack (choosing the same again pushes nothing). Undo and Redo hand that entry to `officekitRestoreScreenshotFrame`, which changes the frame and the strip without drawing the image again and without touching the remembered choice; opening the tool right after undoing a frame leaves it off, and a padding, corners or shadow click then brings the last preset back. The preview is a backdrop `div` behind the canvas (z-index −1 in an `isolation: isolate` stage), sized from the canvas's on-screen box and re-placed with the overlay layers; the canvas gets the scaled corner radius and a CSS shadow. Copy and Save call `officekitScreenshotOperationsForExport`, which appends `officekitScreenshotFrameOperation()`.

**Engine frame.** After every other operation: padding = round(share × longer side); a 135° gradient from two resized ramps blended by `height / (width + height)` and mapped through a 256-entry colour table (any number of stops); a shadow blurred at ≤ 1024 px and scaled up; a round-corner mask with only the corner tile supersampled; the image pasted with that mask (times its own alpha). The result is opaque RGB, so every format carries it the same way.

## 4a. Auto crop

Owner, 2026-12-12: "also can u auto detect borders if possible" → "Auto crop as a Crop option", same PR; mock `screenshot-auto-crop` approved ("Approved, build it").

- **Where it runs.** In the page (`assets/officekit-screenshot-autocrop.js`), not the engine: no new route, no agent tool to add, and the result is only a proposal the user adjusts. The scan reads `officekitScreenshotCurrentImage()` (the original, or a fresh PNG render of the edits) through `createImageBitmap` and a canvas, at most 4096 px on the longer side; a scaled box is widened outwards to whole image pixels.
- **Rule.** `contentBox(rgba, width, height)` classifies each side's outer line as clear (alpha < 230 on 99.5 % of it), plain colour (the dominant colour, ±12 per channel, on 99.5 %), or content. Clear sides are accepted; a colour side only when a neighbouring side's outer line is the same colour. Rows are trimmed first across the full width, then columns between the trimmed rows. Under 8 px left, or nothing trimmed, is null.
- **Flow.** Auto (chip or ⇧C, capture phase so C still selects Crop) → leaves Remove background → switches to Crop → scans → `officekitSetScreenshotPendingCrop(box, true)` (clamps, Ratio Free, presses the chip) → the existing Apply crop / Enter / Esc path. A token, the original and the operations are checked after the await, so a stale scan is dropped; one runs at a time.
- **Current image fix.** Remove background used `lastExport` as the current image; the frames change made Save write the framed file there. Both now use `officekitScreenshotCurrentImage()`, and `lastExport` is only read to send the saved file on (Media Toolkit).

## 5. Pitfalls check

- **P-002 (native behaviour tested only through helpers):** not native, but the same lesson applies: the tests drive the real pointer handlers, strip buttons and export function, not only `stampOperation` and `frameOperation`.
- **P-004 (a saved file read back as the working image, new):** the Remove background fix above; recorded with its regression tests.
- **P-003 (layout at one size):** the strip gained controls; at 1100 px the Frame strip's swatches collapse through the existing `fitStrip` order, and the backdrop is sized from the canvas at any zoom.

## 6. Risks

- The CSS preview is close to, not identical with, the saved frame (shadow softness). The saved image is the engine's.
- The preview reserves room around the canvas from the stage size, so with a frame on the working canvas is smaller than the framed image needs (UX-4, follow-up: fit the canvas to the framed size).
- A very large capture with L padding can pass 40 million pixels; the named 422 tells the user to choose a smaller padding or crop.
