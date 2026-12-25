# Phase D5: Files, Storage, Privacy and System — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The File utilities, Storage & cleanup, Privacy & security and System tool pages of the redesigned window run on 1.0.190's own flows and routes, in the prototype's markup. The 28 D5 inventory entries end `real`, or stay `sample` with a recorded reason.

**Architecture (the D3/D4 pattern):**
- **1.0.190 code, unchanged, in a private scope** (`scripts/build-app-ui.mjs`): each cut is run and asked what 1.0.190 answered; the build stops by name if it moves. Password client and bit estimate, the PII scan check and output name (legacy/index.html), the pure models of the system, startup, security, applications, storage and file-tool modules where they export one.
- **`ui/data/*.js`** (pure, Node-testable): mapping from API answers to the prototype's rows.
- **`ui/wire/*.js`** (real source only): replace the prototype's `BESPOKE` screens with the same markup fed by real data. Handlers act only while their own page is open. Paid tools gate before any paid route (`gate`/`paidOr`/`canRun`), so a locked Mac sends nothing.
- Destructive steps keep 1.0.190's confirmation sheets, Trash-not-delete rules, protected folders, bounds and messages; no destructive path 1.0.190 lacked.
- Runs for Home/Activity: `window.OfficeKitFileRuns.list()` like `OfficeKitPdfRuns` (no path, no secret, no contents).

## Groups (commit per group)
### D5-1 Privacy & security: Password & Passphrase Generator, Find & mask personal information
- [ ] Build cuts (`createOfficekitPasswordClient`, `officekitPasswordBits`, `officekitPiiValidateScan`, `officekitPiiOutputFilename`) + named failures + `tests/app-privacy.test.mjs`.
- [ ] `ui-tests/privacy-real.spec.mjs` (stub): opens empty; password length/symbol bounds; secret never in toasts/records/storage; leaving clears it; PII picker → scan → review → Mask default / Redact; 64 MiB bound; locked asks before any POST; ≤3 buttons.
- [ ] `ui-tests/privacy-backend.spec.mjs`: real password/passphrase bounds; PII mask + redact on a CSV written to a temp folder.
### D5-2 System: System overview, Startup items, Security check
- [ ] System overview reads `/api/system/*` through `ui/data/system.js` (as Start); Startup items `/api/startup-items` + `startup_item_set`; Security check `/api/security-status`. Stub specs; commit.
### D5-3 File utilities: File inspector, Find files, ZIP & archives, Rename files, Split & join, Compare (and their search aliases)
- [ ] Native selection + `/api/file-jobs` kinds of `assets/officekit-file-tools.js`; stub specs; backend: rename preview→apply, zip→unzip in a temp folder.
### D5-4 Storage & cleanup: Storage analyser, Find duplicate files, Find similar photos, Applications, Restore from Trash
- [ ] `/api/storage-scans*`, `/api/storage-cleanup-plans*`, `/api/application-*`, `/api/trash-*`; confirmation sheets; backend: duplicates and a storage scan of a temp folder only.
### D5-5 Inventory, docs, close
- [ ] Inventory statuses + README counts; parity + motion green; `npm test`; ledger, morning decisions, progress.
