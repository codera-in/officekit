# Phase D3: PDF & Documents — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The PDF tools of the redesigned window run on the 1.0.190 PDF client and the local `/api/pdf/*` routes: the files you choose, drop or hand over from the intake, the 1.0.190 bounds and messages, the output names, Download (the native save panel) and Show in Finder after a save, Copy for text and reports. The D3 inventory entries end `real`, or stay `sample` with a recorded reason.

**Architecture:**
- **No file jobs.** 1.0.190's PDF workbench posts the chosen files as multipart forms to `/api/pdf/*` and gets the file back in the response (legacy/index.html "PDF API CLIENT", assets/officekit-slice-pdf-tools.js). `/api/file-jobs` has no PDF kinds (engine_file_jobs.py `FileJobRequest.kind`). Prod decides behaviour, so the redesign keeps the multipart routes. Each run gets a run record (tool, output name, state, times; never a password or file content) in `window.OfficeKitPdfRuns` for Activity (Phase E).
- **The 1.0.190 code, unchanged, in a private scope.** `scripts/build-app-ui.mjs` cuts the block between `/* PDF API CLIENT START */` and `/* PDF API CLIENT END */` out of `legacy/index.html` (and `officekitReadApiResponse`), and fails the build by name if either is missing or no longer runs; `OfficeKitPdfCode` exposes `runTask`, `extractText`, `tablePreview`, `exportTable`, `thumbnails`, `passwordMessage`. The PDF slice is already bundled (`OfficeKitEditorCode.pdf`): `state`, `validate`, `run`, `doneLine`, `acceptFiles`, `reportText`, `comparisonText`, `loadPageCounts`.
- **`ui/data/pdf.js`** (pure, Node-testable): which tool is a core task or a slice operation; the prototype's field values → the 1.0.190 options (core) or slice state; 1.0.190's selection rules and messages for core tasks; output names; the done headline and detail (`pdfDoneSpec`).
- **`ui/wire/pdf.js`** (real source only): the PDF pages keep the prototype's markup (`drawTool`, the parity panel, the page grid). It replaces sample files with real `File`s (the 1.0.190 picker `<input type=file>`, drops on the page's drop zone, the intake selection's files), runs the real request in `runAction`, paints the real result, and owns Download / Show in Finder / Copy through `ui/wire/results.js`. Handlers act only while a PDF page is open.

**Files handed over from the intake** (Start drop, ⌘O, Finder): the tool chosen for them opens with those files, read from `/api/file-selections/{id}/files/{file}/content`.

**Passwords** (Unlock, Protect, Restrict permissions) live only in the page's field values until the run; they go into the multipart form and are cleared once the copy exists, on Do another and on leaving the page. They are never logged, toasted, put in a run record or stored.

## Owner rulings needed (default applied)
1. Multipart `/api/pdf/*`, not `/api/file-jobs` (1.0.190's own flow; file jobs have no PDF kinds).
2. Files are chosen with 1.0.190's picker (`<input type=file>`, free), as D2b; the intake keeps the native picker for Start.
3. The prototype's job card runs while the request is out; its percentage eases toward 90 % until the answer (the API reports no progress for these routes).
4. Invoices (8 entries) stay `sample` in D3: a full records app (`assets/officekit-slice-invoices.js`, 1,816 lines, its own `/api/invoices*` store) with its own screens; it gets its own pass.

## Tasks
### D3-1: 1.0.190 PDF client bundled; the mapping module
- [ ] Build cut + named failure + test; `ui/data/pdf.js`; `tests/app-pdf.test.mjs` (mapping per tool, selection rules, names, done copy, password bounds).
### D3-2: File tools on the real routes
- [ ] `ui-tests/pdf-real.spec.mjs` (stubbed API): empty on open, choose/drop/intake, bounds and messages, merge body, protect/unlock (wrong password inline, passwords cleared, never in a toast), compress/to-images/strip, slice tools (body + done line), Download + Show in Finder, errors, API down, locked, ≤3 buttons. Implement `ui/wire/pdf.js`; commit.
### D3-3: Page tools, text, tables, reports
- [ ] Delete/reorder/reverse/blank pages on real thumbnails and counts; Extract text (Copy/Download); Extract tables (find, choose, export CSV/XLS/XLSX); Inspect and Compare (report, Copy). Specs; commit.
### D3-4: Real backend
- [ ] `ui-tests/pdf-backend.spec.mjs` with generated PDFs: merge 2, extract pages, protect then unlock, compress, PDF to images — output exists and page counts match.
### D3-5: Bank statement extractor, PDF editor
- [ ] Each as far as it goes in this phase; what is left is listed in the ledger.
### D3-6: Inventory, docs, close
- [ ] Inventory statuses + README counts; parity + motion green; `npm test`; ledger, morning decisions, progress.
