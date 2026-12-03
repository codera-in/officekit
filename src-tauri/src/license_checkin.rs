//! Activation check-in: how often this Mac asks the licence service whether its activation still
//! stands, what each answer may change, and the clock rules that decide when a receipt is stale.
//!
//! Only the three authoritative answers (`active`, `removed`, `revoked`) change anything. Every other
//! outcome is a failure: nothing is changed and the next attempt is scheduled `CHECK_RETRY_SECONDS`
//! later. The gate applies the outcome (`LicenseGate::check_in_from_store`).

use crate::license_client::{
    validate_challenge, validate_slot_counts, ActivationChallengeResponse, DeviceKey,
    LicenseClientError, StoredLicenseReceipt, MAX_ECDSA_SIGNATURE_DER_BYTES,
};
use crate::licensing::{
    verify_entitlement, MAX_ENTITLEMENT_BYTES,
    MAX_FUTURE_ISSUED_AT_SKEW_SECONDS as CHECKED_AT_FUTURE_SKEW_SECONDS,
};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// A healthy Mac asks the server once a week.
pub const CHECK_INTERVAL_SECONDS: u64 = 7 * 24 * 60 * 60;
/// After a failed check-in, the next attempt waits six hours.
pub const CHECK_RETRY_SECONDS: u64 = 6 * 60 * 60;
/// The last seven days of the offline window show the amber warning.
pub const EXPIRY_WARNING_SECONDS: u64 = 7 * 24 * 60 * 60;
/// A clock this far behind the latest time seen is treated as rolled back.
pub const CLOCK_ROLLBACK_TOLERANCE_SECONDS: u64 = 24 * 60 * 60;
/// The high-water mark in the receipt is written at most this often.
pub const HIGH_WATER_WRITE_INTERVAL_SECONDS: u64 = 60 * 60;
pub const CHECK_CHALLENGE_PATH: &str = "/v1/license-activation-check-challenges";
pub const CHECK_PATH: &str = "/v1/license-activation-checks";
/// Domain separator signed before the raw nonce bytes (the nonce is decoded from base64url first).
pub const CHECK_MESSAGE_PREFIX: &[u8] = b"officekit.activation-check.v1\n";

/// Whether the clock now reads more than the tolerance behind the latest time seen.
pub fn clock_rolled_back(now_epoch: u64, high_water_epoch: Option<u64>) -> bool {
    high_water_epoch.is_some_and(|high_water| {
        now_epoch.saturating_add(CLOCK_ROLLBACK_TOLERANCE_SECONDS) < high_water
    })
}

/// True in the last `EXPIRY_WARNING_SECONDS` before expiry, once the entitlement has lapsed, and
/// after a clock rollback. A legacy entitlement without `exp` is overdue only after a rollback.
pub fn check_overdue(
    now_epoch: u64,
    high_water_epoch: Option<u64>,
    expires_at: Option<u64>,
) -> bool {
    clock_rolled_back(now_epoch, high_water_epoch)
        || expires_at
            .is_some_and(|expires| expires.saturating_sub(now_epoch) < EXPIRY_WARNING_SECONDS)
}

/// Whether the receipt should be checked in now. A receipt with no check time, or with no
/// high-water mark (written before check-in existed), is due at once. Otherwise it is due when the
/// clock has rolled back or a week has passed since the last check. Either way a failed attempt's
/// retry time must have passed.
pub fn maybe_check_in(now_epoch: u64, receipt: &StoredLicenseReceipt) -> bool {
    if receipt
        .next_retry_epoch
        .is_some_and(|retry_at| now_epoch < retry_at)
    {
        return false;
    }
    if receipt.last_checked_epoch == 0 || receipt.high_water_epoch.is_none() {
        return true;
    }
    clock_rolled_back(now_epoch, receipt.high_water_epoch)
        || now_epoch
            >= receipt
                .last_checked_epoch
                .saturating_add(CHECK_INTERVAL_SECONDS)
}

/// Whether the receipt's high-water mark should be written now (at most hourly, never lowered).
pub fn high_water_write_due(now_epoch: u64, high_water_epoch: Option<u64>) -> bool {
    if clock_rolled_back(now_epoch, high_water_epoch) {
        return false;
    }
    high_water_epoch.is_none_or(|high_water| {
        now_epoch >= high_water.saturating_add(HIGH_WATER_WRITE_INTERVAL_SECONDS)
    })
}

/// The bytes the device key signs for a check-in: the domain prefix, then the 32 raw nonce bytes.
pub fn check_message(nonce: &[u8]) -> Result<Vec<u8>, LicenseClientError> {
    if nonce.len() != 32 {
        return Err(LicenseClientError::InvalidResponse);
    }
    let mut message = CHECK_MESSAGE_PREFIX.to_vec();
    message.extend_from_slice(nonce);
    Ok(message)
}

/// Body of `POST /v1/license-activation-check-challenges` is `{signed_entitlement}`; the answer
/// to `POST /v1/license-activation-checks` is parsed here with every field optional, then checked
/// by `read_check_answer` for the status it names.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CheckInAnswer {
    pub status: CheckInStatus,
    pub signed_entitlement: Option<String>,
    pub device_slots_used: Option<u32>,
    pub device_slots_allowed: Option<u32>,
    pub checked_at_epoch: Option<u64>,
}

/// The three statuses the server may answer. Any other value fails to parse, so it changes nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckInStatus {
    Active,
    Removed,
    Revoked,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ActivationCheckRequest {
    pub signed_entitlement: String,
    pub challenge_id: String,
    pub signature: String,
}

/// What the server authoritatively said. Anything else is a `LicenseClientError`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CheckInResult {
    /// A fresh, verified receipt to save in place of the old one.
    Active(StoredLicenseReceipt),
    Removed,
    Revoked,
}

/// The two server calls of a check-in. The HTTP client and the test fakes both implement it.
pub trait CheckInApi {
    fn create_check_challenge(
        &mut self,
        signed_entitlement: &str,
    ) -> Result<ActivationChallengeResponse, LicenseClientError>;

    fn check_activation(
        &mut self,
        request: ActivationCheckRequest,
    ) -> Result<CheckInAnswer, LicenseClientError>;
}

/// Validate a check-in answer strictly and turn it into the authoritative result. `Err` means the
/// answer must not change anything.
pub fn read_check_answer(
    answer: CheckInAnswer,
    now_epoch: u64,
    pinned_public_keys: &BTreeMap<String, String>,
    device_public_key_der: &[u8],
) -> Result<CheckInResult, LicenseClientError> {
    let invalid = LicenseClientError::InvalidResponse;
    match answer.status {
        CheckInStatus::Active => {
            let (Some(token), Some(used), Some(allowed), Some(checked_at)) = (
                answer.signed_entitlement,
                answer.device_slots_used,
                answer.device_slots_allowed,
                answer.checked_at_epoch,
            ) else {
                return Err(invalid);
            };
            if token.is_empty()
                || token.len() > MAX_ENTITLEMENT_BYTES
                || checked_at == 0
                || checked_at > now_epoch.saturating_add(CHECKED_AT_FUTURE_SKEW_SECONDS)
            {
                return Err(invalid);
            }
            validate_slot_counts(used, allowed)?;
            // The server's entitlement replaces the old one only when it is genuine and bound to
            // this device and not yet past its expiry (Expired maps to the same refusal).
            verify_entitlement(&token, pinned_public_keys, device_public_key_der, now_epoch)
                .map_err(|_| invalid)?;
            Ok(CheckInResult::Active(StoredLicenseReceipt {
                signed_entitlement: token,
                device_slots_used: used,
                device_slots_allowed: allowed,
                last_checked_epoch: checked_at,
                // The server's time is authoritative: it resets the clock high-water mark.
                high_water_epoch: Some(checked_at),
                next_retry_epoch: None,
            }))
        }
        status @ (CheckInStatus::Removed | CheckInStatus::Revoked) => {
            let carries_fields = answer.signed_entitlement.is_some()
                || answer.device_slots_used.is_some()
                || answer.device_slots_allowed.is_some()
                || answer.checked_at_epoch.is_some();
            if carries_fields {
                return Err(invalid);
            }
            Ok(if status == CheckInStatus::Removed {
                CheckInResult::Removed
            } else {
                CheckInResult::Revoked
            })
        }
    }
}

/// One check-in against the server: challenge, device proof, answer. Does not save anything.
/// Every `Err` means the answer must not change the receipt or the state.
pub fn check_in(
    now_epoch: u64,
    pinned_public_keys: &BTreeMap<String, String>,
    receipt: &StoredLicenseReceipt,
    device_key: &impl DeviceKey,
    api: &mut impl CheckInApi,
) -> Result<CheckInResult, LicenseClientError> {
    if pinned_public_keys.is_empty() {
        return Err(LicenseClientError::NoPinnedKeys);
    }
    let device_public_key_der = device_key.public_key_der()?;
    let challenge = api.create_check_challenge(&receipt.signed_entitlement)?;
    let challenge_id = challenge.challenge_id.clone();
    let nonce = validate_challenge(challenge, now_epoch)?;
    let message = check_message(&nonce)?;
    let signature_der = device_key.sign_challenge(&message)?;
    if signature_der.is_empty() || signature_der.len() > MAX_ECDSA_SIGNATURE_DER_BYTES {
        return Err(LicenseClientError::SecureStorage);
    }
    let answer = api.check_activation(ActivationCheckRequest {
        signed_entitlement: receipt.signed_entitlement.clone(),
        challenge_id,
        signature: URL_SAFE_NO_PAD.encode(signature_der),
    })?;
    read_check_answer(
        answer,
        now_epoch,
        pinned_public_keys,
        &device_public_key_der,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_keys::{PRIVATE_KEY, PUBLIC_KEY};
    use base64::engine::general_purpose::URL_SAFE_NO_PAD;
    use base64::Engine;
    use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
    use serde_json::{json, Value};
    use sha2::Digest;
    use std::cell::RefCell;

    const NOW: u64 = 1_800_000_000;
    const DAY: u64 = 24 * 60 * 60;
    const WEEK: u64 = 7 * DAY;
    const DEVICE_DER: &[u8] = b"test-only device SubjectPublicKeyInfo";
    const NONCE: [u8; 32] = [4; 32];
    const TOKEN_KID: &str = "officekit-test-2026";

    fn keyring() -> BTreeMap<String, String> {
        BTreeMap::from([(TOKEN_KID.to_string(), PUBLIC_KEY.to_string())])
    }

    fn challenge_id() -> String {
        URL_SAFE_NO_PAD.encode([1_u8; 16])
    }

    /// A genuine entitlement bound to `device`; `exp` is optional (a legacy entitlement has none).
    fn entitlement(exp: Option<u64>, device: &[u8]) -> String {
        let mut claims: Value = json!({
            "iss": "https://api.officekit.app",
            "aud": "officekit.desktop",
            "product": "officekit",
            "schema": "officekit.entitlement.v2",
            "license_id": URL_SAFE_NO_PAD.encode([7_u8; 16]),
            "activation_id": URL_SAFE_NO_PAD.encode([9_u8; 16]),
            "email_sha256": "b4c9a289323b21a01c3e940f150eb9b8c542587f1abfd8f0e1cc1ffc5e475514",
            "edition": "paid",
            "features": ["pdf.merge"],
            "device_key_sha256": URL_SAFE_NO_PAD.encode(sha2::Sha256::digest(device)),
            "iat": NOW - 100,
        });
        if let Some(exp) = exp {
            claims["exp"] = json!(exp);
        }
        let mut header = Header::new(Algorithm::RS256);
        header.kid = Some(TOKEN_KID.to_string());
        header.typ = Some("JWT".to_string());
        encode(
            &header,
            &claims,
            &EncodingKey::from_rsa_pem(PRIVATE_KEY.as_bytes()).expect("test key"),
        )
        .expect("sign test entitlement")
    }

    fn receipt(
        last: u64,
        high_water: Option<u64>,
        next_retry: Option<u64>,
    ) -> StoredLicenseReceipt {
        StoredLicenseReceipt {
            signed_entitlement: entitlement(Some(NOW + 60 * DAY), DEVICE_DER),
            device_slots_used: 1,
            device_slots_allowed: 3,
            last_checked_epoch: last,
            high_water_epoch: high_water,
            next_retry_epoch: next_retry,
        }
    }

    #[test]
    fn the_intervals_are_named_and_match_the_approved_design() {
        assert_eq!(CHECK_INTERVAL_SECONDS, 7 * DAY);
        assert_eq!(CHECK_RETRY_SECONDS, 6 * 60 * 60);
        assert_eq!(EXPIRY_WARNING_SECONDS, 7 * DAY);
        assert_eq!(CLOCK_ROLLBACK_TOLERANCE_SECONDS, DAY);
        assert_eq!(HIGH_WATER_WRITE_INTERVAL_SECONDS, 60 * 60);
        assert_eq!(CHECK_MESSAGE_PREFIX, b"officekit.activation-check.v1\n");
    }

    #[test]
    fn a_receipt_is_due_exactly_one_week_after_its_last_check() {
        let due = receipt(NOW, Some(NOW), None);
        assert!(!maybe_check_in(NOW + WEEK - 1, &due));
        assert!(maybe_check_in(NOW + WEEK, &due));
        assert!(maybe_check_in(NOW + WEEK + DAY, &due));
    }

    #[test]
    fn a_legacy_receipt_without_a_high_water_mark_is_due_at_once() {
        let legacy = receipt(NOW - 3 * DAY, None, None);
        assert!(maybe_check_in(NOW, &legacy));
        assert!(maybe_check_in(NOW + 1, &legacy));
    }

    #[test]
    fn a_receipt_with_no_recorded_check_time_is_due_at_once() {
        assert!(maybe_check_in(NOW, &receipt(0, Some(NOW), None)));
    }

    #[test]
    fn a_failed_check_waits_for_its_retry_time_even_when_due() {
        let stale = receipt(NOW - 2 * WEEK, Some(NOW), Some(NOW + CHECK_RETRY_SECONDS));
        assert!(!maybe_check_in(NOW + CHECK_RETRY_SECONDS - 1, &stale));
        assert!(maybe_check_in(NOW + CHECK_RETRY_SECONDS, &stale));
        let legacy = receipt(NOW, None, Some(NOW + CHECK_RETRY_SECONDS));
        assert!(!maybe_check_in(NOW + 1, &legacy));
        assert!(maybe_check_in(NOW + CHECK_RETRY_SECONDS, &legacy));
    }

    #[test]
    fn a_rolled_back_clock_makes_the_receipt_due_before_its_interval() {
        let rolled = receipt(NOW, Some(NOW + 2 * DAY), None);
        assert!(maybe_check_in(NOW, &rolled));
        let tolerated = receipt(NOW, Some(NOW + DAY), None);
        assert!(!maybe_check_in(NOW, &tolerated));
    }

    #[test]
    fn a_clock_more_than_one_day_behind_the_high_water_mark_is_rolled_back() {
        assert!(
            !clock_rolled_back(NOW - DAY, Some(NOW)),
            "exactly a day behind is tolerated"
        );
        assert!(clock_rolled_back(NOW - DAY - 1, Some(NOW)));
        assert!(!clock_rolled_back(NOW + 10, Some(NOW)));
        assert!(!clock_rolled_back(0, None), "nothing to roll back from");
    }

    #[test]
    fn check_overdue_starts_seven_days_before_expiry_and_after_a_rollback_or_expiry() {
        assert!(
            !check_overdue(NOW, Some(NOW), Some(NOW + WEEK)),
            "exactly seven days left"
        );
        assert!(
            check_overdue(NOW + 1, Some(NOW + 1), Some(NOW + WEEK)),
            "one second under seven days"
        );
        assert!(
            check_overdue(NOW + 10, Some(NOW + 10), Some(NOW + 5)),
            "lapsed"
        );
        assert!(
            !check_overdue(NOW, Some(NOW), None),
            "legacy entitlement never expires locally"
        );
        assert!(check_overdue(NOW, Some(NOW + 2 * DAY), None), "rolled back");
    }

    #[test]
    fn the_high_water_mark_is_written_at_most_hourly_and_never_lowered() {
        assert!(high_water_write_due(NOW, None));
        assert!(!high_water_write_due(NOW + 3599, Some(NOW)));
        assert!(high_water_write_due(NOW + 3600, Some(NOW)));
        assert!(
            !high_water_write_due(NOW, Some(NOW + DAY)),
            "a rolled back clock never lowers it"
        );
    }

    #[test]
    fn the_check_signature_covers_the_prefix_and_the_raw_nonce_bytes() {
        let message = check_message(&NONCE).expect("32-byte nonce");
        let mut expected = CHECK_MESSAGE_PREFIX.to_vec();
        expected.extend_from_slice(&NONCE);
        assert_eq!(message, expected);
        assert!(check_message(&[4; 31]).is_err());
        assert!(check_message(&[4; 33]).is_err());
        assert!(check_message(&[]).is_err());
    }

    fn active_body(token: &str, used: u32, allowed: u32, checked_at: u64) -> CheckInAnswer {
        serde_json::from_value(json!({
            "status": "active",
            "signed_entitlement": token,
            "device_slots_used": used,
            "device_slots_allowed": allowed,
            "checked_at_epoch": checked_at,
        }))
        .expect("well-formed active answer")
    }

    #[test]
    fn an_active_answer_becomes_a_fresh_receipt_only_when_the_entitlement_verifies_for_this_device()
    {
        let token = entitlement(Some(NOW + 60 * DAY), DEVICE_DER);
        let result = read_check_answer(
            active_body(&token, 2, 5, NOW - 30),
            NOW,
            &keyring(),
            DEVICE_DER,
        );
        assert_eq!(
            result,
            Ok(CheckInResult::Active(StoredLicenseReceipt {
                signed_entitlement: token,
                device_slots_used: 2,
                device_slots_allowed: 5,
                last_checked_epoch: NOW - 30,
                high_water_epoch: Some(NOW - 30),
                next_retry_epoch: None,
            }))
        );
    }

    #[test]
    fn an_active_answer_for_another_device_or_a_lapsed_entitlement_is_a_failure() {
        let other = entitlement(Some(NOW + DAY), b"another device");
        assert_eq!(
            read_check_answer(active_body(&other, 1, 1, NOW), NOW, &keyring(), DEVICE_DER),
            Err(LicenseClientError::InvalidResponse)
        );
        let lapsed = entitlement(Some(NOW), DEVICE_DER);
        assert_eq!(
            read_check_answer(active_body(&lapsed, 1, 1, NOW), NOW, &keyring(), DEVICE_DER),
            Err(LicenseClientError::InvalidResponse)
        );
    }

    #[test]
    fn removed_and_revoked_answers_carry_no_other_field() {
        for (status, expected) in [
            ("removed", CheckInResult::Removed),
            ("revoked", CheckInResult::Revoked),
        ] {
            let plain: CheckInAnswer = serde_json::from_value(json!({ "status": status })).unwrap();
            assert_eq!(
                read_check_answer(plain, NOW, &keyring(), DEVICE_DER),
                Ok(expected)
            );
            let padded: CheckInAnswer =
                serde_json::from_value(json!({ "status": status, "checked_at_epoch": NOW }))
                    .unwrap();
            assert_eq!(
                read_check_answer(padded, NOW, &keyring(), DEVICE_DER),
                Err(LicenseClientError::InvalidResponse),
                "{status} with extra fields"
            );
        }
    }

    #[test]
    fn unknown_statuses_missing_fields_and_bad_types_never_change_anything() {
        // An unknown status fails to parse, which the HTTP client reports as InvalidResponse.
        for word in ["suspended", "Active", "", "paused"] {
            assert!(
                serde_json::from_value::<CheckInAnswer>(json!({ "status": word })).is_err(),
                "{word:?}"
            );
        }
        let token = entitlement(Some(NOW + DAY), DEVICE_DER);
        let missing: CheckInAnswer = serde_json::from_value(json!({
            "status": "active", "signed_entitlement": token, "device_slots_used": 1,
            "checked_at_epoch": NOW,
        }))
        .unwrap();
        assert_eq!(
            read_check_answer(missing, NOW, &keyring(), DEVICE_DER),
            Err(LicenseClientError::InvalidResponse)
        );
        for body in [
            json!({ "status": "removed", "unexpected": true }),
            json!({ "status": "active", "signed_entitlement": token, "device_slots_used": "2", "device_slots_allowed": 5, "checked_at_epoch": NOW }),
            json!({ "status": "active", "signed_entitlement": token, "device_slots_used": -1, "device_slots_allowed": 5, "checked_at_epoch": NOW }),
            json!({ "status": 7 }),
        ] {
            assert!(
                serde_json::from_value::<CheckInAnswer>(body.clone()).is_err(),
                "{body}"
            );
        }
    }

    #[test]
    fn active_answers_outside_the_bounds_fail() {
        let token = entitlement(Some(NOW + 60 * DAY), DEVICE_DER);
        for (used, allowed) in [(0, 5), (6, 5), (1, 0), (1, 10_001)] {
            assert_eq!(
                read_check_answer(
                    active_body(&token, used, allowed, NOW),
                    NOW,
                    &keyring(),
                    DEVICE_DER
                ),
                Err(LicenseClientError::InvalidResponse),
                "slots {used}/{allowed}"
            );
        }
        assert!(read_check_answer(
            active_body(&token, 1, 1, NOW + 300),
            NOW,
            &keyring(),
            DEVICE_DER
        )
        .is_ok());
        assert_eq!(
            read_check_answer(
                active_body(&token, 1, 1, NOW + 301),
                NOW,
                &keyring(),
                DEVICE_DER
            ),
            Err(LicenseClientError::InvalidResponse),
            "checked in the future"
        );
        assert_eq!(
            read_check_answer(active_body(&token, 1, 1, 0), NOW, &keyring(), DEVICE_DER),
            Err(LicenseClientError::InvalidResponse),
            "no check time"
        );
        for oversize in ["".to_string(), "a".repeat(8193)] {
            assert_eq!(
                read_check_answer(
                    active_body(&oversize, 1, 1, NOW),
                    NOW,
                    &keyring(),
                    DEVICE_DER
                ),
                Err(LicenseClientError::InvalidResponse)
            );
        }
    }

    #[derive(Default)]
    struct FakeCheckApi {
        challenge: Option<Result<ActivationChallengeResponse, LicenseClientError>>,
        answer: Option<Result<CheckInAnswer, LicenseClientError>>,
        challenge_bodies: Vec<String>,
        requests: Vec<ActivationCheckRequest>,
    }

    impl CheckInApi for FakeCheckApi {
        fn create_check_challenge(
            &mut self,
            signed_entitlement: &str,
        ) -> Result<ActivationChallengeResponse, LicenseClientError> {
            self.challenge_bodies.push(signed_entitlement.to_string());
            self.challenge
                .clone()
                .unwrap_or(Err(LicenseClientError::Unavailable))
        }

        fn check_activation(
            &mut self,
            request: ActivationCheckRequest,
        ) -> Result<CheckInAnswer, LicenseClientError> {
            self.requests.push(request);
            self.answer
                .clone()
                .unwrap_or(Err(LicenseClientError::Unavailable))
        }
    }

    fn good_challenge() -> ActivationChallengeResponse {
        ActivationChallengeResponse {
            challenge_id: challenge_id(),
            nonce: URL_SAFE_NO_PAD.encode(NONCE),
            expires_at_epoch: NOW + 300,
        }
    }

    struct DeviceFake {
        signature: Result<Vec<u8>, LicenseClientError>,
        messages: RefCell<Vec<Vec<u8>>>,
    }

    impl DeviceKey for DeviceFake {
        fn public_key_der(&self) -> Result<Vec<u8>, LicenseClientError> {
            Ok(DEVICE_DER.to_vec())
        }

        fn sign_challenge(&self, message: &[u8]) -> Result<Vec<u8>, LicenseClientError> {
            self.messages.borrow_mut().push(message.to_vec());
            self.signature.clone()
        }
    }

    fn signing_device() -> DeviceFake {
        DeviceFake {
            signature: Ok(b"test-only DER signature".to_vec()),
            messages: RefCell::new(Vec::new()),
        }
    }

    #[test]
    fn a_check_in_proves_the_device_over_the_prefixed_nonce_and_sends_the_stored_entitlement() {
        let stored = receipt(NOW - WEEK, Some(NOW - WEEK), None);
        let token = stored.signed_entitlement.clone();
        let device = signing_device();
        let mut api = FakeCheckApi {
            challenge: Some(Ok(good_challenge())),
            answer: Some(Ok(active_body(&token, 1, 3, NOW))),
            ..FakeCheckApi::default()
        };
        let result = check_in(NOW, &keyring(), &stored, &device, &mut api);
        assert!(matches!(result, Ok(CheckInResult::Active(_))), "{result:?}");
        assert_eq!(api.challenge_bodies, vec![token.clone()]);
        let mut expected_message = CHECK_MESSAGE_PREFIX.to_vec();
        expected_message.extend_from_slice(&NONCE);
        assert_eq!(device.messages.borrow().as_slice(), &[expected_message]);
        assert_eq!(api.requests.len(), 1);
        assert_eq!(api.requests[0].signed_entitlement, token);
        assert_eq!(api.requests[0].challenge_id, challenge_id());
        assert_eq!(
            api.requests[0].signature,
            URL_SAFE_NO_PAD.encode(b"test-only DER signature")
        );
    }

    #[test]
    fn every_failure_class_returns_an_error_and_never_an_authoritative_answer() {
        let stored = receipt(NOW - WEEK, Some(NOW - WEEK), None);
        let mut bad_nonce = good_challenge();
        bad_nonce.nonce = URL_SAFE_NO_PAD.encode([4_u8; 31]);

        // Network failure on the challenge: nothing else is called.
        let mut api = FakeCheckApi {
            challenge: Some(Err(LicenseClientError::Unavailable)),
            ..FakeCheckApi::default()
        };
        let device = signing_device();
        assert_eq!(
            check_in(NOW, &keyring(), &stored, &device, &mut api),
            Err(LicenseClientError::Unavailable)
        );
        assert!(api.requests.is_empty());
        assert!(device.messages.borrow().is_empty());

        // A challenge whose nonce is not 32 bytes: refused before the device signs.
        let mut api = FakeCheckApi {
            challenge: Some(Ok(bad_nonce)),
            ..FakeCheckApi::default()
        };
        let device = signing_device();
        assert_eq!(
            check_in(NOW, &keyring(), &stored, &device, &mut api),
            Err(LicenseClientError::InvalidResponse)
        );
        assert!(device.messages.borrow().is_empty());
        assert!(api.requests.is_empty());

        // The device key cannot sign: the check is not sent.
        let mut api = FakeCheckApi {
            challenge: Some(Ok(good_challenge())),
            ..FakeCheckApi::default()
        };
        let device = DeviceFake {
            signature: Err(LicenseClientError::SecureStorage),
            messages: RefCell::new(Vec::new()),
        };
        assert_eq!(
            check_in(NOW, &keyring(), &stored, &device, &mut api),
            Err(LicenseClientError::SecureStorage)
        );
        assert!(api.requests.is_empty());

        // The check itself fails (503, timeout, captive portal, bad JSON) or answers an unknown status.
        for answer in [
            Err(LicenseClientError::Unavailable),
            Err(LicenseClientError::InvalidResponse),
            Ok(active_body("not-a-token", 1, 3, NOW)),
        ] {
            let mut api = FakeCheckApi {
                challenge: Some(Ok(good_challenge())),
                answer: Some(answer.clone()),
                ..FakeCheckApi::default()
            };
            let device = signing_device();
            let result = check_in(NOW, &keyring(), &stored, &device, &mut api);
            assert!(result.is_err(), "{answer:?} was accepted as {result:?}");
        }

        // No pinned keys: an entitlement cannot be verified, so nothing is called.
        let mut api = FakeCheckApi {
            challenge: Some(Ok(good_challenge())),
            ..FakeCheckApi::default()
        };
        let device = signing_device();
        assert_eq!(
            check_in(NOW, &BTreeMap::new(), &stored, &device, &mut api),
            Err(LicenseClientError::NoPinnedKeys)
        );
        assert!(api.challenge_bodies.is_empty());
    }
}
