//! Pure rules for the capture bar: which files and clipboard items to handle, how to name and
//! label results. No I/O; callers pass in names, extended attributes and clock values.

use std::path::{Path, PathBuf};

pub const MARKER_XATTR: &str = "app.officekit.capture-bar";
pub const SCREEN_CAPTURE_XATTR: &str = "com.apple.metadata:kMDItemIsScreenCapture";
pub const MAX_INPUT_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_TRIM_BYTES: usize = 1024 * 1024;

const CANDIDATE_EXTENSIONS: [&str; 6] = ["png", "jpg", "jpeg", "heic", "tif", "tiff"];
const TEMPORARY_MARK: &str = ".officekit-tmp";

/// True when the file name looks like an image we may handle: a known extension, not hidden,
/// and not one of our own temporary files.
pub fn is_candidate_name(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
        return false;
    };
    if name.starts_with('.') || name.contains(TEMPORARY_MARK) {
        return false;
    }
    path.extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .is_some_and(|ext| CANDIDATE_EXTENSIONS.contains(&ext.as_str()))
}

pub fn is_screen_capture(xattr_names: &[String]) -> bool {
    xattr_names.iter().any(|name| name == SCREEN_CAPTURE_XATTR)
}

pub fn has_marker(xattr_names: &[String]) -> bool {
    xattr_names.iter().any(|name| name == MARKER_XATTR)
}

/// Removes leading and trailing Unicode whitespace from copied plain text.
/// `None` when the text is too large to examine, whitespace-only, or already trimmed.
pub fn trim_copied_text(text: &str) -> Option<String> {
    if text.len() > MAX_TRIM_BYTES {
        return None;
    }
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed == text {
        return None;
    }
    Some(trimmed.to_string())
}

/// `Screenshot 2026-11-28 at 10.41.07.png`, zero-padded like the macOS screenshot name.
pub fn screenshot_file_name(y: i32, mo: u32, d: u32, h: u32, mi: u32, s: u32) -> String {
    format!("Screenshot {y:04}-{mo:02}-{d:02} at {h:02}.{mi:02}.{s:02}.png")
}

/// The first of `name`, `stem (2).ext`, … `stem (99).ext` that `exists` reports as free.
/// Falls back to the `(99)` name when every candidate is taken; callers create files exclusively.
pub fn unique_path(dir: &Path, name: &str, exists: impl Fn(&Path) -> bool) -> PathBuf {
    let first = dir.join(name);
    if !exists(&first) {
        return first;
    }
    let path = Path::new(name);
    let stem = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or(name);
    let extension = path.extension().and_then(|ext| ext.to_str());
    let mut candidate = first;
    for number in 2..=99 {
        candidate = match extension {
            Some(ext) => dir.join(format!("{stem} ({number}).{ext}")),
            None => dir.join(format!("{stem} ({number})")),
        };
        if !exists(&candidate) {
            break;
        }
    }
    candidate
}

/// Finder-style size: bytes, then whole KB, then one decimal for MB and GB (1000-based).
pub fn human_size(bytes: u64) -> String {
    if bytes < 1_000 {
        format!("{bytes} bytes")
    } else if bytes < 1_000_000 {
        format!("{} KB", bytes / 1_000)
    } else if bytes < 1_000_000_000 {
        format!("{:.1} MB", bytes as f64 / 1_000_000.0)
    } else {
        format!("{:.1} GB", bytes as f64 / 1_000_000_000.0)
    }
}

/// `−77%` (U+2212 minus) when the output is smaller; `None` when it is not smaller, when the
/// input is empty, or when the rounded saving is zero.
pub fn saving_label(input: u64, output: u64) -> Option<String> {
    if input == 0 || output >= input {
        return None;
    }
    let saved = input - output;
    let percent = (saved * 100 + input / 2) / input;
    if percent == 0 {
        return None;
    }
    Some(format!("\u{2212}{percent}%"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|name| name.to_string()).collect()
    }

    #[test]
    fn image_extensions_are_candidates_in_any_case() {
        for name in [
            "a.png", "a.PNG", "b.jpg", "b.jpeg", "c.heic", "d.tif", "d.TIFF",
        ] {
            assert!(is_candidate_name(Path::new(name)), "{name}");
        }
    }

    #[test]
    fn other_extensions_are_not_candidates() {
        for name in ["a.pdf", "a.gif", "a.txt", "noext", "a.png.part"] {
            assert!(!is_candidate_name(Path::new(name)), "{name}");
        }
    }

    #[test]
    fn hidden_and_temporary_files_are_not_candidates() {
        assert!(!is_candidate_name(Path::new(".hidden.png")));
        assert!(!is_candidate_name(Path::new("/x/.Screenshot.png")));
        assert!(!is_candidate_name(Path::new("a.officekit-tmp.png")));
        assert!(!is_candidate_name(Path::new(".a.png.officekit-tmp")));
    }

    #[test]
    fn a_path_without_a_file_name_is_not_a_candidate() {
        assert!(!is_candidate_name(Path::new("/")));
    }

    #[test]
    fn the_screen_capture_flag_is_read_from_xattr_names() {
        assert!(is_screen_capture(&names(&[
            "com.apple.quarantine",
            SCREEN_CAPTURE_XATTR
        ])));
        assert!(!is_screen_capture(&names(&["com.apple.quarantine"])));
        assert!(!is_screen_capture(&[]));
    }

    #[test]
    fn our_marker_is_read_from_xattr_names() {
        assert!(has_marker(&names(&[MARKER_XATTR])));
        assert!(!has_marker(&names(&[SCREEN_CAPTURE_XATTR])));
        assert!(!has_marker(&[]));
    }

    #[test]
    fn trim_removes_leading_whitespace() {
        assert_eq!(trim_copied_text("   hello"), Some("hello".into()));
    }

    #[test]
    fn trim_removes_trailing_whitespace() {
        assert_eq!(trim_copied_text("hello \n"), Some("hello".into()));
    }

    #[test]
    fn trim_removes_both_ends() {
        assert_eq!(
            trim_copied_text("\n  hello world \t"),
            Some("hello world".into())
        );
    }

    #[test]
    fn trim_keeps_inner_spaces_and_newlines() {
        assert_eq!(trim_copied_text(" a  b\nc "), Some("a  b\nc".into()));
    }

    #[test]
    fn trim_handles_tabs_and_crlf() {
        assert_eq!(trim_copied_text("\thello\t"), Some("hello".into()));
        assert_eq!(trim_copied_text("hello\r\n"), Some("hello".into()));
    }

    #[test]
    fn trim_handles_no_break_space() {
        assert_eq!(trim_copied_text("\u{a0}hello\u{a0}"), Some("hello".into()));
    }

    #[test]
    fn trim_leaves_whitespace_only_text_alone() {
        assert_eq!(trim_copied_text("   \n\t"), None);
        assert_eq!(trim_copied_text("\u{a0}"), None);
        assert_eq!(trim_copied_text(""), None);
    }

    #[test]
    fn trim_returns_none_when_nothing_changes() {
        assert_eq!(trim_copied_text("hello"), None);
        assert_eq!(trim_copied_text("a b"), None);
    }

    #[test]
    fn trim_refuses_text_over_the_one_mebibyte_bound() {
        let at_limit = format!("{} ", "a".repeat(MAX_TRIM_BYTES - 1));
        assert_eq!(at_limit.len(), MAX_TRIM_BYTES);
        assert!(trim_copied_text(&at_limit).is_some());
        let over = format!(" {}", "a".repeat(MAX_TRIM_BYTES));
        assert_eq!(trim_copied_text(&over), None);
    }

    #[test]
    fn screenshot_names_are_zero_padded() {
        assert_eq!(
            screenshot_file_name(2026, 11, 28, 10, 41, 7),
            "Screenshot 2026-11-28 at 10.41.07.png"
        );
        assert_eq!(
            screenshot_file_name(2026, 1, 2, 3, 4, 5),
            "Screenshot 2026-01-02 at 03.04.05.png"
        );
    }

    #[test]
    fn a_free_name_is_used_as_is() {
        let dir = Path::new("/shots");
        assert_eq!(
            unique_path(dir, "a.png", |_| false),
            PathBuf::from("/shots/a.png")
        );
    }

    #[test]
    fn taken_names_get_a_numbered_suffix() {
        let dir = Path::new("/shots");
        let taken: HashSet<PathBuf> = [
            PathBuf::from("/shots/a.png"),
            PathBuf::from("/shots/a (2).png"),
        ]
        .into_iter()
        .collect();
        assert_eq!(
            unique_path(dir, "a.png", |p| taken.contains(p)),
            PathBuf::from("/shots/a (3).png")
        );
    }

    #[test]
    fn a_name_without_extension_gets_a_suffix_too() {
        let dir = Path::new("/shots");
        let taken: HashSet<PathBuf> = [PathBuf::from("/shots/a")].into_iter().collect();
        assert_eq!(
            unique_path(dir, "a", |p| taken.contains(p)),
            PathBuf::from("/shots/a (2)")
        );
    }

    #[test]
    fn numbering_stops_at_ninety_nine() {
        let dir = Path::new("/shots");
        let mut taken: HashSet<PathBuf> = HashSet::new();
        taken.insert(dir.join("a.png"));
        for number in 2..=99 {
            taken.insert(dir.join(format!("a ({number}).png")));
        }
        assert_eq!(
            unique_path(dir, "a.png", |p| taken.contains(p)),
            dir.join("a (99).png")
        );
    }

    #[test]
    fn human_sizes_follow_finder_style() {
        assert_eq!(human_size(0), "0 bytes");
        assert_eq!(human_size(999), "999 bytes");
        assert_eq!(human_size(1_000), "1 KB");
        assert_eq!(human_size(412_000), "412 KB");
        assert_eq!(human_size(999_999), "999 KB");
        assert_eq!(human_size(1_000_000), "1.0 MB");
        assert_eq!(human_size(1_800_000), "1.8 MB");
        assert_eq!(human_size(2_000_000_000), "2.0 GB");
    }

    #[test]
    fn saving_label_shows_a_rounded_percent_with_a_true_minus() {
        assert_eq!(saving_label(1_000, 230), Some("\u{2212}77%".into()));
        assert_eq!(saving_label(1_000, 500), Some("\u{2212}50%".into()));
        assert_eq!(saving_label(1_000, 1), Some("\u{2212}100%".into()));
    }

    #[test]
    fn saving_label_is_none_when_not_smaller_or_input_empty() {
        assert_eq!(saving_label(1_000, 1_000), None);
        assert_eq!(saving_label(1_000, 1_200), None);
        assert_eq!(saving_label(0, 0), None);
    }

    #[test]
    fn saving_label_is_none_when_the_rounded_saving_is_zero() {
        assert_eq!(saving_label(1_000_000, 999_999), None);
    }
}
