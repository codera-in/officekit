# Phase N: The Native Bridge — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything the native shell sends to the main window, and the menu-bar data the window sends back, works again in the new shell as it did in 1.0.190: the screenshot shortcut, the menu-bar menu (Transcribe, Capture screenshot, System stats, Quit), the ⌘Q quit guard, the menu-bar meters and drawers, and the native windows that open something in the app (Launcher, Capture bar, Meeting card, What's new, notices, media drops).

**Architecture:**
- `ui/data/native.js` (pure): `OfficeKitNative.EVENTS` and `OfficeKitNative.bind({listen, emit}, handlers)`. Each native event is validated as the old page validated it and routed to one named handler (`view`, `tool`, `settings`, `setting`, `capture`, `editImage`, `transcribe`, `quit`, `drawerQuit`, …). After every listener is registered it emits `officekit-quit-guard-ready`, as `officekitBindQuickAccess` did.
- `ui/wire/native.js` (real source + Tauri only): the handlers, in the prototype's terms (`navTo`, `openToolNav`, `renderSettings`, `reportDialog`, `sheet`, `gate`, `toast`); the quit sheet; the native start-up settings (screenshot shortcut, edge snapping) re-applied when the licence turns active; the menu-bar feed loop; the real What's new.
- The menu-bar drawer payload is built by the 1.0.190 code itself: the bundle includes `assets/officekit-workspace.js` inside a private scope (`OfficeKitMenuFeed`) that exports only the feed functions, so the Swift drawers get byte-for-byte the same model and the old tests keep covering it. Its page refresh (`officekitRefreshQuickStats`) is replaced by the new feed loop.
- What's new reads `release_feed_fetch` through `assets/officekit-release-feed.js` (also bundled) into the prototype's What's new sheet.
- Fixture mode (`?fixture=prototype`) and a browser without Tauri are untouched.

**Spec / parity reference:** `assets/officekit-workspace.js` (`officekitBindQuickAccess`, quit guard, `officekitUpdateDrawers`, `officekitRefreshQuickStats` cadence), `legacy/index.html` (:7161 capture, :7180 shortcut, :15173 reapply, :16318 edge snap, :16799 What's new, :16820 meeting card), `assets/officekit-global-desktop.js:673` (launcher), `assets/officekit-media.js:1102` (media drop); native senders `quit_guard.rs`, `workspace_native.rs` (tray, drawers), `capture_bar/runtime.rs`, `global_clipboard.rs`, `meeting_result.rs`, `menu_stats.rs`, `lib.rs`.

## Global Constraints

- Everything in the port plan's Global Constraints applies. No new API routes, no Rust changes.
- Destinations follow the new UI: System stats → Start; Open OfficeKit → All tools (old Tools tab); Settings → Settings › General; Capture bar Settings → Settings › Screenshots; a launcher setting id → its Settings section (id prefix = section, as the settings index's categories); Disk drawer › Storage → Storage tool; meeting card Open … → Meeting Notes; media drop and the media clipboard hotkey → Media Toolkit; Desktops › Report it → Help & feedback prefilled.
- Where the destination still runs the prototype (Screenshot editor, Media Toolkit, Meeting Notes, Settings rows), the bridge navigates there and keeps the native payload for its phase (`NB.image`, `NB.media`); it never shows sample data in place of it.
- Paid native actions (`screenshot_capture`, `quick_access_transcribe`) go through `gate()` (checking waits, locked asks to activate).
- Menu-bar feed cadence as 1.0.190: nothing in the menu bar → one metrics read every 10 s for the drawers' history graphs; any meter on → every 5 s, every 2 s while Start is on screen (Start's own 2 s readings are reused, not fetched twice). Sensors, hardware and per-app lists only while a meter is on. Only inside the desktop app.

## Review Focus

- Every event → destination mapping, including bad payloads (unknown action, bad pid, bad tool or setting id, missing image).
- Quit: nothing running → `officekit_quit` at once; a recording → the prototype's "Quit OfficeKit?" sheet, Cancel/Escape keeps the app, Quit quits; the native side is asked to show the window.
- Menu-bar feed: none on → no drawer payload, tray text cleared and drawers removed; switches on/off live; API down → no crash, retried; payload equals the 1.0.190 builder's.
- Licence checking at launch → the shortcut and edge snapping are configured again once active.

## Owner rulings needed (default applied)

1. Open OfficeKit (menu bar) goes to All tools, the 1.0.190 Tools tab.
2. A screenshot taken without the capture bar opens the Screenshot editor, which until Phase H still has no real image loading: the capture is kept for H, the editor shows its empty state.
3. What's new is wired to the real feed now (it was Phase G) so the native "What's new" never shows sample notes.

---

### Task N1: Event routing and the quit guard

**Files:** Create `ui/data/native.js`, `ui/wire/native.js`, `tests/app-native.test.mjs`, `ui-tests/native-real.spec.mjs`. Modify `scripts/build-app-ui.mjs`.

- [ ] Failing node tests (fake `listen`/`emit`): every event and quick-access action calls its handler with validated arguments; bad payloads call nothing; the ready event is emitted after `quick-access` is listened for; one failing `listen` does not stop the rest.
- [ ] Failing browser tests (stubbed `__TAURI__`, fired events): each event lands on its destination view/tool/section/sheet; quit with nothing running invokes `officekit_quit`; with a recording shows the sheet, emits `officekit-quit-guard-asking`, Cancel keeps; transcribe and capture invoke their commands, locked opens Activate; shortcut configured at start and again on activation; ≤3 buttons; no console errors.
- [ ] Implement, run, commit `feat(ui): the new window answers the native shell again`.

### Task N2: The menu-bar meters and drawers

**Files:** Modify `scripts/build-app-ui.mjs` (bundle `OfficeKitMenuFeed`), `ui/wire/native.js`, `ui/wire/system.js` (keep the last raw readings). Tests in `tests/app-native.test.mjs`, `ui-tests/native-real.spec.mjs`.

- [ ] Failing tests: the bundled builder's output equals the legacy builder's for the same snapshot; with CPU on, `menu_drawers_update` gets a payload with real numbers and only the enabled drawers; none on → `tray_stats_update {text:''}` + `menu_drawers_remove`, no payload; `menu-stats-changed` switches live; drawer Quit posts `/api/system/processes/terminate`; Check now posts `/api/network/health`; cadence 5 s / 2 s on Start.
- [ ] Implement, run, commit `feat(ui): the menu-bar meters get real readings again`.

### Task N3: What's new from the real feed

**Files:** Modify `scripts/build-app-ui.mjs` (bundle the release feed module), `ui/wire/native.js`. Tests in the spec.

- [ ] Failing tests: `release-feed-open` and the help menu show the feed's newer versions; up to date; unreadable feed; fetch error.
- [ ] Implement, run, commit `feat(ui): What's new reads the release feed`.

### Task N4: Inventory, docs, full run

- [ ] Update `docs/parity/prod-inventory.json` (statuses, drop `regressed_now`), README counts; `tests/app-parity-inventory.test.mjs` passes.
- [ ] Build, node app tests, specs, parity + motion, `npm test`; ledger, morning-decisions, progress.
