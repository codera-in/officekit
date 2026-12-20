# Phase D1: Calculators and Unit Converters — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Calculators and Unit converters tool page computes with the real API (or, for the Color converter, the 1.0.190 page's own model) exactly as 1.0.190 did: the same request bodies, client checks and messages, response checks, rounding and formatting, the units the API knows, Copy (snapshot text with inputs and units), Save result (the record store's saved results) and Download… (the real `/api/export/result`).

**Architecture:**
- `ui/data/calculators.js` (pure, Node-testable): `OfficeKitCalculators.TOOLS[id]` for the 24 API calculators. Each entry turns the prototype's field values into the 1.0.190 request (`request(v) → {path, body}`, throwing the 1.0.190 client message), checks the answer as 1.0.190 did (`check(data, body)`), and draws it in the prototype's result shape (`view(data, body, v)`), with the 1.0.190 snapshot (`toolId`, `title`, `inputs`, `result`) for Copy, Save and Download. `readError(status, body)` maps API errors to the 1.0.190 text (422 detail; 5xx and network → "Your inputs are kept…"; engine codes → their mapped message).
- `ui/data/results.js` (pure): the 1.0.190 result-snapshot helpers moved unchanged — field units (`officekitResultFieldUnit` + the slice's), labels, display values, the summary line, `snapshotText`, and the export request builder (`officekitBuildResultExportRequest`). Phase E (History) reuses them.
- `ui/wire/calculators.js` (real source only): wraps the prototype's `recompute` for these specs — 300 ms after the last edit (1.0.190 `LIVE_DELAY_MS`), the latest request wins, the answer replaces `ts.result`/`ts.error` and repaints through the prototype's own painters. Copy writes the snapshot text (`result_copy_text` in the app, the clipboard in a browser); Save result writes `saveResultSnapshot` with the 1.0.190 duplicate check and messages; Download… opens the prototype's Export result sheet with the real snapshot and posts `/api/export/result`, saving through `result_save` (or a browser download). Unit rows copy `value symbol`. Time zones: the zone list from `GET /api/calculator/time-zones`; `AMBIGUOUS_TIME` shows the prototype's fold choice; `NONEXISTENT_TIME` its message. The Color converter runs on `assets/officekit-color.js` (bundled; its page binding is inert in the new window): parse/format/contrast, Recent kept in `officekit.colorConverter.recent`, the copy format in `officekit.colorConverter.copyFormat`, real clipboard, Pick from screen via `color_sample_screen`, Colours… via the native colour well.
- Fixture mode keeps the prototype's local `compute` for the parity and motion tests.

**Spec / parity reference:** `legacy/index.html` 13019–13163 (units, math, financial utility client), 13263–13345 (response read, loan check, error display), 13397–13530 (units, scientific), 13535–13870 (financial summaries, EMI), 13870–14170 (compound, VAT, freelance), 14230–14540 (actions, saved results, export); `assets/officekit-slice-calculators.js` (13 newer calculators); `assets/officekit-results.js` (copy/save/snapshot text); `assets/officekit-color.js`.

## Global Constraints

- Port plan Global Constraints apply. No new API routes; no Rust changes. These categories are free (`FREE_TOOL_CATEGORIES`): no gate on calculating, copying or saving. `/api/export/result` is a paid route in the backend (unchanged), so Download… asks to activate when locked.
- Numbers shown are the API's, formatted as 1.0.190 formatted them; the prototype decides the layout (hero answer, rows, formula, note, schedule table).
- The launcher's quick arithmetic (`calcExpr`, core.js) already parses without `Function`/`eval`; it belongs to the launcher (Phase I), not a tool page.

## Review Focus

- Every calculator: request body equals 1.0.190's for the same inputs; the client message for each 1.0.190 client check; API 422 detail shown; API down → "Your inputs are kept. Check that OfficeKit is running and try again."; a slow API never shows an older answer over a newer one.
- EMI/VAT/freelance/financial-utility answers are checked like 1.0.190 (an inconsistent answer is an error, not a number).
- Copy/Save/Download act on the answer on screen; Save twice says it is already saved; Download goes to the real export.
- ≤ 3 buttons; no console errors; long values (1e12, 100-year EMI schedule of 1,200 rows) hold the layout.

## Owner rulings needed (default applied)

1. Download… on a not-activated Mac asks to activate (the export route is paid); 1.0.190 showed "The result could not be exported."
2. Save result is not gated (1.0.190 saved locally without a licence); the prototype's Save asked to activate.
3. Unit converter, Color converter: no Save/Download, as in 1.0.190.

---

### Task D1-1: The calculators compute with the API

**Files:** Create `ui/data/calculators.js`, `ui/data/results.js`, `ui/wire/calculators.js`, `tests/app-calculators.test.mjs`, `ui-tests/calculators-real.spec.mjs`. Modify `scripts/build-app-ui.mjs`.

- [ ] Failing node tests: request bodies and client messages for each tool; response checks (loan schedule reconciliation, VAT cents, freelance, financial utility); views (EMI hero/rows/full schedule, percentages per mode, units list, statistics, time zones); `readError` mapping; `snapshotText` and export request equal the 1.0.190 functions' output for the same snapshot.
- [ ] Failing browser tests (stubbed API): each calculator posts its 1.0.190 body and shows the API's numbers; 422 detail; API down; slow API (latest wins); ≤3 buttons; no console errors.
- [ ] Implement; run; commit `feat(ui): calculators compute with the local API`.

### Task D1-2: Copy, Save result, Download…

- [ ] Failing browser tests: Copy writes the snapshot text; Save writes `officekit.records.v1` savedResults once, the second time says already saved; Download… posts `/api/export/result` with the 1.0.190 request and saves the file; locked → Activate.
- [ ] Implement; commit `feat(ui): calculator results copy, save and download for real`.

### Task D1-3: Unit converter, time zones, Color converter

- [ ] Failing browser tests: units list from `/api/units/conversions`, row Copy, error keeps the last list; time-zone suggestions, ambiguous and nonexistent times; colour Recent persisted, copy format remembered, real clipboard.
- [ ] Implement; commit `feat(ui): unit, time-zone and colour converters run the real logic`.

### Task D1-4: Real-backend end to end, inventory, close

- [ ] `ui-tests/calculators-backend.spec.mjs` (real Python API, no stubs): loan EMI, a unit conversion, a percentage, a date difference — values equal what the API returns for the same body.
- [ ] Inventory: the 27 D1 entries → `real` (README counts); parity + motion green; `npm test`; ledger, morning decisions, progress.
