# Phase D2b: Markdown editor, Spreadsheet & Data Converter, Clipboard & Snippets Studio — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The three stateful editors Phase D2 deferred run on the 1.0.190 logic and routes: the Markdown editor (preview, HTML, outline, table of contents, Paste HTML, Open file, Save .md, Download HTML page / PDF, the unsaved-draft question at quit), the Spreadsheet & Data Converter (Convert and Clean & explore with Table, Profile, Rules and Chart) and the Clipboard & Snippets Studio (history, boards, search, pin, delete, clear, transforms, snippets and folders, the snippet form, templates, import/export, Quick paste). The 15 D2b inventory entries end `real`.

**Architecture:**
- The 1.0.190 code is bundled unchanged in a private scope (`OfficeKitEditorCode` in `scripts/build-app-ui.mjs`), as D2 bundled the developer code: `assets/officekit-markdown-view.js` (request builders, response check, block tree to DOM with textContent only, file-name and link rules), `assets/officekit-data-workbench.js` (its pure core: filter parser, view/export/chart requests, re-upload, rule builder, profile and report rows, chart geometry, saved rules; the page half stops without a document) and `assets/officekit-slice-pdf-tools.js` (the Documents to PDF request and its response checks, used by Markdown › Download › PDF). `officekit-results.js`'s CSV formula guard is passed in.
- `ui/data/clipboard.js` (pure, Node-testable): the 1.0.190 Clipboard & Snippets client moved from `assets/officekit-clipboard.js` — the history query (board → `category`/`pinned_only`, `limit=100`), the snippet save body, the clear/transform/render/import bodies, template variables, the Quick paste item list and the export file name. Nothing it handles is logged.
- `ui/wire/editors.js` (real source only): replaces `BESPOKE.markdown`, `BESPOKE.dataconv`, `BESPOKE.clipboard` and the Quick paste palette with real versions that keep the prototype's markup and wording; fixture mode keeps the prototype. Copy and Download use `ui/wire/results.js`. Files come from 1.0.190's own picker (`<input type=file>`, the native open panel in the app) and from a Phase C intake selection (`/api/file-selections/{id}/files/{file}/content`).
- The quit question: `window.OfficeKitMarkdownView.hasUnsavedChanges` is the redesigned editor's draft state, so `officekitQuitWarning` (Phase N) names the unsaved draft; a reload asks too (beforeunload).

**Spec / parity reference:** `assets/officekit-markdown-view.js`; `assets/officekit-slice-developer.js` 2065–2245 (Convert); `assets/officekit-data-workbench.js` (Clean & explore); `assets/officekit-clipboard.js` (studio, snippet form, templates, Quick paste); `app.py` 1026–1060, 4286–4440; `officekit/engines/engine_data_tables.py`.

## Global Constraints
- No new API routes, no Rust or Python changes. Free vs paid unchanged: Markdown and the data converter are free; the Clipboard studio is paid (its routes stay gated; a locked Mac sees the lock line and reads nothing).
- Clipboard contents, snippets and Markdown drafts are never logged; clipboard history keeps the API's limits and exclusions (concealed/password-manager clips are dropped by the API, never re-added by the page).
- ≤ 3 buttons on every screen.

## Review Focus
- Markdown: render/convert/toc bodies; textContent-only preview; latest render wins; Open file type/size/UTF-8 checks and the replace question; Save .md marks saved only when saved; HTML/PDF downloads; quit asks with an unsaved draft.
- Data: multipart convert body (target_format, sheet_name, file); Excel preview via a CSV conversion; latest answer wins; tables upload once, steps replay, 404 `table_expired` re-uploads once; filter parse errors; exports; profile/rules reports; chart SVG/PNG.
- Clipboard: query strings, pin/delete/clear/transform/render/import/export bodies; Paste uses `result_copy_text` then `dictation_paste_text`; Backspace removes the selected item; Quick paste 1–9.

## Owner rulings needed (default applied)
1. Files are opened with 1.0.190's own picker (`<input type=file>`), not the paid `file_selection_open`: Markdown and the converter are free. Intake selections (Phase C) are read when a tool is chosen for them.
2. The studio's Dictation tab reads the dictation history the window keeps (none in the new shell until the dictation phase), so it shows its empty state, never sample transcripts.
3. The page never reads the system clipboard (1.0.190 skipped it inside the app as well).

---
### Task D2b-1: The 1.0.190 editor code bundled; the clipboard client
- [ ] Bundle markdown-view, data-workbench and the PDF slice in `OfficeKitEditorCode`; `ui/data/clipboard.js`; `tests/app-editors.test.mjs` (bundle exports, clipboard requests and items).

### Task D2b-2: Markdown editor
- [ ] `ui-tests/editors-real.spec.mjs` (stubbed): render body/preview/latest-wins, convert, TOC, Open file checks, Save .md, Download HTML/PDF, quit warning, ≤3 buttons. Implement; commit.

### Task D2b-3: Spreadsheet & Data Converter with Clean & explore
- [ ] Stubbed specs: convert body, Excel sheets, errors, Copy/Download; tables upload, view/filter/sort/steps, re-upload on expiry, profile/rules/chart, exports. Implement; commit.

### Task D2b-4: Clipboard & Snippets Studio
- [ ] Stubbed specs: history query per board/search, pin/delete/clear, transform, Paste, snippet form save/errors, templates, import/export, Quick paste, locked. Implement; commit.

### Task D2b-5: Real backend, inventory, close
- [ ] `ui-tests/editors-backend.spec.mjs` (real API): CSV → XLSX → CSV, clean & explore a CSV, Markdown preview/TOC/save and reopen, a clip and a snippet round trip.
- [ ] Inventory + README counts; parity + motion green; `npm test`; ledger, morning decisions, progress.
