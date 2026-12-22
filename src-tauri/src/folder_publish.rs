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

#[cfg(not(unix))]
pub struct Folder(std::path::PathBuf);

#[cfg(not(unix))]
impl Folder {
    pub fn open(path: &Path) -> io::Result<Self> {
        let is_absolute =
            path.is_absolute() && path.components().all(|part| part != Component::ParentDir);
        if !is_absolute || !std::fs::symlink_metadata(path)?.is_dir() {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        Ok(Self(path.to_path_buf()))
    }

    pub fn create(&self, name: &str) -> io::Result<File> {
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(self.0.join(name))
    }

    /// Windows replaces on a plain rename, so the new name is made as a second link, which never does.
    pub fn rename_new(&self, from: &str, to: &str) -> io::Result<()> {
        std::fs::hard_link(self.0.join(from), self.0.join(to))?;
        let _ = self.remove(from);
        Ok(())
    }

    pub fn remove(&self, name: &str) -> io::Result<()> {
        std::fs::remove_file(self.0.join(name))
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
