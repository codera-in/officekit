# Phase D6: Audio, Ergonomics, Invoices and the remaining tool pages — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every `tool` entry in `docs/parity/prod-inventory.json` ends `real`, or `sample` with a recorded phase and reason. Pre-flight list (`node -e` over the inventory, kind `tool`, status ≠ real): voice_transcription, meeting_notes, speech_coach (D6); ergonomics_break/eyes/water/posture, meeting_countdown, global_launcher (F); invoice_manager + 7 search entries (D3); media_toolkit (D4, excluded); screenshot_editor (H, excluded).

**Architecture (the D4/D5 pattern):**
- **1.0.190 code, unchanged, in a private scope** (`scripts/build-app-ui.mjs`): each file is run in a vm and asked what 1.0.190 answered; a change stops the build by name (`tests/app-*.test.mjs`). Pure models only where the file's other half is 1.0.190's DOM.
- **`ui/wire/*.js`** (real source only) replaces the prototype's `BESPOKE` screens with the same markup fed by real state. Handlers act only while their own page is open. Paid tools gate first (`gate`/`paidOr`/`canRun`): a locked Mac sends no paid command or route.
- Native commands and events exactly as 1.0.190 (`ergonomics_*`, `dictation_*`, `speech_coach_*`). Tests stub `__TAURI__` invoke/listen; microphone and speech permissions can't be granted in tests.
- Transcripts stay where 1.0.190 kept them (its history store, the meeting store) and are never logged.

## Groups (commit per group)
### D6-1 Ergonomics (5 search entries → one page)
- [ ] Build: `assets/officekit-ergonomics.js` in a private scope → `OfficeKitErgoCode` (defaults, validate, summary, stepOptions, nextMorning, motionText); named failure + `tests/app-ergonomics.test.mjs` (red first).
- [ ] `ui/wire/ergonomics.js`: the prototype's `ergonomics-timer` page on `ergonomics_get_state` + `ergonomics:state`, autosave through `ergonomics_update_settings` (validate first, newest last, failed save restores), Pause (hour → `ergonomics_reminder_action`, tomorrow/off → `quickControlsPaused` + resume key), Resume, motion (`ergonomics_motion_action`), calendar (`ergonomics_calendar_action`, chosen calendars), Try one now (`ergonomics_preview`). Locked: reads nothing, every control asks to activate.
- [ ] `ui-tests/ergonomics-real.spec.mjs` (stub shell): opens on native state (never the sample), autosave payload, invalid quiet hours refused, pause/resume, motion, calendar permission on turning on, locked sends nothing, ≤3 buttons, the row of the opened entry is highlighted.
### D6-2 Audio: Voice Transcription, Meeting Notes, Speech Coach
- [ ] Build: `assets/officekit-audio-tools.js` pure model (setupSteps, readyLine, durations, coaching rows/summary/text, trend) and 1.0.190's history store and meeting store, run and checked.
- [ ] `ui/wire/audio.js`: recorder (`dictation_meeting_record_start/stop`, `dictation-meeting-*` events), file transcription (`dictation_transcribe_audio_file`), history (1.0.190's store), meeting notes (`/api/dictate/format-notes`), saved meetings, Speech Coach (`speech_coach_*`), setup steps (`dictation_model_status`, permissions, `dictation_prepare_model`). The Quit question during a recording keeps working (menu feed reads the recorder flag).
- [ ] `ui-tests/audio-real.spec.mjs` (stub shell/API); real backend for format-notes (text only, no speech model needed).
### D6-3 Invoices (8 entries)
- [ ] 1.0.190's `assets/officekit-slice-invoices.js` store and documents in the prototype's invoice markup, or a recorded reason.
### D6-4 Global Launcher
- [ ] 1.0.190 opened Settings › Launcher for this entry: Phase F owns it; record the reason.
### D6-5 Close
- [ ] Inventory + README counts; ledger; morning decisions; progress; parity + motion; `npm test`.

## Outcome (2026-12-20)

- D6-1 Ergonomics and D6-2 Audio: done (commits 3772489, 2f26a6c).
- D6-3 Invoices: deferred to its own follow-up, D6b. 1.0.190's Invoices is a whole workbench (assets/officekit-slice-invoices.js, 1816 lines, on the stateful /api/invoice-libraries routes). The 8 entries stay `sample` with that note.
- D6-4 Global Launcher: Phase F (1.0.190 opened Settings › Launcher).
- Found: push-to-talk dictation was driven by 1.0.190's main window and is not started by the new shell (shortcut.global.dictation corrected to sample/F).
