# Desktops in the menu bar — LLD

Version: 1.0.0 · 2026-11-29 · Build plan for `docs/hld/desktops-menu-bar.md`, acceptance DK-1 … DK-8. Each slice is one checkpoint commit and must leave `npm test` and `cargo test` green.

## Slice 1 — Rust state and commands (DK-1, DK-3, DK-7)

- **New `src-tauri/src/desktops.rs`**, modelled on `menu_stats.rs`.
  - `DesktopsState {enabled, banner, names: BTreeMap<String, Entry{name, color}>}` with serde defaults.
  - `DesktopsRuntime { state, directory, snapshot: Mutex<Option<SpaceSnapshot>> }`.
  - `restore(app)`.
  - `change()` saves atomically and emits `desktops-changed`.
- **Validation**
  - `valid_name`: trim, 1–32 chars, no control chars.
  - `valid_color`: one of `blue teal green yellow orange red pink purple`.
  - `valid_uuid`: 36-char UUID form.
  - Caps: 128 names, 16 KB file.
- **Commands:** `desktops_status`, `desktops_rename`, `desktops_set_color`, `desktops_set_banner`, `desktops_go_to`.
  - Register them in both handler lists in `lib.rs`.
  - Add them to `license_gate.rs` `COMMAND_CLASSES` as Paid.
  - Add them to `ergonomics_access.rs` for `main` and `quick-controls`.
- **Quick controls (`lib.rs`)**
  - `QuickControlsSnapshot.desktops`.
  - `quick_controls_set_tool` gains `"desktops"`.
  - `quick_controls_disable_all` calls `desktops::disable`.
- **Native stub.** Swift is called through a `#[cfg(all(target_os="macos", not(test)))] mod native` plus a test stub, like `global_desktop.rs`.
- **Tests:** the unit tests listed in HLD §8 (Rust).

## Slice 2 — Swift reader, item and drawer (DK-2, DK-3, DK-6, DK-8)

- **New `src-tauri/macos-desktops-logic.swift`** (no AppKit, so it can be unit-tested):
  - `parseManagedDisplaySpaces(_ raw: Any) -> SpaceSnapshot?`, with caps of 8 displays and 16 spaces per display;
  - `symbolicHotkeyState(_ plist: Any) -> [ShortcutState]` for keys 118–126 (on, off or changed);
  - `BannerCoalescer`.
  - Tests go in `tests/macos-desktops-logic-tests.swift`, run by `scripts/run-macos-global-tests.mjs`, or a sibling runner added to `npm test`.
- **New `src-tauri/macos-desktops.swift`**
  - `dlsym` the private CGS calls, and observe `NSWorkspace.activeSpaceDidChangeNotification`, with a re-read after 150 ms.
  - `DesktopsItemController` owns one `NSStatusItem` and an `NSPopover` drawer, in AppKit styled like `MenuDrawerController`. The drawer holds the list, the inline `NSTextField` rename, 8 colour radios, Go to links, the notices and the banner switch.
  - `@_cdecl` exports and callbacks go to Rust.
- **Build:** add both files to `build.rs` (the `rerun-if-changed` list and the `swiftc` list), plus any framework link they need.
- **Rust:** `desktops.rs` starts and stops native from `enabled`, pushes names and colours, and validates callbacks.

## Slice 3 — Banner and Go to (DK-4, DK-5)

- **Swift `DesktopBannerPanel`**
  - Borderless, `.nonactivatingPanel`, `ignoresMouseEvents = true` and `sharingType = .none`.
  - `[.canJoinAllSpaces, .stationary, .fullScreenAuxiliary]`, centred on the switched display.
  - Timing is 0.1 s fade in, 0.3 s hold and 0.1 s fade out. Reduce motion skips the fades. The banner uses `BannerCoalescer`.
- **Go to**
  - Check `AXIsProcessTrusted()` and the shortcut state, then post ⌃N key down and key up through `CGEvent`.
  - On failure, return a reason: `accessibility`, `shortcut_off`, `shortcut_changed`, `out_of_range` or `fullscreen`.
- **Settings panes:** reuse `dictation_permission_settings_url("accessibility")`, and add a keyboard-shortcuts URL to the same table.

## Slice 4 — Quick controls and launcher (DK-1, DK-4)

- **`quick-controls.html` / `assets/quick-controls.js`**
  - The group label becomes "Menu bar".
  - Add a full-width `label.quick-control-row[data-tool=desktops]` switch under the tiles.
  - Add `names.desktops` and render its status ("On · Writing" or "Off").
- **`global_clipboard.rs`**
  - When Desktops is on and available, add "Go to desktop: <name>" rows (`PanelEntry::Native { action: "desktop:<uuid>" }`), matching the name, "desktop" or "go", with the current desktop left out.
  - Raise `LAUNCHER_NATIVE_EXTRAS` and respect `LAUNCHER_ITEM_LIMIT`.
  - `run_native` routes `desktop:` actions to `desktops::go_to`, and shows a notice for a missing shortcut or access.
- **Tests**
  - Rust launcher tests.
  - Update the Playwright Quick controls tests for the "Menu bar" group and the Desktops switch.

## Slice 5 — Docs

- `docs/PRD.md`: DK-1 … DK-8, already added with this LLD.
- `DESIGN_SYSTEM.md`: menu-bar Desktops notes (8 colour tokens `--ok-desk-*`, banner).
- `docs/TESTING.md`: the installed-Mac checklist.
- `docs/VERSION-HISTORY.md`: rows.
