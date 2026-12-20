# Phase I: native Swift panels redrawn to the prototype

Roadmap row I of `2026-12-19-redesign-port-prototype.md`: Launcher/Clipboard/Snippets, menu-bar drawers, Desktops, Capture bar, Speech-to-text and Coach HUDs redrawn to `design/mocks/officekit-app-prototype.html`. A visual redraw only: every behaviour, shortcut, accessibility label and data feed stays as 1.0.190 had it.

**Goal.** Each native panel takes the prototype's geometry, type sizes, corner radii and colour roles. Colours come from one token table in `src-tauri/macos-glass-logic.swift` (`OfficeKitPanelSpec`, pure, tested); AppKit reads them through `OfficeKitGlassInk`. The Glass setting (Clear, Tinted, Solid) and Reduce Transparency keep working: the material stays, only what is drawn on it changes.

**Not in scope.** Quick controls, Live Workspace, the meeting card and the reminder are HTML (Phase H). Settings › Menu bar preview is HTML (Phase F); its native side has no styling to change. Pixel parity is not automatable: the owner checks by eye (`morning-decisions-i.md`).

## Spec table (from the prototype CSS)

Source: `design/prototype-src/proto/base.css` (`.panel`, `.prow2`, `.drawer`, `.hud`, tokens), `parity-menubar.css`, `parity-overlays.css`. oklch converted to sRGB.

| Token | Light | Dark | Prototype |
| --- | --- | --- | --- |
| accent (fills, selected marks) | `#4F49DF` | `#737AFC` | `--accent` oklch(51% .22 277) / (64% .19 277) |
| accent ink (accent text, links, icons on) | `#463ECC` | `#A3AFFF` | `--accent-ink` |
| accent soft (selected row, current desktop) | accent 12% | accent 20% | `--accent-soft` |
| hover | ink 4.5% | white 5% | `--hover` |

| Panel | Values |
| --- | --- |
| Launcher, Clipboard, Snippets | width 680 (all three); radius 18; search row 58 tall, glyph 20, input 19 pt; chips 26 tall, radius 7, 12.5 pt; rows ≥46 tall, radius 10, icon well 30 radius 8 with a 16 pt glyph, title 14 medium, subtitle 12.5 ink-3, shortcut 11 mono; selected row accent soft; footer 12 pt ink-3 over a hairline; calculator row radius 12, accent soft, answer 24 semibold |
| Menu-bar drawers | width 300 (Desktops 320); radius 14; inset 12; title 13 semibold; head value 20 semibold rounded, unit 12 ink-3; meter label 12 ink-2, value 12 mono medium, track 4 tall radius 2; process rows 26 tall radius 6, 12.5 pt, value 12 mono ink-3; section heading 11 semibold ink-3; footer links 12 pt over a hairline; tabs 22 tall radius 5 in a 7-radius track |
| Desktops drawer | rows ≥32 tall radius 7; current row accent soft, name 12.5 (semibold when current); count/caption 10.5 ink-3; swatches 16; banner radius 16, padding 14×22, 22 semibold, dot 12 |
| Capture bar | card 220 wide (older 176, hovered 300), padding 6, radius 14; shot 126 tall (98, 150) radius 9; size pill 11 mono radius 6 on black 60%; close 20 round; name 12 semibold; badge 10 mono semibold on accent soft; detail text 11.5; buttons 28 tall, 13 pt; timer bar 3 tall `#4F8CFF` |
| Dictation HUD | pill 44 tall, radius 22, padding 12 left / 16 right, gap 12; text 13.5; level bars 3 wide radius 2 up to 20 tall; dot 8 (live `#33C759`, working warn, failed `#FF6961`); sub line 11.5; stop 24 round; failure radius 16, ≤460 wide |
| Speech Coach HUD | 300 wide, padding 10/12/12, radius 16; title 13 semibold; text 12.5; big number 20 semibold; progress 4 tall radius 2, green `#38C28F` |

## Tasks (one commit each, so each panel reverts alone)

- **I0 Tokens.** `OfficeKitPanelSpec` + accent inks in `macos-glass-logic.swift`; `OfficeKitGlassInk.accentInk/accentSoft/accentFill`. Tests: values, and accent ink ≥4.5:1 on the worst glass of every level.
- **I1 Drawers** (`macos-drawers.swift`): radius/track/heights/fonts/colours from the spec; system blue → accent.
- **I2 Launcher / Clipboard / Snippets** (`macos-global.swift`, `macos-global-logic.swift`): width 680, radius 18, search 19 pt, rows 46, wells, selection accent soft.
- **I3 Capture bar** (`macos-capture-bar.swift`): radius 14, widths, shot heights, pill and badge.
- **I4 Dictation and Coach HUDs** (`macos-dictation.swift`): pill geometry, level colour, dot colours, Coach HUD radius.
- **I5 Desktops** (`macos-desktops.swift`): rows, current tint, banner.
- **I6** DESIGN_SYSTEM.md record, ledger, by-eye checklist.

Verify per task: `npm run test:macos-glass`, the panel's Swift suite, the source-level node tests that read the Swift (`tests/native-glass.test.mjs`, `drawer-layout-fit`, `menu-drawer-controls`, `menu-drawers-detail-ui`, `capture-popup-format`, `clipboard-row-pin`, `network-health-banner`, `meeting-coach-privacy`), and `cargo test` (the Swift compiles into the Rust build). At the end `npm test`.
