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

## Counts (2026-12-20, after Phases A–C, N, D1 and D2)

| kind | real | sample | missing | total |
|---|---|---|---|---|
| tool | 56 | 114 | 0 | 170 |
| setting | 0 | 119 | 0 | 119 |
| screen | 15 | 34 | 0 | 49 |
| side-window | 0 | 4 | 0 | 4 |
| native-panel | 2 | 17 | 0 | 19 |
| menu-item | 16 | 12 | 0 | 28 |
| shortcut | 40 | 30 | 0 | 70 |
| action | 16 | 20 | 0 | 36 |
| **all** | **145** | **350** | **0** | **495** |

The tools are all 170 registry tools, including the 80 search-only tools and the 36 tools merged into another (`search_only`, `merged_into`). They are listed, searched, starred and gated from the real catalogue. Phase D1 wired the 25 Calculators and Unit converters pages to the local API and the 1.0.190 logic. Phase D2 wired 31 Developer & network tools: the Developer utilities workbench (JSON & YAML, Base64, URL, JWT, Hash, Timestamp, Text, Lines, Find, UUID and every search alias of them), Compare › Text (Text Diff, JSON Compare) and Network diagnostics. Its Markdown editor, Spreadsheet & Data Converter (with Clean & explore) and Clipboard & Snippets Studio are deferred to a D2b pass (noted on each entry). Every other tool page still runs its prototype spec, so the other 114 count as `sample` until D2b–D6.

The 119 settings are:
- the 103 controls in the settings index (Phase F); the 10 Settings panes are counted as screens
- the 8 Quick controls switches (Phase H)
- the 8 "Show in the menu bar" switches (Phase I)

Entries that aren't real, by phase:

| Phase | Entries |
|---|---|
| D2 | 15 |
| D3 | 46 |
| D4 | 23 |
| D5 | 28 |
| D6 | 3 |
| E | 7 |
| F | 126 |
| G | 25 |
| H | 43 |
| I | 34 |

## Missing (no home in the new UI or the prototype)

None. `known_gaps` is empty. Every 1.0.190 feature found has a home in the new UI or the approved prototype.

`GET /api/communications/banner` has no 1.0.190 UI: `#inapp-announcement-banner` only ever holds the licence notice. So the route isn't counted as a feature.

## Working in 1.0.190, broken in the new shell now

Phase N (the native bridge, `ui/data/native.js` and `ui/wire/native.js`) restored 32 of the 34 entries that were marked `regressed_now`: the screenshot shortcut, the menu-bar menu, the quit guard, the menu-bar meters and drawers, and the native windows that open something in the app. Some of them land on a page that still runs the prototype (Screenshot editor, Media Toolkit, Meeting Notes); those stay `sample` with a note saying which phase finishes them.

Two are still marked `regressed_now`, both shown only in Settings (Phase F):
- **Ergonomics live state** (`ergonomics:state`): the next reminder and paused state in Settings › Ergonomics.
- **Window snap preview** (`window-snap-preview`): the "Pause to snap…" line in Settings › Windows & desktops. Edge snapping itself is switched on again at start by Phase N.

## Prototype-only (not 1.0.190 features, so not inventoried)

These have no 1.0.190 counterpart, so the inventory doesn't list them:
- The Color Reader and Window Layouts tools
- ⌘O "Open files"
- A History item in the sidebar
- Settings › Menu bar as its own page (1.0.190 had these switches in Quick controls)
- The in-window notification bell

## Keeping it current

When you wire a surface, change its entry's `status` to `real` and point `new_home` at the real code. When you add a prod tool or setting, add an entry, or the test fails.
