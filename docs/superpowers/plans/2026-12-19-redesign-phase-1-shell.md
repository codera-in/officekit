# OfficeKit redesign — roadmap, and Phase 1 (window shell and tokens) implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the approved redesign into the real Tauri app, starting with the shell every screen sits in: the new tokens and fonts, a left sidebar, a slimmer title bar, and the licence footer.

**Architecture:** Restyle in place, keep the logic. The app is plain DOM code in `index.html` plus `assets/*.js` (no framework), and about 3,600 Playwright locators and 580 markup assertions are tied to today's ids. So each phase keeps the existing ids and functions (`switchTab`, `selectCategoryPill`, `openToolCategory`, `requireLicensedTool`, the record store), replaces markup and CSS around them, and updates the tests it moves. New UI lives in small new asset files that bind their own listeners; nothing new goes into the 1 MB inline script except event dispatches.

**Tech Stack:** Tauri 2, plain JS (IIFE modules on `window`), Tailwind 4 + daisyUI 5 (`assets/officekit.input.css`), `@fontsource-variable` fonts, Node test runner, Playwright (WebKit).

**Spec:** `design/mocks/officekit-app-prototype.html` (owner-reviewed; artifact https://claude.ai/artifact/WD9VjuxN5LKLoeBY6GD5ZK). Its review panel ("Notes") is the requirement list. Owner rules in `AGENTS.md` and memory: logo kept (indigo #4f46e5, white OK, amber underline); flat gray tool icons, accent on hover; Mac-native controls only; free version is view-only outside the free tools; straight inset hairline separators; no pour/fill effects except the Color Reader; at most 3 `.btn` per screen.

## Roadmap (one plan per phase; each ships on its own)

| Phase | Scope | Reuses |
|---|---|---|
| **1. Shell and tokens (this plan)** | Tokens, fonts, sidebar (Start, All tools, Activity, Favorites, categories, Settings), title bar with back/title/search/help, licence footer | `switchTab`, `selectCategoryPill`, `openToolCategory`, licence state |
| 2. Start | This Mac card with detail panels (battery, temperature, uptime, Bluetooth), live tiles, drop zone, Your tools, Recent | `officekit-tools-glance.js`, `system_sensors.rs`, `menu_stats.rs` |
| 3. All tools, Favorites page, ⌘K | Grid/list views, grouped macOS list, Favorites page, fuzzy search (typos, skipped letters, initials) in `engine_comms.search_tools` so the native launcher gets it too | `/api/tools/search`, `#search-modal` |
| 4. Activity and History | Jobs, saved results, History split from Activity | `officekit-activity.js`, record store |
| 5. Settings and the free-version lock | New settings layout, Menu bar page (widget styles, order), one view-only guard for unpaid use | `officekit-settings*.js`, `license_gate.rs` |
| 6. Activation and licence | Activate page, licence details listing the Macs on the licence (needs the licence service to return device names) | `license_*` commands |
| 7. First open | Launcher-led intro, setup | `officekit-setup.js`, `officekit-tour.js` |
| 8. Tool pages | Shared header, work area with drop zone, bottom bar, done-state morph on every action button, reveal animations | `officekit-tool-actions.js`, `officekit-results.js`, `officekit-result-state.js` |
| 9. Native panels | Quick controls (web), menu-bar drawers, launcher/clipboard/snippets, capture bar, dictation HUD (Swift) | `quick-controls.html`, `macos-*.swift` |
| 10. Wrap-up | `DESIGN_SYSTEM.md` decisions, remove the review mocks, DMG smoke test | — |

## Global Constraints

- Local-first: no network fonts or CDNs; fonts ship in `dist-ui/assets` from `node_modules/@fontsource-variable/*` like Plus Jakarta Sans today.
- Inline scripts are CSP-pinned by hash; run `npm run build:ui` after any `index.html` script change (it rewrites the hashes).
- New UI binds listeners with `addEventListener`; it does not add `data-officekit-click` entries.
- Every new asset file is added to the copy list in `scripts/build-ui-assets.mjs` and a `<script>`/`<link>` tag in `index.html`.
- Keep these ids working: `#license-badge-btn`, `#license-status-text`, `#global-search-trigger`, `#officekit-help-button`, `#officekit-help-menu`, every `[data-sidebar-tab]`.
- Copy: sentence case, no em-dash ranges in UI text, "Favorites", "All tools", "Activate".
- At most 3 `.btn` per screen; sidebar items, links and segmented controls do not count.
- Conventional Commits on branch `redesign/phase-1-shell`.

## Review Focus

- Catalogue not loaded yet, or `/api/tools/search` fails: the fixed items still render and work; the category list stays empty without an error, then fills on load.
- Licence `checking`, `expired`, `revoked`, `removed`: the footer never says "Activated" unless the state is `active`.
- Favorites count: 0 shows no number; more than 99 shows "99+".
- Keyboard: ⌘1/⌘2/⌘, still switch screens and move `aria-current`; every sidebar item is reachable with Tab and has a visible focus ring.
- Dark mode: sidebar, footer and title bar use tokens only (no hard-coded colours), checked by the existing dark-wash specs.

---

### Task 1: New tokens and bundled fonts

**Files:**
- Modify: `design/officekit-tokens.css` (light `:root` and dark block)
- Modify: `package.json`, `package-lock.json` (add `@fontsource-variable/instrument-sans`, `@fontsource-variable/bricolage-grotesque`, `@fontsource-variable/spline-sans-mono`)
- Modify: `scripts/build-ui-assets.mjs:28-40` (copy the three latin `wght-normal` woff2 files)
- Modify: `assets/officekit.input.css:872-890` (`@font-face` for the three)
- Modify: `docs/THIRD-PARTY-LICENSE-AUDIT.md` (three OFL fonts)
- Test: `tests/redesign-tokens.test.mjs` (new); update any test pinning old token values (`grep -l "#16749a\|--ok-accent" tests/*.mjs`)

**Interfaces:**
- Produces: CSS variables used by every later task: `--ok-page --ok-side --ok-bg --ok-card --ok-raised --ok-ink --ok-ink-2 --ok-ink-3 --ok-line --ok-line-2 --ok-hover --ok-sel --ok-accent --ok-accent-ink --ok-accent-soft --ok-good --ok-warn --ok-bad --ok-font --ok-font-display --ok-font-mono --ok-ease`. Values are the prototype's (`base.css` `:root` and `[data-theme=dark]`), e.g. light `--ok-accent: oklch(51% .22 277)`, dark `--ok-accent: oklch(64% .19 277)`. The existing names (`--ok-text`, `--ok-muted`, `--ok-surface…`, `--ok-success`, `--ok-error`) become aliases of the new ones so current screens shift with them.

- [ ] **Step 1: Write the failing test** `tests/redesign-tokens.test.mjs`: read `design/officekit-tokens.css`; assert it defines each produced variable in both `:root` and the dark block; assert `--ok-accent` is `oklch(51% .22 277)` light and `oklch(64% .19 277)` dark; assert `--ok-text: var(--ok-ink)`; assert `--ok-font` starts with `"Instrument Sans Variable"`.
- [ ] **Step 2: Run** `node --test tests/redesign-tokens.test.mjs` — expect FAIL.
- [ ] **Step 3: Implement** the tokens; `npm install -D` the three font packages; copy their woff2 in `build-ui-assets.mjs`; add `@font-face` blocks (font-display: swap).
- [ ] **Step 4: Run** `node --test tests/redesign-tokens.test.mjs tests/ui-build.test.mjs` — expect PASS, and `npm run build:ui` lists the three fonts in `dist-ui/assets`.
- [ ] **Step 5: Commit** `feat(ui): redesign tokens and bundled fonts`

### Task 2: Sidebar model and module

**Files:**
- Create: `assets/officekit-sidebar.js`
- Test: `tests/officekit-sidebar.test.mjs` (new; load with `tests/helpers/vm.mjs`)

**Interfaces:**
- Produces `window.OfficeKitSidebar`:
  - `model({ route, view, chip, favoritesCount, categories, licence }) -> { items: Array<{ id, label, route, current, count? }>, categories: Array<{ name, current }>, footer: { tone: 'free'|'active'|'checking'|'attention', title, detail } }`. `route` is the shown tab (`tools`, `activity`, `settings`, …); `view` is `'start'|'all'` (which sidebar item opened the Tools page; both show it); `chip` is `toolGalleryCategory`.
  - `mount(navElement, actions)` — renders into `#officekit-sidebar` and binds clicks; `actions = { start(), allTools(), activity(), favorites(), category(name), settings(), licence() }`.
  - `update(partialState)` — re-renders with merged state.
- Rules the model pins: `start` is current when `route==='tools' && chip==='' && view==='start'`; `allTools` when `route==='tools' && chip==='' && view==='all'`; `favorites` when `chip==='★ Favorites'`; a category when `chip===name`. Count: `favoritesCount>99 ? '99+' : favoritesCount||undefined`. Footer: `active` → `{tone:'active', title:'Activated', detail:'Files stay on this Mac'}`; `checking` → `'Checking licence…'`; `expired|revoked|removed` → `tone:'attention'` with today's wording from `officekitRenderLicenseChrome`; anything else → `{tone:'free', title:'Free tools', detail:'Calculators, converters and developer tools.'}`.

- [ ] **Step 1: Write failing tests** for `model`: current item per route/chip; count 0 → none, 7 → 7, 120 → "99+"; footer per licence state (each of `checking active expired revoked removed none`); empty `categories` yields `categories: []`.
- [ ] **Step 2: Run** `node --test tests/officekit-sidebar.test.mjs` — expect FAIL.
- [ ] **Step 3: Implement** `model`, `mount`, `update`. Markup: `<button type="button" class="ok-side__item" data-sidebar-tab="…" aria-current="page"?>` with a Font Awesome icon (gray, accent on hover) and label; Favorites gets `<span class="ok-side__count">`; categories under a `Tools` label; Settings pinned at the bottom with `⌘,`; footer `<div class="ok-side__sig" role="button" tabindex="0">`.
- [ ] **Step 4: Run** the test — expect PASS.
- [ ] **Step 5: Commit** `feat(ui): sidebar model and module`

### Task 3: Shell layout — sidebar in, slim title bar

**Files:**
- Modify: `index.html:997-1032` (top bar) and `:1056` (`#app-shell`): add `<nav id="officekit-sidebar" aria-label="OfficeKit" data-tauri-drag-region>` as the first child of `#app-shell`; move the brand into the sidebar head (logo SVG unchanged); remove the Tools/Activity/Settings icons from the top bar (the sidebar now carries `data-sidebar-tab`); add `<button id="officekit-back" aria-label="Back">` and `<h1 id="officekit-title">` at the start of the bar; keep `#global-search-trigger`, `#license-badge-btn`, help menu.
- Create: `assets/officekit-shell.css`, imported from `assets/officekit.input.css` after the tokens.
- Modify: `index.html` script tags (add `officekit-sidebar.js` before `officekit-chrome.js`), `scripts/build-ui-assets.mjs` copy list.
- Modify: `src-tauri/tauri.conf.json` `trafficLightPosition` so the lights sit inside the sidebar head (x 20, y 22).
- Test: `ui-tests/sidebar-nav.spec.mjs` (rewrite), `ui-tests/window-layout.spec.mjs`, plus the node tests that assert top-bar markup (`grep -l "ok-topbar__nav\|ok-topbar__brand" tests/*.mjs`).

**Interfaces:**
- Consumes: Task 1 tokens; Task 2 `OfficeKitSidebar.mount`.
- Produces: `#officekit-title` text = current screen name ("Start", "All tools", "Favorites", "Activity", "Settings", or the tool name), set by Task 4.

- [ ] **Step 1: Write failing Playwright tests** in `sidebar-nav.spec.mjs`: sidebar visible at 1240×840 with items Start, All tools, Activity, Favorites, then a `Tools` label and the catalogue categories, Settings at the bottom; the top bar no longer contains `[data-sidebar-tab]`; the brand mark is inside `#officekit-sidebar`; sidebar width 224 px; traffic-light inset area (48 px) is a drag region.
- [ ] **Step 2: Run** `npx playwright test ui-tests/sidebar-nav.spec.mjs` — expect FAIL.
- [ ] **Step 3: Implement** markup and `officekit-shell.css`: sidebar `background: var(--ok-side)`, items 30 px high, 8 px radius, label 13 px, icons 16 px `var(--ok-ink-3)` turning `var(--ok-accent)` on hover; current item `background: var(--ok-sel)`; footer divider is a `::before` hairline (never a border on a rounded box); title bar 52 px, transparent, `data-tauri-drag-region`.
- [ ] **Step 4: Run** the spec plus `window-layout`, `design-consistency`, `theme-dark-mode`, `theme-dark-washes` — expect PASS; fix the node markup tests the move broke (assert the new location, not the old).
- [ ] **Step 5: Commit** `feat(ui): sidebar shell and slim title bar`

### Task 4: Wire routes, title, favorites count and licence

**Files:**
- Modify: `index.html` — `switchTab` end (`:7589`, beside the `officekit:tab-shown` dispatch), `toggleFavorite`/`reorderFavorites` (`:184`, `:198`), `officekitSetLicenseState` (`:15167`), `selectCategoryPill` (`:15677`): dispatch `officekit:favorites-changed` and `officekit:license-changed` (`detail: { state }`); no other logic changes.
- Modify: `assets/officekit-sidebar.js` (listen to `officekit:tab-shown`, `officekit:favorites-changed`, `officekit:license-changed`; set `#officekit-title`; back button uses the existing history if any, else hidden).
- Test: `ui-tests/sidebar-nav.spec.mjs` (extend), `tests/officekit-sidebar.test.mjs`.

**Interfaces:**
- Consumes: `switchTab(tab)`, `officekitShowToolsSection(section)`, `selectCategoryPill(category)`, `openToolCategory(category)`, `officekitToolsFavoriteIds()`, `officekitLicenseState`, `openLicenseBadge()`, `OFFICEKIT_TOOLS_FAVORITES_CHIP`.
- Actions passed to `mount`: Start → `switchTab('tools'); officekitShowToolsSection('')`; All tools → `selectCategoryPill(''); switchTab('tools')`; Favorites → `switchTab('tools'); selectCategoryPill(OFFICEKIT_TOOLS_FAVORITES_CHIP)`; category → `openToolCategory(name)`; Activity → `switchTab('activity')`; Settings → `switchTab('settings')`; footer → `openLicenseBadge()`.

- [ ] **Step 1: Write failing tests**: clicking each item shows its screen and moves `aria-current`; Favorites shows the favorites list and its count equals `officekitToolsFavoriteIds().length`, updating after starring a tool; ⌘1, ⌘2, ⌘, move `aria-current`; licence fixtures (`checking`, `active`, `expired`, `none`) give the footer text from Task 2; with `/api/tools/search` failing, the fixed items still work and no category renders.
- [ ] **Step 2: Run** — expect FAIL.
- [ ] **Step 3: Implement** the dispatches and listeners.
- [ ] **Step 4: Run** `npm run build:ui && npx playwright test ui-tests/sidebar-nav.spec.mjs` and `node --test tests/officekit-sidebar.test.mjs` — expect PASS.
- [ ] **Step 5: Commit** `feat(ui): sidebar routes, favorites count and licence footer`

### Task 5: Full suite, design record, screenshots

**Files:**
- Modify: `DESIGN_SYSTEM.md` (new "Window shell" section: sidebar, title bar, footer, tokens, fonts; owner decision 2026-12-19)
- Modify: any remaining tests broken by Tasks 1–4.

- [ ] **Step 1: Run** `npm test` — expect PASS (fix tests that pinned the old top bar or tokens; never weaken an assertion about behaviour).
- [ ] **Step 2: Run** `npm run test:ui` — expect PASS.
- [ ] **Step 3: Run** `cargo test --manifest-path src-tauri/Cargo.toml` (tauri.conf change) — expect PASS.
- [ ] **Step 4: Capture** light and dark screenshots of Start, All tools, Favorites, Settings at 1240×840 for the PR.
- [ ] **Step 5: Commit** `docs: window shell in the design system`; open the PR with screenshots, tests run, and the packaging note (three new font packages).
