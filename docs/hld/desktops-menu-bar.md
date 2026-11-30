# Desktops in the menu bar

Version: 1.0.10 · Start guard hardened (CodeRabbit on PR #11): a recovery whose save fails still starts nothing and keeps the mark; overlapping starts share the mark through a count, 2026-11-30. Earlier: 1.0.9 · Start guard: a native start that ended the process leaves Desktops off at the next launch (owner, 2026-11-30: "fix it here"), 2026-11-30. Earlier: 1.0.8 · CodeRabbit re-review on PR #11: every start path (restore, the switch, a licence change) goes through one reconcile that re-checks after the start, and the launcher's Go to checks the saved switch, 2026-11-30. Earlier: 1.0.7 · CodeRabbit architecture notes on PR #11: turning the switch on re-checks the saved switch as well as the licence after native code starts, and turning Desktops off never saves an open rename, 2026-11-30. Earlier: 1.0.6 · CodeRabbit re-review on PR #11: the licence watch reconciles once when it starts, and opening a second rename saves the first one's draft, 2026-11-30. Earlier: 1.0.5 · CodeRabbit minor comments on PR #11: a display identifier that is invalid is never saved with a name, a Go to reads the shortcuts again before it plans, a refused banner choice is undone in the drawer, desktop rows sit under the Tools chip, Desktops is stopped when the licence lapses while native code starts or expires by the clock, the drawer asks Rust for the licence before its Go to, and Tab from the rename field keeps the rename open so the swatches can be reached, 2026-11-29. Earlier: 1.0.4 · CodeRabbit review on PR #11: a ⌃N set by hand is on, recovery copies never replace an earlier one, a display with no desktops does not confirm removals, the drawer scrolls within the screen, and Go to needs an available list, 2026-11-29. Earlier: 1.0.3 · Review round 1 brings the document in line with the build: the native bridge surface (§5), the click and double-click behaviour of the drawer, the grey "none" colour and violet, the licence gate on the native side, names forgotten only on a complete list and only for a display still listed, the banner that replaces a banner at once (no queue), and the removal of the five `desktops_*` commands that no webview called, 2026-11-29. Earlier: 1.0.2 · Go to and the banner are specified against macOS's global desktop numbering (a Go to uses `globalIndex`, counted across displays when Spaces are shared); the "Report this" link and the two-display confirmation are added to §4, 2026-11-29. Earlier: 1.0.1 · the shortcut state is "on", "off" or "changed", 2026-11-29. 1.0.0 · 2026-11-29 · Approved mock (owner: "go with your recommendations for desktops", all five open questions answered as recommended). Acceptance DK-1 … DK-8 are in `docs/PRD.md` → Desktops menu-bar acceptance. The requirements snapshot is `review/desktops-menu-bar/requirements.md`. The ADR is `docs/ARCHITECTURE.md` → 2026-11-29.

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
- per-desktop window layouts;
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

Every frame has at most 1 counted button. The owner's answers are recorded in the requirements snapshot (§ Mock approval). After approval the mock file moved to `review/` (AGENTS.md). This section, together with the DESIGN_SYSTEM menu-bar notes, is the durable record. Where the build differs from a frame, the difference is named in §4.

## 2. Components

```
Quick controls (webview)    "Menu bar stats" group renamed "Menu bar"; full-width "Desktops" switch row under the tiles;
                            polls quick_controls_status while visible (no event listener)
Rust  desktops.rs           state (enabled, banner, names/colours keyed by Space UUID) persisted to desktops.json;
                            launcher rows; the licence check; the bridge to Swift; validation of every list and change
Swift macos-desktops.swift  Space reading (private CGS, looked up in SkyLight or CoreGraphics, fail-open), switch observer,
                            status item and native drawer, switch banner panel, Go to (⌃N), Accessibility and hotkey checks
Swift macos-desktops-logic.swift  pure parsing, name rules, the notice choice and the report JSON (no AppKit, unit tested)
Launcher (global_clipboard) "Go to desktop: <name>" rows while Desktops is on and licensed
```

Stays as it is:
- the stats items and their drawers;
- "Disable all", which also turns Desktops off (`DISABLE_ALL_TOOLS` in `lib.rs`);
- the HUD position control;
- the licence gate.

## 3. Reading desktops

The ADR covers why private calls are used. Public AppKit gives only the space-change notification (`NSWorkspace.activeSpaceDidChangeNotification`), not the list of spaces or their identity. The list comes from these private calls:
- `CGSMainConnectionID`
- `CGSCopyManagedDisplaySpaces`, which returns per display the space UUIDs, types (user or full-screen), current space and display identifier
- `CGSGetActiveSpace`

Rules for the private calls:
- They are looked up in one Swift file: first in the SkyLight or CoreGraphics image that owns them, opened with `RTLD_NOLOAD`, and only if neither has them, in any loaded image.
- The result is checked to be a CFArray before it is read as one. Any other type is unavailable.
- A missing symbol or an unexpected shape returns "unavailable", never a crash (DK-6).
- A symbol that still resolves with a changed signature can end the process before its result is checked. The start guard keeps that from repeating at every launch: Rust writes `desktops.starting` in the settings folder before native start (which reads the list through the private calls before it returns) and removes it when the start returns. A mark found at launch means the last start ended the process, so the switch is turned off and saved before anything starts (`recover_unfinished_start`). If that save fails, the switch is still turned off in memory, so nothing starts at this launch, and the mark stays for the next one. Overlapping starts (the switch and a licence change at once) share the mark through a count of starts in progress: the first in writes it and the last out removes it. The user can turn Desktops on again; a start that fails again turns it off again. Without a writable folder the start goes ahead unguarded (fail-open).

The space list Rust accepts is checked again in Rust (`sanitize_snapshot`): at most 8 displays, at most 16 spaces per display, a UUID form for every space, a display identifier of 1 to 64 characters, and a full-screen app name capped at 64 characters. Anything over a cap, or any invalid entry, is dropped and the list is marked incomplete. A display whose identifier is empty or longer than 64 characters keeps its header and rows, so the drawer still lists them, but the list is marked incomplete (nothing is forgotten from it), and a name saved on that display records no display. Both directions are capped at 64 KB.

Space UUIDs survive reordering, so names are keyed by UUID (DK-3). A name is forgotten only when its desktop is gone from a list that is complete and available, and only when the display it was named on is still in that list (§6).

## 4. Behaviours

- **Menu-bar item.** It shows the current desktop's dot and name, capped at 14 characters with "…". It refreshes on the change notification and again after a short delay, because macOS can report the new space late (≤ 0.5 s, DK-2).
  - When "Displays have separate Spaces" is on, it shows the space of the display holding the active menu bar.
  - For a full-screen space it shows the app's name, taken from the space's owning app.
  - An undescribed desktop (nobody has named or coloured it) shows the grey "none" dot, not a colour.
- **Drawer** (native `NSPopover`, like the stats drawers, 320 pt wide):
  - Desktops are listed per display, under a heading per display when there are several (decision 3), with ⌃N hints in macOS's own numbering.
  - The drawer is at most the visible height of the screen less 120 pt. A longer list scrolls, so every desktop can be reached; a shorter list keeps its compact height.
  - When the list becomes unavailable, an open rename ends and the unavailable notice replaces the desktops, so no Go to stays on screen. An ordinary update keeps a rename and its draft text.
  - The current desktop is marked "Current desktop" on a tinted row, and has no Go to.
  - A click on a desktop's name, or on its Go to, goes to that desktop and closes the drawer. This is the approved mock's "clicking a row, or its Go to, switches with ⌃N and closes the drawer".
  - A double-click on the name, or Return on the focused name, renames it inline (1–32 Unicode scalars, trimmed, no control characters, counted the same way in Swift and Rust). A refused save shows "Could not save that name. Try again.".
  - The eight colours are a radio group under the name field. Tab from the field reaches them and keeps the rename open (the name saves on Return, a click away, when the drawer closes, or when another desktop's rename opens), Space picks one, VoiceOver reads the name and the selected state. No swatch is selected for a desktop with the "none" colour.
  - Name and Go to are real buttons, so Tab, Space, Return and VoiceOver's press all work. VoiceOver also offers "Rename" as a custom action.
  - Without Accessibility access, Go to is greyed with the tooltip "Needs Accessibility access" and cannot be pressed.
  - Full-screen spaces are read-only (decision 4).
  - The footer holds the "Name banner when switching" switch, then the privacy hint.
- **Banner.** A centred panel on the display that switched:
  - It is non-activating, click-through (`ignoresMouseEvents`) and excluded from capture (`sharingType = .none`), on all Spaces and stationary.
  - It holds 0.3 s with 0.1 s fades; with Reduce motion on there are no fades.
  - A switch during a banner replaces it at once. There is no queue: the latest banner shows.
  - If the choice cannot be saved, the drawer's switch goes back to the committed choice.
  - A full-screen space's banner draws the hollow ring, as the drawer does.
- **Numbering.** macOS numbers "Switch to Desktop N" across all user desktops in Mission Control order, display after display, when "Displays have separate Spaces" is on. With it off there is one display list. So the ⌃N hint, the shortcut state and Go to all use `globalIndex`: the count of user desktops across displays in order. The per-display "Desktop N" name and the banner's "Desktop N of M" keep the per-display number.
  - **To confirm on a real two-display Mac before release** (owner decision 3; not yet checked): with separate Spaces on, a display with 3 desktops and one with 2 give ⌃1 to ⌃5 across them, and Go to lands on the desktop the drawer labels with that hint.
- **Go to.** For desktop N from 1 to 9, it posts ⌃N through `CGEvent`. This needs:
  - Accessibility access (`AXIsProcessTrusted`). When it is missing, the drawer shows one notice with "Open Accessibility settings". Names, colours and the banner still work.
  - The macOS "Switch to Desktop N" shortcut, read from `com.apple.symbolichotkeys` keys 118–126. When a shortcut is off, the notice is titled "Turn on the Switch to Desktop shortcuts" with three numbered steps (Keyboard settings and Keyboard Shortcuts, Mission Control, tick the named shortcuts) and an "Open Keyboard settings" button. If both are missing, only the Accessibility notice shows.
  - A ⌃N set by hand stores the digit's ASCII code in place of 65535 (49 for ⌃1). It is on, as the default is. Any other binding (another key, another modifier, another character) is reported as "changed".
  - The drawer's Go to is decided and sent by Swift (`officekit_desktops_go_to`), which checks trust and the shortcut live. The launcher's Go to goes through Rust (`plan_go_to`, then the same Swift call). Both give the same refusal codes. The launcher reads the list again before it plans, so a shortcut turned on since the last read is used. A refused drawer Go to reads the settings again and rebuilds the drawer, so its notice is current.
- **Launcher.** It shows "Go to desktop: <name>" rows while Desktops is on and the licence is Active:
  - Rows match the name or the words "desktop" and "go".
  - Desktop rows sit under the Tools chip as well as All, for an empty query and a typed one.
  - The current desktop and full-screen spaces are left out.
  - Before the rows are listed, Rust asks Swift to read Accessibility and the shortcuts again, so each row's reason is current.
  - A row whose shortcut or access is missing says so, and Return opens the right settings pane.
  - A malformed UUID from the launcher shows the "desktop-unavailable" notice.
- **Unavailable (DK-6).** The item reads "Desktops" with a hollow dot, and the drawer explains why, with a "Report this" link. Saved names are kept, and launcher rows are hidden.
  - "Report this" opens Help & feedback as a bug report titled "Desktops unavailable on macOS <version>". Only the macOS version is sent, never a desktop name. It does nothing while the licence is not Active.
- **Quick controls.** The "Desktops" row is off by default.
  - "Disable all" turns it off (decision 2).
  - The licence works as the other paid tools do: when locked, Quick controls is refused as a whole (the locked look), and no Desktops item, banner or launcher row exists (decision 5).
- **Licence (decision 5).** Desktops runs only while the licence is Active, in Rust and in the native code:
  - `restore` and turning the switch on start the native side only when the switch is on and the licence is Active; every start (restore, the switch, a licence change) goes through `reconcile_native`, which checks both again after the start, so a disable saved or a licence lost meanwhile leaves it stopped;
  - turning Desktops off closes the drawer without saving an open rename;
  - a licence change starts the native side when it becomes Active and stops it, and forgets the space list, when it does not;
  - the gate reports a change of its stored state but not an Active licence passing its expiry time, so Rust also reads the licence every 60 s (`watch_licence`) and acts on a change; the watch reconciles once when it starts, so a licence that lapsed between `restore` and its first read is acted on at once;
  - the drawer posts ⌃N itself, so its Go to first asks Rust for the licence through a callback; a refusal stops the item;
  - rename, colour and the banner change are refused while the licence is not Active, and so is Go to;
  - `launcher_rows_for` returns nothing and `run_from_launcher` does nothing while it is not, nor while the switch is off (an action listed before the switch went off does not post ⌃N).

## 5. Contract surface

Tauri commands: none. The five `desktops_*` commands of 1.0.2 were removed, because no webview called them and the drawer is native. The licence gate and the window allowlist no longer name them.

- **Quick controls (Tauri):**
  - `quick_controls_set_tool` takes `desktops`, which sets the switch.
  - `quick_controls_status` (`QuickControlsSnapshot`) carries `desktops` (on or off) and `desktopsCurrent` (the current desktop's name, or null). The panel polls it every 2 s while visible.
  - `quick_controls_disable_all` turns `desktops` off, through the same list as the other switches (`DISABLE_ALL_TOOLS`, pinned by a test).
- **Rust to Swift (`extern "C"`, `native` module in `desktops.rs`):**
  - `officekit_desktops_start()` starts the item and the observers. It takes no model; the model arrives through `update`.
  - `officekit_desktops_stop()` removes the item.
  - `officekit_desktops_update(json, length) -> i32` replaces the merged status the drawer shows. It returns 0 when accepted and 4 when the content is invalid or over 64 KB. Rust checks the code: on any other result it forgets the last published status, so the next change sends the model again.
  - `officekit_desktops_refresh()` re-reads Accessibility and the shortcut states and sends the space list, through the running controller.
  - `officekit_desktops_go_to(index) -> i32`: 0 sent; 2 Accessibility missing; 3 out of range; 4 shortcut off; 5 shortcut changed; 1 the key event failed. Rust maps any other value to `unavailable`.
- **Swift to Rust (callbacks registered once at start):**
  - `change(json, length)` with the space list, at most 64 KB (`complete` says whether a cap cut or skipped anything);
  - `rename(uuid, name) -> i32` and `color(uuid, color) -> i32`, which answer 0 when saved and 1 when refused (both UUID and text are checked, at most 256 bytes each);
  - `banner(enabled)`;
  - `report()`, which emits the `quick-access` event `{action: "report-desktops", osVersion}` and shows the main window.
- **Drawer Go to is Swift-local.** The drawer's Go to calls `officekit_desktops_go_to` from Swift. Rust does not see it. That is deliberate: Go to touches no state Rust owns, and Swift re-checks trust and the shortcut live, which is more accurate than Rust's cached snapshot. Rust's `plan_go_to` is the pre-check for the launcher and is tested for each refusal.
- **Validation.** Rust validates every value it receives: the space list (§3), names and colours through the same validators as the file, and the rename or colour UUID against the current list, as a user desktop. A full-screen desktop is refused.
- **Events:** no `desktops-changed` event. Nothing listens to it after the Quick controls panel moved to polling, so nothing is sent.
- No sidecar or HTTP routes are added. Nothing leaves the Mac (DK-7).

## 6. Data

`<app_data_dir>/desktops.json`:
- `{version: 1, enabled, banner, names: {uuid: {name, color, display}}}`, at most 128 entries, 64 KB.
  - `color` is one of the 8 ids, or empty for "none".
  - `display` is the CoreGraphics display identifier the desktop was on when it was named.
- Writes are atomic: a unique temporary file (`.desktops-<uuid>.tmp`) is written and synced, then renamed. A failed write removes the temporary file. A save that would exceed 64 KB is refused.
- A missing file loads the defaults. A file that is unreadable, oversized, corrupt, or from a newer `version`, is renamed to `desktops.json.bad` before the defaults are used, so the next save cannot destroy the only copy. A later copy takes the first free `desktops.json.bad.N`, so no earlier copy is replaced. A failed rename is reported on stderr and the file stays where it is.
- On load each entry is validated on its own: a key that is not a UUID is dropped; a name that fails the rules becomes empty (the default name); a colour that is not one of the 8 becomes empty (none); a stored `purple` becomes `violet`.
- **Forgetting.** A name is forgotten only when all of these hold: the list is complete and available; its UUID is not in the list; and its recorded display is in the list. A truncated list, an unavailable list, an empty list, or a display that is not connected forgets nothing. A display with no desktops in a complete list is not counted as listed, so the names on it are kept.
- No window titles or app contents are read or stored.

## 7. Pitfalls check

- Private API drift: everything goes through one validated reader that fails open (DK-6). The parser has fixture tests in Swift and in Rust, and the Rust side checks the shape the Swift side writes.
- Licence classification: the native side is gated by the licence in Rust (§4), since no command carries it any more.
- Window allowlist: no `desktops_*` commands exist, so the allowlist names none.
- Button limit: the drawer shows ≤ 1 counted button in every state (`desktopsNotice` picks one notice, with one button).

## 8. Test strategy

- **Rust** (`cargo test --lib`, `desktops.rs`):
  - state load and save, the caps, the atomic save and the temporary file, the `.bad` copy, per-entry validation on load and the `purple` migration;
  - rename validation, and the command path (`rename_space`, `color_space`) refusals with a mock app;
  - forgetting: unavailable, empty, truncated, reordered, a disconnected display, and a removal when its display is listed;
  - the publish rule (a status is published only when it changed) and the publish after a failed save;
  - the licence: a locked runtime changes nothing, lists no rows and runs nothing; a licence change stops native code and clears the list;
  - Go to: each refusal, the global numbering, the launcher rows and the reasons, and the malformed UUID notice;
  - the space list parser (garbage, empty, wrong shapes, the caps and the Swift JSON fixture) and the UTF-8 and size checks on native text;
  - Disable all includes `desktops`.
- **Swift logic tests** (`tests/macos-desktops-logic-tests.swift`, run by `scripts/run-macos-desktops-tests.mjs`, no AppKit):
  - the space-list parser on good, malformed, over-cap and unknown-type fixtures, including the `complete` flag;
  - the symbolic-hotkey reader and the Go to outcome order;
  - the name rules (Unicode scalars, not graphemes);
  - the notice choice (one notice, Accessibility first);
  - the report JSON (identifier, `complete`, and the 64-character app-name cap).
- **Banner:** no queue to test. A switch during a banner replaces it; the banner's timing and capture exclusion are checked on an installed Mac (`docs/TESTING.md`).
- **Playwright:** the Quick controls "Menu bar" group, the Desktops switch, the polling of its state, and the one-line state with a 32-character name (`ui-tests/quick-controls.spec.mjs`).
- **Installed-Mac checklist in `docs/TESTING.md`:** switching by trackpad, keys and Mission Control; reordering keeps names; two displays; full-screen apps; Accessibility missing; shortcuts off; Reduce motion; the banner absent from a screen recording; and the licence, keyboard and VoiceOver steps.
