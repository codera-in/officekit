//! Original backups and safe replacement for the capture bar.
//!
//! Order of work (P-002): copy the original to a private backup, write the result to a sibling
//! temporary file, verify it, then rename it over the original. Any failure before the rename
//! leaves the user's file untouched and removes the temporary file. The "done" marker is set
//! only after the rename succeeds (P-003, see `set_marker`).

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use uuid::Uuid;

use super::filters::MARKER_XATTR;

const SECONDS_PER_DAY: u64 = 86_400;

#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum CaptureError {
    TooLarge,
    CompressFailed,
    Changed,
    OriginalMissing,
    /// Restore would overwrite a different file now saved under the original's name.
    NameTaken,
    Io,
    /// Mask PII failed (or would pass the operation limit); the file is unchanged (MP-8).
    MaskFailed,
}

impl CaptureError {
    /// Fixed user-facing text. Never a path or OS error text.
    pub fn message(&self) -> &'static str {
        match self {
            Self::TooLarge => "File is over 64 MB",
            Self::CompressFailed => "Couldn't compress — original kept",
            Self::Changed => "File changed while compressing",
            Self::OriginalMissing => "Original no longer available",
            Self::NameTaken => "Another file now has the original's name",
            Self::Io => "Couldn't save the file — original kept",
            Self::MaskFailed => "Couldn't mask — original kept",
        }
    }
}

/// The file operations replacement needs. Tests inject a failing implementation.
pub trait Fs {
    fn write_new(&self, path: &Path, bytes: &[u8]) -> io::Result<()>;
    /// A replacing rename; production replaces through `swap` (`replace_if`) instead.
    #[cfg_attr(not(test), allow(dead_code))]
    fn rename(&self, from: &Path, to: &Path) -> io::Result<()>;
    /// Moves `from` to `to` only if nothing is at `to`, atomically (`AlreadyExists` otherwise).
    fn rename_new(&self, from: &Path, to: &Path) -> io::Result<()> {
        crate::workspace_native::publish_new(from, to)
    }
    fn remove(&self, path: &Path) -> io::Result<()>;
    /// Exchanges the two names atomically (both must exist).
    fn swap(&self, a: &Path, b: &Path) -> io::Result<()> {
        swap_names(a, b)
    }
    /// Gives `to` the permissions and extended attributes of `from` (best effort).
    fn copy_metadata(&self, _from: &Path, _to: &Path) {}
}

pub struct RealFs;

impl Fs for RealFs {
    fn write_new(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
        use std::io::Write;
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(path)?;
        file.write_all(bytes)
    }

    fn rename(&self, from: &Path, to: &Path) -> io::Result<()> {
        fs::rename(from, to)
    }

    fn remove(&self, path: &Path) -> io::Result<()> {
        fs::remove_file(path)
    }

    fn copy_metadata(&self, from: &Path, to: &Path) {
        copy_metadata(from, to);
    }
}

/// Largest single extended attribute value copied (Finder tags and the screen-capture flag
/// are a few hundred bytes).
const MAX_XATTR_BYTES: usize = 64 * 1024;

/// Copies the permissions and extended attributes of `from` onto `to`, except OfficeKit's own
/// marker (callers set it afterwards). A replaced screenshot keeps its mode, its macOS
/// screen-capture flag and its Finder tags. Best effort: a failure leaves `to` as it is.
pub fn copy_metadata(from: &Path, to: &Path) {
    if let Ok(metadata) = fs::metadata(from) {
        let _ = fs::set_permissions(to, metadata.permissions());
    }
    #[cfg(target_os = "macos")]
    {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;
        let (Ok(c_from), Ok(c_to)) = (
            CString::new(from.as_os_str().as_bytes()),
            CString::new(to.as_os_str().as_bytes()),
        ) else {
            return;
        };
        for name in xattr_names(from) {
            if name == MARKER_XATTR {
                continue;
            }
            let Ok(c_name) = CString::new(name) else {
                continue;
            };
            // SAFETY: valid NUL-terminated strings; a null buffer with size 0 asks for the length.
            let length = unsafe {
                libc::getxattr(
                    c_from.as_ptr(),
                    c_name.as_ptr(),
                    std::ptr::null_mut(),
                    0,
                    0,
                    0,
                )
            };
            if length < 0 || length as usize > MAX_XATTR_BYTES {
                continue;
            }
            let mut value = vec![0u8; length as usize];
            // SAFETY: `value` has exactly `value.len()` writable bytes, as passed in `size`.
            let read = unsafe {
                libc::getxattr(
                    c_from.as_ptr(),
                    c_name.as_ptr(),
                    value.as_mut_ptr().cast(),
                    value.len(),
                    0,
                    0,
                )
            };
            if read < 0 {
                continue;
            }
            value.truncate(read as usize);
            // SAFETY: valid strings, and `value` is a live buffer of `value.len()` bytes.
            unsafe {
                libc::setxattr(
                    c_to.as_ptr(),
                    c_name.as_ptr(),
                    value.as_ptr().cast(),
                    value.len(),
                    0,
                    0,
                );
            }
        }
    }
}

/// Copies `src` to `dir/<card_id>.<ext>` with private permissions and returns the backup path.
pub fn backup(dir: &Path, card_id: Uuid, src: &Path) -> Result<PathBuf, CaptureError> {
    fs::create_dir_all(dir).map_err(|_| CaptureError::Io)?;
    set_mode(dir, 0o700)?;
    let name = match src.extension().and_then(|ext| ext.to_str()) {
        Some(ext) => format!("{card_id}.{ext}"),
        None => card_id.to_string(),
    };
    let destination = dir.join(name);
    fs::copy(src, &destination).map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => CaptureError::OriginalMissing,
        _ => CaptureError::Io,
    })?;
    set_mode(&destination, 0o600)?;
    Ok(destination)
}

/// Called on the private temporary file just before it is moved into place: copy
/// metadata onto it and run any last check there. An error cancels the move. Doing this on
/// the staged file means no step after publication looks the destination up by name.
pub type Prepare<'a> = &'a dyn Fn(&Path) -> Result<(), CaptureError>;

#[cfg(test)]
fn no_prepare(_: &Path) -> Result<(), CaptureError> {
    Ok(())
}

#[cfg(test)]
/// Replaces `target` with `bytes` only when `bytes` is non-empty and passes `verify`.
pub fn replace_verified(
    target: &Path,
    bytes: &[u8],
    verify: impl Fn(&[u8]) -> bool,
    fs: &dyn Fs,
) -> Result<(), CaptureError> {
    let temporary = stage(target, bytes, verify, fs)?;
    if target.exists() {
        fs.copy_metadata(target, &temporary);
    }
    if fs.rename(&temporary, target).is_err() {
        let _ = fs.remove(&temporary);
        return Err(CaptureError::Io);
    }
    Ok(())
}

/// Replaces `target` only while it is the expected file. The staged file and `target` are
/// exchanged atomically, then the file that came out is checked with `expected`: if it is
/// not the file that was meant to be replaced, the exchange is undone and nothing is lost
/// (`Changed`). So the check covers the very file the replacement displaced.
pub fn replace_if(
    target: &Path,
    bytes: &[u8],
    verify: impl Fn(&[u8]) -> bool,
    prepare: Prepare,
    expected: &dyn Fn(&Path) -> bool,
    fs: &dyn Fs,
) -> Result<(), CaptureError> {
    let temporary = stage(target, bytes, verify, fs)?;
    fs.copy_metadata(target, &temporary);
    if let Err(error) = prepare(&temporary) {
        let _ = fs.remove(&temporary);
        return Err(error);
    }
    if let Err(error) = fs.swap(&temporary, target) {
        let _ = fs.remove(&temporary);
        return Err(if error.kind() == io::ErrorKind::NotFound {
            CaptureError::Changed
        } else {
            CaptureError::Io
        });
    }
    // `temporary` now holds what was at `target`.
    if expected(&temporary) {
        let _ = fs.remove(&temporary);
        return Ok(());
    }
    if fs.swap(&temporary, target).is_ok() {
        let _ = fs.remove(&temporary);
    } else {
        keep_visible(&temporary, target, fs);
    }
    Err(CaptureError::Changed)
}

/// Removes `path` only if it is the expected file: it is first moved to a private name, so
/// the check and the removal act on the same file. A different file is put back under its
/// name, or a free visible name beside it if that was taken meanwhile. Returns whether the
/// expected file was removed.
pub fn retire_if(path: &Path, expected: &dyn Fn(&Path) -> bool, fs: &dyn Fs) -> bool {
    let Some(hidden) = hidden_sibling(path, "officekit-retire") else {
        return false;
    };
    if fs.rename_new(path, &hidden).is_err() {
        return false;
    }
    if expected(&hidden) {
        return fs.remove(&hidden).is_ok();
    }
    keep_visible(&hidden, path, fs);
    false
}

/// Moves a file that must not be lost from a private name back to `name`, or to the first
/// free name beside it.
fn keep_visible(hidden: &Path, name: &Path, fs: &dyn Fs) {
    if fs.rename_new(hidden, name).is_ok() {
        return;
    }
    let dir = name.parent().unwrap_or_else(|| Path::new("."));
    let Some(file_name) = name.file_name().and_then(|name| name.to_str()) else {
        return;
    };
    for _ in 0..3 {
        let free = super::filters::unique_path(dir, file_name, |candidate| {
            fs::symlink_metadata(candidate).is_ok()
        });
        if fs.rename_new(hidden, &free).is_ok() {
            return;
        }
    }
}

fn hidden_sibling(path: &Path, tag: &str) -> Option<PathBuf> {
    let name = path.file_name()?.to_str()?;
    Some(path.with_file_name(format!(".{name}.{}.{tag}", Uuid::new_v4().simple())))
}

#[cfg(target_os = "macos")]
fn swap_names(a: &Path, b: &Path) -> io::Result<()> {
    use std::os::unix::ffi::OsStrExt;
    extern "C" {
        fn renamex_np(
            from: *const std::ffi::c_char,
            to: *const std::ffi::c_char,
            flags: u32,
        ) -> i32;
    }
    let a = std::ffi::CString::new(a.as_os_str().as_bytes())?;
    let b = std::ffi::CString::new(b.as_os_str().as_bytes())?;
    // macOS SDK sys/stdio.h: RENAME_SWAP = 0x00000002.
    const RENAME_SWAP: u32 = 0x00000002;
    if unsafe { renamex_np(a.as_ptr(), b.as_ptr(), RENAME_SWAP) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(not(target_os = "macos"))]
fn swap_names(_a: &Path, _b: &Path) -> io::Result<()> {
    Err(io::Error::new(
        io::ErrorKind::Unsupported,
        "atomic swap needs macOS",
    ))
}

#[cfg(test)]
/// Publishes `bytes` at `target` only if no file has that name at the moment of the move.
/// A file another app created there after any earlier check is kept, and the result is
/// `NameTaken`; nothing is ever overwritten.
pub fn create_verified(
    target: &Path,
    bytes: &[u8],
    verify: impl Fn(&[u8]) -> bool,
    fs: &dyn Fs,
) -> Result<(), CaptureError> {
    create_prepared(target, bytes, verify, &no_prepare, fs)
}

/// `create_verified` with a `prepare` step on the staged file.
pub fn create_prepared(
    target: &Path,
    bytes: &[u8],
    verify: impl Fn(&[u8]) -> bool,
    prepare: Prepare,
    fs: &dyn Fs,
) -> Result<(), CaptureError> {
    let temporary = stage(target, bytes, verify, fs)?;
    if let Err(error) = prepare(&temporary) {
        let _ = fs.remove(&temporary);
        return Err(error);
    }
    match fs.rename_new(&temporary, target) {
        Ok(()) => Ok(()),
        Err(error) => {
            let _ = fs.remove(&temporary);
            Err(if error.kind() == io::ErrorKind::AlreadyExists {
                CaptureError::NameTaken
            } else {
                CaptureError::Io
            })
        }
    }
}

/// Verifies `bytes` and writes them to a private temporary file beside `target`.
fn stage(
    target: &Path,
    bytes: &[u8],
    verify: impl Fn(&[u8]) -> bool,
    fs: &dyn Fs,
) -> Result<PathBuf, CaptureError> {
    if bytes.is_empty() || !verify(bytes) {
        return Err(CaptureError::CompressFailed);
    }
    let dir = target.parent().unwrap_or_else(|| Path::new("."));
    let name = target
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(CaptureError::Io)?;
    // Unique per call: a failed write only ever removes its own temporary file (CR-1).
    let temporary = dir.join(format!(".{name}.{}.officekit-tmp", Uuid::new_v4().simple()));
    if fs.write_new(&temporary, bytes).is_err() {
        let _ = fs.remove(&temporary);
        return Err(CaptureError::Io);
    }
    Ok(temporary)
}

/// Reads a card's backup (`OriginalMissing` when it is gone).
pub fn read_backup(backup: &Path) -> Result<Vec<u8>, CaptureError> {
    fs::read(backup).map_err(|error| match error.kind() {
        io::ErrorKind::NotFound => CaptureError::OriginalMissing,
        _ => CaptureError::Io,
    })
}

#[cfg(test)]
/// Copies the backup back over `target`, byte for byte.
pub fn restore(backup: &Path, target: &Path, fs: &dyn Fs) -> Result<(), CaptureError> {
    let bytes = read_backup(backup)?;
    replace_verified(target, &bytes, |_| true, fs)
}

#[cfg(test)]
/// Copies the backup to `target`, which must not exist (a restore after a convert, when
/// the original's name is free). `NameTaken` if a file appeared there meanwhile.
pub fn restore_new(backup: &Path, target: &Path, fs: &dyn Fs) -> Result<(), CaptureError> {
    let bytes = read_backup(backup)?;
    create_verified(target, &bytes, |_| true, fs)
}

/// Deletes regular files in `dir` whose modification time is older than `days`. Returns the count.
pub fn prune(dir: &Path, now: SystemTime, days: u32) -> usize {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    let max_age = Duration::from_secs(u64::from(days) * SECONDS_PER_DAY);
    let mut removed = 0;
    for entry in entries.flatten() {
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        let age = now.duration_since(modified).unwrap_or_default();
        if age > max_age && fs::remove_file(entry.path()).is_ok() {
            removed += 1;
        }
    }
    removed
}

#[cfg(unix)]
fn set_mode(path: &Path, mode: u32) -> Result<(), CaptureError> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).map_err(|_| CaptureError::Io)
}

#[cfg(not(unix))]
fn set_mode(_path: &Path, _mode: u32) -> Result<(), CaptureError> {
    Ok(())
}

/// Sets the "OfficeKit wrote this" extended attribute. Returns whether it was set.
#[cfg(target_os = "macos")]
pub fn set_marker(path: &Path) -> bool {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let (Ok(c_path), Ok(c_name)) = (
        CString::new(path.as_os_str().as_bytes()),
        CString::new(MARKER_XATTR),
    ) else {
        return false;
    };
    let value = b"1";
    // SAFETY: both strings are valid NUL-terminated C strings for the duration of the call, and
    // `value` is a live buffer of exactly `value.len()` bytes.
    let status = unsafe {
        libc::setxattr(
            c_path.as_ptr(),
            c_name.as_ptr(),
            value.as_ptr().cast(),
            value.len(),
            0,
            0,
        )
    };
    status == 0
}

#[cfg(not(target_os = "macos"))]
pub fn set_marker(_path: &Path) -> bool {
    false
}

/// Extended attribute names on `path`; empty when unavailable.
#[cfg(target_os = "macos")]
pub fn xattr_names(path: &Path) -> Vec<String> {
    use std::ffi::{CString, OsStr};
    use std::os::unix::ffi::OsStrExt;
    let Ok(c_path) = CString::new(path.as_os_str().as_bytes()) else {
        return Vec::new();
    };
    // SAFETY: `c_path` is a valid NUL-terminated string. A null buffer with size 0 asks only for
    // the required length.
    let length = unsafe { libc::listxattr(c_path.as_ptr(), std::ptr::null_mut(), 0, 0) };
    if length <= 0 {
        return Vec::new();
    }
    let mut buffer = vec![0u8; length as usize];
    // SAFETY: `buffer` has exactly `buffer.len()` writable bytes, as passed in `size`.
    let written =
        unsafe { libc::listxattr(c_path.as_ptr(), buffer.as_mut_ptr().cast(), buffer.len(), 0) };
    if written <= 0 {
        return Vec::new();
    }
    buffer.truncate(written as usize);
    buffer
        .split(|byte| *byte == 0)
        .filter(|name| !name.is_empty())
        .map(|name| OsStr::from_bytes(name).to_string_lossy().into_owned())
        .collect()
}

#[cfg(not(target_os = "macos"))]
pub fn xattr_names(_path: &Path) -> Vec<String> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn scratch() -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("officekit-capture-originals-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn entry_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    /// Fails the rename, as a disk error after the temp write would.
    struct FailRename;

    impl Fs for FailRename {
        fn write_new(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
            RealFs.write_new(path, bytes)
        }
        fn rename(&self, _from: &Path, _to: &Path) -> io::Result<()> {
            Err(io::Error::other("disk full"))
        }
        fn remove(&self, path: &Path) -> io::Result<()> {
            RealFs.remove(path)
        }
    }

    /// Fails the temporary write itself, after creating a partial file.
    struct FailWrite;

    impl Fs for FailWrite {
        fn write_new(&self, path: &Path, _bytes: &[u8]) -> io::Result<()> {
            fs::write(path, b"partial")?;
            Err(io::Error::other("disk full"))
        }
        fn rename(&self, _from: &Path, _to: &Path) -> io::Result<()> {
            unreachable!("rename must not run after a failed write")
        }
        fn remove(&self, path: &Path) -> io::Result<()> {
            RealFs.remove(path)
        }
    }

    /// Refuses to remove anything, to prove cleanup failure is ignored.
    struct FailRemove;

    impl Fs for FailRemove {
        fn write_new(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
            RealFs.write_new(path, bytes)
        }
        fn rename(&self, _from: &Path, _to: &Path) -> io::Result<()> {
            Err(io::Error::other("disk full"))
        }
        fn remove(&self, _path: &Path) -> io::Result<()> {
            Err(io::Error::other("busy"))
        }
    }

    #[test]
    fn backup_then_replace_keeps_the_original_copy() {
        let dir = scratch();
        let backups = dir.join("backups");
        let src = dir.join("shot.png");
        fs::write(&src, b"original bytes").unwrap();
        let id = Uuid::new_v4();

        let copy = backup(&backups, id, &src).unwrap();
        assert_eq!(copy, backups.join(format!("{id}.png")));
        assert_eq!(fs::read(&copy).unwrap(), b"original bytes");

        replace_verified(&src, b"small", |_| true, &RealFs).unwrap();
        assert_eq!(fs::read(&src).unwrap(), b"small");
        assert_eq!(fs::read(&copy).unwrap(), b"original bytes");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_rename_leaves_the_target_identical_and_no_temp_file() {
        let dir = scratch();
        let target = dir.join("shot.png");
        fs::write(&target, b"original bytes").unwrap();

        let result = replace_verified(&target, b"smaller", |_| true, &FailRename);

        assert_eq!(result, Err(CaptureError::Io));
        assert_eq!(fs::read(&target).unwrap(), b"original bytes");
        assert_eq!(entry_names(&dir), vec!["shot.png".to_string()]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_temp_write_leaves_the_target_and_removes_the_partial_file() {
        let dir = scratch();
        let target = dir.join("shot.png");
        fs::write(&target, b"original bytes").unwrap();

        let result = replace_verified(&target, b"smaller", |_| true, &FailWrite);

        assert_eq!(result, Err(CaptureError::Io));
        assert_eq!(fs::read(&target).unwrap(), b"original bytes");
        assert_eq!(entry_names(&dir), vec!["shot.png".to_string()]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_write_does_not_remove_another_jobs_temporary_file() {
        let dir = scratch();
        let target = dir.join("shot.png");
        fs::write(&target, b"original bytes").unwrap();
        // A temporary file another job is still writing for the same target.
        let other = dir.join(".shot.png.0000.officekit-tmp");
        fs::write(&other, b"in flight").unwrap();

        let result = replace_verified(&target, b"smaller", |_| true, &FailWrite);

        assert_eq!(result, Err(CaptureError::Io));
        assert_eq!(fs::read(&other).unwrap(), b"in flight");
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_replaced_file_keeps_its_permissions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch();
        let target = dir.join("shot.png");
        fs::write(&target, b"original bytes").unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(0o644)).unwrap();

        replace_verified(&target, b"small", |_| true, &RealFs).unwrap();

        let mode = fs::metadata(&target).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o644, "not narrowed to the temporary file's 0600");
        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_replaced_file_keeps_its_extended_attributes_but_not_our_marker() {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;
        let dir = scratch();
        let target = dir.join("shot.png");
        fs::write(&target, b"original bytes").unwrap();
        let c_path = CString::new(target.as_os_str().as_bytes()).unwrap();
        let name = CString::new("com.apple.metadata:kMDItemIsScreenCapture").unwrap();
        let value = b"1";
        // SAFETY: valid strings and a live buffer of `value.len()` bytes.
        let status = unsafe {
            libc::setxattr(
                c_path.as_ptr(),
                name.as_ptr(),
                value.as_ptr().cast(),
                value.len(),
                0,
                0,
            )
        };
        assert_eq!(status, 0);
        assert!(set_marker(&target));
        let other = dir.join("other.png");
        fs::write(&other, b"x").unwrap();

        copy_metadata(&target, &other);

        let names = xattr_names(&other);
        assert!(names
            .iter()
            .any(|name| name == "com.apple.metadata:kMDItemIsScreenCapture"));
        assert!(!names.iter().any(|name| name == MARKER_XATTR));

        replace_verified(&target, b"small", |_| true, &RealFs).unwrap();
        assert!(xattr_names(&target)
            .iter()
            .any(|name| name == "com.apple.metadata:kMDItemIsScreenCapture"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_failed_cleanup_is_ignored_and_the_error_is_still_io() {
        let dir = scratch();
        let target = dir.join("shot.png");
        fs::write(&target, b"original bytes").unwrap();

        let result = replace_verified(&target, b"smaller", |_| true, &FailRemove);

        assert_eq!(result, Err(CaptureError::Io));
        assert_eq!(fs::read(&target).unwrap(), b"original bytes");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn output_that_fails_verification_is_never_written() {
        let dir = scratch();
        let target = dir.join("shot.png");
        fs::write(&target, b"original bytes").unwrap();
        let writes = Cell::new(0);

        struct Counting<'a>(&'a Cell<u32>);
        impl Fs for Counting<'_> {
            fn write_new(&self, _path: &Path, _bytes: &[u8]) -> io::Result<()> {
                self.0.set(self.0.get() + 1);
                Ok(())
            }
            fn rename(&self, _from: &Path, _to: &Path) -> io::Result<()> {
                Ok(())
            }
            fn remove(&self, _path: &Path) -> io::Result<()> {
                Ok(())
            }
        }

        let result = replace_verified(&target, b"smaller", |_| false, &Counting(&writes));

        assert_eq!(result, Err(CaptureError::CompressFailed));
        assert_eq!(
            writes.get(),
            0,
            "nothing is written when verification fails"
        );
        assert_eq!(fs::read(&target).unwrap(), b"original bytes");
        assert_eq!(entry_names(&dir), vec!["shot.png".to_string()]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn empty_output_is_refused_without_writing() {
        let dir = scratch();
        let target = dir.join("shot.png");
        fs::write(&target, b"original bytes").unwrap();

        let result = replace_verified(&target, b"", |_| true, &RealFs);

        assert_eq!(result, Err(CaptureError::CompressFailed));
        assert_eq!(fs::read(&target).unwrap(), b"original bytes");
        assert_eq!(entry_names(&dir), vec!["shot.png".to_string()]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn creating_never_replaces_a_file_that_appeared_at_the_name() {
        let dir = scratch();
        let target = dir.join("Shot.png");
        fs::write(&target, b"someone else's").unwrap();
        assert_eq!(
            create_verified(&target, b"ours", |_| true, &RealFs),
            Err(CaptureError::NameTaken)
        );
        assert_eq!(fs::read(&target).unwrap(), b"someone else's");
        assert_eq!(
            entry_names(&dir),
            vec!["Shot.png".to_string()],
            "no temporary left"
        );
        create_verified(&dir.join("Free.png"), b"ours", |_| true, &RealFs).unwrap();
        assert_eq!(fs::read(dir.join("Free.png")).unwrap(), b"ours");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn creating_refuses_an_unverified_result_before_touching_the_disk() {
        let dir = scratch();
        assert_eq!(
            create_verified(&dir.join("Shot.png"), b"bad", |_| false, &RealFs),
            Err(CaptureError::CompressFailed)
        );
        assert!(entry_names(&dir).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_failed_create_move_removes_its_temporary_and_reports_io() {
        struct FailRenameNew;
        impl Fs for FailRenameNew {
            fn write_new(&self, path: &Path, bytes: &[u8]) -> io::Result<()> {
                RealFs.write_new(path, bytes)
            }
            fn rename(&self, _from: &Path, _to: &Path) -> io::Result<()> {
                unreachable!("create never replaces")
            }
            fn rename_new(&self, _from: &Path, _to: &Path) -> io::Result<()> {
                Err(io::Error::other("disk full"))
            }
            fn remove(&self, path: &Path) -> io::Result<()> {
                RealFs.remove(path)
            }
        }
        let dir = scratch();
        assert_eq!(
            create_verified(&dir.join("Shot.png"), b"ours", |_| true, &FailRenameNew),
            Err(CaptureError::Io)
        );
        assert!(entry_names(&dir).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    fn ok_prepare(_: &Path) -> Result<(), CaptureError> {
        Ok(())
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_conditional_replace_writes_only_over_the_expected_file() {
        let dir = scratch();
        let target = dir.join("Shot.png");
        fs::write(&target, b"mine").unwrap();
        let mine = |displaced: &Path| fs::read(displaced).unwrap() == b"mine";
        replace_if(&target, b"new", |_| true, &ok_prepare, &mine, &RealFs).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"new");
        assert_eq!(
            entry_names(&dir),
            vec!["Shot.png".to_string()],
            "no temporary left"
        );
        // The file now there is not the expected one: the exchange is undone.
        fs::write(&target, b"theirs").unwrap();
        assert_eq!(
            replace_if(&target, b"newer", |_| true, &ok_prepare, &mine, &RealFs),
            Err(CaptureError::Changed)
        );
        assert_eq!(fs::read(&target).unwrap(), b"theirs");
        assert_eq!(entry_names(&dir), vec!["Shot.png".to_string()]);
        // A vanished target is a change, not an error, and leaves nothing behind.
        fs::remove_file(&target).unwrap();
        assert_eq!(
            replace_if(&target, b"x", |_| true, &ok_prepare, &|_| true, &RealFs),
            Err(CaptureError::Changed)
        );
        assert!(entry_names(&dir).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_failed_prepare_cancels_the_replace() {
        let dir = scratch();
        let target = dir.join("Shot.png");
        fs::write(&target, b"mine").unwrap();
        let refuse = |_: &Path| -> Result<(), CaptureError> { Err(CaptureError::Changed) };
        assert_eq!(
            replace_if(&target, b"new", |_| true, &refuse, &|_| true, &RealFs),
            Err(CaptureError::Changed)
        );
        assert_eq!(fs::read(&target).unwrap(), b"mine");
        assert_eq!(entry_names(&dir), vec!["Shot.png".to_string()]);
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn retiring_removes_only_the_expected_file() {
        let dir = scratch();
        let path = dir.join("Shot.webp");
        fs::write(&path, b"mine").unwrap();
        assert!(!retire_if(&path, &|_| false, &RealFs));
        assert_eq!(
            fs::read(&path).unwrap(),
            b"mine",
            "a different file is put back"
        );
        assert!(retire_if(
            &path,
            &|moved| fs::read(moved).unwrap() == b"mine",
            &RealFs
        ));
        assert!(entry_names(&dir).is_empty());
        assert!(!retire_if(&path, &|_| true, &RealFs), "nothing to retire");
        let _ = fs::remove_dir_all(dir);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_file_that_must_be_kept_stays_visible_when_its_name_was_taken() {
        let dir = scratch();
        let path = dir.join("Shot.webp");
        fs::write(&path, b"theirs").unwrap();
        // While the file is at its private name, another file takes the name.
        let take_name = |_: &Path| {
            fs::write(&path, b"newer").unwrap();
            false
        };
        assert!(!retire_if(&path, &take_name, &RealFs));
        assert_eq!(fs::read(&path).unwrap(), b"newer");
        let names = entry_names(&dir);
        assert_eq!(names.len(), 2, "{names:?}");
        assert!(names.iter().all(|name| !name.starts_with('.')), "{names:?}");
        let kept: Vec<Vec<u8>> = names
            .iter()
            .map(|name| fs::read(dir.join(name)).unwrap())
            .collect();
        assert!(kept.contains(&b"theirs".to_vec()));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn restoring_to_a_name_taken_meanwhile_keeps_that_file() {
        let dir = scratch();
        let (backup, target) = (dir.join("backup.png"), dir.join("Shot.png"));
        fs::write(&backup, b"original").unwrap();
        fs::write(&target, b"new file").unwrap();
        assert_eq!(
            restore_new(&backup, &target, &RealFs),
            Err(CaptureError::NameTaken)
        );
        assert_eq!(fs::read(&target).unwrap(), b"new file");
        fs::remove_file(&target).unwrap();
        restore_new(&backup, &target, &RealFs).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"original");
        assert_eq!(
            restore_new(&dir.join("gone.png"), &dir.join("x.png"), &RealFs),
            Err(CaptureError::OriginalMissing)
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn restore_gives_back_the_original_bytes_exactly() {
        let dir = scratch();
        let backups = dir.join("backups");
        let src = dir.join("shot.png");
        let original: Vec<u8> = (0..=255u8).cycle().take(4_096).collect();
        fs::write(&src, &original).unwrap();
        let copy = backup(&backups, Uuid::new_v4(), &src).unwrap();
        replace_verified(&src, b"tiny", |_| true, &RealFs).unwrap();

        restore(&copy, &src, &RealFs).unwrap();

        assert_eq!(fs::read(&src).unwrap(), original);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn restore_with_a_missing_backup_reports_original_missing() {
        let dir = scratch();
        let target = dir.join("shot.png");
        fs::write(&target, b"current").unwrap();

        let result = restore(&dir.join("gone.png"), &target, &RealFs);

        assert_eq!(result, Err(CaptureError::OriginalMissing));
        assert_eq!(fs::read(&target).unwrap(), b"current");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn backup_of_a_missing_source_reports_original_missing() {
        let dir = scratch();
        let result = backup(&dir.join("backups"), Uuid::new_v4(), &dir.join("nope.png"));
        assert_eq!(result, Err(CaptureError::OriginalMissing));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    #[cfg(unix)]
    fn backups_are_private_to_the_user() {
        use std::os::unix::fs::PermissionsExt;
        let dir = scratch();
        let backups = dir.join("backups");
        let src = dir.join("shot.png");
        fs::write(&src, b"original").unwrap();
        let copy = backup(&backups, Uuid::new_v4(), &src).unwrap();
        let file_mode = fs::metadata(&copy).unwrap().permissions().mode() & 0o777;
        let dir_mode = fs::metadata(&backups).unwrap().permissions().mode() & 0o777;
        assert_eq!(file_mode, 0o600);
        assert_eq!(dir_mode, 0o700);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prune_keeps_fresh_files_and_deletes_old_ones() {
        let dir = scratch();
        let fresh = dir.join("fresh.png");
        let old = dir.join("old.png");
        fs::write(&fresh, b"a").unwrap();
        fs::write(&old, b"b").unwrap();
        let now = SystemTime::now();
        let ten_days_ago = now - Duration::from_secs(10 * SECONDS_PER_DAY);
        fs::File::options()
            .write(true)
            .open(&old)
            .unwrap()
            .set_modified(ten_days_ago)
            .unwrap();

        let removed = prune(&dir, now, 7);

        assert_eq!(removed, 1);
        assert!(fresh.exists());
        assert!(!old.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prune_keeps_a_file_exactly_at_the_limit_and_skips_directories() {
        let dir = scratch();
        let edge = dir.join("edge.png");
        fs::write(&edge, b"a").unwrap();
        let now = SystemTime::now();
        let exactly_seven_days = now - Duration::from_secs(7 * SECONDS_PER_DAY);
        fs::File::options()
            .write(true)
            .open(&edge)
            .unwrap()
            .set_modified(exactly_seven_days)
            .unwrap();
        let sub = dir.join("sub");
        fs::create_dir_all(&sub).unwrap();

        assert_eq!(
            prune(&dir, now, 7),
            0,
            "older than, not equal to, the limit"
        );
        assert!(edge.exists());
        assert!(sub.is_dir());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prune_of_a_missing_folder_removes_nothing() {
        assert_eq!(
            prune(
                &std::env::temp_dir().join(Uuid::new_v4().to_string()),
                SystemTime::now(),
                1
            ),
            0
        );
    }

    #[test]
    fn every_error_has_a_fixed_message() {
        assert_eq!(CaptureError::TooLarge.message(), "File is over 64 MB");
        assert_eq!(
            CaptureError::CompressFailed.message(),
            "Couldn't compress — original kept"
        );
        assert_eq!(
            CaptureError::Changed.message(),
            "File changed while compressing"
        );
        assert_eq!(
            CaptureError::OriginalMissing.message(),
            "Original no longer available"
        );
        assert_eq!(
            CaptureError::Io.message(),
            "Couldn't save the file — original kept"
        );
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn the_marker_attribute_can_be_set_and_read_back() {
        let dir = scratch();
        let file = dir.join("shot.png");
        fs::write(&file, b"x").unwrap();
        assert!(set_marker(&file));
        assert!(xattr_names(&file).iter().any(|name| name == MARKER_XATTR));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    #[cfg(not(target_os = "macos"))]
    fn marker_helpers_are_inert_off_macos() {
        assert!(!set_marker(Path::new("/tmp/none")));
        assert!(xattr_names(Path::new("/tmp/none")).is_empty());
    }
}
