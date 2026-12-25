# License check-in (low-level design)

**Version:** 1.2.1 · Note on test files of the 1.0.190 window named here, 2026-12-25. Earlier: 1.2.0 · The legacy check-in deadline is computed at build time as the commit time plus 60 days, instead of a fixed date, 2026-12-09. Earlier: 1.1.0 · Review round 1: a legacy entitlement without `exp` is bounded by a build-pinned deadline, an `active` answer must carry `exp` and name the stored licence and activation, a retry time too far ahead is ignored, a clock out of step has its own error, unknown answer fields are ignored, the removal reason survives a relaunch, activation and deactivation take the gate's cycle lock, and the tick pushes before it checks in, 2026-12-03. Earlier: 1.0.0 · Client side of the weekly license check-in: when an activated Mac checks in, how each answer is applied, what the app shows, and the file-by-file map. Server contract: `API-CONTRACT.md`, "Hosted licensing API" and the licence commands table.

Test files (2026-12-25): tests named here that are no longer in the tree were the 1.0.190 window's. They were migrated to the redesigned window and deleted; `docs/parity/test-migration/README.md` lists each one with the test files that hold its cases now.

## Purpose

An activated Mac checks in with the licence service once a week, proving possession of its device key. Removal, refund, revocation or a reset then takes effect on the next check. A Mac that cannot check for 60 days stops using paid tools. Calculators, Converters and Developer tools stay free throughout.

## Rules (constants in `src-tauri/src/license_checkin.rs`)

| Name | Value | Meaning |
| --- | --- | --- |
| `CHECK_INTERVAL_SECONDS` | 7 days | Weekly check-in once the last one succeeded. |
| `CHECK_RETRY_SECONDS` | 6 hours | Retry after a failed check or a failed save. A stored retry time further ahead than this was written by a clock that ran fast and is ignored. |
| `EXPIRY_WARNING_SECONDS` | 7 days | The amber strip and `check_overdue` begin this long before the window ends. |
| `CLOCK_ROLLBACK_TOLERANCE_SECONDS` | 1 day | A clock behind the high-water mark by more than this is a rollback. |
| `HIGH_WATER_WRITE_INTERVAL_SECONDS` | 1 hour | The high-water mark is written at most hourly. |
| `CHECKED_AT_FUTURE_SKEW_SECONDS` | 5 minutes | The entitlement's issue skew (`licensing::MAX_FUTURE_ISSUED_AT_SKEW_SECONDS`). A server check time further ahead means this Mac's clock is behind (`ClockSkew`). |
| `BUILD_EPOCH` | commit time | When this build's source was committed: `SOURCE_DATE_EPOCH` when set, else the `HEAD` commit time, else the build time (`src-tauri/build.rs`, `OFFICEKIT_BUILD_EPOCH`). Rebuilding one tag gives the same value. |
| `LEGACY_CHECK_IN_WINDOW_SECONDS` | 60 days | How long after `BUILD_EPOCH` an entitlement without `exp` keeps working offline. |
| `LEGACY_CHECK_IN_DEADLINE_EPOCH` | `BUILD_EPOCH` + 60 days | End of the offline window for an entitlement issued before check-in existed (no `exp`). Built in, so nothing on the Mac can move it; each release carries its own deadline 60 days after its commit. |
| `CHECK_CHALLENGE_PATH` | `/v1/license-activation-check-challenges` | Issues the nonce for a check (C1). |
| `CHECK_PATH` | `/v1/license-activation-checks` | Submits the signed check (C2). |
| `CHECK_MESSAGE_PREFIX` | `officekit.activation-check.v1\n` | Prefix signed before the raw nonce bytes. |

The 60-day offline window is the entitlement's `exp` (`iat` + 60 days, set by the server), or `LEGACY_CHECK_IN_DEADLINE_EPOCH` for an entitlement without one (`offline_until`). `offline_until_epoch` carries it to the app and is always set.

## Receipt fields (`StoredLicenseReceipt`, Keychain)

- `last_checked_epoch`: the last successful check, or the activation time until one lands. Defaults to 0 when read from an older receipt.
- `high_water_epoch`: the latest time the app has seen. Absent in an older receipt, which then counts as due at once (a deliberate choice: the first check runs at the next tick).
- `next_retry_epoch`: when a failed check may run again. Absent means no retry is pending.
- `deny_unknown_fields` stays on, so a receipt from a newer build is refused rather than silently read. The flip side: a downgrade to a build from before check-in cannot read a receipt this build wrote, so that Mac shows Locked until it activates again.

A separate Keychain item (`lock-reason-v1`) holds `removed` or `revoked` after a check-in removed the receipt. It is read only when there is no receipt, so it can change which locked notice shows but never unlocks anything. Activation and deactivation delete it.

## Flow

1. `maybe_check_in(now, receipt)` returns false while a retry is pending (`now < next_retry_epoch <= now + 6 h`). Otherwise it returns true when `last_checked_epoch == 0`, `high_water_epoch` is absent, the clock rolled back, or `now >= last_checked + CHECK_INTERVAL_SECONDS`.
2. `check_in_from_store` (in `license_gate.rs`) runs under the gate's cycle lock. Activation and deactivation write the receipt under the same lock (`LicenseGate::with_cycle`), as do the retry time and the high-water mark. After the answer it reads the receipt again; a receipt that was replaced meanwhile drops the run.
3. The stored receipt's licence and activation ids are read by verifying it without its expiry (`verify_entitlement_ignoring_expiry`), so an expired Mac can still check in.
4. The device key signs `check_message(nonce)`, which is the prefix plus the raw 32-byte nonce from the challenge. (Activation signs the bare 32-byte nonce; only the check-in adds the prefix.) A challenge whose expiry is already past, or further ahead than any challenge lives, by this Mac's clock fails as `ClockSkew` before anything is signed.
5. The answer is read by `read_check_answer` and validated: the field types, the size limit, the known status values, and the check time (a time beyond the skew is `ClockSkew`). Unknown fields are ignored, since only the signed entitlement is trusted. An `active` entitlement must verify for this device, carry `exp`, and name the same `license_id` and `activation_id` as the stored receipt (C2 re-signs the same activation; confirmed in the service's check handler).
6. Each authoritative answer is applied:
   - `active`: the verified fresh receipt is saved, then the gate re-evaluates and pushes. A save failure keeps the previous state and schedules a retry.
   - `removed` or `revoked`: the reason is recorded, the receipt is cleared, then the state is set and the entitlement is removed from the sidecar. A clear failure deletes the reason again, keeps the previous state and schedules a retry.
   - Any failure (network, a service error including 400 `invalid_check` and other 4xx, a bad or mismatched answer, a clock out of step): no state change, and `next_retry_epoch` is set to now plus 6 hours.
7. A clock rolled back more than the tolerance reads as expired until a check succeeds. The high-water mark is never lowered. A clock genuinely behind the service cannot pass a check at all (the challenge and the check time are refused); Check now then says to check the date and time.

`license_push_tick` (startup, after activation, every 15 minutes) pushes the local evaluation to the sidecar first, then runs a due check-in, then writes the high-water mark, so a slow network never holds paid tools back.

## Lock states

`LockState` gains `removed` (serialized `removed`). It locks paid tools like `locked`, and the header badge offers Activate. `removed` and `revoked` survive a relaunch through the lock-reason item (`Evaluation::LockedFor`); while the app runs, ticks that find no receipt also keep them even if writing the reason failed.

## What the UI shows (`index.html`, lock block)

- Activated dialog: intro copy, Status, Edition, Devices, Last checked, Activation ID. The "Works offline" row appears only while `check_overdue` is true.
- Amber strip above the tool, no button, only in the last seven days of the window. The live region is rewritten only when its text changes.
- Expired: notice with Check now in the header badge, which runs `license_check_now` (`aria-busy` while it runs; a failure is a notice toast without Report bug).
- Removed: notice with the reset link (`open_license_reset_page`) and an Activate badge.
- The app reads `license_status` while active (when the state becomes active and on each later read that finds it still active). It never reads device counts into the header chip.

## File map

| File | Role |
| --- | --- |
| `src-tauri/src/license_checkin.rs` | Constants, `offline_until`, `maybe_check_in`, clock rollback, `check_overdue`, `check_message`, `CheckChallengeRequest`, `CheckInAnswer`, `ActivationIdentity`, `CheckInResult`, `read_check_answer`, `check_in`, the `CheckInApi` trait. |
| `src-tauri/src/license_client.rs` | `StoredLicenseReceipt` fields, `LockReason` and the store's lock-reason methods, `ActiveLicenseStatus` (`last_checked_epoch`, `offline_until_epoch`, `check_overdue`), `status_from_verified`, `challenge_expiry_out_of_step`, `LicenseClientError::ClockSkew`, `DeviceKey::sign_challenge`, the HTTP check-in client. |
| `src-tauri/src/licensing.rs` | `verify_entitlement` and `verify_entitlement_ignoring_expiry`. |
| `src-tauri/src/license_gate.rs` | `LockState::Removed`, `Evaluation::LockedFor`, `evaluate_receipt`, `apply`, `clear`, `with_cycle`, `CheckInKeys`, `check_in_from_store`, `CheckInRun`, `check_now_reply`, `record_high_water`, `schedule_check_in_retry`, `COMMAND_CLASSES` (`license_check_now`, `open_license_reset_page` exempt). |
| `src-tauri/src/lib.rs` | `license_check_in` wrapper, `license_push_tick` (push, then check-in, then high-water), `license_check_now`, `open_license_reset_page`, activation and deactivation under `with_cycle`, handler registration. |
| `index.html` | Lock block: states, badge words, notices, strip, details dialog, Check now, reset page. |
| `tests/locked-app-ui.test.mjs` | Copy, badge words, strip (dates, non-overdue, no rewrite, no 1970), details rows, Check now (busy, failure toast, removed), removed notice, button count. |
| `ui-tests/locked-app.spec.mjs`, `ui-tests/license-state.mjs` | Playwright copy, button counts per notice, the overdue strip, and the native stub. |

## Tests

- Rust: `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib license` covers the boundaries of `maybe_check_in` (including a retry time from a fast clock), each outcome (active, removed, revoked, each failure class), the signed message bytes, the wire paths and request bodies, legacy receipt deserialization and the legacy deadline, the identity and `exp` checks, clock rollback and a clock behind, the lock reason across a relaunch, a failing save or clear, and response validation.
- Node: `node --test tests/locked-app-ui.test.mjs tests/licensing-screen-claims.test.mjs tests/license-activation-ui.test.mjs tests/release-license-config.test.mjs`.
