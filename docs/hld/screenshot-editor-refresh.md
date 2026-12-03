# Screenshot Editor refresh

Version: 1.0.3 · Review round 2: the two drop paths are described in §2 (browser events and desktop Tauri events), 2026-11-29. Earlier: 1.0.2 · Review round 1: WebP is lossless for PNG sources only (§4), and §5–§6 record the text-line rule and the rotate `quarter_turns` option, 2026-11-29. Earlier: 1.0.1 · Text marks may hold line breaks (SE-5: Enter adds a line); the engine accepts "\n" in text, at most 20 lines, and draws multi-line text; no other schema or limit change, 2026-11-29. Earlier: 1.0.0 · 2026-11-29 · Approved mock (owner: "go u with yuour recommendations", every open question answered as recommended); acceptance SE-1 … SE-12 in `docs/PRD.md` → Screenshot Editor refresh acceptance; requirements snapshot `review/screenshot-editor-refresh/requirements.md`.

## 1. Problem and scope

The Screenshot tab works but reads as unfinished. It shows options for every tool at once, splits colour and size across two rows, and hides the bottom of the image behind the action bar. It wraps at the 1100 px minimum window and shows 12 counted buttons (limit 3). Behaviour defects compound this:
- drawing over a mark moves the mark;
- masks take the last shape colour (blue by default);
- Space switches to Pan permanently;
- size boxes are 28 px number fields with no presets.

In scope: the layout, toolbar, options, selection, crop, save and keyboard model in the approved mock, and the defects above.

Out of scope:
- Steps badges (owner decision 4).
- The capture bar and the Media Toolkit, apart from the existing "optimized" handoff.
- Any change to what the export engine draws.

## 1a. Approved UI

After 1 (empty) … After 7 (1100 × 800). Every frame has ≤ 3 counted buttons, per `scripts/check-mock-buttons.mjs`; the Save control with its format caret counts as one (decision 2). Decisions 1–6 are listed in the requirements snapshot. The mock file moved to `review/` after approval (AGENTS.md); this section and DESIGN_SYSTEM → Screenshot and annotation workspace are the durable record.

## 2. Components (component tree; what stays, goes, moves)

```
#tab-screenshot
├─ empty state (no image)           NEW  drop zone: Choose image… (button) · Capture area · Paste ⌘V (links)
└─ editor (image open)
   ├─ top row                        image name + size · … image menu · Undo/Redo · zoom % · Fit
   ├─ tool rail (vertical)           REPLACES the two-row toolbar; 12 tools in groups, tooltips with letters
   ├─ options strip (40 px)          REPLACES the options bar; only the active tool's / selected mark's options
   ├─ canvas stage                   fills the remaining height (66vh cap removed)
   └─ dock                           hint · Copy · Save ▾ (format caret)
```

Drop paths (SE-1). In a browser, a file dragged over the window highlights the empty drop zone through the window `dragenter`, `dragover`, `dragleave` and `drop` events, and a dropped image loads at once. In the desktop app Tauri takes file drags (`dragDropEnabled` is left on), so the webview sends no HTML5 drag events for them. There the highlight comes from Tauri's `tauri://drag-enter`, `tauri://drag-leave` and `tauri://drag-drop` events, filtered to image paths, and the drop arrives as a native file-intake selection. When the Screenshot tab shows an empty editor and the selection is one image, the intake opens it in the editor through the same input and change path as Annotate image. Any other drop goes to File intake as before.

Goes:
- "Delete selected" (becomes the Delete key plus a Delete link in the strip);
- the "Select an annotation" list;
- the Pan tool (becomes hold Space);
- the blur strength slider (fixed strong blur);
- the More menu (Copy moves to the dock; Optimize edited copy moves to the Save menu as "PNG · optimized");
- the Main/Outer colour buttons and the Stroke/Outer number boxes (become swatches, an outline swatch, presets and a slider).

Moves:
- Rotate → … image menu.
- Choose image → empty state only.
- The screenshot-shortcut picker → Settings › General.
- The "Precise region and text settings" disclosure → a Position… link for a selected mark.

Stays: Save (primary), Undo/Redo, zoom and Fit, every drawing and privacy tool, stamps, the capture-bar section, and the exact renderer.

## 3. Rendering

The finished image keeps the exact renderer: the operation list is posted to `POST /api/screenshot/edit`, the export engine draws it, and the browser shows the result. Preview and export therefore never differ.

Liveness comes from a client-side overlay. While a gesture is in progress, the SVG preview already used for freehand paths draws every kind of mark (rectangle, rounded, circle, line, arrow, highlight, mask, text, crop frame, blur/pixelate region) at its final size and colours. The exact render is requested once, when the gesture ends, and the overlay stays until the new image arrives, so nothing flickers.

The mock's note "sidecar used only for blur, pixelate and export" was a non-visual implementation hint. This design keeps one renderer to avoid drift between preview and file. The user-visible requirement (marks draw live as you drag) is met by the overlay.

## 4. Behaviours

- **Tools and colours.** Each tool keeps its own colours and width (Mask defaults to black and has colour only). Strip edits apply to the selected mark; with nothing selected they set that tool's defaults.
- **Width presets.** S/M/L/XL are 0.25 / 0.65 / 1 / 1.6 % of the image's short side, minimum 2 px. Text sizes come from the image width (S 24, M 32, L 44, XL 64 at 2400 px wide). The slider fine-tunes.
- **Hit-testing.** With Select, a click on a mark selects it. With a drawing tool, a drag always starts a new mark. Clicking a mark without dragging still selects it, so marks stay easy to reach.
- **Text in place.** The text editor overlay sits at the mark's final size and outline. Enter adds a line; Esc or a click outside commits; double-click edits again.
- **Crop.** Outside the crop is dimmed until Apply. Enter applies, Esc cancels. The dock shows Cancel (link) and Apply crop; Copy and Save return afterwards.
- **History.** Undo takes one step per gesture (drag, text entry, colour pick, crop, preset), and the stack stays capped at 20.
- **Keyboard.**
  - Space held pans; releasing it restores the tool.
  - ⌘+ / ⌘− zoom, ⌘0 Fit; ⌘S Save; ⌘C Copy (outside text fields); ⌘Z / ⇧⌘Z.
  - ? opens the shortcut sheet; each rail letter selects its tool.
  - With a tool active, Enter places a default mark in the centre; arrows move it and ⌥+arrows resize; Delete/Backspace removes it.
- **Save.** The Save control offers PNG · lossless (default), PNG · optimized (the existing Media Toolkit handoff), JPEG and WebP. The engine gains `webp` output: lossless for PNG sources, quality 90 for other sources. WebP cannot encode a side over 16,383 px, so the Save menu explains the limit for such frames and the engine refuses them with a named error.
- **Narrow window (1100 × 800).** Same layout. The image name truncates first, then the slider hides. The rail, presets and dock never wrap.

## 5. Contract surface

- `POST /api/screenshot/edit`: `format` accepts `webp` in addition to `png` and `jpeg` (API-CONTRACT row update). Text marks may hold `\n` line breaks, at most 20 lines, with every other control character refused, in the request schema and the engine. `rotate` takes an optional `quarter_turns` (1–3, clockwise), so Rotate 90° left is one operation. No other route changes.
- Tauri: no new commands. `screenshot_shortcut_configure` is called from Settings › General instead of the Screenshot tab.
- Entry points kept for other code: `officekitLoadScreenshot`, `officekitScreenshotSetTool` (accepts the same tool ids; `rectangle` stays valid), `officekitScreenshotStatus`, and the `capture-bar-edit` and `capture-bar-settings` listeners.

## 6. Data model

Two changes to the operation schema: a text mark's `text` may contain line breaks (`\n`), at most 20 lines, so Enter adds a line (SE-5); the engine draws it as multi-line text with the same outline. A `rotate` operation takes an optional `quarter_turns` (1–3, default 1) and counts once against the work limit. Every other field and limit is unchanged. Tool defaults are kept per tool in memory (not persisted).

## 7. Pitfalls check

- The editor contains no tenant data or server state.
- The `hidden`-vs-`inline-flex` bug: visibility is done with the `hidden` attribute and `[hidden]{display:none!important}` scoped to the editor, never with competing utilities.
- Button limit: the UI tests assert ≤ 3 counted buttons on every editor state.

## 8. Test strategy

Node source tests: ≤ 3 buttons per state, the strip shows only the active tool's controls, presets scale, per-tool colours (Mask black), drawing-over-a-mark starts a new mark (replaces the old test at `tests/screenshot-objects.test.mjs:215`), Space-hold restores the tool, keyboard placement.

Playwright: empty state, rail/strip/dock at 1440 × 900 and 1100 × 800 with no wrapping, the canvas fully visible above the dock, crop Apply/Cancel, Save format menu, Copy, ⌘ shortcuts, capture-bar routing.

Python: `webp` output.
