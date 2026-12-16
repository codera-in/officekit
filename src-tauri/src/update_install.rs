//! Install and restart (approved 2026-12-05, item 5; progress approved 2026-12-16, mock `update-install-progress`).
//! The verified installer is a DMG. While OfficeKit is still open it mounts the image, checks the app inside is
//! signed, copies it beside the running app (`OfficeKit.app.new`) with progress, and detaches the image. Only then
//! does it start a small helper that waits for OfficeKit to quit, swaps the two folders and opens the new version.
//! The slow part therefore happens while the dialog can show it. When the app cannot be replaced in place, the
//! caller falls back to opening the installer and quitting, as before.
use crate::update_download::InstallStep;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

pub const APP_NAME: &str = "OfficeKit.app";
/// Room kept free beyond the new app's size, so the copy never fills the disk.
const SPACE_MARGIN_BYTES: u64 = 64 * 1024 * 1024;
/// How often the copy's progress is measured.
const COPY_POLL: Duration = Duration::from_millis(300);

#[derive(Debug, PartialEq, Eq)]
pub enum InstallError {
    /// The app's folder is not writable, so it cannot replace itself. The caller falls back to the DMG.
    NotWritable,
    /// A path cannot be used safely in the helper script (it contains a line break or a NUL byte).
    UnsafePath,
    /// The mounted image has no app, or the app is not signed the way a release is.
    Unverified,
    Mount,
    /// Not enough free space beside the app for the new copy.
    Space,
    Copy,
    Helper,
}

impl InstallError {
    pub fn message(&self) -> &'static str {
        match self {
            InstallError::NotWritable => "OfficeKit cannot replace itself here. Open the installer and drag OfficeKit to Applications.",
            InstallError::UnsafePath | InstallError::Unverified => "The downloaded update could not be verified. Nothing was installed.",
            InstallError::Mount => "The downloaded update could not be opened. Nothing was installed.",
            InstallError::Space => "There is not enough free space to copy the new version. Nothing was installed.",
            InstallError::Copy => "The new version could not be copied. Nothing was installed.",
            InstallError::Helper => "The update could not start. Nothing was installed.",
        }
    }

    /// The short reason shown beside the failed step.
    pub fn note(&self) -> &'static str {
        match self {
            InstallError::Space => "not enough space",
            InstallError::Unverified | InstallError::UnsafePath => "not verified",
            _ => "failed",
        }
    }
}

/// Quotes one path for /bin/sh: wrapped in single quotes, with embedded quotes closed and reopened.
pub fn sh_quote(value: &str) -> Result<String, InstallError> {
    if value
        .bytes()
        .any(|byte| byte == b'\n' || byte == b'\r' || byte == 0)
    {
        return Err(InstallError::UnsafePath);
    }
    Ok(format!("'{}'", value.replace('\'', "'\\''")))
}

/// Whether `current_app` can be replaced where it stands: its folder must accept a new entry.
pub fn can_replace_in_place(current_app: &Path) -> bool {
    let Some(parent) = current_app.parent() else {
        return false;
    };
    let probe = parent.join(format!(".officekit-write-check-{}", std::process::id()));
    match std::fs::File::create(&probe) {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}

/// `OfficeKit.app.new` beside the running app: where the new version is copied before the swap.
pub fn staged_path(current_app: &Path) -> PathBuf {
    let mut name = current_app.as_os_str().to_owned();
    name.push(".new");
    PathBuf::from(name)
}

/// The helper script. It waits for `pid` to exit, then swaps the staged copy in: the old app moves aside, the new
/// one takes its place, and the old one is restored if that fails. It always opens whichever app is in place, so
/// a failed swap reopens the old version rather than leaving no app. The installer is deleted only after a swap.
pub fn helper_script(pid: u32, current_app: &str, image: &str) -> Result<String, InstallError> {
    let current = sh_quote(current_app)?;
    let new_copy = sh_quote(&format!("{current_app}.new"))?;
    let old_copy = sh_quote(&format!("{current_app}.old"))?;
    let image = sh_quote(image)?;
    Ok(format!(
        r#"#!/bin/sh
# OfficeKit install helper (generated). Runs once, then removes itself.
pid={pid}
while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done
set -u
rm -rf {old_copy}
if mv {current} {old_copy}; then
  if mv {new_copy} {current}; then
    rm -rf {old_copy}
    rm -f {image}
  else
    mv {old_copy} {current}
    rm -rf {new_copy}
  fi
else
  rm -rf {new_copy}
fi
open {current}
rm -f "$0"
"#
    ))
}

/// Mounts the verified image read-only at `mount` and returns the app inside it.
pub fn mount_image(image: &Path, mount: &Path) -> Result<PathBuf, InstallError> {
    std::fs::create_dir_all(mount).map_err(|_| InstallError::Mount)?;
    let status = Command::new("/usr/bin/hdiutil")
        .args([
            "attach",
            "-nobrowse",
            "-readonly",
            "-noautoopen",
            "-noverify",
            "-mountpoint",
        ])
        .arg(mount)
        .arg(image)
        .status()
        .map_err(|_| InstallError::Mount)?;
    if !status.success() {
        return Err(InstallError::Mount);
    }
    let app = mount.join(APP_NAME);
    if app.is_dir() {
        Ok(app)
    } else {
        detach(mount);
        Err(InstallError::Unverified)
    }
}

fn detach(mount: &Path) {
    let _ = Command::new("/usr/bin/hdiutil")
        .args(["detach", "-quiet"])
        .arg(mount)
        .status();
}

/// The app inside the image must pass the same signature check the release pipeline runs.
pub fn verify_signature(app: &Path) -> Result<(), InstallError> {
    let status = Command::new("/usr/bin/codesign")
        .args(["--verify", "--deep", "--strict"])
        .arg(app)
        .status()
        .map_err(|_| InstallError::Unverified)?;
    if status.success() {
        Ok(())
    } else {
        Err(InstallError::Unverified)
    }
}

/// Bytes of the regular files under `path`, without following links. A missing path is 0.
pub fn tree_size(path: &Path) -> u64 {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return 0;
    };
    if !meta.is_dir() {
        return if meta.is_file() { meta.len() } else { 0 };
    }
    let mut total = 0;
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                stack.push(entry.path());
            } else if meta.is_file() {
                total += meta.len();
            }
        }
    }
    total
}

/// Free bytes on the volume that holds `path`, for this user.
pub fn free_bytes(path: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let c_path = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut stats: libc::statvfs = unsafe { std::mem::zeroed() };
    // SAFETY: c_path is a valid NUL-terminated string and stats is a properly sized out-parameter.
    if unsafe { libc::statvfs(c_path.as_ptr(), &mut stats) } != 0 {
        return None;
    }
    Some((stats.f_bavail as u64).saturating_mul(stats.f_frsize as u64))
}

/// Whether a copy of `needed` bytes fits, keeping the margin free.
pub fn has_room(free: Option<u64>, needed: u64) -> bool {
    free.is_none_or(|free| free >= needed.saturating_add(SPACE_MARGIN_BYTES))
}

/// Copies `source` to `target` with `ditto`, reporting (copied, total) bytes while it runs. A failed copy leaves
/// no partial target behind.
pub fn copy_with_progress(
    source: &Path,
    target: &Path,
    total: u64,
    mut report: impl FnMut(u64, u64),
) -> Result<(), InstallError> {
    let _ = std::fs::remove_dir_all(target);
    let mut child = Command::new("/usr/bin/ditto")
        .arg(source)
        .arg(target)
        .spawn()
        .map_err(|_| InstallError::Copy)?;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {
                report(tree_size(target).min(total), total);
                std::thread::sleep(COPY_POLL);
            }
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                break None;
            }
        }
    };
    if status.is_some_and(|status| status.success()) && target.is_dir() {
        report(total, total);
        Ok(())
    } else {
        let _ = std::fs::remove_dir_all(target);
        Err(InstallError::Copy)
    }
}

/// Everything before the app quits: open the image, check its signature, copy the new app beside this one, detach
/// the image, and start the helper. `report` is told each step as it begins, and the copy's bytes. On failure it
/// gives the step that failed; nothing has been replaced and no staged copy is left.
pub fn prepare_and_start(
    image: &Path,
    current_app: &Path,
    work_dir: &Path,
    pid: u32,
    mut report: impl FnMut(InstallStep, u64, u64),
) -> Result<(), (InstallStep, InstallError)> {
    if !can_replace_in_place(current_app) {
        return Err((InstallStep::Opening, InstallError::NotWritable));
    }
    report(InstallStep::Opening, 0, 0);
    let mount = work_dir.join("mount");
    let new_app = mount_image(image, &mount).map_err(|error| (InstallStep::Opening, error))?;

    report(InstallStep::Checking, 0, 0);
    if let Err(error) = verify_signature(&new_app) {
        detach(&mount);
        return Err((InstallStep::Checking, error));
    }

    let total = tree_size(&new_app);
    report(InstallStep::Copying, 0, total);
    let staged = staged_path(current_app);
    let parent = current_app.parent().unwrap_or(Path::new("/"));
    if !has_room(free_bytes(parent), total) {
        detach(&mount);
        return Err((InstallStep::Copying, InstallError::Space));
    }
    let copied = copy_with_progress(&new_app, &staged, total, |copied, total| {
        report(InstallStep::Copying, copied, total)
    });
    detach(&mount);
    copied.map_err(|error| (InstallStep::Copying, error))?;

    report(InstallStep::Reopening, total, total);
    let start = || -> Result<(), InstallError> {
        let script = helper_script(
            pid,
            &current_app.to_string_lossy(),
            &image.to_string_lossy(),
        )?;
        let script_path = work_dir.join("install-officekit.sh");
        std::fs::write(&script_path, script).map_err(|_| InstallError::Helper)?;
        Command::new("/bin/sh")
            .arg(&script_path)
            .spawn()
            .map(|_| ())
            .map_err(|_| InstallError::Helper)
    };
    start().map_err(|error| {
        let _ = std::fs::remove_dir_all(&staged);
        (InstallStep::Reopening, error)
    })
}

/// The `.app` folder that holds this executable, for example `/Applications/OfficeKit.app`.
pub fn bundle_from_exe(exe: &Path) -> Option<PathBuf> {
    exe.ancestors()
        .find(|ancestor| ancestor.extension().is_some_and(|ext| ext == "app"))
        .map(Path::to_path_buf)
}

/// What the reopened app says about the last install, from the note written just before it quit: the version
/// that started the install, the one it installed, and whether this build is that one.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize, PartialEq, Eq)]
pub struct InstallNote {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, serde::Serialize, PartialEq, Eq)]
pub struct InstallOutcome {
    pub from: String,
    pub to: String,
    pub installed: bool,
}

pub const NOTE_FILE: &str = "update-install.json";
/// A note older than this is from an install that never came back; it is dropped without a banner.
const NOTE_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);

pub fn write_note(dir: &Path, note: &InstallNote) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    std::fs::write(dir.join(NOTE_FILE), serde_json::to_vec(note)?)
}

pub fn remove_note(dir: &Path) {
    let _ = std::fs::remove_file(dir.join(NOTE_FILE));
}

/// Reads the note once and removes it, so the banner shows once. `running` is this build's version.
pub fn take_outcome(dir: &Path, running: &str) -> Option<InstallOutcome> {
    let path = dir.join(NOTE_FILE);
    let fresh = std::fs::metadata(&path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|modified| modified.elapsed().ok())
        .is_some_and(|age| age <= NOTE_MAX_AGE);
    let bytes = std::fs::read(&path).ok();
    let _ = std::fs::remove_file(&path);
    let note: InstallNote = serde_json::from_slice(&bytes?).ok()?;
    if !fresh || note.from.len() > 32 || note.to.len() > 32 {
        return None;
    }
    Some(InstallOutcome {
        installed: note.to == running,
        from: note.from,
        to: note.to,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "officekit-install-test-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn finds_the_app_folder_above_the_executable() {
        assert_eq!(
            bundle_from_exe(Path::new(
                "/Applications/OfficeKit.app/Contents/MacOS/officekit"
            )),
            Some(PathBuf::from("/Applications/OfficeKit.app"))
        );
        assert_eq!(bundle_from_exe(Path::new("/usr/local/bin/officekit")), None);
    }

    #[test]
    fn quotes_a_plain_path() {
        assert_eq!(
            sh_quote("/Applications/OfficeKit.app").unwrap(),
            "'/Applications/OfficeKit.app'"
        );
    }

    #[test]
    fn quotes_embedded_single_quotes_so_the_path_cannot_break_out() {
        let quoted = sh_quote("/tmp/Office's Kit.app").unwrap();
        assert_eq!(quoted, "'/tmp/Office'\\''s Kit.app'");
    }

    #[test]
    fn refuses_paths_with_line_breaks_or_nul() {
        assert_eq!(sh_quote("/a\nrm -rf /"), Err(InstallError::UnsafePath));
        assert_eq!(sh_quote("/a\rb"), Err(InstallError::UnsafePath));
        assert_eq!(sh_quote("/a\0b"), Err(InstallError::UnsafePath));
    }

    #[test]
    fn the_helper_waits_for_the_app_to_quit_before_touching_it() {
        let script = helper_script(4242, "/Applications/OfficeKit.app", "/tmp/u.dmg").unwrap();
        assert!(script.contains("pid=4242"));
        assert!(script.contains("while kill -0 \"$pid\""));
        let wait = script.find("while kill").unwrap();
        let swap = script.find("mv ").unwrap();
        assert!(wait < swap, "the wait happens before any move");
    }

    #[test]
    fn the_helper_only_swaps_the_staged_copy_and_restores_on_failure() {
        let script = helper_script(1, "/Applications/OfficeKit.app", "/tmp/u.dmg").unwrap();
        assert!(
            !script.contains("ditto"),
            "the copy happens in the app, before it quits"
        );
        assert!(
            !script.contains("hdiutil"),
            "the image is detached before the app quits"
        );
        let move_old = script
            .find("if mv '/Applications/OfficeKit.app' '/Applications/OfficeKit.app.old'")
            .unwrap();
        let move_new = script
            .find("if mv '/Applications/OfficeKit.app.new' '/Applications/OfficeKit.app'")
            .unwrap();
        assert!(move_old < move_new);
        assert!(
            script
                .contains("    mv '/Applications/OfficeKit.app.old' '/Applications/OfficeKit.app'"),
            "restores the old app on failure"
        );
        let delete_image = script.find("rm -f '/tmp/u.dmg'").unwrap();
        let restore = script.find("  else\n    mv").unwrap();
        assert!(
            delete_image < restore,
            "the installer is deleted only after a swap"
        );
        assert!(script.contains("open '/Applications/OfficeKit.app'"));
        assert!(script.contains("rm -f \"$0\""), "removes itself");
    }

    #[test]
    fn the_helper_swaps_for_real_and_a_failed_swap_keeps_the_old_app() {
        // Runs the generated script against folders, with `open` and the wait stubbed out.
        let dir = temp_dir("swap");
        let current = dir.join("OfficeKit.app");
        std::fs::create_dir_all(&current).unwrap();
        std::fs::write(current.join("version"), "old").unwrap();
        let staged = staged_path(&current);
        std::fs::create_dir_all(&staged).unwrap();
        std::fs::write(staged.join("version"), "new").unwrap();
        let image = dir.join("u.dmg");
        std::fs::write(&image, "dmg").unwrap();
        let run = |script: String| {
            let script = script
                .replace("open '", "echo opened '")
                .replace("pid=1\n", "pid=999999999\n");
            let path = dir.join("helper.sh");
            std::fs::write(&path, script).unwrap();
            let output = Command::new("/bin/sh").arg(&path).output().unwrap();
            String::from_utf8_lossy(&output.stdout).into_owned()
        };
        let script =
            helper_script(1, &current.to_string_lossy(), &image.to_string_lossy()).unwrap();
        let opened = run(script.clone());
        assert!(opened.contains("opened"));
        assert_eq!(
            std::fs::read_to_string(current.join("version")).unwrap(),
            "new"
        );
        assert!(!staged.exists() && !dir.join("OfficeKit.app.old").exists());
        assert!(!image.exists(), "the installer is removed after a swap");

        // No staged copy: the swap fails and the old app is put back and reopened.
        std::fs::write(&image, "dmg").unwrap();
        let opened = run(script);
        assert!(opened.contains("opened"));
        assert_eq!(
            std::fs::read_to_string(current.join("version")).unwrap(),
            "new"
        );
        assert!(
            image.exists(),
            "the installer stays when nothing was swapped"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_path_with_quotes_cannot_inject_a_command_into_the_helper() {
        let evil = "/tmp/x'; rm -rf ~; echo '";
        let script = helper_script(1, evil, "/tmp/u.dmg").unwrap();
        // The text appears only in its quoted form: every quote in the path is closed and reopened, so the shell
        // reads the whole path as one word.
        assert!(script.contains("'/tmp/x'\\''; rm -rf ~; echo '\\'''"));
        assert!(
            !script.contains("rm -rf ~;'"),
            "no unquoted copy of the command"
        );
    }

    #[test]
    fn the_generated_script_is_valid_shell() {
        let script = helper_script(7, "/Applications/Office's Kit.app", "/tmp/u.dmg").unwrap();
        let path =
            std::env::temp_dir().join(format!("officekit-helper-test-{}.sh", std::process::id()));
        std::fs::write(&path, &script).unwrap();
        let status = Command::new("/bin/sh")
            .arg("-n")
            .arg(&path)
            .status()
            .unwrap();
        let _ = std::fs::remove_file(&path);
        assert!(status.success(), "sh -n accepts the helper");
    }

    #[test]
    fn a_folder_that_refuses_writes_is_not_replaced_in_place() {
        let missing = Path::new("/definitely/not/here/OfficeKit.app");
        assert!(!can_replace_in_place(missing));
        assert!(!can_replace_in_place(Path::new("/")));
        let reported = std::cell::Cell::new(false);
        assert_eq!(
            prepare_and_start(
                Path::new("/tmp/u.dmg"),
                missing,
                Path::new("/tmp"),
                1,
                |_, _, _| { reported.set(true) }
            ),
            Err((InstallStep::Opening, InstallError::NotWritable))
        );
        assert!(
            !reported.get(),
            "no step starts when the folder cannot be written"
        );
    }

    #[test]
    fn every_error_has_a_sentence_for_the_person() {
        for error in [
            InstallError::NotWritable,
            InstallError::UnsafePath,
            InstallError::Unverified,
            InstallError::Mount,
            InstallError::Space,
            InstallError::Copy,
            InstallError::Helper,
        ] {
            assert!(error.message().ends_with('.'));
            assert!(
                error.message().contains("Nothing was installed")
                    || error == InstallError::NotWritable
            );
            assert!(!error.note().is_empty());
        }
    }

    #[test]
    fn sizes_count_files_without_following_links() {
        let dir = temp_dir("size");
        std::fs::create_dir_all(dir.join("a/b")).unwrap();
        std::fs::write(dir.join("a/one"), vec![0u8; 100]).unwrap();
        std::fs::write(dir.join("a/b/two"), vec![0u8; 50]).unwrap();
        std::os::unix::fs::symlink("/usr", dir.join("a/link")).unwrap();
        assert_eq!(tree_size(&dir), 150);
        assert_eq!(tree_size(&dir.join("a/one")), 100);
        assert_eq!(tree_size(&dir.join("missing")), 0);
        assert!(free_bytes(&dir).is_some_and(|free| free > 0));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_copy_needs_its_size_plus_a_margin_free() {
        assert!(has_room(Some(600 * 1024 * 1024), 500 * 1024 * 1024));
        assert!(!has_room(Some(520 * 1024 * 1024), 500 * 1024 * 1024));
        assert!(
            has_room(None, 500),
            "an unknown free size does not block; the copy itself reports a failure"
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_copy_reports_progress_and_leaves_nothing_behind_when_it_fails() {
        let dir = temp_dir("copy");
        let source = dir.join("Source.app");
        std::fs::create_dir_all(source.join("Contents")).unwrap();
        std::fs::write(source.join("Contents/big"), vec![1u8; 4096]).unwrap();
        let target = dir.join("Target.app.new");
        std::fs::create_dir_all(target.join("stale")).unwrap();
        let mut seen = Vec::new();
        copy_with_progress(&source, &target, 4096, |copied, total| {
            seen.push((copied, total))
        })
        .unwrap();
        assert_eq!(seen.last(), Some(&(4096, 4096)));
        assert!(seen.iter().all(|(copied, total)| copied <= total));
        assert!(
            !target.join("stale").exists(),
            "an old staged copy is replaced"
        );
        assert_eq!(tree_size(&target), 4096);

        let failed = copy_with_progress(&dir.join("missing.app"), &target, 10, |_, _| {});
        assert_eq!(failed, Err(InstallError::Copy));
        assert!(!target.exists(), "no partial copy is left");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_install_note_is_read_once_and_says_whether_this_build_is_the_new_one() {
        let dir = temp_dir("note");
        let note = InstallNote {
            from: "1.0.182".into(),
            to: "1.0.187".into(),
        };
        write_note(&dir, &note).unwrap();
        assert_eq!(
            take_outcome(&dir, "1.0.187"),
            Some(InstallOutcome {
                from: "1.0.182".into(),
                to: "1.0.187".into(),
                installed: true
            })
        );
        assert_eq!(take_outcome(&dir, "1.0.187"), None, "shown once");
        write_note(&dir, &note).unwrap();
        assert_eq!(
            take_outcome(&dir, "1.0.182").map(|outcome| outcome.installed),
            Some(false)
        );
        std::fs::write(dir.join(NOTE_FILE), "not json").unwrap();
        assert_eq!(take_outcome(&dir, "1.0.187"), None);
        assert!(!dir.join(NOTE_FILE).exists(), "a broken note is removed");
        write_note(&dir, &note).unwrap();
        remove_note(&dir);
        assert_eq!(take_outcome(&dir, "1.0.187"), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
