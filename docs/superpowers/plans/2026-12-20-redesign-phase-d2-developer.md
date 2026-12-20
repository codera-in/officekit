# Phase D2: Developer & network and the text tools — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Developer utilities workbench (JSON & YAML, Base64, URL, JWT, Hash, Timestamp, Text, Lines, Find, UUID), Compare › Text (Text Diff, JSON Compare) and Network diagnostics (Check a host, This Mac) run on the 1.0.190 logic and routes: the same requests, client checks, messages, response checks, results, Copy and Download.

**Architecture:**
- `ui/wire/results.js` (shared, real source): the POST with a bounded wait, Copy (`result_copy_text` / clipboard) and file save (`result_save` / browser download) that D1 wrote in `ui/wire/calculators.js`, moved so D1, D2 and later phases call one copy instead of wrapping the same prototype functions again.
- The 1.0.190 developer code is bundled unchanged in a private scope (as D1 bundled the colour model): `assets/officekit-slice-developer.js` (request builders, response checks, JSON parser/formatter, URL, JWT, network wording) and `assets/officekit-dev-views.js` (timestamp detection, zones, counts, case rows, line steps, UUID options). Their page bindings stay inert (no document).
- `ui/data/developer.js` (pure, Node-testable): the 1.0.190 clients that lived in `legacy/index.html` — `/api/devtools/process` (operation map, client checks, 422 messages, response check), `/api/crypto/hashes` (key limit message, hex checks), the network request/response validators, the DNS explanations and status labels.
- `ui/wire/developer.js` (real source only): replaces the prototype's local computations in `ui/proto/parity-fix-dev.js` with the bundled code and the API: each view keeps the prototype's markup; answers arrive async with the 1.0.190 latest-wins token; Copy and Download act on the real result. Fixture mode keeps the prototype's sample answers for parity/motion.

**Spec / parity reference:** `legacy/index.html` 2730–2750, 7675–7890 (network client), 12204–12300 (developer client), 12460–12760 (operation page); `assets/officekit-slice-developer.js`; `assets/officekit-dev-views.js`; `assets/officekit-compare-text.js`.

## Global Constraints
- No new API routes; no Rust or Python changes. Free vs paid unchanged: Network diagnostics stays paid (gated), the developer tools stay free.
- Inputs and results stay out of History; the HMAC key and the JWT key are used once and never stored; nothing typed is logged.
- ≤ 3 buttons on every screen (Network diagnostics: one bar button after a lookup and a ping; row Copy links are list-row actions).

## Review Focus
- Each view: request body equals 1.0.190's; client and 422 messages; API down; latest answer wins; Copy writes the real text; Download saves the real file.
- Network: validators reject inconsistent answers; DNS failure skips ping; an IP skips DNS; This Mac loads on open; Copy report is the 1.0.190 report text.

## Owner rulings needed (default applied)
1. Markdown editor, Spreadsheet & Data Converter (Clean & explore, profile, duplicates, validate, chart) and Clipboard & Snippets Studio (with its snippet form, templates and quick paste) stay on the prototype for a D2b pass: each is a stateful editor of its own; recorded in the inventory.
2. QR code (D4) and Password generator (D5) stay in their inventory phases.

---
### Task D2-1: Shared result actions; the developer code bundled
- [ ] Move calcPost/calcCopyText/calcSaveBlob to `ui/wire/results.js`; D1 tests stay green.
- [ ] Bundle slice-developer.js and dev-views.js in a private scope; `ui/data/developer.js` + `tests/app-developer.test.mjs` (process/hash/network clients equal the 1.0.190 functions' behaviour).

### Task D2-2: The workbench views run for real
- [ ] `ui-tests/developer-real.spec.mjs` (stubbed API): bodies, messages, latest-wins, Copy/Download, ≤3 buttons, JWT/HMAC key never stored.
- [ ] Implement `ui/wire/developer.js`; commit.

### Task D2-3: Compare › Text and Network diagnostics
- [ ] Stubbed specs: text/json diff bodies and rows; DNS+ping, DNS stop, IP skip, This Mac, Copy report, locked → Activate, ≤3 buttons after a lookup and a ping.
- [ ] Implement; commit.

### Task D2-4: Real-backend end to end, inventory, close
- [ ] `ui-tests/developer-backend.spec.mjs` (real API): hash, Base64, JSON format, text diff, This Mac interfaces.
- [ ] Inventory statuses + README counts; parity + motion green; `npm test`; ledger, morning decisions, progress.
