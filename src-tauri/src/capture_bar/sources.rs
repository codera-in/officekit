//! Capture sources: the macOS screenshot folder and the clipboard.
//!
//! The decisions are pure (`FolderScan::observe`, `clipboard_step`) and unit-tested; the
//! threads only feed them directory listings and pasteboard reads.

use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use super::filters;

/// One directory entry as the folder watcher sees it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub name: OsString,
    pub size: u64,
    pub is_file: bool,
}

/// Tracks the screenshot folder between scans. A new screenshot is reported once, after its
/// size has stayed the same across two scans; files present at start are never reported.
#[derive(Debug, Default)]
pub struct FolderScan {
    seen: HashSet<OsString>,
    pending: HashMap<OsString, u64>,
    started: bool,
}

impl FolderScan {
    /// `xattrs` returns the extended-attribute names of a candidate path.
    pub fn observe(
        &mut self,
        dir: &Path,
        entries: &[Entry],
        xattrs: impl Fn(&Path) -> Vec<String>,
    ) -> Vec<PathBuf> {
        if !self.started {
            self.started = true;
            self.seen = entries.iter().map(|entry| entry.name.clone()).collect();
            return Vec::new();
        }
        let present: HashSet<&OsString> = entries.iter().map(|entry| &entry.name).collect();
        self.seen.retain(|name| present.contains(name));
        self.pending.retain(|name, _| present.contains(name));
        let mut ready = Vec::new();
        for entry in entries {
            if self.seen.contains(&entry.name) {
                continue;
            }
            let path = dir.join(&entry.name);
            if !entry.is_file
                || !filters::is_candidate_name(&path)
                || entry.size == 0
                || entry.size > filters::MAX_INPUT_BYTES
            {
                continue;
            }
            match self.pending.get(&entry.name) {
                Some(previous) if *previous == entry.size => {
                    self.pending.remove(&entry.name);
                    self.seen.insert(entry.name.clone());
                    let names = xattrs(&path);
                    if filters::is_screen_capture(&names) && !filters::has_marker(&names) {
                        ready.push(path);
                    }
                }
                _ => {
                    self.pending.insert(entry.name.clone(), entry.size);
                }
            }
        }
        ready
    }

    /// Marks a path as already handled (the OfficeKit shortcut wrote it).
    pub fn claim(&mut self, path: &Path) {
        if let Some(name) = path.file_name() {
            self.seen.insert(name.to_os_string());
            self.pending.remove(name);
        }
    }

    /// A file is waiting for its size to settle, so the next scan must list the folder.
    pub fn has_pending(&self) -> bool {
        !self.pending.is_empty()
    }

    /// Forget everything; the next scan takes a new baseline (folder location changed).
    pub fn reset(&mut self) {
        *self = Self::default();
    }
}

/// What the pasteboard holds right now, as reported by the native bridge.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PasteboardKind {
    /// Written by OfficeKit (carries the marker type), empty, or something we never touch.
    Other,
    /// Plain text and nothing richer.
    PlainText,
    /// An image (and no file URL — copying a file in Finder is not a capture).
    Image,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClipboardAction {
    Nothing,
    TrimText,
    CaptureImage,
}

/// Decides what to do when the change count moves.
pub fn clipboard_step(
    kind: PasteboardKind,
    trim_enabled: bool,
    images_enabled: bool,
) -> ClipboardAction {
    match kind {
        PasteboardKind::PlainText if trim_enabled => ClipboardAction::TrimText,
        PasteboardKind::Image if images_enabled => ClipboardAction::CaptureImage,
        _ => ClipboardAction::Nothing,
    }
}

/// Expands the `com.apple.screencapture location` value; empty or relative → Desktop.
pub fn resolve_location(value: Option<&str>, home: &Path) -> PathBuf {
    let desktop = home.join("Desktop");
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return desktop;
    };
    let path = if value == "~" {
        home.to_path_buf()
    } else if let Some(rest) = value.strip_prefix("~/") {
        home.join(rest)
    } else {
        PathBuf::from(value)
    };
    if path.is_absolute() {
        path
    } else {
        desktop
    }
}

/// `~/Desktop`-style text for the settings screen.
pub fn display_path(path: &Path, home: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rest) if rest.as_os_str().is_empty() => "~".into(),
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.display().to_string(),
    }
}

#[cfg(target_os = "macos")]
pub fn screenshot_location(home: &Path) -> PathBuf {
    let value = std::process::Command::new("/usr/bin/defaults")
        .args(["read", "com.apple.screencapture", "location"])
        .stderr(std::process::Stdio::null())
        .output()
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned());
    resolve_location(value.as_deref(), home)
}

pub fn list_dir(dir: &Path) -> Option<Vec<Entry>> {
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(dir).ok()?.flatten().take(20_000) {
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        entries.push(Entry {
            name: entry.file_name(),
            size: metadata.len(),
            is_file: metadata.file_type().is_file(),
        });
    }
    Some(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(name: &str, size: u64) -> Entry {
        Entry {
            name: name.into(),
            size,
            is_file: true,
        }
    }

    fn screenshot_xattrs(_: &Path) -> Vec<String> {
        vec![filters::SCREEN_CAPTURE_XATTR.to_string()]
    }

    #[test]
    fn listing_a_folder_reports_names_sizes_and_kinds() {
        let dir =
            std::env::temp_dir().join(format!("officekit-capture-list-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        std::fs::write(dir.join("Shot.png"), b"12345").unwrap();
        let mut entries = list_dir(&dir).unwrap();
        entries.sort_by(|a, b| a.name.cmp(&b.name));
        assert_eq!(entries.len(), 2);
        assert_eq!(
            (
                entries[0].name.to_str(),
                entries[0].size,
                entries[0].is_file
            ),
            (Some("Shot.png"), 5, true)
        );
        assert!(!entries[1].is_file);
        assert!(list_dir(&dir.join("missing")).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn files_present_at_start_are_never_reported() {
        let mut scan = FolderScan::default();
        let dir = Path::new("/d");
        let start = [entry("Screenshot old.png", 10)];
        assert!(scan.observe(dir, &start, screenshot_xattrs).is_empty());
        assert!(scan.observe(dir, &start, screenshot_xattrs).is_empty());
    }

    #[test]
    fn a_new_screenshot_is_reported_once_after_its_size_is_stable() {
        let mut scan = FolderScan::default();
        let dir = Path::new("/d");
        scan.observe(dir, &[], screenshot_xattrs);
        assert!(!scan.has_pending());
        assert!(scan
            .observe(dir, &[entry("Screenshot a.png", 100)], screenshot_xattrs)
            .is_empty());
        assert!(
            scan.has_pending(),
            "a growing file keeps the next scan coming"
        );
        assert!(scan
            .observe(dir, &[entry("Screenshot a.png", 250)], screenshot_xattrs)
            .is_empty());
        assert_eq!(
            scan.observe(dir, &[entry("Screenshot a.png", 250)], screenshot_xattrs),
            vec![PathBuf::from("/d/Screenshot a.png")]
        );
        assert!(!scan.has_pending());
        assert!(scan
            .observe(dir, &[entry("Screenshot a.png", 250)], screenshot_xattrs)
            .is_empty());
    }

    #[test]
    fn non_screenshots_marked_files_and_other_types_are_skipped() {
        let mut scan = FolderScan::default();
        let dir = Path::new("/d");
        scan.observe(dir, &[], screenshot_xattrs);
        let plain = |_: &Path| Vec::new();
        let photo = [entry("photo.png", 5)];
        scan.observe(dir, &photo, plain);
        assert!(
            scan.observe(dir, &photo, plain).is_empty(),
            "no screen-capture flag"
        );

        // Each of these carries the screen-capture flag, so only the filter named can reject it.
        let folder = Entry {
            name: "Screenshot folder.png".into(),
            size: 5,
            is_file: false,
        };
        for (label, rejected) in [
            ("not an image type", entry("notes.txt", 5)),
            ("hidden", entry(".hidden.png", 5)),
            ("empty", entry("empty.png", 0)),
            (
                "over the size limit",
                entry("big.png", filters::MAX_INPUT_BYTES + 1),
            ),
            ("a folder", folder),
        ] {
            let mut scan = FolderScan::default();
            scan.observe(dir, &[], screenshot_xattrs);
            let entries = [rejected];
            scan.observe(dir, &entries, screenshot_xattrs);
            assert!(
                scan.observe(dir, &entries, screenshot_xattrs).is_empty(),
                "{label} is skipped"
            );
        }
        let mut scan = FolderScan::default();
        scan.observe(dir, &[], screenshot_xattrs);
        let at_limit = [entry("Screenshot max.png", filters::MAX_INPUT_BYTES)];
        scan.observe(dir, &at_limit, screenshot_xattrs);
        assert_eq!(
            scan.observe(dir, &at_limit, screenshot_xattrs).len(),
            1,
            "exactly 64 MiB is still a screenshot"
        );

        let mut scan = FolderScan::default();
        scan.observe(dir, &[], screenshot_xattrs);
        let ours = |_: &Path| {
            vec![
                filters::SCREEN_CAPTURE_XATTR.to_string(),
                filters::MARKER_XATTR.to_string(),
            ]
        };
        scan.observe(dir, &[entry("Screenshot b.png", 9)], ours);
        assert!(scan
            .observe(dir, &[entry("Screenshot b.png", 9)], ours)
            .is_empty());
    }

    #[test]
    fn a_claimed_path_is_not_reported_by_the_folder_watcher() {
        let mut scan = FolderScan::default();
        let dir = Path::new("/d");
        scan.observe(dir, &[], screenshot_xattrs);
        scan.claim(Path::new("/d/Screenshot c.png"));
        scan.observe(dir, &[entry("Screenshot c.png", 9)], screenshot_xattrs);
        assert!(scan
            .observe(dir, &[entry("Screenshot c.png", 9)], screenshot_xattrs)
            .is_empty());
    }

    #[test]
    fn a_deleted_then_recreated_name_is_reported_again() {
        let mut scan = FolderScan::default();
        let dir = Path::new("/d");
        scan.observe(dir, &[entry("Screenshot d.png", 9)], screenshot_xattrs);
        scan.observe(dir, &[], screenshot_xattrs);
        scan.observe(dir, &[entry("Screenshot d.png", 9)], screenshot_xattrs);
        assert_eq!(
            scan.observe(dir, &[entry("Screenshot d.png", 9)], screenshot_xattrs)
                .len(),
            1
        );
    }

    #[test]
    fn clipboard_step_follows_the_settings() {
        use ClipboardAction::*;
        use PasteboardKind::*;
        assert_eq!(clipboard_step(PlainText, true, false), TrimText);
        assert_eq!(clipboard_step(PlainText, false, true), Nothing);
        assert_eq!(clipboard_step(Image, false, true), CaptureImage);
        assert_eq!(clipboard_step(Image, true, false), Nothing);
        assert_eq!(clipboard_step(Other, true, true), Nothing);
    }

    #[test]
    fn location_resolves_tilde_absolute_and_falls_back_to_desktop() {
        let home = Path::new("/Users/a");
        assert_eq!(
            resolve_location(None, home),
            PathBuf::from("/Users/a/Desktop")
        );
        assert_eq!(
            resolve_location(Some("  \n"), home),
            PathBuf::from("/Users/a/Desktop")
        );
        assert_eq!(
            resolve_location(Some("~/Pictures/Shots\n"), home),
            PathBuf::from("/Users/a/Pictures/Shots")
        );
        assert_eq!(
            resolve_location(Some("/Volumes/X/Shots"), home),
            PathBuf::from("/Volumes/X/Shots")
        );
        assert_eq!(
            resolve_location(Some("relative/dir"), home),
            PathBuf::from("/Users/a/Desktop")
        );
        assert_eq!(
            display_path(Path::new("/Users/a/Desktop"), home),
            "~/Desktop"
        );
        assert_eq!(display_path(Path::new("/Volumes/X"), home), "/Volumes/X");
        assert_eq!(display_path(home, home), "~");
    }
}
