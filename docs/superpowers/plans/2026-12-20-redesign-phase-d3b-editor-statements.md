# Phase D3b: Bank Statement Extractor and PDF editor — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The two PDF-group pages Phase D3 left on prototype data run on 1.0.190's code and the local API: the Bank Statement Extractor (`/api/extract/statement`, `/api/export/{csv,excel,xls}`) and Edit, Annotate & Sign PDF (`/api/pdf-documents*`, `/api/pdf-workspace-*`, `/api/pdf-signing-providers`). Their inventory entries and the editor's history shortcut end `real`.

**Architecture:**
- **Statement: 1.0.190's client, unchanged, in a private scope.** `scripts/build-app-ui.mjs` cuts the block between `/* STATEMENT LOCALE CLIENT START */` and `/* STATEMENT LOCALE CLIENT END */` (form data, mapping JSON, corrected CSV), with `officekitStatementInputErrorMessage` and `officekitStatementMappingMatchesResponse`, out of `legacy/index.html`; it stops the build by name if any part moves or stops checking. `OfficeKitStatementCode` exposes them.
- **`ui/data/statement.js`** (pure, Node-tested): the prototype's select labels → 1.0.190 values, the reconciliation banner and done headline (`renderStatementResults`), row status labels, excluded rows, the correction draft (`beginStatementCorrection`), Copy's text (officekit-results.js `snapshotText` for this snapshot), export formats and names.
- **`ui/wire/statement.js`** (real source only): replaces `BESPOKE['bank-statement']` with the prototype's markup fed by the real answer: empty on open, picker/drop/intake, extraction on choose (gated, paid), the banner, excluded rows, the table, Review & correct in the prototype's sheet (column mapping → re-read; corrections → recheck), Copy, Download (format sheet → native save).
- **Editor: 1.0.190's pure helpers, unchanged** (`assets/officekit-pdf-editor.js` bundled in a private scope: `pointInPage`, `displayPoint`, `annotationChange`, `previewDescriptor`, `textEditDefaults`, `REPLACEMENT_FONTS`). **`ui/wire/pdf-editor.js`** replaces `BESPOKE['pdf-editor']` and the prototype's editor keys with 1.0.190's `mount()` behaviour in the prototype's markup (`.pcx-ed` head, mode/tool bar, page list, stage, side panel, bottom bar): open (picker, drop, intake), page previews, objects, every tool, ⌘Z/⇧⌘Z revisions, Delete/Esc/arrows, jobs with Cancel, export and native save.

**Privacy:** statements and documents stay in the page's memory (as 1.0.190) and are dropped on Choose another / Close; nothing is logged, toasted with contents, or put in a run record. Certificate passwords and PINs are read once from the field and cleared, as 1.0.190.

## Owner rulings needed (default applied)
1. Statement Download offers 1.0.190's five formats in the prototype's sheet: CSV, XLSX and XLS through 1.0.190's export routes, Text (tab-separated) and JSON from the result.
2. A statement error that 1.0.190 sent to its bug-report dialog shows on the page's error line (the dialog arrives with Feedback).
3. The editor keeps 1.0.190's layout logic (Fit width, page list, side panel only when a tool has settings) inside the prototype's markup.

## Tasks
### D3b-1: Statement client cut + data module
- [ ] Build cut + named failure + test; `ui/data/statement.js`; `tests/app-statement.test.mjs`.
### D3b-2: Statement page
- [ ] `ui-tests/statement-real.spec.mjs` (stubbed API): empty on open, choose/drop, form body, locked, banner states, excluded rows, review/mapping/recheck, Copy, Download formats, errors (type, unreadable/password, size, no rows, API down), ≤3 buttons. Implement; commit.
### D3b-3: Statement real backend
- [ ] `ui-tests/statement-backend.spec.mjs`: a statement PDF written by the spec → extracted → CSV saved and read back. Commit.
### D3b-4: Editor
- [ ] Bundle helpers; `ui/wire/pdf-editor.js`; `ui-tests/pdf-editor-real.spec.mjs` porting `ui-tests/pdf-editor.spec.mjs` to the new markup; `ui-tests/pdf-editor-backend.spec.mjs` (2-page PDF, one text annotation, save, read back). Commit.
### D3b-5: Inventory, docs, close
- [ ] Inventory + README counts; parity + motion green; `npm test`; ledger, morning decisions, progress.
