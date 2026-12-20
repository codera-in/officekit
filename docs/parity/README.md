# Prod parity inventory

`prod-inventory.json` lists the features of the 1.0.190 app (`legacy/index.html` and its `assets/officekit-*.js`, the side windows, the native Swift panels, the Tauri menus, and the tool registry) found from the code. Each entry records:
- where the feature lives in the new UI (`new_home`)
- the roadmap phase that wires it (`phase`)
- whether it is wired yet (`status`)

`tests/app-parity-inventory.test.mjs` fails in three cases:
- A tool is added to the registry, or a control to `assets/officekit-settings-index.js`, without an inventory entry.
- An entry is `missing` without a `known_gaps` line.
- A `new_home` that names a tool, a Settings section or row, a prototype scene, a view or a file:line doesn't exist.

Status meanings:
- **real**: wired to real data or actions in the new UI.
- **sample**: has a home, but still runs on prototype sample data, or is still the 1.0.190 native panel waiting for its Phase I redraw.
- **missing**: has no home anywhere.

## Counts (2026-12-20, after Phases A–C)

| kind | real | sample | missing | total |
|---|---|---|---|---|
| tool | 0 | 170 | 0 | 170 |
| setting | 0 | 119 | 0 | 119 |
| screen | 13 | 36 | 0 | 49 |
| side-window | 0 | 4 | 0 | 4 |
| native-panel | 1 | 18 | 0 | 19 |
| menu-item | 15 | 13 | 0 | 28 |
| shortcut | 38 | 32 | 0 | 70 |
| action | 4 | 32 | 0 | 36 |
| **all** | **71** | **424** | **0** | **495** |

The tools are all 170 registry tools, including the 80 search-only tools and the 36 tools merged into another (`search_only`, `merged_into`). They are listed, searched, starred and gated from the real catalogue, but every tool page still runs its prototype spec, so all 170 count as `sample` until D1–D6.

The 119 settings are:
- the 103 controls in the settings index (Phase F); the 10 Settings panes are counted as screens
- the 8 Quick controls switches (Phase H)
- the 8 "Show in the menu bar" switches (Phase I)

Entries that aren't real, by phase:

| Phase | Entries |
|---|---|
| D1 | 27 |
| D2 | 46 |
| D3 | 46 |
| D4 | 23 |
| D5 | 29 |
| D6 | 3 |
| E | 7 |
| F | 127 |
| G | 30 |
| H | 43 |
| I | 43 |

## Missing (no home in the new UI or the prototype)

None. `known_gaps` is empty. Every 1.0.190 feature found has a home in the new UI or the approved prototype.

`GET /api/communications/banner` has no 1.0.190 UI: `#inapp-announcement-banner` only ever holds the licence notice. So the route isn't counted as a feature.

## Working in 1.0.190, broken in the new shell now

These have a home, so they aren't `missing`, but they're marked `regressed_now`. In each case the 1.0.190 page listened for a native event, or pushed data to native code, and the new shell does neither yet:

- **Screenshot shortcut (⌘⇧6 / ⌃⇧S) does nothing.** Native code emits `screenshot-requested` and the page took the capture. Phase H.
- **Menu-bar menu:**
  - Transcribe, Capture screenshot and **Quit** do nothing. They only emit `quick-access`, and Quit has no native fallback.
  - System stats opens the window but no longer goes to the stats.
  - Phase I.
- **Menu-bar meters and drawers get no data.** The page sampled the numbers and sent them with `menu_drawers_update`. This covers all 8 meters, plus drawer Quit an app, Check now, and Disk › open Storage. Phase I.
- **⌘Q and the app menu's Quit exit at once.** The quit guard never hears `officekit-quit-guard-ready`, so nothing asks before an unsaved Markdown draft or a running recording is lost. Phase G.
- **Native windows can't open anything in the main window:**
  - Launcher › open a tool or a setting
  - Capture bar › Edit and Settings
  - Meeting card actions
  - What's new (`release-feed-open`)
  - Launcher and clipboard notices
  - Ergonomics live state
  - Window snap preview
  - Media file drop and its clipboard hotkey
  - Phases D4, F, G, H and I.

Suggestion: one small "native bridge" task before Phase D would restore all of these. It needs the event listeners plus the drawer feed.

## Prototype-only (not 1.0.190 features, so not inventoried)

These have no 1.0.190 counterpart, so the inventory doesn't list them:
- The Color Reader and Window Layouts tools
- ⌘O "Open files"
- A History item in the sidebar
- Settings › Menu bar as its own page (1.0.190 had these switches in Quick controls)
- The in-window notification bell

## Keeping it current

When you wire a surface, change its entry's `status` to `real` and point `new_home` at the real code. When you add a prod tool or setting, add an entry, or the test fails.
