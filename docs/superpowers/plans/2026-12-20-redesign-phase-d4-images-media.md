# Phase D4: Images and Media — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The image tool pages and the Media Toolkit of the redesigned window run on 1.0.190's own flows: the native file selection and file jobs for Resize, convert & compress and the File inspector's Photo card; the multipart image routes for the Image tools; the QR route; `POST /api/image-texts` for Image to text; `/api/media-*` for the Media Toolkit. The 23 D4 inventory entries end `real`, or stay `sample` with a recorded reason.

**Architecture:**
- **The 1.0.190 code, unchanged, in a private scope** (`OfficeKitImageCode` in `scripts/build-app-ui.mjs`): `assets/officekit-image-batch.js` (presets, entry steps, preset matching, the estimate line), `assets/officekit-slice-image.js` (form builders, bounds, response checks, error copy), `assets/officekit-image-text.js` (the one `/api/image-texts` client and its checks), `assets/officekit-qr.js` (payload, colours, sizes, SVG styling). Each is run and checked at build time; the build stops by name if one moves.
- **`ui/data/images.js`** (pure, Node-testable): the prototype's step titles/icons for 1.0.190's step types, step defaults, the batch's selection rules and save summary, the media operation table (1.0.190 defaults and option keys) and the intake's media rows from `/api/media-capabilities`.
- **`ui/wire/images.js`** (real source only): replaces the prototype's image screens (`BESPOKE['img-*']`, `BESPOKE.qr`) with the same markup fed by real data. Handlers act only while their own page is open.
- **`ui/wire/media.js`** (real source only): the Media Toolkit's Prepare tab on `/api/media-jobs`, the dropped selection (`NB.media`), and the intake's media rows.

## Owner rulings needed (default applied)
1. Resize, convert & compress keeps 1.0.190's native selection and file jobs (no in-page upload); outside the app it says "Choosing photos requires the OfficeKit desktop app."
2. Image tools keep 1.0.190's `<input type=file>` picker and page drops (multipart routes).
3. Media Toolkit Automations (pipelines, watched folders, preset zones, clipboard monitoring, hotkey, Quick Action) stay `sample` if not reached in this phase; recorded in the ledger.

## Tasks
### D4-1: 1.0.190 image code bundled; the mapping module
- [ ] Build cut + named failures + test (`tests/app-images.test.mjs`); `ui/data/images.js` and its parity checks against the 1.0.190 files.
### D4-2: Resize, convert & compress, Photo card, the eight entry steps, Strip EXIF
- [ ] `ui-tests/images-real.spec.mjs` (stubbed API): opens empty, native choose, 500 bound, no photos, presets/My settings, preview and estimate jobs, save job + summary, skipped photos, no desktop, locked, ≤3 buttons. Implement; commit.
### D4-3: Image tools, Image to text, QR
- [ ] Collage & contact sheet, icons, data URI, compare, image to text (Apple Vision first; 503 → unavailable), QR (payload, colour, logo, Copy, Save PNG/SVG). Specs; commit.
### D4-4: Real backend (images)
- [ ] `ui-tests/images-backend.spec.mjs`: resize a PNG, PNG → JPEG, compress, QR generate, image to text on a generated image with text.
### D4-5: Media Toolkit Prepare + intake media rows
- [ ] Stubbed spec + real backend on a tiny generated audio file (ffmpeg present here).
### D4-6: Inventory, docs, close
- [ ] Inventory statuses + README counts; parity + motion green; `npm test`; ledger, morning decisions, progress.
