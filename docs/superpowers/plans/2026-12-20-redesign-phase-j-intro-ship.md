# Redesign Phase J: the first-open intro, a shipped bundle without the review harness, docs

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** The approved first-open intro (`design/mocks/officekit-first-open.html`) plays once on the first launch of the redesigned app and leads into Phase G's setup and Home's new-user page; the shipped bundle carries no review harness and no way into fixture data; the docs describe the shipped redesign. Retiring `legacy/` and the bundled 1.0.190 assets is **not** in this phase (the owner has not approved it; many phases cut code out of them at build time).

**Architecture:**
- The intro is its own page, `assets/officekit-intro.html`, with `officekit-intro.js` and `.css` (sources in `ui/intro/`), shown in the window's existing `#intro` iframe (`frame-src 'self'`). No `srcdoc`, no inline script: CSP `script-src 'self'` holds. The page and the window talk by `postMessage` (same origin, source checked). The window side is `ui/wire/intro.js`: it decides whether to play, marks it seen, activates through the licence wiring (`license_activate`, never inside the iframe), opens Buy, stores the picks and hands over.
- The build makes two bundles: the shipped `dist-ui/assets/officekit-app.js` (fixture switch compiled to `false`, no harness) and a test-only fixture bundle in `.build/ui-fixture/` (adds `ui/fixture/harness.js`, which puts the prototype's review markup back). The Playwright static server serves the fixture bundle under `/fixture/`; the parity and motion specs open `/fixture/?fixture=prototype`. Every other spec runs the shipped bundle.

**Sources:** the mock (look, motion, copy); `ui/proto/main.js` (the prototype's handover: Home, new-user page, window fade); `ui/wire/setup.js` (Phase G launch order); `ui/wire/help.js` (`OfficeKitCrashCheck`); `ui/wire/licence.js` (activation); `assets/officekit-setup.js` / `officekit-tour.js` (where 1.0.190 kept first-run flags: localStorage keys `officekit.setup.done_v1`, `officekit.tour.*`).

## Tasks

- [ ] **J0 headphone-motion test** (`scripts/test-headphone-motion.mjs`): give the throwaway crate the app's `Cargo.lock`, so offline cargo uses the pinned `serde` instead of refusing the cached, yanked 1.0.229; a failure in offline mode says what to fetch.
- [ ] **J1 shipped bundle without the harness** (`scripts/build-app-ui.mjs`, `scripts/build-ui-assets.mjs`, `index.html`, `ui/fixture/harness.js`, `ui/proto/*` null guards, `scripts/ui-test-static-server.mjs`, the parity/motion specs). Test first: `tests/app-ui-build.test.mjs` fails if the shipped bundle answers `?fixture=prototype` with fixture data, contains the harness, or `index.html` holds `#count`, `#lic`, `#scenes`, `#rvdemo`, `#menubar`, `#deskhint`, the review caption or `notes.js`; and that the fixture bundle still has both. `#mac` stays as the window's root (renaming it would change every overlay's container and the parity CSS).
- [ ] **J2 the intro page** (`ui/intro/*`, bundle step). Test first (`tests/app-intro.test.mjs`): the page has no inline script or `on*=` attribute and no remote font; its CSS rules are the mock's; the build writes the three files.
- [ ] **J3 the intro in the window** (`ui/wire/intro.js`, `ui/wire/setup.js`, `ui/wire/help.js`, `ui/wire/licence.js`). Test first (`ui-tests/intro-real.spec.mjs`, stubbed API and `__TAURI__`): plays once (seen key), never under automation unless `?intro=auto`; Skip intro; picks put those groups first in the sidebar and are kept; unlock calls `license_activate` with the typed values, shows the native error verbatim, a success shows the unlocked state; Buy calls `open_checkout_page` (hidden in a private beta); an already active Mac skips the unlock step; Reduce motion plays no movement; the handover lands on Home's new-user page, then setup opens (activated, not done), the crash notice waits for the intro and skips setup that launch; ≤ 3 buttons on each step.
- [ ] **J4 docs**: DESIGN_SYSTEM.md (version bump, the shipped redesign, first open), `docs/TESTING.md` (bundles, fixture route, spec families), `docs/parity/README.md` (counts, "What's left" listing every `sample` entry with its reason).
- [ ] **J5 close**: ledger, morning decisions, `npm test`, full `npx playwright test` (both projects), progress line.

## Launch order (recorded)

1. Licence follows its state (`checking` until known). 2. The intro, if this Mac has never seen it. 3. When the intro hands over (or at once when it doesn't play): the crash notice, if one is pending; a launch that shows it skips setup and the tour (Phase G rule). 4. Otherwise setup, on an unlocked Mac whose setup isn't done (Phase G rule). 5. Home: the new-user page for someone with nothing starred, opened or run.
