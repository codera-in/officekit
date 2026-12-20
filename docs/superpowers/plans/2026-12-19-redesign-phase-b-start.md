# Phase B: Start Reads This Mac — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Start's "This Mac" tiles, their four detail popovers and "Using the most memory" show this Mac's real readings, look exactly like the prototype, and keep every prototype animation.

**Architecture:**
- The prototype keeps one reading object, `M` (`ui/proto/core.js:118`), and a 1 s `tick()` that random-walks it. Start, the System overview screen and the menu-bar stats all read `M`.
- A new `ui/data/system.js` maps the real API into the same `M` shape.
- In the real source, the app's wiring (`ui/wire/system.js`) polls it and fills `M`. `tick()` stops inventing numbers and only paints.
- Fixture mode keeps the random walk, so the parity test stays a comparison with the approved prototype.

**Tech Stack:** the prototype's plain JS, the existing local API, Tauri `invoke`, Node test runner, Playwright WebKit.

**Spec:** the approved prototype `design/mocks/officekit-app-prototype.html`, the port plan `docs/superpowers/plans/2026-12-19-redesign-port-prototype.md` (Global Constraints and Review Focus apply), and the surface map (`.superpowers/sdd/2026-12-19-redesign-port-prototype/surface-map.md`, Start row).

## Global Constraints

- Everything in the port plan's Global Constraints applies.
- The real source never shows a prototype sample number. Before the first reading, or when the API is down, a value reads "—" in the prototype's own layout. Rows with no source on this Mac are hidden, never faked.
- Polling follows the old app: metrics every 2 s while the window is visible, processes every 5 s, nothing while hidden (`assets/officekit-workspace.js:755`, `assets/officekit-system-overview.js:10`).
- Native sensors are optional: `system_sensor_metrics` and `system_hardware_metrics` fill temperatures and fans when they answer; otherwise those rows hide (old behaviour, `officekit-workspace.js:728-735`).
- Quit stays a paid action (`gate`) and goes through `POST /api/system/processes/terminate` with `force: false`. The API refuses protected processes; the app shows its message.

## Review Focus

- **Desktop Mac (no battery), no Bluetooth devices, no sensors.** The tile keeps its layout and the missing facts hide.
- **API down at launch, then up.** "—" first, real values once it answers. No console errors and no fixture numbers.
- **A spike, then quiet.** The graphs keep the prototype's easing between scales (`capNow`). The history starts empty and fills; it doesn't jump.
- **Long app names and 100+ GB values.** Rows truncate as the prototype does.
- **Window hidden.** No requests while hidden; one fresh read on return.

## Owner rulings needed (the prototype shows things this Mac has no source for)

Proposed default for each: hide what has no source. The owner answers "yes" or names the ones to build.

1. **Storage split (System / Apps / Documents / Other).** Real only after a storage check has run (`/api/storage-scans/latest` categories). Default: show the split when a check exists, otherwise used vs free.
2. **Energy numbers per app** (battery popover). The API can sort by energy but returns no energy value. Default: list the top three apps by energy, without numbers.
3. **"Last update" date** (Up for popover). No source. Default: hide the row.
4. **Thermal state chip; fans line** (Temperature popover). Fans come from `system_hardware_metrics` when present. Thermal state has no source. Default: show fans when known, hide thermal state.
5. **AirPods left / right / case.** The API gives one level per device. Default: show one level.
6. **"Wi-Fi" label** on the Network tile. The API gives the interface (`en0`), not its type. Default: hide the label.

---

### Task B1: Motion parity test

**Files:** Create `ui-tests/prototype-motion.spec.mjs`.

- [ ] Write the test, using the probe from the A-phase check:
  - **Setup:** the same clicks in the prototype and the app (fixture), with motion on and `Math.random` constant.
  - **Clicks:** All tools, a tool, Activity, Settings, Start, ⌘K and close, the ? menu and close, Activate, a Start fact popover and close.
  - **Recording:** every `document.getAnimations()` per frame, keyed `kind name target duration`.
  - **Exclusions:** animations inside `#scenes` (the review panel).
  - **Noise:** before each click the mouse parks at the window's bottom-left corner, so hover effects don't depend on where the last click left it.
  - **Assert:** the same key set per click.
- [ ] Run it: Expected PASS. Then delete the `p.animate(...)` in `factShow` (polish.js) and rebuild: Expected FAIL naming the popover. Restore.
- [ ] Commit `test(ui): the app must move like the approved prototype`.

### Task B2: The real readings, mapped

**Files:** Create `ui/data/system.js` and `tests/app-system.test.mjs`. Modify `scripts/build-app-ui.mjs` (data list).

**Interfaces — Produces:**
- `OfficeKitSystem.toReadings(metrics, info, processes, sensors)` → `{cpu, cores[], load[], memUsed, memTot, app, wired, comp, pressure, swap, disk:{tot, free}, down, up, batt|null, battMin|null, battHealth|null, cycles|null, onBattery|null, temp:{cpu|null, gpu|null, ssd|null, batt|null}, gpu|null, uptime|null, bt:[[name, pct]], procs:[[name, gb, colour, pid]], model, chip, memGB, os}`.
- Units match `M`: GB with one decimal, KB/s, %, minutes.
- Any missing, non-finite or out-of-range field becomes `null`.

- [ ] Write failing tests:
  - A full macOS payload (copy the shape from `SystemMetricsResponse`, `app.py:2305`) maps to the exact numbers.
  - A desktop Mac (`battery: null`) gives `batt: null`.
  - `bluetooth: null` gives `bt: []`.
  - `NaN` or negative values give `null`.
  - Sensors are picked by name (CPU / GPU / SSD or NAND / battery).
  - Process colours are stable per name and drawn from the prototype's five app colours.
- [ ] Implement, run, and see them pass. Commit.

### Task B3: Start on real readings

**Files:** Create `ui/wire/system.js`. Modify `ui/proto/core.js` (`renderStart` and `paintDash`: "—" for `null`, hidden facts), `scripts/build-app-ui.mjs` (wire list). Test: `ui-tests/start-real.spec.mjs`.

- [ ] Write failing browser tests, with `/api/system/*` routed to fixed payloads:
  - The tiles show the payload's values: CPU %, memory "x of y GB", free GB of total, down/up rates, battery and time left, CPU °C, uptime, model and chip.
  - The desktop payload hides Battery. No devices hides Bluetooth.
  - A 503 shows "—" in every value, with no console errors and no prototype sample anywhere (assert that "Safari" and "MacBook Pro" are absent).
  - Requests stop while `document.hidden`.
  - **Quit, active:** the confirm sheet then `POST /api/system/processes/terminate` with the row's pid. **Quit, locked:** the Activate page.
- [ ] Implement the wiring:
  - Poll per the Global Constraints, fill `M`, and keep the 48-sample histories.
  - `tick()` paints only, in the real source.
  - Quit uses the pid.
- [ ] Run B3, `locked-app` and `prototype-parity` (must stay 14/14), and `prototype-motion`. Commit.

### Task B4: The four popovers on real readings

**Files:** Modify `ui/proto/polish.js` (`factBody`) and `ui/proto/parity-menubar.js` (`battView`, `battEnergy`: read the mapped fields). Test: extend `ui-tests/start-real.spec.mjs`.

- [ ] Write failing tests for each popover against the routed payload:
  - **Battery:** charge, time left, health %, cycles. Top three apps by energy from `sort_by=energy`, shown per ruling 2.
  - **Temperature:** the sensors present; fans per ruling 4.
  - **Up for:** started time = now − uptime; macOS version from `/api/system/info`.
  - **Bluetooth:** the real devices per ruling 5.
  - Missing values hide their rows.
- [ ] Implement, run, commit.

### Task B5: Phase close

- [ ] Run `npm test`, `prototype-parity`, `prototype-motion`, `locked-app` and `start-real` at both sizes. Ledger it, and record the owner's rulings in `DESIGN_SYSTEM.md` (Start section).
- [ ] Report to the owner with a screenshot of Start on this Mac.
