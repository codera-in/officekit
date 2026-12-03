# License check-in (low-level design)

**Version:** 1.0.0 · Client side of the weekly license check-in: when an activated Mac checks in, how each answer is applied, what the app shows, and the file-by-file map. Server contract: `API-CONTRACT.md`, "Hosted licensing API" and the licence commands table.

## Purpose

An activated Mac checks in with the licence service once a week, proving possession of its device key. Removal, refund, revocation or a reset then takes effect on the next check. A Mac that cannot check for 60 days stops using paid tools. Calculators, Converters and Developer tools stay free throughout.

## Rules (constants in `src-tauri/src/license_checkin.rs`)

| Name | Value | Meaning |
| --- | --- | --- |
| `CHECK_INTERVAL_SECONDS` | 7 days | Weekly check-in once the last one succeeded. |
| `CHECK_RETRY_SECONDS` | 6 hours | Retry after a failed check or a failed save. |
| `EXPIRY_WARNING_SECONDS` | 7 days | The amber strip and `check_overdue` begin this long before `exp`. |
| `CLOCK_ROLLBACK_TOLERANCE_SECONDS` | 1 day | A clock behind the high-water mark by more than this is a rollback. |
| `HIGH_WATER_WRITE_INTERVAL_SECONDS` | 1 hour | The high-water mark is written at most hourly. |
| `CHECKED_AT_FUTURE_SKEW_SECONDS` | 5 minutes | A server check time this far in the future is refused. |
| `CHECK_CHALLENGE_PATH` | `/v1/license-activation-check-challenges` | Issues the nonce for a check. |
| `CHECK_PATH` | `/v1/license-activation-checks` | Submits the signed check. |
| `CHECK_MESSAGE_PREFIX` | `officekit.activation-check.v1\n` | Prefix signed before the raw nonce bytes. |

The 60-day offline window is the entitlement's `exp` (`iat` + 60 days, set by the server). `offline_until_epoch` carries it to the app.

## Receipt fields (`StoredLicenseReceipt`, Keychain)

- `last_checked_epoch`: the last successful check, or the activation time until one lands. Defaults to 0 when read from an older receipt.
- `high_water_epoch`: the latest time the app has seen. Absent in an older receipt, which then counts as due at once (a deliberate choice: the first check runs at the next tick).
- `next_retry_epoch`: when a failed check may run again. Absent means no retry is pending.
- `deny_unknown_fields` stays on, so a receipt from a newer build is refused rather than silently read.

## Flow

1. `maybe_check_in(now, receipt)` returns false while `now < next_retry_epoch`. Otherwise it returns true when `last_checked_epoch == 0`, `high_water_epoch` is absent, the clock rolled back, or `now >= last_checked + CHECK_INTERVAL_SECONDS`.
2. `check_in_from_store` (in `license_gate.rs`) runs under the gate's cycle lock. It reads the receipt again. A receipt that was replaced meanwhile (an activation or deactivation) drops the run.
3. The device key signs `check_message(nonce)`, which is the prefix plus the raw 32-byte nonce from the challenge. Activation signs its own nonce the same way.
4. The answer is read by `read_check_answer` and validated: the field types, the size limit, the known status values, and the check time (not in the future beyond the skew).
5. Each authoritative answer is applied:
   - `active`: the verified fresh receipt is saved, then the gate re-evaluates. A save failure keeps the previous state and schedules a retry.
   - `removed` or `revoked`: the receipt is cleared first, then the state is set and the entitlement is removed from the sidecar. A clear failure keeps the previous state.
   - Any failure (network, bad answer, unknown status): no state change, and `next_retry_epoch` is set to now plus 6 hours.
6. A clock rolled back more than the tolerance reads as expired until a check succeeds. The high-water mark is never lowered.

## Lock states

`LockState` gains `removed` (serialized `removed`). It locks paid tools like `locked`, and the header badge offers Activate. Once in memory, `removed` and `revoked` are kept by ticks that find no receipt. After a relaunch with no receipt the app shows `locked`, so the removed notice is not repeated (known limit, see the report).

## What the UI shows (`index.html`, lock block)

- Activated dialog: intro copy, Status, Edition, Devices, Last checked, Activation ID. The "Works offline" row appears only while `check_overdue` is true.
- Amber strip above the tool, no button, only in the last seven days of the window.
- Expired: notice with Check now in the header badge, which runs `license_check_now`.
- Removed: notice with the reset link (`open_license_reset_page`) and an Activate badge.
- The app reads `license_status` while active (on each state read and for the strip). It never reads device counts into the header chip.

## File map

| File | Role |
| --- | --- |
| `src-tauri/src/license_checkin.rs` | Constants, `maybe_check_in`, clock rollback, `check_overdue`, `check_message`, `CheckInResult`, `read_check_answer`, `check_in`, the `CheckInApi` trait. |
| `src-tauri/src/license_client.rs` | `StoredLicenseReceipt` fields, `ActiveLicenseStatus` (`last_checked_epoch`, `offline_until_epoch`, `check_overdue`), `status_from_verified`, `DeviceKey::sign_challenge`, the HTTP check-in client. |
| `src-tauri/src/license_gate.rs` | `LockState::Removed`, `evaluate_receipt`, `apply`, `clear`, `CheckInKeys`, `check_in_from_store`, `record_high_water`, `schedule_check_in_retry`, `COMMAND_CLASSES` (`license_check_now`, `open_license_reset_page` exempt). |
| `src-tauri/src/lib.rs` | `license_check_in` wrapper, `license_push_tick` (check-in, then high-water, then push), `license_check_now`, `open_license_reset_page`, handler registration. |
| `index.html` | Lock block: states, badge words, notices, strip, details dialog, Check now, reset page. |
| `tests/locked-app-ui.test.mjs` | Copy, badge words, strip, details rows, Check now, removed notice, button count. |
| `ui-tests/locked-app.spec.mjs`, `ui-tests/license-state.mjs` | Playwright copy and native stub. |

## Tests

- Rust: `cargo test --manifest-path src-tauri/Cargo.toml --locked --lib license_` covers the boundaries of `maybe_check_in`, each outcome (active, removed, revoked, each failure), the signed message bytes, legacy receipt deserialization, clock rollback, a failing save, and response validation.
- Node: `node --test tests/locked-app-ui.test.mjs tests/licensing-screen-claims.test.mjs tests/license-activation-ui.test.mjs tests/release-license-config.test.mjs`.
