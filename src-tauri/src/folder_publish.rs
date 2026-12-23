//! Adds a file to a folder without ever replacing one, and without following a link on the way to the folder.

use std::fs::File;
use std::io;
use std::path::{Component, Path};

/// A folder held open, so what is written lands in it even if its path is swapped meanwhile.
#[cfg(unix)]
pub struct Folder(std::os::fd::OwnedFd);

#[cfg(unix)]
impl Folder {
    /// `path` must be absolute, with no links in it.
    pub fn open(path: &Path) -> io::Result<Self> {
        use rustix::fs::{open, openat, Mode, OFlags};
        let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        let mut parts = path.components();
        if parts.next() != Some(Component::RootDir) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut folder = open("/", flags, Mode::empty())?;
        for part in parts {
            let Component::Normal(name) = part else {
                return Err(io::ErrorKind::InvalidInput.into());
            };
            folder = openat(&folder, name, flags, Mode::empty())?;
        }
        Ok(Self(folder))
    }

    /// A new file only this person can read.
    pub fn create(&self, name: &str) -> io::Result<File> {
        use rustix::fs::{openat, Mode, OFlags};
        let flags =
            OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        Ok(openat(&self.0, name, flags, Mode::RUSR | Mode::WUSR)?.into())
    }

    /// Fails with `AlreadyExists` when `to` is taken.
    pub fn rename_new(&self, from: &str, to: &str) -> io::Result<()> {
        use rustix::fs::{renameat_with, RenameFlags};
        Ok(renameat_with(
            &self.0,
            from,
            &self.0,
            to,
            RenameFlags::NOREPLACE,
        )?)
    }

    pub fn remove(&self, name: &str) -> io::Result<()> {
        use rustix::fs::{unlinkat, AtFlags};
        Ok(unlinkat(&self.0, name, AtFlags::empty())?)
    }
}

#[cfg(windows)]
#[link(name = "kernel32")]
extern "system" {
    fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
}

/// The folder and every folder above it, held open without sharing deletion. Windows then refuses to rename or
/// replace any of them, so the checked path keeps leading to the same place.
#[cfg(windows)]
pub struct Folder {
    path: std::path::PathBuf,
    _held: Vec<File>,
}

#[cfg(windows)]
impl Folder {
    /// `path` must be absolute, with no links or junctions in it.
    pub fn open(path: &Path) -> io::Result<Self> {
        use std::os::windows::fs::OpenOptionsExt;
        const SHARE_READ_AND_WRITE: u32 = 0x1 | 0x2;
        /// Needed to open a folder, and to open a link itself instead of its target.
        const BACKUP_SEMANTICS_AND_OPEN_REPARSE_POINT: u32 = 0x0200_0000 | 0x0020_0000;
        if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut folders: Vec<&Path> = path.ancestors().collect();
        folders.reverse();
        let mut held = Vec::with_capacity(folders.len());
        for folder in folders {
            let opened = std::fs::OpenOptions::new()
                .read(true)
                .share_mode(SHARE_READ_AND_WRITE)
                .custom_flags(BACKUP_SEMANTICS_AND_OPEN_REPARSE_POINT)
                .open(folder)?;
            // A link or a junction is not a folder here.
            if !opened.metadata()?.file_type().is_dir() {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            held.push(opened);
        }
        Ok(Self {
            path: path.to_path_buf(),
            _held: held,
        })
    }

    pub fn create(&self, name: &str) -> io::Result<File> {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(self.path.join(name))
    }

    /// Fails with `AlreadyExists` when `to` is taken. The standard rename replaces it, and a hard link does not
    /// work on exFAT or FAT32.
    pub fn rename_new(&self, from: &str, to: &str) -> io::Result<()> {
        use std::os::windows::ffi::OsStrExt;
        let wide = |name: &str| -> Vec<u16> {
            let path = self.path.join(name);
            path.as_os_str().encode_wide().chain([0]).collect()
        };
        let (from, to) = (wide(from), wide(to));
        // SAFETY: both paths end with a zero and outlive the call.
        match unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) } {
            0 => Err(io::Error::last_os_error()),
            _ => Ok(()),
        }
    }

    pub fn remove(&self, name: &str) -> io::Result<()> {
        std::fs::remove_file(self.path.join(name))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn folder() -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("officekit-publish-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        std::fs::canonicalize(path).unwrap()
    }

    #[test]
    fn a_new_file_gets_its_name_only_when_the_name_is_free() {
        let path = folder();
        let held = Folder::open(&path).unwrap();
        held.create("a.partial").unwrap().write_all(b"new").unwrap();
        assert_eq!(
            held.create("a.partial").unwrap_err().kind(),
            io::ErrorKind::AlreadyExists
        );
        std::fs::write(path.join("taken.png"), b"mine").unwrap();
        assert_eq!(
            held.rename_new("a.partial", "taken.png")
                .unwrap_err()
                .kind(),
            io::ErrorKind::AlreadyExists
        );
        assert_eq!(std::fs::read(path.join("taken.png")).unwrap(), b"mine");
        held.rename_new("a.partial", "free.png").unwrap();
        assert_eq!(std::fs::read(path.join("free.png")).unwrap(), b"new");
        assert!(!path.join("a.partial").exists());
        held.remove("free.png").unwrap();
        assert!(held.remove("free.png").is_err());
        let _ = std::fs::remove_dir_all(path);
    }

    #[test]
    fn only_a_real_absolute_folder_opens() {
        let path = folder();
        std::fs::create_dir(path.join("real")).unwrap();
        std::fs::write(path.join("file"), b"").unwrap();
        assert!(Folder::open(&path.join("real")).is_ok());
        for wrong in [
            std::path::PathBuf::from("relative"),
            path.join("file"),
            path.join("missing"),
            path.join("real/../real"),
        ] {
            assert!(Folder::open(&wrong).is_err(), "{}", wrong.display());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::os::unix::fs::symlink(path.join("real"), path.join("link")).unwrap();
            assert!(Folder::open(&path.join("link")).is_err());
            let file = Folder::open(&path).unwrap().create("private").unwrap();
            let mode = file.metadata().unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        let _ = std::fs::remove_dir_all(path);
    }
}
