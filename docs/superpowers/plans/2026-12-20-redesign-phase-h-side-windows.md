# Phase H: Side windows and the Screenshot Editor — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the four HTML side windows (Quick controls, Live Workspace, Meeting card, Reminder) and the Screenshot Editor look like the approved prototype (`design/mocks/officekit-app-prototype.html`, scenes `qc`, `powork`, `pomeet`, `pocomp`, `pose`) and keep exactly 1.0.190's behaviour: native commands, events, settings and window bounds. Every inventory entry with phase `H` ends `real`, or `sample` with a recorded reason.

Pre-flight (`node -e` over `docs/parity/prod-inventory.json`, phase H): 42 entries: `tool.screenshot_editor`, `screen.screenshot-editor`, the 4 side windows, the 8 Quick controls switches and What's new, the ⌘⇧6 shortcut, 26 Screenshot Editor shortcuts and the capture bar's Edit. Deferred to H by earlier phases: a capture taken without the capture bar opens the editor empty (N), the ⌃⇧C media clipboard image (D4), Find & mask's "Annotate or mask manually" (D5), one image dropped on the empty editor (C), Font Awesome in Quick controls (A3).

**Architecture:**
- **Side windows stay separate windows** (Tauri loads `quick-controls.html`, `assets/coach-workspace.html`, `assets/meeting-result.html`, `assets/ergonomics-companion.html`). Their scripts, element ids, native commands and polling are unchanged; only markup classes, icons and CSS move to the prototype's look.
- **One side-window stylesheet**, `officekit-side.css`, built by `scripts/build-app-ui.mjs`: the prototype's colour tokens and fonts are cut from `ui/proto/base.css` (a moved block stops the build by name), followed by `ui/side-windows.css` (the prototype's `.qc/.qrow/.sw/.mchip`, `.pomeetcard`, `.pocompcard`, `.poworkwin` rules, scoped to each window). No Tailwind, daisyUI or Font Awesome.
- **Native glass** (approved 2026-12-11) keeps working: with glass on, the card is transparent and the macOS view draws the material.
- **Screenshot Editor runs 1.0.190's editor whole**: the five `assets/officekit-screenshot*.js` files unchanged, and the editor's page code cut from `legacy/index.html` (`/* SCREENSHOT EDITOR CLIENT START */` … `bindScreenshotEditor`), asked what 1.0.190 answered at build time. The editor markup (1.0.190's element ids) is laid out as the prototype's editor (`.sehead`, `.toolrail`, `.optstrip`, the checkered work surface, the bottom bar) by `ui/wire/screenshot.js`, which also supplies the few page functions the code calls (`switchTab`, `showAppFeedbackToast`, `officekitDownloadResultBlob`, the Media Toolkit handoff). Exempt from the 3-button limit (AGENTS.md).

## Tasks (a commit each)
### H1 Side-window stylesheet
- [ ] `sideWindowCssSource(base, side)` in the build, test-first in `tests/app-side-windows.test.mjs` (tokens light + dark present, fonts, missing block → named error).
- [ ] `scripts/build-ui-assets.mjs` writes `officekit-side.css` and copies fonts as today.
### H2 Quick controls
- [ ] `quick-controls.html`: prototype header (app icon, Quick controls, Pause all link), `qrow`/`sw` rows, stroke icons (the prototype's `I` set), `mchip` chips, `qfoot`. Ids, `data-tool`, checkboxes and labels unchanged so `assets/quick-controls.js` runs unchanged.
- [ ] Rows stay 28 px and the card 300 px within the 480 px window (Rust `fit_quick_controls_height`); prototype rows are 38 px and would not fit (ruling).
- [ ] Font Awesome leaves the build when nothing shipped links it (`tests/app-shell.test.mjs`).
- [ ] `ui-tests/quick-controls.spec.mjs` assertions kept; add: no `fa-` class, stroke svg icons, prototype tokens applied.
### H3 Meeting card · H4 Reminder · H5 Live Workspace
- [ ] Each window's HTML switches to `officekit-side.css`; class names follow the prototype (`pmh/pmic/pmb/pmstep/pmacts`, `pcmain/pcpic/pctx/pcacts`, `pwh/pwstat/pwbody/pwfoot`). Scripts unchanged except where an icon was a text glyph.
- [ ] The reminder keeps 1.0.190's animated companion (in the prototype's picture tile) and every routine, fade and hit-area report.
- [ ] Existing specs (`coach-workspace.spec.mjs`, `ergonomics.spec.mjs`, the meeting card tests) pass unchanged; new assertions for the prototype look and the button counts.
### H6 Screenshot Editor
- [ ] Build: `screenshotEditorSource(legacyHtml, files)` cuts and runs the code; named failure + Node test.
- [ ] `ui/wire/screenshot.js` (real source only): the prototype's editor layout over 1.0.190's ids; empty state with Choose image…, Capture area, Paste; every tool, shortcut, crop (Auto ⇧C, Panel ⇧P), Frame, Remove background, Copy text (G → `/api/image-texts`), Save / Copy through `/api/screenshot/edit`; locked Mac gates first; handlers act only while the editor is open.
- [ ] `ui-tests/screenshot-real.spec.mjs` (stub API): empty open, load, marks, undo/redo, crop, frame, copy text, save payload, locked, keyboard; plus a real-backend spec on `/api/screenshot/edit`.
### H7 Deferred items
- [ ] Capture without the capture bar (`NB.image`) and the capture bar's Edit load the real capture.
- [ ] One image dropped on the empty editor opens in it (1.0.190 `officekitScreenshotAcceptsDrop`).
- [ ] Find & mask "Annotate or mask manually" opens the image copy in the editor.
- [ ] ⌃⇧C media clipboard: the staged-image route and clipboard reader, as 1.0.190.
### H8 Close
- [ ] Inventory statuses + README counts; ledger; morning-decisions-h.md; progress; parity + motion; `npm test`.
