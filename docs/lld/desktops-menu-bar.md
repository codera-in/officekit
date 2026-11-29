# Desktops in the menu bar — LLD

Version: 1.0.2 · 2026-11-29 · Build plan for `docs/hld/desktops-menu-bar.md` (1.0.4), acceptance DK-1 … DK-8. Review round 1 changed the build where the 1.0.0 plan named something that was not built: no Tauri commands and no `desktops-changed` event (the drawer is native, and Quick controls polls its status), no banner queue (a switch replaces the banner), the licence gate on the native side, and the Swift logic in `macos-desktops-logic.swift` with its runner `scripts/run-macos-desktops-tests.mjs`. Each slice was one checkpoint commit and left `npm test` and `cargo test` green.

## Slice 1 — Rust state and launcher (DK-1, DK-3, DK-7)

- **`src-tauri/src/desktops.rs`**, modelled on `menu_stats.rs`.
  - `DesktopsState {version, enabled, banner, names: BTreeMap<String, Entry{name, color, display}>}`, with serde defaults. `color` is one of the eight ids or empty for "none".
  - `DesktopsRuntime` holds the state, the file directory, the last published status and the `Licensed` predicate.
  - `restore(app)` starts the native item only when the switch is on and the licence is Active.
- **Validation**
  - `valid_name`: trim, 1–32 Unicode scalars, no control characters.
  - `valid_color`: one of `blue teal green yellow orange red pink violet`, or none.
  - `valid_uuid`: the 36-character UUID form.
  - Caps: 128 named desktops, 64 KB file, 64 KB native payloads.
- **Save and load**
  - Atomic save: a unique temporary file, `sync_all`, then rename; a failed write removes the temporary file.
  - A bad or newer file is renamed to `desktops.json.bad` before the defaults load; a later one takes the first free `desktops.json.bad.N`.
- **Commands:** none. The drawer's rename, colour and banner changes arrive from Swift as callbacks; the Quick controls switch uses `quick_controls_set_tool` (`desktops`), and its status is read through `quick_controls_status`.
- **Quick controls (`lib.rs`)**
  - `QuickControlsSnapshot` carries `desktops` and `desktopsCurrent`.
  - `DISABLE_ALL_TOOLS` lists `desktops`, and `quick_controls_disable_all` turns it off through that list.
- **Launcher (`global_clipboard.rs`)**
  - "Go to desktop: <name>" rows while the switch is on and the licence is Active, matching the name, "desktop" or "go", with the current and full-screen desktops left out, and at most 32 rows inside the 1000-item limit.
  - `desktop:<uuid>` actions route to `plan_go_to` and then the Swift Go to call.
- **Native bridge:** a `#[cfg(all(target_os = "macos", not(test)))] mod native` plus a test stub, as `global_desktop.rs` does.
- **Tests:** the Rust unit tests in HLD §8.

## Slice 2 — Swift reader, item and drawer (DK-2, DK-3, DK-6, DK-8)

- **`src-tauri/macos-desktops-logic.swift`** (no AppKit, so it is unit-tested):
  - `parseManagedDisplaySpaces` with the caps (8 displays, 16 spaces per display), unknown space types skipped and marked incomplete (`DesktopSnapshot.complete`);
  - `symbolicHotkeyStates` for keys 118–126 (on, off or changed);
  - the name rules (`desktopsNameIsValid`, `desktopsNameLength` by scalars), the notice choice (`desktopsNotice`), and the report JSON (`desktopReportJSON`, display identifier, `complete`, app name capped at 64).
- **`src-tauri/macos-desktops.swift`**
  - Looks up the private CGS calls once, in SkyLight or CoreGraphics, opened `RTLD_NOLOAD`; checks the result is a CFArray before reading it.
  - Observes `NSWorkspace.activeSpaceDidChangeNotification`, with a re-read after 150 ms.
  - `DesktopsController` owns one `NSStatusItem` and an `NSPopover` drawer. The drawer has the list, a click-to-go and double-click-to-rename row (`DesktopNameButton`, Return renames too), the eight colour swatches as one radio group (`NSButton` in push-on-push-off mode), the Go to buttons, one notice with at most one button, and the banner switch.
  - `@_cdecl` exports and callbacks go to Rust; rename and colour return 0 when accepted and 1 when refused.
- **Build:** both files are in `build.rs` (`rerun-if-changed` and the `swiftc` list), with any framework link they need.
- **Rust:** `desktops.rs` starts and stops native from the switch and the licence, pushes the merged status only when it changed, and validates every callback.

## Slice 3 — Banner and Go to (DK-4, DK-5)

- **`DesktopBannerController`**
  - Borderless, `.nonactivatingPanel`, `ignoresMouseEvents = true` and `sharingType = .none`, with `[.canJoinAllSpaces, .stationary, .fullScreenAuxiliary]`, centred on the switched display at 52% from the top.
  - Timing: 0.1 s fade in, 0.3 s hold, 0.1 s fade out; Reduce motion skips the fades.
  - A switch during a banner replaces it at once (there is no queue).
- **Go to**
  - `officekit_desktops_go_to(index)` checks `AXIsProcessTrusted()` and the shortcut state live, then posts ⌃N key down and key up through `CGEvent`.
  - Return codes: 0 sent; 1 key event failed; 2 accessibility; 3 out of range; 4 shortcut off; 5 shortcut changed. Rust maps any other value to `unavailable`.
- **Settings panes:** `dictation_permission_settings_url("accessibility")`, and a keyboard-shortcuts URL in the same table.

## Slice 4 — Quick controls and launcher (DK-1, DK-4)

- **`quick-controls.html` / `assets/quick-controls.js`**
  - The group label becomes "Menu bar".
  - A full-width `label.quick-control-row[data-tool=desktops]` switch under the tiles, showing "Off" or "On · <current name>" on one line with an ellipsis.
  - The panel polls `quick_controls_status` every 2 s while visible. It does not listen for an event.
  - Dist files (`dist-ui/`) are rebuilt with `npm run build:ui`.
- **Tests**
  - Rust launcher tests (matching, current and full-screen left out, reasons, the item limit with 32 desktop rows reserved).
  - Playwright `ui-tests/quick-controls.spec.mjs`: the "Menu bar" group, the switch, the poll, the one-line state with a 32-character name, and the one-button budget.
  - `tests/quick-controls-window.test.mjs`: the Quick controls window has no capability file of its own and reaches only its own commands.

## Slice 5 — Docs

- `docs/PRD.md` 1.0.46: DK-1 … DK-8, with decision 5 quoted as given.
- `DESIGN_SYSTEM.md` 1.9.28: the menu-bar Desktops notes (the eight `--ok-desk-*` tokens with violet, the grey "none" dot, click and double-click, the keyboard model, the licence rule).
- `docs/hld/desktops-menu-bar.md` 1.0.3: the contract surface as built.
- `docs/TESTING.md`: the Desktops checks, and installed-Mac checklist items 1–18.
- `docs/VERSION-HISTORY.md`: rows for each of the above.
