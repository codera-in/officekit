# Port the Approved Prototype as the App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Mac app looks and behaves exactly like the approved browser prototype, with every mocked reading and action wired to the real API and native commands. No old screen survives.

**Architecture:**
- The prototype's own markup, CSS and render code become the app's front end. They move from the session scratchpad into `ui/`, minus the review harness (mock Mac desktop, licence switcher, scene tabs, notes).
- Every mocked value goes through one data layer, `ui/data/`, which has two sources:
  - `real`: `fetch('/api/…')` through the existing local-API auth wrapper, plus Tauri `invoke`. The app always runs on this source.
  - `fixture`: the prototype's own mock data. Only the parity tests use it.
- A parity test renders each screen from the fixture and compares it pixel for pixel with the prototype. That proves "identical". Each phase then moves one surface from fixture to real data, under behaviour tests.

**Tech Stack:** plain JS and CSS (the prototype's), Tauri 2, the Python sidecar API (unchanged), Playwright WebKit (`toHaveScreenshot`, which needs no new dependency), and the Node test runner.

**Spec:** The approved prototype, `design/mocks/officekit-app-prototype.html`. Its sources are `proto/`, `specs/`, `tools.json` and `search.json` in the session scratchpad; Task 1 brings them into the repo. Supporting context: the owner rules in AGENTS.md, the owner memory "app identical to prototype" (2026-12-19), and the surface map in `.superpowers/sdd/2026-12-19-redesign-port-prototype/surface-map.md`.

## Global Constraints

- Identical means identical. Every screen matches the prototype's rendered result: the last definition wins across its patch files, and polish.js overrides earlier files. Never restyle an old screen as a substitute.
- Icons are the prototype's SVG stroke set (`I` in core.js). Font Awesome leaves the app and the bundle.
- Fonts are Instrument Sans, Bricolage Grotesque and Spline Sans Mono, bundled. No network font loading.
- CSP stays `script-src 'self'` plus hashes. The app may not use `Function`/`eval` or inline `on*` attributes.
- Every action the prototype fakes calls the real route or command. A shipped build never shows fixture data: a test fails the build if the fixture source is reachable outside tests.
- The existing licence rules stay authoritative:
  - The states are `none`, `checking`, `active`, `expired`, `revoked`, `removed` and `locked`.
  - `checking` waits; it never denies.
  - Free tools are `FREE_TOOL_CATEGORIES`/`FREE_TOOL_IDS`.
  - Rust `license_guarded` keeps enforcing.
- AGENTS.md still applies:
  - At most 3 buttons per screen (the editors are exempt).
  - "Choose files…" goes in the drop zone.
  - No secrets or file contents in logs.
  - New API routes get registered in `officekit/mcp/registry.py`.
- No push and no PR until the owner asks.

## Review Focus

- **API down or slow at launch.** Every screen renders its empty or "starting" state from the prototype, never fixture numbers. The screen fills once the sidecar answers.
- **Licence `checking` at launch, then `active`.** No Activate page flashes and no action is denied. The pending action runs once the check settles.
- **Long and odd data:** names, 0 or 1000+ favourites, missing battery (desktop Mac), no Bluetooth, unreadable sensors. The prototype's layout holds and the missing rows hide.
- **Window sizes from 1100×700 to 3440×1440.** The layout is fluid and no screen is tuned to one display (owner, 2026-12-19).
- **Dark mode and window glass.** Every text pairing keeps 4.5:1, checked by the token contrast tests.

---

## Roadmap

Each phase gets its own detailed plan when it starts. Each phase ends with its parity screenshots green, its behaviour tests green, `npm test` green, and a commit.

| Phase | Surface | Real sources (from the surface map) |
|---|---|---|
| **A: Foundation** (this plan, detailed below) | Prototype in the repo, new `index.html`, icons, fonts, data layer, parity harness; old UI retired to `legacy/` | `officekitInstallApiAuth` (index.html:3380-3428) extracted |
| B | Start, the "This Mac" dashboard and its detail popovers | `/api/system/metrics`, `/info`, `/processes`, `/storage-scans/latest`; `system_sensor_metrics`, `system_hardware_metrics` |
| C | All tools, categories, Favorites, ⌘K palette, file intake | `/api/tools/search`; the record store (favourites/recent, `officekit.records.v1`); `file_intake_pending`/`ack` |
| D1–D6 | Tool pages, one plan per group: calculators & units; developer & text; PDF; images & media; files, storage & privacy; audio, dictation & meeting tools | `/api/calculator/*`, `/units`, `/developer/*`, `/pdf/*`, `/file-jobs`, `/media-*`, `/privacy/pii/*`, `/extract/statement`; native file pickers |
| E | Activity and History | `officekit-activity.js` logic, `/api/file-jobs/{id}`, saved results, `/api/export/result` |
| F | Settings, every pane | `app_settings_*`, `storage_settings_*`, permissions, `agent_*`, clipboard, launcher, screenshots, dictation, windows, ergonomics commands |
| G | Setup, Activate, Licence details, help menu, updates, Help & feedback, crash notice, notice banner | `license_*`, `setup` commands, `update_*`, `support_ticket_*`, `/api/communications/banner` |
| H | Side windows in HTML: Quick controls, Live Workspace, Meeting card, Reminder, Screenshot Editor | `quick-controls.html`, `coach-workspace.html`, `meeting-result.html`, `ergonomics-companion.html`, screenshot modules |
| I | Native Swift panels redrawn to the prototype: Launcher/Clipboard/Snippets, menu-bar drawers, Desktops, Capture bar, Speech-to-text and Coach HUDs | `macos-global.swift`, `macos-drawers.swift`, `macos-desktops.swift`, `macos-capture-bar.swift`, `macos-dictation.swift` |
| J | First open intro, then retire `legacy/` and its tests; update DESIGN_SYSTEM.md and docs | The approved first-open mock |

**Where the prototype shows something the app has no source for**, the item is listed in that phase's plan for an owner ruling (build the source, or drop the item). Examples:
- The disk split into System/Apps/Docs.
- Per-app energy.
- Device names on the licence.
- Menu-bar graph styles.
- A notification bell with general banners.

**Old tests:**
- Python, Rust and Swift suites keep running unchanged; the backend doesn't move.
- The old UI and Node specs that read the old `index.html` go to `legacy/` in Phase A, excluded from the default run.
- Each phase ports the behaviour assertions for its surface to the new markup: bounds, errors, licence gating, the button limit, focus and contrast. It then deletes their legacy copies. Phase J deletes whatever is left.

---

## Phase A: Foundation

### Task A1: Bring the prototype in, harness stripped

**Files:**
- Create: `ui/proto/*.js`, `ui/proto/*.css` (copied from the scratchpad, without `notes.js`)
- Create: `ui/specs/*.js`, `ui/body.html`
- Create: `scripts/build-app-ui.mjs`
- Test: `tests/app-ui-build.test.mjs`

**Interfaces:**
- Produces: `dist-ui/assets/app.js` and `dist-ui/assets/app.css`. File order is the order in the scratchpad's `build.py`. The specs come first, wrapped as `SPEC()` calls.

- [ ] **Step 1: Write the failing test.** `tests/app-ui-build.test.mjs` checks the built bundle:
  - It contains no `Function(`, no `eval(`, no ` on[a-z]+="` attributes, no `fonts.googleapis`, and none of the ids `#mac`, `#menubar`, `#lic`, `#scenes`, `#count` or `#notes`, and no `pgDemo`.
  - It contains every BESPOKE key and every SPEC id from `ui/specs`.
- [ ] **Step 2: Run it.** `node --test tests/app-ui-build.test.mjs`. Expected: FAIL (no bundle).
- [ ] **Step 3: Write `scripts/build-app-ui.mjs`.**
  - It concatenates the files in `build.py` order into external `app.js`/`app.css`, and wraps `app.js` in `DOMContentLoaded`.
  - Remove the review harness from the copied sources: `body.html` keeps only `#win` and the overlays the app owns (palette, sheet, setup, toast, help menu).
  - `calcExpr` drops `Function()` and uses the existing `/api/math/eval`, or drops the feature where only the native launcher uses it.
  - Replace the two inline `onclick` attributes in bespoke.js with delegated listeners.
- [ ] **Step 4: Run it.** Expected: PASS.
- [ ] **Step 5: Commit** with `feat(ui): prototype sources in the repo and their bundle`.

### Task A2: Data layer with real and fixture sources

**Files:**
- Create: `ui/data/api.js` (`officekitInstallApiAuth` moved here verbatim from index.html)
- Create: `ui/data/source.js`
- Create: `ui/data/fixture.js` (the prototype's mock data: `M`, `ACTV`, `HX`, `CLIPS`, `APPS`, `SNIPS`, `LIC_MACS`, `st` defaults)
- Test: `tests/app-data-source.test.mjs`

**Interfaces:**
- Produces: `OK.data`, which has the same shape in both sources and one function per surface. Phase A ships only `catalogue()` and `licence()`; later phases add theirs.
- The `fixture` source is selected only by `?fixture=prototype` together with the test-only build flag `OFFICEKIT_UI_FIXTURE=1`. Release builds strip `fixture.js`.

- [ ] **Step 1: Write the failing tests.**
  - The release bundle contains no fixture data (no `MacBook Pro · M3 Pro`, no `LIC_MACS`).
  - `OK.data.licence()` maps every real state, including `none` and `checking`.
  - `api.js` rejects a token under 32 characters or containing whitespace, and an origin that isn't `http://127.0.0.1/` (moved assertions from the existing tests).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** Prototype code reads `OK.data` where it read the globals.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task A3: The new index.html, icons and fonts

**Files:**
- Replace: `index.html` with the prototype window shell. The old page moves to `legacy/index.html`.
- Modify: `scripts/build-ui-assets.mjs` (drop Font Awesome; keep the three fonts)
- Modify: `src-tauri/tauri.conf.json` (CSP hashes, `trafficLightPosition` matched to the prototype's `.lights`)
- Modify: `playwright.config.mjs` and the Node test glob, so `legacy/` specs are excluded
- Test: `tests/app-shell.test.mjs`

- [ ] **Step 1: Write the failing tests.**
  - `index.html` links no Font Awesome and no remote font.
  - The bundle's icon set has every name the specs and screens use: no `I.dot` fallback for a named icon.
  - `#win` has the sidebar items Start, All tools, Activity, History and Favorites, then the Tools categories with icons, then Settings.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.**
  - The native window chrome replaces `.lights`: the traffic lights are drawn by macOS at the same spot.
  - The `.win` frame becomes the full window.
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Commit.**

### Task A4: The parity harness

**Files:**
- Create: `scripts/prototype-baselines.mjs`. It screenshots the prototype's `#win` for every scene in `SCENE_DESC`, in light and dark, at the `#win` size, and stores the images as Playwright snapshot baselines.
- Create: `ui-tests/prototype-parity.spec.mjs`

- [ ] **Step 1: Write the spec.** For each scene, open the app with the fixture at the same viewport and `expect(page).toHaveScreenshot('<scene>-<theme>.png', { maxDiffPixelRatio: 0.002 })`.
- [ ] **Step 2: Run it before A1–A3 land.** Expected: FAIL (old app).
- [ ] **Step 3: Generate the baselines** from the prototype and run against the new app. Expected: PASS on every scene that Phase A owns (shell, Start, All tools, a category, a tool page, Settings, Activity, History). Scenes owned by later phases are listed as `test.fixme` with their phase.
- [ ] **Step 4: Commit.** The baselines are committed; they are the visual spec from now on.

### Task A5: Real catalogue and licence on the new shell

- [ ] **Step 1: Write the failing tests** for the Review Focus lines that Phase A owns:
  - API down: the sidebar categories stay empty, then fill.
  - `checking` then `active`: no Activate page flash.
  - Sizes 1100×700 to 3440×1440: no horizontal overflow, and the sidebar stays within its clamp.
- [ ] **Step 2: Wire them.**
  - `OK.data.catalogue()` reads `GET /api/tools/search`, honouring `MERGED_TOOL_IDS` and the release profile.
  - `OK.data.licence()` reads the `license_status`/`license-state-changed` event, and `gate()` follows `requireLicensedTool` semantics.
- [ ] **Step 3: Run them.** Expected: PASS. Then run `npm test`; the Python, Rust and Swift suites must stay green.
- [ ] **Step 4: Commit.** Then run `npm run dev` and take side-by-side screenshots with the prototype for the owner.
