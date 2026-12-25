# Screenshot Editor refresh — LLD

Version: 1.0.2 · Note on test files of the 1.0.190 window named here, 2026-12-25. Earlier: 1.0.1 · Matches the build after review round 1 (text line rule, WebP size error, rotate `quarter_turns`, picker re-parented), 2026-11-29. Earlier: 1.0.0 · 2026-11-29 · Build plan for `docs/hld/screenshot-editor-refresh.md` (HLD), acceptance SE-1 … SE-12.

Test files (2026-12-25): tests named here that are no longer in the tree were the 1.0.190 window's. They were migrated to the redesigned window and deleted; `docs/parity/test-migration/README.md` lists each one with the test files that hold its cases now.

Line numbers refer to `feat/screenshot-editor-refresh` at d96af196. Each slice is one checkpoint commit and must leave `npm test` green.

## Slice 1 — Layout and visibility (SE-1, SE-2, SE-12)

- **`index.html` 2004–2178** (`#tab-screenshot`)
  - Rebuild the markup into the empty state, top row, tool rail, options strip, canvas stage and dock, per HLD §2. Keep every existing id that JS or tests use (`screenshot-canvas`, `screenshot-status`, `screenshot-file-name`, `screenshot-tool-<id>`, `screenshot-capture-bar-settings`), or rename it together with its users.
  - Remove: the More menu, Delete selected, `#screenshot-object-list`, the Pan button, the blur range, the Main/Outer buttons and the two number boxes.
  - Rotate and Clear move into `#screenshot-image-menu`.
- **`assets/officekit.input.css` 341–450, 689–700**
  - Replace the toolbar and options-bar rules with rail, strip and dock rules.
  - Drop `#screenshot-options-bar > *{display:inline-flex}` and the 66vh caps.
  - Add `#tab-screenshot [hidden]{display:none!important}`.
  - The canvas stage is `flex:1; min-height:0` inside a column that fills the viewport above the dock.
- **`assets/officekit-workspace.js` 850–879:** delete the unused `officekitArrangeScreenshotWorkbench`.
- **`index.html` 6516–6606:** delete the dead client drawing in `officekitRenderScreenshotPreview`.

## Slice 2 — Options strip and tool model (SE-3, SE-4, SE-6, SE-11)

- **`index.html` 6438–6487:** state gains `toolDefaults: {tool: {color, outerColor, width, outerWidth, fontSize, blockSize}}`, with Mask `{color:'#000000'}`. `officekitScreenshotSetTool` renders the strip for that tool from one table, `STRIP[tool] = [controls]`, and hides the rest with the `hidden` attribute.
- **Presets:**
  - `officekitScreenshotPresetWidth(size, shortSide)` → `max(2, round(shortSide × {S:.0025, M:.0065, L:.01, XL:.016}))`.
  - Text sizes come from a `textPreset(size, width)` table.
- **`assets/officekit-screenshot.js`**
  - `inspectorStyle` 242 and `select` 274: read and write the selected mark, or that tool's defaults; no shared input.
  - `updateSelectedFromInputs` 701–740: work from strip controls.
- **`index.html` 6840:** `officekitApplyScreenshotRegion` takes its colour from the tool's defaults.
- **Hit-testing (`officekit-screenshot.js` 538–550, 579–583):** with a drawing tool, a pointer-down records a candidate hit. If the pointer moves more than 4 px, a new mark is drawn. A pointer-up without moving selects the hit.
- **Tests:** replace `tests/screenshot-objects.test.mjs:215` with "a drag with a drawing tool over a mark draws a new mark; a click selects it".

## Slice 3 — Live overlay, crop, text, history (SE-5, SE-7, SE-10)

- **`officekit-screenshot.js` 204–240:** the SVG preview draws every mark type at final size and colours. It stays up until the exact render resolves.
- **Crop**
  - The overlay dims outside the frame.
  - The ratio chips are Free / Original / 1:1 / 16:9 / 4:3.
  - Enter applies and Esc cancels. While cropping, the dock swaps Copy and Save for the Cancel link and Apply crop.
- **Text:** the overlay at 443 uses the mark's final font size and outline. Enter adds a line; Esc or a click outside commits.
- **History:** `commit` (412) runs once per gesture. Slider drags commit on `change`, not `input`.
- **Keyboard (`officekit-screenshot.js` 786–807 and `index.html` 6969)**
  - Hold Space to pan, restoring the tool on keyup.
  - ⌘+ / ⌘− / ⌘0 zoom and Fit; ⌘S saves; ⌘C copies outside editable fields.
  - ? opens the shortcut sheet.
  - Enter places a default mark; arrows move it, ⌥+arrows resize, Delete removes it.
  - Position… opens X / Y / W / H, reusing the coordinate inputs at 742–770.
- **Cleanup:** remove the duplicate tool-button listeners (`index.html` 6952–6953; `officekit-screenshot.js` 771).

## Slice 4 — Save and Copy (SE-8, SE-9)

- **Dock:** Copy, plus Save with a caret menu offering PNG · lossless, PNG · optimized (the existing handoff at 6780–6807), JPEG and WebP.
- **Python**
  - `officekit/engines/engine_screenshot_editor.py` 252: accept `webp` (Pillow `WEBP`, `lossless=True` for PNG sources, `quality=90` otherwise), with an output limit like `jpeg`.
  - `app.py` 894–920: allow the format.
  - Text: the engine and the `ScreenshotTextRequest` validator accept `\n` in `text` (at most 20 lines, `MAX_TEXT_LINES`) and refuse every other control character.
  - Rotate: the engine and `ScreenshotRotateRequest` take an optional `quarter_turns` (1–3, clockwise), counted once against the work limit; Rotate 90° left sends `3`.
  - WebP over 16,383 px on a side raises `ScreenshotWebpSizeError` (422, named message) before encoding.
  - Tests in `tests/test_screenshot_editor_api.py` and `tests/test_screenshot_editor_unittest.py`.
- **`API-CONTRACT.md`:** the `/api/screenshot/edit` row gains `webp`.

## Slice 5 — Settings move, docs, tests (SE-1)

- **Settings:** the `#screenshot-shortcut` picker moves to `#general-settings`. The picker row is re-parented into `#general-settings` (`assets/officekit-general-settings.js`). `#screenshot-shortcut` keeps its id, so `assets/officekit-capture-bar.js:19,219` resolves unchanged.
- **Docs**
  - DESIGN_SYSTEM → "Screenshot and annotation workspace" is rewritten for the rail, strip and dock.
  - `docs/PRD.md` gains SE-1 … SE-12.
  - `docs/TESTING.md` gains the checklist.
  - `docs/VERSION-HISTORY.md` gets rows for each.
- **Tests:** update `tests/screenshot-editor-ui.test.mjs` (the button-limit test at 40 and others) and `ui-tests/screenshot-editor.spec.mjs` (sticky toolbar at 312, 38 px toolbar at 404, 28 px options at 452 → the rail, strip and dock checks in HLD §8), keeping capture-bar routing green.
