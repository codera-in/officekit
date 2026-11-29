# Desktops in the menu bar

Version: 1.0.2 · Go to and the banner are specified against macOS's global desktop numbering (a Go to uses `globalIndex`, counted across displays when Spaces are shared); the "Report this" link and the two-display confirmation are added to §4, 2026-11-29. Earlier: 1.0.1 · desktops_status reports each Switch-to-Desktop shortcut as "on", "off" or "changed" (a remapped shortcut is distinct from a missing one), 2026-11-29. 1.0.0 · 2026-11-29 · Approved mock (owner: "go with your recommendations for desktops", all five open questions answered as recommended). Acceptance DK-1 … DK-8 are in `docs/PRD.md` → Desktops menu-bar acceptance. The requirements snapshot is `review/desktops-menu-bar/requirements.md`. The ADR is `docs/ARCHITECTURE.md` → 2026-11-29.

## 1. Problem and scope

macOS desktops (Spaces) have no names. With five desktops you cannot tell which one you are on, and you cannot jump to "Writing" by name. This feature does four things:
- names and colours each desktop;
- shows the current one in the menu bar;
- flashes the name on switch;
- goes to a desktop from a drawer or from the OfficeKit launcher.

Out of scope for v1:
- moving windows between desktops;
- suggested names;
- the meeting-countdown jump;
- per-desktop layouts;
- capture-bar labels;
- time per desktop.

## 1a. Approved UI

The approved mock has nine frames:
- Before;
- the Quick controls switch;
- the menu-bar item;
- the drawer with rename and colour;
- Accessibility missing;
- shortcuts off;
- the switch banner;
- launcher rows;
- unavailable.

Every frame has at most 1 counted button. The owner's answers are recorded in the requirements snapshot (§ Mock approval). After approval the mock file moved to `review/` (AGENTS.md). This section, together with the DESIGN_SYSTEM menu-bar notes, is the durable record.

## 2. Components

```
Quick controls (webview)    "Menu bar stats" group renamed "Menu bar"; NEW full-width "Desktops" switch row under the tiles
Rust  desktops.rs           NEW  state (enabled, banner, names/colours keyed by Space UUID) persisted to desktops.json;
                                 Tauri commands; launcher rows; bridge to Swift
Swift macos-desktops.swift  NEW  Space reading (private CGS via dlsym, fail-open), switch observer, status item + native drawer,
                                 switch banner panel, Go to (⌃N), Accessibility + symbolic-hotkey checks
Launcher (global_clipboard) "Go to desktop: <name>" rows while Desktops is on
```

Stays as it is:
- the stats items and their drawers;
- "Disable all", which now also turns Desktops off;
- the HUD position control;
- the licence gate.

## 3. Reading desktops

The ADR covers why private calls are used. Public AppKit gives only the space-change notification (`NSWorkspace.activeSpaceDidChangeNotification`), not the list of spaces or their identity. The list comes from these private calls:
- `CGSMainConnectionID`
- `CGSCopyManagedDisplaySpaces`, which returns per display the space UUIDs, types (user or full-screen), current space and display UUID
- `CGSGetActiveSpace`

Rules for the private calls:
- They are resolved at runtime with `dlsym` in one Swift file.
- The result is validated: types checked, at most 16 spaces per display, at most 8 displays.
- A missing symbol or an unexpected shape returns "unavailable", never a crash (DK-6).

Space UUIDs survive reordering, so names are keyed by UUID (DK-3). A UUID that no longer appears is forgotten on the next read.

## 4. Behaviours

- **Menu-bar item.** It shows the current desktop's dot and name, capped at 14 characters with "…". It refreshes on the change notification and again after a short delay, because macOS can report the new space late (≤ 0.5 s, DK-2).
  - When "Displays have separate Spaces" is on, it shows the space of the display holding the active menu bar.
  - For a full-screen space it shows the app's name, taken from the space's owning app.
- **Drawer** (native `NSPopover`, like the stats drawers):
  - Desktops are listed per display, under a heading per display when there are several (decision 3), with ⌃N hints in macOS's own numbering.
  - The current desktop is marked "✓ Here".
  - Each row has a Go to action.
  - Click a name to rename it inline (1–32 characters, trimmed, no control characters) and pick one of 8 colours.
  - Full-screen spaces are read-only (decision 4).
  - The footer has the "Name banner when switching" switch.
- **Banner.** A centred panel on the display that switched:
  - It is non-activating, click-through (`ignoresMouseEvents`) and excluded from capture (`sharingType = .none`), on all Spaces and stationary.
  - It holds 0.3 s with 0.1 s fades; with Reduce motion on there are no fades.
  - A quick run of switches shows only the last one.
- **Numbering.** macOS numbers "Switch to Desktop N" across all user desktops in Mission Control order, display after display, when "Displays have separate Spaces" is on. With it off there is one display list. So the ⌃N hint, the shortcut state and Go to all use `globalIndex`: the count of user desktops across displays in order. The per-display "Desktop N" name and the banner's "Desktop N of M" keep the per-display number.
  - **To confirm on a real two-display Mac** (not yet checked): with separate Spaces on, a display with 3 desktops and one with 2 give ⌃1 to ⌃5 across them, and Go to lands on the desktop the drawer labels with that hint.
- **Go to.** For desktop N from 1 to 9, it posts ⌃N through `CGEvent`. This needs:
  - Accessibility access (`AXIsProcessTrusted`). When it is missing, the drawer shows one notice with "Open Accessibility settings". Names, colours and the banner still work.
  - The macOS "Switch to Desktop N" shortcut, read from `com.apple.symbolichotkeys` keys 118–126. When a shortcut is off, the notice lists which ones and how to turn them on, with "Open Keyboard settings". If both are missing, only the Accessibility notice shows.
  - A remapped shortcut (not ⌃N) is reported as "changed".
- **Launcher.** It shows "Go to desktop: <name>" rows while Desktops is on:
  - Rows match the name or the words "desktop" and "go".
  - The current desktop is left out.
  - A row whose shortcut or access is missing says so, and Return opens the right settings pane.
- **Unavailable (DK-6).** The item reads "Desktops" with a hollow dot, and the drawer explains why, with a "Report this" link. Saved names are kept, and launcher rows are hidden.
  - "Report this" opens Help & feedback as a bug report titled "Desktops unavailable on macOS <version>". Only the macOS version is sent, never a desktop name.
- **Quick controls.** The "Desktops" row is off by default.
  - "Disable all" turns it off (decision 2).
  - The licence works as today: when locked, Quick controls is refused as a whole, and no Desktops item, banner or launcher rows exist (decision 5). The mock's "locked look" is that existing refusal; no new locked style is added.

## 5. Contract surface

- **Tauri commands, all Paid in `COMMAND_CLASSES`:**
  - `desktops_status` returns `{enabled, banner, available, accessibility, displays:[{id, name, spaces:[{uuid, index, kind, current, name, color}]}], shortcuts:["on"|"off"|"changed"; 9]}`.
  - `desktops_rename {uuid, name}`.
  - `desktops_set_color {uuid, color}`, where color is one of 8 token ids.
  - `desktops_set_banner {enabled}`.
  - `desktops_go_to {uuid}`.
- **Quick controls:**
  - `quick_controls_set_tool` gains `desktops`.
  - `QuickControlsSnapshot` gains `desktops`.
- **FFI:**
  - `officekit_desktops_start(model_json)`, `officekit_desktops_update(model_json)` and `officekit_desktops_stop()`.
  - Callbacks from Swift to Rust: `on_change(json)` for space-list changes, `on_rename(uuid, name)`, `on_color(uuid, color)`, `on_banner(bool)` and `on_go_to(uuid)`.
  - Rust validates every callback value. Names are stored by Rust only.
- **Events:** `desktops-changed`.
- No sidecar or HTTP routes are added. Nothing leaves the Mac (DK-7).

## 6. Data

`<app_data_dir>/desktops.json`:
- `{enabled, banner, names: {uuid: {name, color}}}`, at most 128 entries and a 16 KB cap.
- Writes are atomic (`.tmp` then rename).
- A missing or corrupt file loads the defaults.
- No window titles or app contents are read or stored.

## 7. Pitfalls check

- Private API drift: everything goes through one validated reader that fails open (DK-6), with fixture-based unit tests for the parser.
- Licence classification: every new command goes in `COMMAND_CLASSES`, and the existing tests enforce that.
- Window allowlist: `desktops_*` commands belong only to `main` and `quick-controls` (`ergonomics_access.rs`).
- Button limit: the drawer shows ≤ 1 counted button in every state.

## 8. Test strategy

- **Rust:**
  - state load/save, the caps and corrupt-file handling;
  - rename validation;
  - forgetting a removed UUID;
  - Disable all;
  - launcher rows (matching, current desktop left out, missing-shortcut row);
  - command classification and window allowlist.
- **Swift logic tests** (`macos-global-logic.swift` style, no AppKit):
  - the space-list parser on good, malformed and oversized fixtures;
  - the symbolic-hotkey reader;
  - the banner coalescing.
- **Playwright:** the Quick controls "Menu bar" group and the Desktops switch.
- **Installed-Mac checklist in `docs/TESTING.md`:**
  - switching by trackpad, keys and Mission Control;
  - reordering keeps names;
  - two displays;
  - full-screen apps;
  - Accessibility missing;
  - shortcuts off;
  - Reduce motion;
  - the banner absent from a screen recording.
