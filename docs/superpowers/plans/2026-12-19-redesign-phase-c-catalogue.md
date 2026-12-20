# Phase C: The Real Catalogue, Favourites, ⌘K and File Intake — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** All tools, the category pages, Favorites, Recent, Start's "Your tools" and "Recent", the ⌘K palette and Start's drop zone / Choose files… / ⌘O use the real catalogue, the real record store and the real file intake, and look and move exactly like the prototype.

**Architecture:**
- The prototype keeps its tools in `TOOLS`/`BYID` (`ui/proto/core.js:105`), its lists in `st.favs`, `st.recent`, `st.pinned`, and its search index in `IDX`.
- New pure modules in `ui/data/` map the real sources into those shapes: `catalogue.js` (`/api/tools/search` records → prototype tools, free/paid) and `records.js` (the old page's record store `officekit.records.v1`, moved verbatim, plus starter-favourite seeding).
- New wiring in `ui/wire/catalogue.js` (real source only) fills `TOOLS`/`BYID`/`IDX` when the API answers, binds stars/reorder/open to the store, sends ⌘K and the All tools filter to the API, and routes picker, ⌘O, native drops and Finder hand-offs into the prototype's intake page with the real files.
- Fixture mode (`?fixture=prototype`, browser only) is untouched, so the parity and motion specs keep comparing with the approved prototype.

**Tech Stack:** the prototype's plain JS, the local API, Tauri `invoke`/`listen`, Node test runner, Playwright WebKit.

**Spec:** `design/mocks/officekit-app-prototype.html`; the port plan `docs/superpowers/plans/2026-12-19-redesign-port-prototype.md` (Phase C row, Global Constraints, Review Focus); surface map rows All tools, Tool pages pickers, ⌘K; parity reference `legacy/index.html` (record store :33-295, starter favourites :953, search :15330-15420, `officekitBrowsableTools` :15489, licence :14596-14613) and `assets/file-intake-capabilities.js`.

## Global Constraints

- Everything in the port plan's Global Constraints applies.
- The real source never shows a prototype sample tool, favourite, recent or file. Before the catalogue answers, lists are empty and All tools says "Loading tools…"; on failure it says the old page's "The tool catalog could not be loaded. Check that OfficeKit is ready, then try again." and retries every 2 s.
- The catalogue is `GET /api/tools/search?q=` (the API already applies the private-beta release profile, `app.py:4090`). Browsing lists only tools without `search_only` (old `officekitBrowsableTools`); search shows every record; `also_in` puts a tool in each named category.
- Free = `FREE_TOOL_IDS` (`qr_generator`) or a `FREE_TOOL_CATEGORIES` category (`Calculators`, `Unit Converters`, `Developer & network`) unless in `PAID_TOOL_IDS` (`clipboard_manager`, `global_launcher`, `network_diagnostics`, `network_dns`, `network_ping`, `network_interfaces`). No change to the boundary.
- Favourites and recents live in `localStorage['officekit.records.v1']` with the old store's validation, `MERGED_TOOL_IDS` migration, `RECENT_LIMIT` 50, the 2 MB store limit and `savedResults` preserved. Starter favourites seed once (`officekit.favorites.seeded.v1`).
- Tool search in ⌘K comes from the API only (as the old page); when it fails the palette shows the prototype's "Tool search is unavailable… Retry" line and still lists settings and Mac features.
- Files reach intake only through the native selection (`file_selection_open`, `file_intake_pending`/`file_intake_ack`, `GET /api/file-selections/{id}?limit=30`). At most 30 files; at most 8 batches (Rust).
- `file_selection_open`/`file_intake_*` are paid native commands: while locked, Choose files, ⌘O and a drop go through `gate()` (checking waits, never denies).
- No new API routes or native commands.

## Review Focus

- **API down at launch, then up.** Nav and lists empty and "Loading tools…", no console errors, then the real catalogue fills sidebar, All tools, Start and ⌘K without a reload.
- **0 and 1000+ favourites; long tool names.** Empty Favorites shows the prototype's empty line; 1000 favourites render and reorder without layout overflow at 1100×900 and 3440×1440.
- **A corrupt or unreadable record store.** The app keeps working with empty lists and does not overwrite the stored data.
- **Licence locked, then checking.** Locked: Choose files opens Activate; checking: the pick waits and runs once active. Free tools are marked by the licence rule, not sample flags.
- **⌘K typed fast.** A stale answer never replaces a newer one.

## Owner rulings needed (default applied)

1. **Search-only tools (80) are not browsed**; they appear in ⌘K and the All tools filter. Old page behaviour. Reverse: drop the `search_only` filter in `toCatalogue`.
2. **Color Reader and Window Layouts** have no registry entry, so the real window doesn't list them. Reverse: add them to the registry.
3. **"Your tools"** has no source (setup picks Mac features, not tools). Default: the first four favourites, caption "Tools you starred"; hidden when there are none.
4. **Request this tool** opens the prototype's Help & feedback sheet prefilled, as the old page opened its support form; sending is Phase G.
5. **Recent** is recorded whenever a tool page opens (prototype), including a paid tool opened to look around while locked (the old page recorded only after the licence check).

---

### Task C1: The real catalogue

**Files:** Create `ui/data/catalogue.js`, `ui/wire/catalogue.js`, `tests/app-catalogue.test.mjs`, `ui-tests/catalogue-real.spec.mjs`. Modify `scripts/build-app-ui.mjs` (data and wire lists), `ui/proto/core.js` (`renderAll`/`renderGroup` category membership and counts).

**Interfaces — Produces:**
- `OfficeKitCatalogue.toCatalogue(response)` → `{ all: Tool[], browse: Tool[] }`, `Tool = {id, n, c, d, free, also: string[], so: boolean}`; invalid records dropped; throws on a response without a `tools` array.
- `OfficeKitCatalogue.isFree({id, c})` → boolean.
- Wire: `CAT = {state: 'loading'|'ready'|'failed'}`; `catLoad()` fills `TOOLS` (browse), `BYID` (all), `IDX` (all) in place, rebuilds `#nav`, re-renders the current view.

- [ ] Failing node tests: real-shaped records map to `{id,n,c,d}`; free per the rule (Calculators free, `network_diagnostics` paid, `qr_generator` free, Images paid); `search_only` out of `browse`, in `all`; `also_in` → `also`; a record missing `id`/`name` dropped; `{}` throws.
- [ ] Failing browser tests (routed `/api/tools/search`): All tools lists the routed tools and count; sidebar categories are the routed ones; a search-only tool is absent from All tools; API 503 then 200: "Loading tools…"/failure line, then the list fills; free marking per the rule; ≤3 buttons.
- [ ] Implement, run, commit `feat(ui): All tools and categories read the real catalogue`.

### Task C2: Favourites, recents and "Your tools" in the record store

**Files:** Create `ui/data/records.js`, `tests/app-records.test.mjs`, `ui-tests/favourites-real.spec.mjs`. Modify `ui/wire/catalogue.js`, `scripts/build-app-ui.mjs`, `ui/proto/core.js` (Start "Your tools" caption via `st.pinnedNote`).

**Interfaces — Produces:**
- `OfficeKitRecords.create(storage, idFactory, clock)` → the old store (`read`, `toggleFavorite`, `reorderFavorites`, `recordRecent`, `clearRecents`, `saveResultSnapshot`, `deleteSavedResult`), verbatim.
- `OfficeKitRecords.seedStarterFavorites(store, storage)`; `OfficeKitRecords.STARTER_FAVORITES`.
- Wire: `recSync()` sets `st.favs`, `st.recent`, `st.pinned` from the store (ids in `BYID`), `favOrder(visible)` keeps hidden favourites when saving an order.

- [ ] Failing node tests: an existing v1 blob reads back unchanged; merged ids migrate (`image_converter` → `image_batch`); recents cap at 50 and dedupe; reorder rejects a different set; a corrupt blob reads `corrupt` and is never overwritten by toggle; seeding runs once and keeps a later unstar.
- [ ] Failing browser tests: star persists across reload; unstar persists; ⌥→ and drag reorder persist; opening a tool puts it first in Start's Recent and in ⌘K's empty list after reload; pre-seeded v1 favourites from the old app show; 0 favourites (seeded flag set, none) shows the empty line and hides "Your tools"; 1000 favourites with a long name: no horizontal overflow at 1100×900 and 3440×1440.
- [ ] Implement, run, commit `feat(ui): favourites and recents persist in the record store`.

### Task C3: ⌘K and the All tools filter search the API

**Files:** Modify `ui/wire/catalogue.js`. Test `ui-tests/search-real.spec.mjs`.

**Interfaces — Produces:** `toolSearch(q)` → `Promise<Tool[]>` via `/api/tools/search?q=`, mapped by `toCatalogue(...).all`; `palRender` and `renderAll` use the latest answer per query (sequence number).

- [ ] Failing browser tests: ⌘K "merge" lists the API's results in the API's order; 503 shows "Tool search is unavailable right now…" with Retry and still the settings rows; Retry after the API is back shows tools; a slow first answer does not replace a later one; no match shows "Request this tool", which opens Help & feedback prefilled; the All tools filter shows the API's results.
- [ ] Implement, run, commit `feat(ui): ⌘K and the tools filter search the real catalogue`.

### Task C4: File intake from the picker, ⌘O, drops and Finder

**Files:** Modify `ui/wire/catalogue.js` (or `ui/wire/intake.js` if it grows), `ui/data/catalogue.js` (`toIntakeFiles(manifest)`). Test `tests/app-catalogue.test.mjs`, `ui-tests/intake-real.spec.mjs`.

**Interfaces — Produces:** `OfficeKitCatalogue.toIntakeFiles(manifest)` → `[{name, bytes, meta:'', on:true, id}]` or throws "Choose at most 30 regular files in one batch."; wire `intakeOpen(selection, origin)`; `ACT.choose` and ⌘O call `file_selection_open {mode:'files', access:'read'}` behind `gate('Work on files','drop')`; `officekit-file-intake` and start-up drain `file_intake_pending`, read each manifest, `file_intake_ack`, show; origin from `intakeSource` (`open_with` → "Opened from Finder", `launcher` → "Selected in Finder", else "Dropped into OfficeKit"); the picked tool's state gets `ts.selection` for Phase D.

- [ ] Failing node tests: manifest → files with real names/sizes; `hasMore` or 31 files throws; empty throws.
- [ ] Failing browser tests (stubbed `__TAURI__`): Choose files shows the picked names, types and sizes and never a sample name; cancel does nothing; ⌘O does the same; a queued Finder selection appears at start-up as "Opened from Finder" and is acked; the event drains a drop; locked: Choose files opens Activate and no picker; checking then active: the picker runs once; the intake page has ≤3 buttons.
- [ ] Implement, run, commit `feat(ui): files reach the tool choice from the picker, drops and Finder`.

### Task C5: Phase close

- [ ] `npm test` (background), parity, motion, `locked-app`, `start-real` and the four new specs at both sizes.
- [ ] Ledger, morning decisions, `progress.md` line `Phase C: complete (commits X..Y)`.
