//! Install and restart (approved 2026-12-05, item 5). The verified installer is a DMG. OfficeKit mounts it, checks the
//! app inside is signed, and starts a small helper that waits for OfficeKit to quit, replaces the app in place,
//! detaches the image and opens the new version. When the app cannot be replaced in place, the caller falls back to
//! opening the installer and quitting, as before.
use std::path::{Path, PathBuf};
use std::process::Command;

pub const APP_NAME: &str = "OfficeKit.app";

#[derive(Debug, PartialEq, Eq)]
pub enum InstallError {
    /// The app's folder is not writable, so it cannot replace itself. The caller falls back to the DMG.
    NotWritable,
    /// A path cannot be used safely in the helper script (it contains a line break or a NUL byte).
    UnsafePath,
    /// The mounted image has no app, or the app is not signed the way a release is.
    Unverified,
    Mount,
    Helper,
}

impl InstallError {
    pub fn message(&self) -> &'static str {
        match self {
            InstallError::NotWritable => "OfficeKit cannot replace itself here. Open the installer and drag OfficeKit to Applications.",
            InstallError::UnsafePath | InstallError::Unverified => "The downloaded update could not be verified. Nothing was installed.",
            InstallError::Mount => "The downloaded update could not be opened. Nothing was installed.",
            InstallError::Helper => "The update could not start. Nothing was installed.",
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

/// The helper script. It waits for `pid` to exit, copies the new app beside the old one, swaps them, and
/// restores the old app if the swap fails. It then detaches the image and opens the new app.
pub fn helper_script(
    pid: u32,
    mount: &str,
    current_app: &str,
    new_app: &str,
    image: &str,
) -> Result<String, InstallError> {
    let mount = sh_quote(mount)?;
    let current = sh_quote(current_app)?;
    let new_copy = sh_quote(&format!("{current_app}.new"))?;
    let old_copy = sh_quote(&format!("{current_app}.old"))?;
    let source = sh_quote(new_app)?;
    let image = sh_quote(image)?;
    Ok(format!(
        r#"#!/bin/sh
# OfficeKit install helper (generated). Runs once, then removes itself.
pid={pid}
while kill -0 "$pid" 2>/dev/null; do sleep 0.5; done
set -u
ditto {source} {new_copy} || {{ rm -rf {new_copy}; hdiutil detach {mount} -quiet; exit 1; }}
mv {current} {old_copy} || {{ rm -rf {new_copy}; hdiutil detach {mount} -quiet; exit 1; }}
if mv {new_copy} {current}; then
  rm -rf {old_copy}
else
  mv {old_copy} {current}
  rm -rf {new_copy}
fi
hdiutil detach {mount} -quiet || true
rm -f {image}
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
        Err(InstallError::Unverified)
    }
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

/// Everything before the app quits: verify, write the helper, and start it detached. The caller then quits.
pub fn prepare_and_start(
    image: &Path,
    current_app: &Path,
    work_dir: &Path,
    pid: u32,
) -> Result<(), InstallError> {
    if !can_replace_in_place(current_app) {
        return Err(InstallError::NotWritable);
    }
    let mount = work_dir.join("mount");
    let new_app = mount_image(image, &mount)?;
    if let Err(error) = verify_signature(&new_app) {
        let _ = Command::new("/usr/bin/hdiutil")
            .args(["detach", "-quiet"])
            .arg(&mount)
            .status();
        return Err(error);
    }
    let script = helper_script(
        pid,
        &mount.to_string_lossy(),
        &current_app.to_string_lossy(),
        &new_app.to_string_lossy(),
        &image.to_string_lossy(),
    )?;
    let script_path = work_dir.join("install-officekit.sh");
    std::fs::write(&script_path, script).map_err(|_| InstallError::Helper)?;
    Command::new("/bin/sh")
        .arg(&script_path)
        .spawn()
        .map(|_| ())
        .map_err(|_| InstallError::Helper)
}

/// The `.app` folder that holds this executable, for example `/Applications/OfficeKit.app`.
pub fn bundle_from_exe(exe: &Path) -> Option<PathBuf> {
    exe.ancestors()
        .find(|ancestor| ancestor.extension().is_some_and(|ext| ext == "app"))
        .map(Path::to_path_buf)
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let script = helper_script(
            4242,
            "/tmp/m",
            "/Applications/OfficeKit.app",
            "/tmp/m/OfficeKit.app",
            "/tmp/u.dmg",
        )
        .unwrap();
        assert!(script.contains("pid=4242"));
        assert!(script.contains("while kill -0 \"$pid\""));
        let wait = script.find("while kill").unwrap();
        let swap = script.find("ditto").unwrap();
        assert!(wait < swap, "the wait happens before any copy");
    }

    #[test]
    fn the_helper_copies_then_swaps_then_restores_on_failure() {
        let script = helper_script(
            1,
            "/tmp/m",
            "/Applications/OfficeKit.app",
            "/tmp/m/OfficeKit.app",
            "/tmp/u.dmg",
        )
        .unwrap();
        let copy = script
            .find("ditto '/tmp/m/OfficeKit.app' '/Applications/OfficeKit.app.new'")
            .unwrap();
        let move_old = script
            .find("mv '/Applications/OfficeKit.app' '/Applications/OfficeKit.app.old'")
            .unwrap();
        let move_new = script
            .find("if mv '/Applications/OfficeKit.app.new' '/Applications/OfficeKit.app'")
            .unwrap();
        assert!(copy < move_old && move_old < move_new);
        assert!(
            script.contains("mv '/Applications/OfficeKit.app.old' '/Applications/OfficeKit.app'"),
            "restores the old app on failure"
        );
        assert!(script.contains("open '/Applications/OfficeKit.app'"));
        assert!(script.contains("rm -f \"$0\""), "removes itself");
    }

    #[test]
    fn a_path_with_quotes_cannot_inject_a_command_into_the_helper() {
        let evil = "/tmp/x'; rm -rf ~; echo '";
        let script =
            helper_script(1, "/tmp/m", evil, "/tmp/m/OfficeKit.app", "/tmp/u.dmg").unwrap();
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
        let script = helper_script(
            7,
            "/tmp/m",
            "/Applications/Office's Kit.app",
            "/tmp/m/OfficeKit.app",
            "/tmp/u.dmg",
        )
        .unwrap();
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
    }

    #[test]
    fn every_error_has_a_sentence_for_the_person() {
        for error in [
            InstallError::NotWritable,
            InstallError::UnsafePath,
            InstallError::Unverified,
            InstallError::Mount,
            InstallError::Helper,
        ] {
            assert!(error.message().ends_with('.'));
        }
    }
}
