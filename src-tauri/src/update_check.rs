//! "Is there a newer version?": reads the release manifest from officekit.app. The request carries no usage or file
//! data. Anything unexpected reads as "unavailable", never as "up to date".
use serde_json::{json, Value};
use std::io::Read;
use std::time::Duration;

use crate::update_download::{open_following_redirects, MAX_INSTALLER_BYTES};

pub const MANIFEST_URL: &str = "https://officekit.app/releases/latest.json";
const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const MAX_NOTES_CHARS: usize = 4000;
/// For the whole check, redirects included.
const LIMIT: Duration = Duration::from_secs(6);

fn is_officekit_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://") else {
        return false;
    };
    let authority = rest.split(['/', '?']).next().unwrap_or_default();
    url.len() <= 2048
        && !url.contains(['#', '\\'])
        && !url.chars().any(|c| c.is_control() || c.is_whitespace())
        && matches!(authority, "officekit.app" | "officekit.app:443")
}

/// `1.2.3` as numbers; no leading zeros, at most nine digits each.
fn version_key(version: &str) -> Option<[u32; 3]> {
    let mut parts = version.split('.').map(|part| {
        let valid = (1..=9).contains(&part.len())
            && part.bytes().all(|b| b.is_ascii_digit())
            && (part == "0" || !part.starts_with('0'));
        valid.then(|| part.parse::<u32>().ok()).flatten()
    });
    let key = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(key)
}

fn unavailable(current: &str) -> Value {
    json!({
        "status": "unavailable",
        "current_version": current,
        "latest_version": null,
        "update_available": false,
        "release_notes": "Update information is not available. OfficeKit will keep working offline.",
        "download_url": null,
        "download_sha256": null,
        "download_size": null,
    })
}

/// `None` when the manifest is malformed, or older than this build: a stale copy is not proof of being current.
fn read_manifest(current: &str, manifest: &[u8]) -> Option<Value> {
    let manifest: Value = serde_json::from_slice(manifest).ok()?;
    let latest = manifest["version"].as_str()?;
    let (latest_key, current_key) = (version_key(latest)?, version_key(current)?);
    let notes = manifest["release_notes"].as_str()?;
    let download_url = manifest["download_url"].as_str()?;
    if notes.trim().is_empty()
        || notes.chars().count() > MAX_NOTES_CHARS
        || !is_officekit_url(download_url)
        || latest_key < current_key
    {
        return None;
    }
    // The download inside the app needs both the checksum and the size; with only one, neither is passed on.
    let sha256 = manifest["sha256"]
        .as_str()
        .filter(|hash| hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()));
    let size = manifest["size"]
        .as_u64()
        .filter(|size| (1..=MAX_INSTALLER_BYTES).contains(size));
    let installer = sha256.zip(size);
    let newer = latest_key > current_key;
    Some(json!({
        "status": if newer { "update_available" } else { "up_to_date" },
        "current_version": current,
        "latest_version": latest,
        "update_available": newer,
        "release_notes": notes.trim(),
        "download_url": download_url,
        "download_sha256": installer.map(|(hash, _)| hash.to_ascii_lowercase()),
        "download_size": installer.map(|(_, size)| size),
    }))
}

fn fetch() -> Option<Vec<u8>> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .user_agent("OfficeKit-Update-Check")
        .timeout_connect(Some(Duration::from_secs(3)))
        .build()
        .into();
    let response = open_following_redirects(&agent, MANIFEST_URL, &is_officekit_url, LIMIT).ok()?;
    let mut body = Vec::new();
    response
        .into_body()
        .into_reader()
        .take(MAX_MANIFEST_BYTES + 1)
        .read_to_end(&mut body)
        .ok()?;
    (body.len() as u64 <= MAX_MANIFEST_BYTES).then_some(body)
}

/// The payload of `GET /api/system/check-update`. Blocks for up to six seconds.
pub fn check(current: &str) -> Value {
    fetch()
        .and_then(|manifest| read_manifest(current, &manifest))
        .unwrap_or_else(|| unavailable(current))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(change: impl FnOnce(&mut Value)) -> Vec<u8> {
        let mut manifest = json!({
            "version": "1.2.0", "release_notes": " Faster start. ", "size": 1000,
            "download_url": "https://officekit.app/download", "sha256": "AB".repeat(32),
        });
        change(&mut manifest);
        serde_json::to_vec(&manifest).unwrap()
    }

    #[test]
    fn a_newer_version_is_offered_with_its_installer() {
        let answer = read_manifest("1.1.9", &manifest(|_| {})).unwrap();
        assert_eq!(answer["status"], "update_available");
        assert_eq!(answer["update_available"], true);
        assert_eq!(answer["release_notes"], "Faster start.");
        assert_eq!(answer["download_sha256"], "ab".repeat(32));
        assert_eq!(answer["download_size"], 1000);
        let same = read_manifest("1.2.0", &manifest(|_| {})).unwrap();
        assert_eq!(same["status"], "up_to_date");
    }

    #[test]
    fn half_an_installer_description_is_not_used() {
        for (key, value) in [
            ("sha256", json!(null)),
            ("sha256", json!("xyz")),
            ("size", json!(0)),
            ("size", json!(true)),
            ("size", json!(MAX_INSTALLER_BYTES + 1)),
        ] {
            let answer = read_manifest("1.1.9", &manifest(|m| m[key] = value)).unwrap();
            assert!(answer["download_sha256"].is_null(), "{key}");
            assert!(answer["download_size"].is_null(), "{key}");
        }
    }

    #[test]
    fn a_stale_or_malformed_manifest_is_unavailable() {
        assert!(read_manifest("1.3.0", &manifest(|_| {})).is_none());
        assert!(read_manifest("1.1.9", b"not json").is_none());
        assert!(read_manifest("1.1.9", b"[]").is_none());
        for (key, value) in [
            ("version", json!("1.2")),
            ("version", json!("01.2.0")),
            ("version", json!(12)),
            ("release_notes", json!("  ")),
            ("release_notes", json!("x".repeat(MAX_NOTES_CHARS + 1))),
            ("download_url", json!("https://example.com/download")),
            ("download_url", json!("http://officekit.app/download")),
        ] {
            let body = manifest(|m| m[key] = value.clone());
            assert!(read_manifest("1.1.9", &body).is_none(), "{key} {value}");
        }
        assert_eq!(unavailable("1.1.9")["update_available"], false);
    }

    #[test]
    fn only_officekit_addresses_are_followed() {
        assert!(is_officekit_url(MANIFEST_URL));
        assert!(is_officekit_url("https://officekit.app:443/x"));
        for url in [
            "https://officekit.app.example.com/x",
            "https://user@officekit.app/x",
            "https://officekit.app:8443/x",
            "https://officekit.app\\@example.com/x",
            "https://officekit.app/x#y",
            "http://officekit.app/x",
        ] {
            assert!(!is_officekit_url(url), "{url}");
        }
    }
}
