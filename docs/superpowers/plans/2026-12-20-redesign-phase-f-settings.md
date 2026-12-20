# Phase F: Settings, every pane — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Settings pane reads and writes the real stored value with 1.0.190's validation, bounds, side effects (registering shortcuts, turning native features on) and messages. Hold-to-dictate pastes again. The 103 settings-index controls, the 10 panes, the Settings page, the dictation model sheet and history view, theme, the Global Launcher entry and the snap preview end `real` (or stay `sample` with a recorded reason).

**Architecture:**
- **1.0.190 code, cut at build time** (`scripts/build-app-ui.mjs`, named errors, tested): `OfficeKitDictationCode` = the dictation stores in `legacy/index.html` (dictionary, suggestions, smart preferences, per-app modes, hotkey preference), `readStoredCustomHotkey`, `macDictationKeyCodes`, the model table, vocabulary/word lists and the steps records. Other panes reuse the asset modules that are already pure (`officekit-ergonomics.js` core, `officekit-settings-index.js`).
- **`ui/wire/dictation.js`** (real source, runs at start on an unlocked Mac, again when the licence turns active): 1.0.190 `initNativeDictation` without its page — configure the saved hotkey, select the saved model, translation mode and spoken language, apply the smart preferences, sync vocabulary, connect the native events (`dictation-transcript` → `dictation_cleanup_and_paste` with dictionary/mode/language/words/grammar/app modes, History save, app memory, Speech Coach session; `dictation-attempt-failed`; `dictation-hotkey-state`), then restore the hotkey if it was on. Exposes `OfficeKitDictation` for the Settings pane.
- **`ui/wire/settings.js`** (real source): wraps `renderSettings`; per pane, loads the real values (native commands / API) into a cache, writes them into the prototype's row definitions before drawing, and after drawing tags each control with its setting key so the prototype's demo handlers no longer match. One delegated handler saves through the real command, shows 1.0.190's message in the pane's status line, and puts the saved value back on failure. `PG.perm`/`PG.model` are filled from native so every "Needs …" check is real.
- **⌘K / launcher:** Settings results come from 1.0.190's settings index; picking one opens the pane at the row and highlights it.

## Tasks
- [x] F-1 Dictation engine at start (regression): cut + test; `ui/wire/dictation.js`; stubbed-Tauri spec: a `dictation-transcript` event calls `dictation_cleanup_and_paste` with the stored dictionary and settings and saves History; locked Mac starts nothing; hotkey restored when it was on.
- [x] F-2 Settings › Dictation pane on the engine (hotkey switch/key/custom capture, model select/download/remove, language, output, smart switches, per-app, dictionary, Speech Coach, history retention, raw audio).
- [x] F-3 Permissions pane + `PG.perm` from native; Accessibility banner.
- [x] F-4 General (login, crash restart, theme, glass, Finder, setup line), Storage (storage_settings_*).
- [x] F-5 Clipboard & snippets + Launcher (`/api/clipboard/global-settings`, `global_desktop_*`), Global Launcher entry.
- [x] F-6 Screenshots (`capture_bar_settings*`), Windows (`window_snap*`, snap preview), Ergonomics (shared with the D6 page).
- [x] F-7 AI agents (`agent_*`), ⌘K settings index + row highlight, menu-bar preview NaN.
- [ ] F-8 Close: inventory, README counts, ledger, morning decisions, progress, parity + motion, `npm test`.

Each task: Node test for the cut/mapping red → green; a `ui-tests/settings-*-real.spec.mjs` with stubbed Tauri/API (API down, error put back, locked read-only, ≤3 buttons); commit.

Done as committed (the ledger's task numbers follow commit order: F-5 the four Mac-feature panes, F-6 General and Storage, F-7 Ergonomics, F-8 AI agents, F-9 search and the menu-bar preview). Deferred, recorded in `phase-f-ledger.md`: the Clipboard studio's Dictation tab; Menu bar styles (Phase I, owner call).
