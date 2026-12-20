# Phase E: Activity and History — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Activity lists this session's real tool runs (running, then recent results kept 30 minutes, up to 20, as 1.0.190's `officekit-activity.js` kept them) with progress, Cancel, Return to tool and Continue in background, plus the floating strip and the sidebar badge. History lists the saved results of 1.0.190's record store with open, Copy, Export (`POST /api/export/result`), Reuse inputs and Delete, and the recent tools. Home's "Pick up where you left off" reads the same runs and saved results. The 7 Phase E inventory entries end `real`.

**Architecture:**
- **`ui/data/activity.js`** (pure, `OfficeKitTasks`): `runs()` merges every tool's run list (`OfficeKitPdfRuns`, `OfficeKitPdfEditorRuns`, `OfficeKitFileRuns`, `OfficeKitImageRuns`, `OfficeKitMediaRuns`, `OfficeKitAudioRuns`, `OfficeKitStorageRuns`) and applies 1.0.190's rule (running first; finished ones for 30 minutes, at most 20). `card()` is what a card says (1.0.190 renderCard: phase, "N of M unit · K remaining", outcome). `recorder()` is the run list the new sources use. A run is `{id, tool, title, state, started, finished, output, error}` plus, while it runs, optional `done/total/unit` and `cancel()`; never a path, password or contents.
- **Sources:** PDF, File utilities and Storage already record runs; Cancel is added where the tool can stop (file jobs, storage check). New: Resize, convert & compress (file job, Cancel, photos count), Media Toolkit (media job, Cancel, files count), the PDF editor's workspace jobs (Cancel), Voice Transcription / Meeting Notes file transcription (native) and the notes formatter.
- **`ui/data/history.js`** (pure, `OfficeKitHistory.record`): a saved snapshot as History draws it (title, meta, when, original result, inputs, tables first 50 rows, assumptions), from `OfficeKitResults` (1.0.190's labels and values).
- **`OfficeKitCalculators.restore(snapshot)`**: 1.0.190's Reuse inputs (`reuseSavedResultInputs` + the slice's `restore`) as the prototype's field values; a round trip `request(restore(s).values).body` equals the saved inputs.
- **`ui/wire/activity.js`** and **`ui/wire/history.js`** (real source only): replace the prototype's `renderActivity`, `actBadge`, `okStrip` and `renderHistory` with the same markup on real data; the prototype's sample job and records never reach the real source. `ui/wire/home.js` reads `OfficeKitTasks.runs()`.

## Tasks
### E-1 Data
- [ ] `tests/app-activity.test.mjs` red: retention (30 min, 20, running first, a broken source ignored), card text (counts, no NaN, phases), recorder (copies, 50, end clears cancel, drop); History record (calc, notes, tables, bad values); restore round trip for every calculator that saved in 1.0.190; Home rows carry `hist` and list meeting notes.
- [ ] `ui/data/activity.js`, `ui/data/history.js`, `restore` in `ui/data/calculators.js`, Home `hist` + `when` export.
### E-2 Sources
- [ ] Runs for images, media, PDF editor, audio; Cancel on files and storage runs.
### E-3 Activity, strip, badge, Home
- [ ] `ui/wire/activity.js`; `ui/wire/home.js` on all runs.
- [ ] `ui-tests/activity-real.spec.mjs` (stubbed API): empty state with no sample; a running file job shows progress, badge, strip; Cancel posts the cancellation; Continue in background hides the strip and says Return to tool; a finished run is a recent result and leaves after 30 minutes; ≤3 buttons.
### E-4 History
- [ ] `ui/wire/history.js`; `ui-tests/history-real.spec.mjs` (stubbed): empty, storage unreadable, list, open, Copy, Export sheet, Reuse inputs, Delete, meeting notes Download Markdown, long titles, locked export asks to activate, ≤3 buttons.
### E-5 Real backend
- [ ] `ui-tests/activity-backend.spec.mjs`: a PDF merge and a Loan EMI save appear on Activity, History and Home; Reuse inputs refills the calculator; Export a saved result as JSON and CSV (the bytes are the API's).
### E-6 Close
- [ ] Inventory 7 → real, README counts; ledger; morning decisions; progress; parity + motion; `npm test`.
