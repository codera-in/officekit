//! What's new feed (approved 2026-12-05, item 6). The app reads `releases.json` from the newest GitHub release.
//! The request goes through Rust because the webview's security policy blocks direct requests to GitHub. Every
//! redirect hop is checked against the same host allowlist the installer download uses, and the body is size-capped.
use std::io::Read;
use std::time::Duration;

use crate::update_download::{is_allowed_https_url, open_following_redirects};

pub const FEED_URL: &str =
    "https://github.com/codera-in/officekit/releases/latest/download/releases.json";
/// The feed is at most 20 versions of 20 short lines; 256 KiB is far above that and far below anything abusive.
pub const MAX_FEED_BYTES: u64 = 256 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub enum FeedError {
    Network,
    NotAllowed,
    TooLarge,
    NotText,
}

impl FeedError {
    pub fn message(&self) -> &'static str {
        match self {
            FeedError::Network => {
                "What's new could not be loaded. Check your connection and try again."
            }
            FeedError::NotAllowed => "What's new was not loaded from an approved address.",
            FeedError::TooLarge => "What's new was too large to show.",
            FeedError::NotText => "What's new could not be read.",
        }
    }
}

/// Reads at most MAX_FEED_BYTES from `reader` and returns it as text. Anything longer is refused, not truncated.
pub fn read_limited(reader: impl Read) -> Result<String, FeedError> {
    let mut body = Vec::new();
    reader
        .take(MAX_FEED_BYTES + 1)
        .read_to_end(&mut body)
        .map_err(|_| FeedError::Network)?;
    if body.len() as u64 > MAX_FEED_BYTES {
        return Err(FeedError::TooLarge);
    }
    String::from_utf8(body).map_err(|_| FeedError::NotText)
}

/// Fetches the feed from `url`, following only approved redirects.
pub fn fetch_feed_from(url: &str) -> Result<String, FeedError> {
    if !is_allowed_https_url(url) {
        return Err(FeedError::NotAllowed);
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .max_redirects(0)
        .max_redirects_will_error(false)
        .http_status_as_error(false)
        .timeout_connect(Some(Duration::from_secs(10)))
        .timeout_global(Some(Duration::from_secs(30)))
        .build()
        .into();
    let response = open_following_redirects(&agent, url, &is_allowed_https_url)
        .map_err(|_| FeedError::Network)?;
    if response.status().as_u16() != 200 {
        return Err(FeedError::Network);
    }
    let reader = response
        .into_body()
        .into_with_config()
        .limit(MAX_FEED_BYTES + 1)
        .reader();
    read_limited(reader)
}

/// Fetches the published feed.
pub fn fetch_feed() -> Result<String, FeedError> {
    fetch_feed_from(FEED_URL)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_feed_address_is_on_the_approved_host_and_uses_https() {
        assert!(is_allowed_https_url(FEED_URL));
        assert!(FEED_URL.ends_with("/releases/latest/download/releases.json"));
    }

    #[test]
    fn a_feed_on_another_host_is_refused_before_any_request() {
        assert_eq!(
            fetch_feed_from("https://example.com/releases.json"),
            Err(FeedError::NotAllowed)
        );
        assert_eq!(
            fetch_feed_from("http://github.com/x.json"),
            Err(FeedError::NotAllowed)
        );
    }

    #[test]
    fn reads_text_up_to_the_limit() {
        let text = "{\"schema\":1,\"versions\":[]}";
        assert_eq!(read_limited(text.as_bytes()), Ok(text.to_string()));
    }

    #[test]
    fn refuses_a_body_over_the_limit_instead_of_truncating_it() {
        let big = vec![b'a'; (MAX_FEED_BYTES + 1) as usize];
        assert_eq!(read_limited(big.as_slice()), Err(FeedError::TooLarge));
        let exact = vec![b'a'; MAX_FEED_BYTES as usize];
        assert!(read_limited(exact.as_slice()).is_ok());
    }

    #[test]
    fn refuses_bytes_that_are_not_utf8() {
        assert_eq!(
            read_limited([0xff, 0xfe].as_slice()),
            Err(FeedError::NotText)
        );
    }

    #[test]
    fn every_error_has_a_sentence_for_the_person() {
        for error in [
            FeedError::Network,
            FeedError::NotAllowed,
            FeedError::TooLarge,
            FeedError::NotText,
        ] {
            assert!(error.message().ends_with('.'));
        }
    }
}
