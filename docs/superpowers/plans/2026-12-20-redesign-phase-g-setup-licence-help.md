# Redesign Phase G: Setup, licence, help menu, updates, Help & feedback, crash notice, notices

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Every Phase G entry in `docs/parity/prod-inventory.json` runs on 1.0.190's native commands and messages in the prototype's screens, or stays `sample` with a recorded reason.

**Architecture:** As in Phases B–F: pure mapping in `ui/data/help.js` (Node-tested), behaviour in `ui/wire/licence.js` (activation, check now, details, deactivation, Buy, reset, the overdue strip) and `ui/wire/help.js` (help menu, updates, Help & feedback, crash notice, the communications notice, setup and the tour). The wire replaces the prototype's functions in the real source only; fixture mode (the parity tests) is untouched. 1.0.190's tour code runs whole in a private scope for its auto-start rule; the build stops by name if it changes.

**Sources (1.0.190):** `legacy/index.html` submitLicenseActivation :15227, openLicenseDetails :14942, submitLicenseDeactivate :15021, officekitCheckNow :15065, officekitStripNotice :14820, checkAppUpdates :16902 and the update dialog :16380-16930, submitSupportTicket :17320, loadSupportReports :17295, checkSupportTicketUpdates :17369, checkCrashNotice/crashNoticeSend :17396-17480, the startup order :17591; `assets/officekit-setup.js`, `assets/officekit-tour.js`; `src-tauri/src/lib.rs` license_* / update_* / support_ticket_* / crash_*; `license_client.rs` public messages.

**Global constraints:** never call the real licence server or the Keychain in tests (stubbed `__TAURI__.core.invoke`); never log or keep licence keys or emails (fields cleared on success and on close, as 1.0.190); `checking` waits and never denies; free/paid unchanged; device names have no source (counts only).

## Tasks

- [ ] **G1 licence** (`ui/data/licence.js` gains `read()` and a `stayed` hook; `ui/wire/licence.js`): Activate calls `license_activate {email, licenseKey}` and shows the native error text verbatim (bad key, too many Macs, offline, Keychain…); success clears both fields, re-reads the state and plays the success moment with the returned slot counts. Check now calls `license_check_now`, applies the state or toasts the error. License details read `license_status` (Edition, Macs x of y, Last checked, Works offline only when overdue, short Activation ID, Copy details with the full id; unreadable → dashes); no device names. Deactivate calls `license_deactivate` with 1.0.190's offline/other errors. The overdue strip uses `check_overdue`/`offline_until_epoch`/`last_checked_epoch`. Buy → `open_checkout_page`, reset → `open_license_reset_page`. Details open while the state changes are redrawn.
- [ ] **G2 updates** (`ui/wire/help.js`): `/api/release` decides whether updates are offered (never in private beta, never before the profile is known); the launch check runs once the licence is unlocked, every 6 h, on focus after 1 h; help menu "Update to X"/"Check for updates…" (active only); banner with the dismissed version key; dialog states from `update_download_status` (downloading/ready/installing/install_failed/failed), start/cancel/install/fallback/installer open; release notes from the feed between versions; dictation recording blocks install; install outcome banner at launch.
- [ ] **G3 Help & feedback**: My reports from `support_ticket_list` on open; Send through `support_ticket_submit` with 1.0.190's draft, validation, errors and Try again; "Request this tool" sends; fixed-report toast from `support_ticket_updates` at launch.
- [ ] **G4 crash notice**: `crash_notice_pending` at launch, facts, restart switch (`crash_restart_set`), Send with one quiet retry, `crash_notice_dismiss`.
- [ ] **G5 communications notice**: `GET /api/communications/banner` in the notice slot after the licence and update notices, text only, × per message.
- [ ] **G6 setup and tour**: setup opens at launch when not done (1.0.190 `isDone`) on an activated Mac (see ruling), or with `?setup=auto`; real permission rows (polled), tool switches applied with `global_desktop_configure`/dictation hotkey, shortcut recording saved natively, the model download; Finish/Esc mark it done and land on Home; the tour auto-starts by 1.0.190's rule and remembers Seen/Don't show.
- [ ] **G7** inventory + README counts, ledger, morning decisions, `npm test`.

## Tests

`tests/app-help.test.mjs` (ui/data/help.js mapping, tour code extraction), `tests/app-licence.test.mjs` (read/stayed), `ui-tests/licence-real.spec.mjs` (every licence transition: activation success, bad key, network error, too many Macs, deactivation, checking → active with a pending action, revoked while open, overdue strip, check now, details unreadable, no names, 3-button limit), `ui-tests/help-real.spec.mjs` (updates, support, crash, notice, setup, tour).
