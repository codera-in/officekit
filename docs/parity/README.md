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

## Counts (2026-12-25, after Phases A–C, N, D1–D6b, E, F, G, H, I, the F/G/I final review, Phase J and the gap fixes)

| kind | real | sample | missing | total |
|---|---|---|---|---|
| tool | 170 | 0 | 0 | 170 |
| setting | 111 | 8 | 0 | 119 |
| screen | 49 | 0 | 0 | 49 |
| side-window | 4 | 0 | 0 | 4 |
| native-panel | 19 | 0 | 0 | 19 |
| menu-item | 28 | 0 | 0 | 28 |
| shortcut | 70 | 0 | 0 | 70 |
| action | 36 | 0 | 0 | 36 |
| **all** | **487** | **8** | **0** | **495** |

The tools are all 170 registry tools, including the 80 search-only tools and the 36 tools merged into another (`search_only`, `merged_into`). They are listed, searched, starred and gated from the real catalogue. Phase D1 wired the 25 Calculators and Unit converters pages to the local API and the 1.0.190 logic. Phase D2 wired 31 Developer & network tools: the Developer utilities workbench (JSON & YAML, Base64, URL, JWT, Hash, Timestamp, Text, Lines, Find, UUID and every search alias of them), Compare › Text (Text Diff, JSON Compare) and Network diagnostics. Phase D2b wired the 11 tools D2 deferred: the Markdown editor (with Markdown to HTML, HTML to Markdown and the table of contents), the Spreadsheet & Data Converter with Clean & explore (profile, duplicates, validate, chart) and the Clipboard & Snippets Studio, with its snippet form, templates and Quick paste screens. Phase D3 wired 34 PDF & Documents tools to the 1.0.190 PDF API client and PDF slice and the local `/api/pdf/*` routes, with files from the picker, a drop or the intake (merge, split, odd and even pages, compress, PDF to images, remove metadata, protect, restrict, unlock, text, tables, inspect, compare, the page tools and the slice tools), plus the page list's ⌥↑/⌥↓. Phase D3b wired the Bank Statement Extractor to 1.0.190's statement client and `/api/extract/statement`, and the PDF editor (with its ⌘Z / ⇧⌘Z, Delete, Esc and arrow keys) to 1.0.190's editor on the local PDF workspace. Still `sample` after D3: the 8 Invoices entries, now D6b (see `.superpowers/sdd/2026-12-19-redesign-port-prototype/phase-d3-ledger.md` and `phase-d3b-ledger.md`). Phase D4 wired 20 Images tools and QR code: Resize, convert & compress and its nine entry names on 1.0.190's image-batch code and the file-job API, the Photo card (EXIF Viewer, Dominant Colors), Collage & contact sheet, App & web icons, Image ↔ Data URI, Compare and Image to text on 1.0.190's image slice and `/api/image-texts`, and QR code on the developer route; plus the window's media drop. The Media Toolkit's Prepare runs on `/api/media-jobs`, but the tool stays `sample` until its Automations are wired, and the ⌃⇧C clipboard hotkey waits for Phase H (see `phase-d4-ledger.md`). Phase D5 wired 23 tools: the Password generator and Find & mask personal information on 1.0.190's privacy code; System overview (System information, CPU & memory), Startup items and Security check on 1.0.190's system files; and the six File utilities (File inspector, Find files, Compare files & folders, ZIP & archives, Rename files, Split & join, with their entry names) on 1.0.190's file-job kinds. Phase D5b wired the 5 Storage & cleanup tools D5 deferred on 1.0.190's own storage, applications and Trash code: Storage analyser & cleaner (with Find duplicate files and Find similar photos opening on their groups), Applications and Restore from Trash, with 1.0.190's confirmations, Trash-only moves and the quit guard during file jobs (see `phase-d5b-ledger.md`). Phase D6 wired Voice Transcription, Meeting Notes and Speech Coach on 1.0.190's audio code and native recorder (a recording makes Quit ask, and the meeting card's presses come back to the window), and the Ergonomics page (the four reminder entries and Meeting Countdown) on 1.0.190's reminder model and `ergonomics_*` commands. It moved the 8 Invoices entries to its own follow-up (D6b: 1.0.190's Invoices is a whole workbench), sent Global Launcher to Phase F (in 1.0.190 it opened Settings › Launcher), and corrected the dictation hotkey to `sample` (F): 1.0.190's main window drove push-to-talk, and the new shell does not start it yet (see `phase-d6-ledger.md`). Phase D6b wired the 8 Invoices entries (Invoices, Proforma invoice, Receipt, Credit note, Purchase order, Packing slip, Expense report, Amount in words) to 1.0.190's invoice workbench, run whole, on the `/api/invoice-libraries` routes, so an existing workspace folder opens as it did; each entry opens with its 1.0.190 preset (see `phase-d6b-ledger.md`). Phase E wired Activity and History: Activity lists this session's real runs (PDF, the PDF editor's jobs, File utilities, image batches, the Media Toolkit, audio transcription and notes, storage checks) with 1.0.190's rule (running first, recent results for 30 minutes, at most 20), progress, Cancel where the tool can stop, Return to tool and Continue in background, and the strip and badge read the same runs; History lists the record store's saved results as saved, with Copy, Export through `/api/export/result`, Reuse inputs and Delete; Home's "Pick up where you left off" reads the same runs and saved results (see `phase-e-ledger.md`). Phase F wired Settings: all 103 settings-index controls and the 10 panes read and save this Mac's values through 1.0.190's commands, stores and helpers (global desktop, clipboard store, capture bar, dictation, permissions, app and storage settings, agents, ergonomics), push-to-talk starts at launch again, Global Launcher opens Settings › Launcher, and ⌘K, Home search and the launcher find settings in 1.0.190's list and open Settings at the row (see `phase-f-ledger.md`). Phase G wired 23 entries: activation, Check now, License details (the real slot counts, no device names) and removing this Mac on 1.0.190's licence commands with its states and messages; updates (check, download, install, the banner and dialog) on `update_*`; Help & feedback, Request this tool and the crash notice on `support_ticket_*` and `crash_*`; the communications notice in the notice slot; first-run setup (it waits for an unlocked licence, and a first run leads to Home) and the tour on 1.0.190's auto-start rule. The final F/G/I review made the "This operation didn't finish" dialog and the feedback toast's Report bug real: the dialog opens on the failures that opened it in 1.0.190 (a statement extraction or export, meeting notes), and error toasts carry Report bug again (see `phase-g-ledger.md`). The other tool entry stays `sample` for the reasons their phase ledgers give (D4 1, H 1).

The 119 settings are:
- the 103 controls in the settings index (Phase F); the 10 Settings panes are counted as screens
- the 8 Quick controls switches (Phase H)
- the 8 "Show in the menu bar" switches (Phase I)

Entries that aren't real, by phase:

| Phase | Entries |
|---|---|
| I | 8 |

## Missing (no home in the new UI or the prototype)

None. `known_gaps` is empty. Every 1.0.190 feature found has a home in the new UI or the approved prototype.

`GET /api/communications/banner` had no 1.0.190 UI: `#inapp-announcement-banner` only ever held the licence notice, so the route isn't counted as a feature. Phase G shows its message in the window's notice slot (after the licence and update notices; × hides that message for good). The engine answers `active: false` now: its only message was the withdrawn "100% offline" claim.

## Working in 1.0.190, broken in the new shell now

Phase N (the native bridge, `ui/data/native.js` and `ui/wire/native.js`) restored 32 of the 34 entries that were marked `regressed_now`: the screenshot shortcut, the menu-bar menu, the quit guard, the menu-bar meters and drawers, and the native windows that open something in the app. Some of them land on a page that still runs the prototype (Screenshot editor, Media Toolkit, Meeting Notes); those stay `sample` with a note saying which phase finishes them.

None is still marked `regressed_now`: Phase F wired Settings › Ergonomics to the live state and the "Pause to snap…" line to the snap preview, and the final F/G/I review cleared the last flag.

## What's left (Phase J, 2026-12-20)

The shipped app is the redesign. Eight entries still run on the prototype's sample state; each has a home and a reason:

| Entry | Why it is still `sample` |
|---|---|
| `setting.menubar.cpu`, `.gpu`, `.temperature`, `.ram`, `.storage`, `.network`, `.battery`, `.bluetooth` (I) | The eight "Show in the menu bar" switches are HTML (Quick controls and Settings › Menu bar). Phase I found no native styling to change, and the menu bar styles (Compact, Graph, Bars, Ring, label, icon, colour, order) have no 1.0.190 or native source: 1.0.190's `menu_stats.rs` keeps only on/off per meter. Owner call: wire on/off only, or hide the styles. |

Marked real on 2026-12-25: `tool.media_toolkit` and `shortcut.global.media-clipboard` (both D4). Media Toolkit › Automatic is wired: watched folders and the ⌃⇧C switch, and with the gap fixes saved pipelines, preset zones, Latest outcome, “Prepare every picture I copy”, the Finder Quick Action, “After saving” to an app or a Shortcut, and file details with the preview viewer. Each is closed, with its tests, in `test-migration/node-media-images-dictation.md` and `test-migration/browser-media-audio-dictation.md`.

Phase J marked `action.quick-access.report-desktops` real: Report it opens Help & feedback prefilled (Phase N, `native-real`), and Phase G made sending real (`help-real`).

Not done in Phase J: retiring `legacy/` and the bundled 1.0.190 files under `assets/`. The owner hasn't approved it, and the build cuts the PDF client, the statement client, the privacy, audio and dictation code, the tour rule and more out of them, each checked by name (`scripts/build-app-ui.mjs`).

## Where the 1.0.190 tests went

`test-migration/` holds one ledger per batch of the 1.0.190 window's tests: every old test case with its outcome (COVERED, PORTED, NOT APPLICABLE or GAP) and the test that holds it now, and every gap with the commit and tests that closed it. `test-migration/README.md` is the index: each old test file, its ledger, and the test files its cases are in now.

## Prototype-only (not 1.0.190 features, so not inventoried)

These have no 1.0.190 counterpart, so the inventory doesn't list them:
- The first-open intro (`ui/intro`, shown in the prototype's First open scene)
- The Color Reader and Window Layouts tools
- ⌘O "Open files"
- A History item in the sidebar
- Settings › Menu bar as its own page (1.0.190 had these switches in Quick controls)
- The in-window notification bell

## Keeping it current

When you wire a surface, change its entry's `status` to `real` and point `new_home` at the real code. When you add a prod tool or setting, add an entry, or the test fails.

Phase I (native Swift panels, 2026-12-20) turned 25 entries `real`: the 19 native panels (launcher, Clipboard, Snippets, the eight menu-bar drawers, Desktops and its banner, the capture bar and its menu, the dictation and Speech Coach HUDs), the 7 menu-bar menu items (the system NSMenu stays) and the drawer keys. The 9 Phase I entries left `sample` are the 8 "Show in the menu bar" switches, which are HTML (Quick controls, Phase H; Settings › Menu bar, Phase F), and Report this for Desktops, whose sending is Phase G. The counts table above predates this paragraph.
