// Opens a link the user ⌘-clicked in a Markdown preview in the default browser (tools batch 1, TB-9).
// Only web and mail links open: anything else (file:, javascript:, data:, custom schemes) is refused here,
// so the webview cannot use this command to launch local files or other apps.

use tauri_plugin_shell::ShellExt;

pub const MAX_LINK_CHARS: usize = 2048;
const ALLOWED_LINK_PREFIXES: [&str; 3] = ["https://", "http://", "mailto:"];

/// Returns the link to open, or an error when it is not an allowed web or mail link.
pub fn checked_link(url: &str) -> Result<String, String> {
    let link = url.trim();
    if link.is_empty() || link.chars().count() > MAX_LINK_CHARS {
        return Err("unsupported link".into());
    }
    if link.chars().any(|ch| ch.is_control() || ch.is_whitespace()) {
        return Err("unsupported link".into());
    }
    let lower = link.to_ascii_lowercase();
    let prefix = ALLOWED_LINK_PREFIXES
        .iter()
        .find(|prefix| lower.starts_with(*prefix))
        .ok_or_else(|| String::from("unsupported link"))?;
    if link.len() == prefix.len() {
        return Err("unsupported link".into());
    }
    if prefix.starts_with("http") {
        let host = &link[prefix.len()..];
        if host.starts_with('/') || host.starts_with('@') {
            return Err("unsupported link".into());
        }
    }
    Ok(link.to_string())
}

#[tauri::command]
pub fn external_link_open(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let link = checked_link(&url)?;
    #[allow(deprecated)]
    app.shell()
        .open(link, None)
        .map_err(|_| String::from("could not open link"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn web_and_mail_links_are_allowed() {
        assert_eq!(
            checked_link("https://example.com/a?b=1").unwrap(),
            "https://example.com/a?b=1"
        );
        assert_eq!(
            checked_link("  http://example.com ").unwrap(),
            "http://example.com"
        );
        assert_eq!(
            checked_link("HTTPS://Example.com").unwrap(),
            "HTTPS://Example.com"
        );
        assert_eq!(
            checked_link("mailto:someone@example.com").unwrap(),
            "mailto:someone@example.com"
        );
    }

    #[test]
    fn other_schemes_are_refused() {
        for link in [
            "javascript:alert(1)",
            "file:///etc/passwd",
            "data:text/html,hi",
            "officekit://open",
            "ftp://example.com",
            "/relative/path",
            "#anchor",
            "example.com",
        ] {
            assert!(checked_link(link).is_err(), "{link}");
        }
    }

    #[test]
    fn empty_bare_or_odd_links_are_refused() {
        for link in [
            "",
            "   ",
            "https://",
            "mailto:",
            "https:///etc",
            "https://@host",
            "https://a b",
            "https://a\nb",
        ] {
            assert!(checked_link(link).is_err(), "{link:?}");
        }
    }

    #[test]
    fn links_over_the_limit_are_refused() {
        let at_limit = format!("https://{}", "a".repeat(MAX_LINK_CHARS - 8));
        assert!(checked_link(&at_limit).is_ok());
        let over = format!("{at_limit}a");
        assert!(checked_link(&over).is_err());
    }
}
