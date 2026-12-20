# Phase D5b: Storage & cleanup — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The five Storage & cleanup pages D5 left on prototype sample data (Storage analyser & cleaner, Find duplicate files, Find similar photos, Applications, Restore from Trash) run on 1.0.190's own flows and routes in the prototype's markup, and the tray again refuses to quit silently while a file job or an app removal runs. The 5 inventory entries end `real`.

**Architecture (the D5 pattern, one step further):**
- **1.0.190 code, unchanged, in a private scope** (`scripts/build-app-ui.mjs`): `assets/officekit-storage.js` + `officekit-storage-map.js`, `assets/officekit-applications.js` (with its own copy of `officekit-system-tools.js`) and `assets/officekit-files.js` run whole. Not only the rules but the flows run unchanged: load latest, check, poll (early cache pass, `?candidates=safe`), plans in chunks of 200, the confirmed-list re-check, the cleanup progress poll, done tallies, Empty Trash; the app check, poll, plan, removal, done rows; the Trash list paging, native restore confirm/apply, Restore to…, Forget, reveal. Only their page-drawing functions (`officekitStorageRender`, `…SetStatus`, `…EarlyTick`, `officekitAppsRender`, `officekitSysStatus`, `officekitTrashRender`, `officekitTrashSync`) are re-pointed at hooks. Each file is run and asked what 1.0.190 answered; a change stops the build by name.
- **`ui/wire/storage.js`** (real source only): draws the three `BESPOKE` screens (`storage`, `apps`, `mf-trash`) in the prototype's markup from that state. Handlers act only while their own page is open. Paid routes and native commands are gated (`gate`/`paidOr`/`canRun`): a locked Mac reads only the free `GET /api/storage-scans/latest`.
- Confirmations: 1.0.190's — one in-page sheet whenever something is deleted for good (its title, lines and warning), none for your-files-only; Empty Trash in-page then native; apps sheet naming each app, 50/200 limit; restore and Forget are the native dialogs 1.0.190 used (no second in-page sheet).
- Quit: the bundled `officekitQuitWarning` reads `officekitDirectFilesState.busy`, now a getter over the File utilities' running job and 1.0.190's app-removal flag. Opening a storage page while one runs is refused with 1.0.190's message.
- Runs for Activity: `window.OfficeKitStorageRuns.list()` (storage checks, through 1.0.190's own `OfficeKitActivity` calls: tool, title, state, times; no paths).

## Tasks
### D5b-1 Build: 1.0.190 storage, applications and Trash code in private scopes
- [ ] `storageCodeSource(file, source)` for the four files, checks per file, named failure; `tests/app-storage.test.mjs` (whole files used; a changed rule stops the build by name).
- [ ] Bundle closures `OfficeKitStorageCode`, `OfficeKitAppsCode`, `OfficeKitTrashCode` with hooks; quit-warning getter.
### D5b-2 Pages
- [ ] `ui/wire/storage.js`: Storage (results, early, checking, done, message, Space map, duplicates, similar photos), Applications, Restore from Trash; locked gating; busy switch refusal; `OfficeKitFilesBusy` from `ui/wire/files.js`.
- [ ] `ui-tests/storage-real.spec.mjs` (stub): open on latest, no sample; locked sends only latest; delete confirm copy + plan + `storage_cleanup_apply`; your-files-only without a sheet; changed-since-confirm; 409 shown; done + Empty Trash; duplicates keep rule / Keep this; similar set selection; apps sheet + limits + done; Trash list, restore via native, Forget; quit asks during a file job; ≤3 buttons.
- [ ] `ui-tests/storage-backend.spec.mjs` (real API, temp folders only): a folder check of a temp folder (Space map, disk), duplicates found there (outside home: shown, not offered), similar photos from generated images. The Trash move runs on the stub spec (the API's Trash is the real `~/.Trash` and ledger; it can't be pointed at a temp root).
### D5b-3 Close
- [ ] Inventory + README counts; ledger; morning decisions; progress; parity + motion; `npm test`.
