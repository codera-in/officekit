//! Which call app, if any, is capturing the microphone. Only app identifiers are read; no audio is
//! opened, heard or recorded, and nothing here is logged or stored.

const OWN_BUNDLE: &str = "app.officekit.desktop";
const CALL_APPS: &[(&str, &str)] = &[
    ("us.zoom.xos", "Zoom"),
    ("com.tinyspeck.slackmacgap", "Slack"),
    ("com.microsoft.teams2", "Teams"),
    ("com.microsoft.teams", "Teams"),
    ("com.apple.FaceTime", "FaceTime"),
    ("Cisco-Systems.Spark", "Webex"),
    ("com.cisco.webexmeetingsapp", "Webex"),
    ("com.hnc.Discord", "Discord"),
    ("com.skype.skype", "Skype"),
];
const BROWSERS: &[&str] = &[
    "com.google.Chrome",
    "com.apple.Safari",
    "com.apple.WebKit",
    "company.thebrowser.Browser",
    "org.mozilla.firefox",
    "com.microsoft.edgemac",
    "com.brave.Browser",
];

/// A bundle id matches an app when it is that id or one of its helpers ("<id>.helper").
fn is_app(bundle: &str, id: &str) -> bool {
    bundle == id
        || bundle
            .strip_prefix(id)
            .is_some_and(|rest| rest.starts_with('.'))
}

/// `bundles` is one bundle id per line, the apps holding the microphone right now.
/// Returns None for no call, `Some(Some(name))` for a known call app and `Some(None)` when only a
/// browser holds the microphone. OfficeKit itself and every other app (voice memos, music) is ignored.
pub fn classify(bundles: &str) -> Option<Option<&'static str>> {
    let mut browser = false;
    for bundle in bundles.lines().map(str::trim).filter(|b| !b.is_empty()) {
        if is_app(bundle, OWN_BUNDLE) {
            continue;
        }
        if let Some((_, name)) = CALL_APPS.iter().find(|(id, _)| is_app(bundle, id)) {
            return Some(Some(name));
        }
        browser |= BROWSERS.iter().any(|id| is_app(bundle, id));
    }
    browser.then_some(None)
}

#[cfg(all(target_os = "macos", not(test)))]
unsafe extern "C" {
    fn officekit_call_input_bundles(buffer: *mut std::os::raw::c_char, capacity: i32) -> i32;
}

#[cfg(all(target_os = "macos", not(test)))]
pub fn current_call() -> Option<Option<&'static str>> {
    let mut buffer = vec![0_u8; 4096];
    let written =
        unsafe { officekit_call_input_bundles(buffer.as_mut_ptr().cast(), buffer.len() as i32) };
    let written = usize::try_from(written).ok()?.min(buffer.len() - 1);
    classify(std::str::from_utf8(&buffer[..written]).ok()?)
}

#[cfg(any(not(target_os = "macos"), test))]
pub fn current_call() -> Option<Option<&'static str>> {
    None
}

/// Whether any app other than OfficeKit holds the microphone right now. Unlike `current_call`, every app counts:
/// a call, a meeting, a recording or a voice memo. Only identifiers are read; no audio is opened.
/// `None` when the state is unknown (an older macOS, a failed read, or a platform without the check), which is
/// not the same as "free": the caller must not treat it as a free microphone.
#[cfg(all(target_os = "macos", not(test)))]
pub fn microphone_in_use() -> Option<bool> {
    let mut buffer = vec![0_u8; 4096];
    let written =
        unsafe { officekit_call_input_bundles(buffer.as_mut_ptr().cast(), buffer.len() as i32) };
    microphone_state(written, &buffer)
}

#[cfg(any(not(target_os = "macos"), test))]
pub fn microphone_in_use() -> Option<bool> {
    None
}

/// Reads the native answer: a negative count is unknown, zero is "nothing is capturing", and a positive count
/// is the bundle ids written to `bytes`. Pure, so the three cases are tested on every platform.
#[cfg(any(target_os = "macos", test))]
fn microphone_state(written: i32, bytes: &[u8]) -> Option<bool> {
    let written = usize::try_from(written)
        .ok()?
        .min(bytes.len().saturating_sub(1));
    std::str::from_utf8(&bytes[..written])
        .ok()
        .map(any_other_app)
}

/// `bundles` is one bundle id per line. True when one of them is an app other than OfficeKit.
#[cfg(any(target_os = "macos", test))]
fn any_other_app(bundles: &str) -> bool {
    bundles
        .lines()
        .map(str::trim)
        .any(|bundle| !bundle.is_empty() && !is_app(bundle, OWN_BUNDLE))
}

#[cfg(test)]
mod microphone_tests {
    use super::{any_other_app, microphone_state};

    #[test]
    fn a_failed_native_read_is_unknown_not_a_free_microphone() {
        // -1 is the native "cannot say" answer: it must stay unknown, never read as "nothing is capturing".
        assert_eq!(microphone_state(-1, b""), None);
        assert_eq!(microphone_state(-1, b"us.zoom.xos\n"), None);
    }

    #[test]
    fn zero_means_nothing_is_capturing_and_a_count_names_the_apps() {
        assert_eq!(microphone_state(0, b""), Some(false));
        let zoom = b"us.zoom.xos\n";
        assert_eq!(microphone_state(zoom.len() as i32, zoom), Some(true));
        let own = b"app.officekit.desktop\n";
        assert_eq!(microphone_state(own.len() as i32, own), Some(false));
    }

    #[test]
    fn any_app_but_officekit_counts_as_the_microphone_in_use() {
        assert!(any_other_app("us.zoom.xos\n"));
        assert!(any_other_app("com.apple.VoiceMemos\n"));
        assert!(any_other_app("com.google.Chrome.helper\n"));
        assert!(!any_other_app(""));
        assert!(!any_other_app("  \n"));
        assert!(!any_other_app("app.officekit.desktop\n"));
        assert!(!any_other_app("app.officekit.desktop.helper\n"));
    }
}

/// A call app must hold the microphone this many seconds to count as the call being recorded.
const CALL_SEEN_SECONDS: u32 = 5;
/// And be gone this many before the person is asked, so changing devices or rejoining stays quiet.
const CALL_GONE_SECONDS: u32 = 10;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum CallChange {
    /// The call app let go of the microphone. None when it was a browser.
    Ended(Option<&'static str>),
    /// It is back after `Ended`.
    Back,
}

/// Notices that the call being recorded has ended. It only reports; nothing stops a recording by itself.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct CallEnd {
    app: Option<&'static str>,
    present: u32,
    absent: u32,
    seen: bool,
    ended: bool,
}

impl CallEnd {
    /// One second passed. Ends are reported once for each time the call goes.
    pub fn tick(
        &mut self,
        recording: bool,
        call: Option<Option<&'static str>>,
    ) -> Option<CallChange> {
        if !recording {
            *self = Self::default();
            return None;
        }
        if let Some(app) = call {
            self.app = app;
            self.absent = 0;
            self.present = self.present.saturating_add(1);
            self.seen |= self.present >= CALL_SEEN_SECONDS;
            return std::mem::take(&mut self.ended).then_some(CallChange::Back);
        }
        self.present = 0;
        if !self.seen || self.ended {
            return None;
        }
        self.absent += 1;
        self.ended = self.absent >= CALL_GONE_SECONDS;
        self.ended.then_some(CallChange::Ended(self.app))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(end: &mut CallEnd, seconds: u32, call: Option<Option<&'static str>>) -> Vec<CallChange> {
        (0..seconds).filter_map(|_| end.tick(true, call)).collect()
    }

    #[test]
    fn a_call_that_ends_is_reported_once_and_again_after_it_came_back() {
        let mut end = CallEnd::default();
        let zoom = Some(Some("Zoom"));
        assert_eq!(run(&mut end, 60, zoom), []);
        assert_eq!(run(&mut end, 9, None), [], "a short drop stays quiet");
        assert_eq!(run(&mut end, 5, zoom), []);
        assert_eq!(run(&mut end, 9, None), []);
        assert_eq!(run(&mut end, 600, None), [CallChange::Ended(Some("Zoom"))]);
        assert_eq!(run(&mut end, 60, zoom), [CallChange::Back]);
        assert_eq!(run(&mut end, 10, None), [CallChange::Ended(Some("Zoom"))]);
    }

    #[test]
    fn a_meeting_without_a_call_is_never_asked_about() {
        let mut end = CallEnd::default();
        assert_eq!(run(&mut end, 600, None), []);
        assert_eq!(run(&mut end, 4, Some(None)), [], "a blip is not a call");
        assert_eq!(run(&mut end, 600, None), []);
        run(&mut end, 5, Some(None));
        assert_eq!(
            run(&mut end, 10, None),
            [CallChange::Ended(None)],
            "a browser has no name"
        );
    }

    #[test]
    fn a_new_recording_starts_from_nothing() {
        let mut end = CallEnd::default();
        run(&mut end, 60, Some(Some("Zoom")));
        assert_eq!(end.tick(false, None), None);
        assert_eq!(end, CallEnd::default());
        assert_eq!(run(&mut end, 600, None), []);
    }

    #[test]
    fn a_known_call_app_is_named_and_beats_a_browser() {
        assert_eq!(
            classify("com.google.Chrome\nus.zoom.xos"),
            Some(Some("Zoom"))
        );
        assert_eq!(
            classify("com.tinyspeck.slackmacgap.helper"),
            Some(Some("Slack"))
        );
        assert_eq!(classify("com.microsoft.teams2"), Some(Some("Teams")));
    }

    #[test]
    fn only_a_browser_is_a_call_without_a_name() {
        assert_eq!(classify("com.google.Chrome.helper"), Some(None));
        assert_eq!(classify("com.apple.Safari"), Some(None));
    }

    #[test]
    fn officekit_voice_memos_and_other_apps_are_never_a_call() {
        assert_eq!(classify(""), None);
        assert_eq!(classify("app.officekit.desktop"), None);
        assert_eq!(
            classify("app.officekit.desktop.helper\ncom.apple.VoiceMemos"),
            None
        );
        assert_eq!(classify("com.spotify.client"), None);
        // A look-alike id is not the app.
        assert_eq!(classify("us.zoom.xosfake"), None);
    }
}
