//! Speech models that OfficeKit downloads file by file from a pinned Hugging Face or GitHub commit.
//! Every file has a fixed size and SHA-256: a download that does not match is thrown away,
//! and a file is put in place only after it has been checked.

use sha2::Digest as _;
use std::fs;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};

/// One file of a pinned model. `remote` is its path in the repository and `local` its path
/// inside the model folder; both are relative and use `/`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PinnedFile {
    pub remote: &'static str,
    pub local: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

/// The sites model files may come from, and nothing else.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Host {
    HuggingFace,
    GitHub,
}

/// The files of one model at one commit, in download order. The file a model's presence
/// check needs last is listed last, so a half-finished download never looks installed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PinnedModel {
    pub host: Host,
    pub repository: &'static str,
    pub commit: &'static str,
    pub files: &'static [PinnedFile],
}

impl PinnedModel {
    pub fn total_bytes(&self) -> u64 {
        self.files.iter().map(|file| file.size).sum()
    }

    /// Where a file is fetched from. The commit is part of the address, so a later change to
    /// the repository cannot change what is downloaded.
    pub fn url(&self, file: &PinnedFile) -> String {
        let (repository, commit, remote) = (self.repository, self.commit, file.remote);
        match self.host {
            Host::HuggingFace => {
                format!("https://huggingface.co/{repository}/resolve/{commit}/{remote}")
            }
            Host::GitHub => {
                format!("https://raw.githubusercontent.com/{repository}/{commit}/{remote}")
            }
        }
    }
}

/// How far a download is, for the progress line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InstallProgress {
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub files_done: u32,
    pub files_total: u32,
    /// True while a finished download is being checked against its SHA-256.
    pub verifying: bool,
}

/// An open download: the length the server announced, when it did, and the bytes.
pub struct Download {
    pub length: Option<u64>,
    pub body: Box<dyn Read>,
}

const PART_SUFFIX: &str = ".part";

/// A relative path of plain names only: no `..`, no root, nothing empty.
fn safe_relative(path: &str) -> Option<PathBuf> {
    if path.is_empty() || path.contains('\\') || path.contains('\0') {
        return None;
    }
    // Checked on the text first: `Path::components` quietly drops `.` and doubled slashes.
    if path
        .split('/')
        .any(|part| part.is_empty() || part == "." || part == "..")
    {
        return None;
    }
    let relative = Path::new(path);
    relative
        .components()
        .all(|component| matches!(component, Component::Normal(_)))
        .then(|| relative.to_path_buf())
}

fn is_plain_file(path: &Path) -> Option<fs::Metadata> {
    fs::symlink_metadata(path)
        .ok()
        .filter(|metadata| metadata.is_file() && !metadata.file_type().is_symlink())
}

fn is_plain_directory(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .is_ok_and(|metadata| metadata.is_dir() && !metadata.file_type().is_symlink())
}

/// True when every pinned file is in `directory` as an ordinary file of the pinned size, and
/// no folder on the way to it is a link. Cheap: it reads no file contents.
pub fn files_present(directory: &Path, model: &PinnedModel) -> bool {
    if !is_plain_directory(directory) {
        return false;
    }
    model.files.iter().all(|file| {
        let Some(relative) = safe_relative(file.local) else {
            return false;
        };
        let mut folder = directory.to_path_buf();
        let mut parts = relative.components().peekable();
        while let Some(part) = parts.next() {
            if parts.peek().is_none() {
                return is_plain_file(&folder.join(part))
                    .is_some_and(|metadata| metadata.len() == file.size);
            }
            folder.push(part);
            if !is_plain_directory(&folder) {
                return false;
            }
        }
        false
    })
}

pub fn sha256_of(path: &Path) -> Result<String, String> {
    let mut file =
        fs::File::open(path).map_err(|_| "Could not read a model file to check it".to_string())?;
    let mut hasher = sha2::Sha256::new();
    let mut buffer = vec![0_u8; 1024 * 1024];
    loop {
        let count = file
            .read(&mut buffer)
            .map_err(|_| "Could not read a model file to check it".to_string())?;
        if count == 0 {
            break;
        }
        hasher.update(&buffer[..count]);
    }
    Ok(hex(&hasher.finalize()))
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Makes the folders down to `relative`'s parent inside `directory`, refusing a link or a
/// file where a folder should be.
fn prepare_parent(directory: &Path, relative: &Path) -> Result<PathBuf, String> {
    let mut folder = directory.to_path_buf();
    if let Some(parent) = relative.parent() {
        for part in parent.components() {
            folder.push(part);
            match fs::symlink_metadata(&folder) {
                Ok(metadata) if metadata.is_dir() && !metadata.file_type().is_symlink() => {}
                Ok(_) => return Err("An unsafe item blocks the local model folder".to_string()),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    fs::create_dir(&folder)
                        .map_err(|_| "Could not create the local model folder".to_string())?
                }
                Err(_) => return Err("Could not check the local model folder".to_string()),
            }
        }
    }
    Ok(folder)
}

/// Removes downloads an earlier run left unfinished in `folder`.
fn remove_unfinished(folder: &Path) {
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        if name.starts_with('.')
            && name.ends_with(PART_SUFFIX)
            && is_plain_file(&entry.path()).is_some()
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Downloads every file of `model` that is not already in `directory` with the pinned size
/// and SHA-256. `fetch` opens one address; `progress` is told how far the whole download is.
/// On an error nothing unchecked is left under a model file's name.
pub fn install(
    directory: &Path,
    model: &PinnedModel,
    fetch: &mut dyn FnMut(&str) -> Result<Download, String>,
    progress: &mut dyn FnMut(InstallProgress),
) -> Result<(), String> {
    if model.files.is_empty() {
        return Err("This model has no files to download".to_string());
    }
    let files_total = u32::try_from(model.files.len())
        .map_err(|_| "This model has too many files".to_string())?;
    let mut targets = Vec::with_capacity(model.files.len());
    for file in model.files {
        let relative = safe_relative(file.local)
            .filter(|_| safe_relative(file.remote).is_some())
            .ok_or_else(|| "A model file has an unsafe path".to_string())?;
        if file.size == 0
            || file.sha256.len() != 64
            || !file.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err("A model file has no valid size or checksum".to_string());
        }
        targets.push(relative);
    }
    if !is_plain_directory(directory) {
        return Err("The local model folder is not safe to use".to_string());
    }
    let bytes_total = model.total_bytes();
    let mut bytes_done = 0_u64;
    let mut report = |bytes_done: u64, files_done: u32, verifying: bool| {
        progress(InstallProgress {
            bytes_done: bytes_done.min(bytes_total),
            bytes_total,
            files_done,
            files_total,
            verifying,
        });
    };
    report(0, 0, false);
    for (index, (file, relative)) in model.files.iter().zip(&targets).enumerate() {
        let files_done = index as u32;
        let folder = prepare_parent(directory, relative)?;
        remove_unfinished(&folder);
        let target = directory.join(relative);
        match fs::symlink_metadata(&target) {
            Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_file() => {
                return Err("An unsafe item blocks a local model file".to_string());
            }
            Ok(metadata) => {
                if metadata.len() == file.size {
                    report(bytes_done, files_done, true);
                    if sha256_of(&target).as_deref() == Ok(file.sha256) {
                        bytes_done += file.size;
                        report(bytes_done, files_done + 1, false);
                        continue;
                    }
                }
                fs::remove_file(&target)
                    .map_err(|_| "Could not replace a damaged model file".to_string())?;
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(_) => return Err("Could not check a local model file".to_string()),
        }

        let download = fetch(&model.url(file))?;
        if download.length.is_some_and(|length| length != file.size) {
            return Err("A model file on the server is not the expected size".to_string());
        }
        let name = relative
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| "A model file has an unsafe path".to_string())?;
        let temporary = folder.join(format!(".{name}.{}{PART_SUFFIX}", uuid::Uuid::new_v4()));
        let saved = save_checked(&temporary, download.body, file, &mut |copied, verifying| {
            report(bytes_done + copied, files_done, verifying)
        })
        .and_then(|()| {
            fs::rename(&temporary, &target)
                .map_err(|_| "Could not put a downloaded model file in place".to_string())
        });
        if let Err(error) = saved {
            let _ = fs::remove_file(&temporary);
            return Err(error);
        }
        bytes_done += file.size;
        report(bytes_done, files_done + 1, false);
    }
    if !files_present(directory, model) {
        return Err("The downloaded model is incomplete".to_string());
    }
    Ok(())
}

/// Writes `body` to `temporary`, stopping at one byte past the pinned size, and checks the
/// size and SHA-256 of what was written.
fn save_checked(
    temporary: &Path,
    body: Box<dyn Read>,
    file: &PinnedFile,
    progress: &mut dyn FnMut(u64, bool),
) -> Result<(), String> {
    let mut output = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(temporary)
        .map_err(|_| "Could not create a temporary model file".to_string())?;
    let mut reader = body.take(file.size + 1);
    let mut hasher = sha2::Sha256::new();
    let mut buffer = vec![0_u8; 1024 * 1024];
    let mut copied = 0_u64;
    loop {
        let count = reader
            .read(&mut buffer)
            .map_err(|_| "The model download was interrupted".to_string())?;
        if count == 0 {
            break;
        }
        output
            .write_all(&buffer[..count])
            .map_err(|_| "Could not save the downloaded model file".to_string())?;
        hasher.update(&buffer[..count]);
        copied += count as u64;
        progress(copied.min(file.size), false);
    }
    if copied != file.size {
        return Err("A downloaded model file was not the expected size".to_string());
    }
    output
        .sync_all()
        .map_err(|_| "Could not save the downloaded model file".to_string())?;
    progress(file.size, true);
    if hex(&hasher.finalize()) != file.sha256 {
        return Err("A downloaded model file failed its integrity check".to_string());
    }
    Ok(())
}

/// Opens `url` over HTTPS. Used by the app; tests pass their own `fetch`.
pub fn fetch_over_https(url: &str) -> Result<Download, String> {
    if ![
        "https://huggingface.co/",
        "https://raw.githubusercontent.com/dkaraush/tinyasr/",
    ]
    .iter()
    .any(|allowed| url.starts_with(allowed))
    {
        return Err("Model files are downloaded from Hugging Face or TinyASR only".to_string());
    }
    let response = ureq::get(url)
        .call()
        .map_err(|_| "Model download failed. Check your connection and retry.".to_string())?;
    let length = response
        .headers()
        .get("content-length")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok());
    Ok(Download {
        length,
        body: Box::new(response.into_body().into_reader()),
    })
}

include!("model_manifests.rs");

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::io::Cursor;

    // "abc" and "hello": well-known SHA-256 values.
    const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
    const HELLO: &str = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
    const MODEL: PinnedModel = PinnedModel {
        host: Host::HuggingFace,
        repository: "Example/model",
        commit: "0123456789abcdef0123456789abcdef01234567",
        files: &[
            PinnedFile {
                remote: "sub/Net.mlmodelc/weights/weight.bin",
                local: "Net.mlmodelc/weights/weight.bin",
                size: 3,
                sha256: ABC,
            },
            PinnedFile {
                remote: "sub/vocab.json",
                local: "vocab.json",
                size: 5,
                sha256: HELLO,
            },
        ],
    };

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "officekit-model-download-{name}-{}-{}",
                std::process::id(),
                uuid::Uuid::new_v4()
            ));
            fs::create_dir_all(&path).expect("create test folder");
            Self(path)
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn server(bodies: &[(&str, &[u8])]) -> (HashMap<String, Vec<u8>>, Vec<String>) {
        (
            bodies
                .iter()
                .map(|(remote, body)| {
                    (
                        format!(
                            "https://huggingface.co/{}/resolve/{}/{remote}",
                            MODEL.repository, MODEL.commit
                        ),
                        body.to_vec(),
                    )
                })
                .collect(),
            Vec::new(),
        )
    }

    fn run(
        folder: &Path,
        bodies: &[(&str, &[u8])],
    ) -> (Result<(), String>, Vec<String>, Vec<InstallProgress>) {
        let (files, mut asked) = server(bodies);
        let mut seen = Vec::new();
        let result = install(
            folder,
            &MODEL,
            &mut |url| {
                asked.push(url.to_string());
                let body = files.get(url).cloned().ok_or("not found")?;
                Ok(Download {
                    length: Some(body.len() as u64),
                    body: Box::new(Cursor::new(body)),
                })
            },
            &mut |progress| seen.push(progress),
        );
        (result, asked, seen)
    }

    const GOOD: &[(&str, &[u8])] = &[
        ("sub/Net.mlmodelc/weights/weight.bin", b"abc"),
        ("sub/vocab.json", b"hello"),
    ];

    fn leftovers(folder: &Path) -> Vec<String> {
        let mut names = Vec::new();
        let mut stack = vec![folder.to_path_buf()];
        while let Some(next) = stack.pop() {
            for entry in fs::read_dir(next).expect("list folder").flatten() {
                if entry.path().is_dir() {
                    stack.push(entry.path());
                } else {
                    names.push(entry.file_name().to_string_lossy().into_owned());
                }
            }
        }
        names.sort();
        names
    }

    #[test]
    fn a_download_puts_every_checked_file_in_place_and_reports_bytes_and_files() {
        let folder = Folder::new("ok");
        assert!(!files_present(&folder.0, &MODEL));
        let (result, asked, seen) = run(&folder.0, GOOD);
        assert_eq!(result, Ok(()));
        assert_eq!(
            asked,
            [
                "https://huggingface.co/Example/model/resolve/0123456789abcdef0123456789abcdef01234567/sub/Net.mlmodelc/weights/weight.bin",
                "https://huggingface.co/Example/model/resolve/0123456789abcdef0123456789abcdef01234567/sub/vocab.json",
            ]
        );
        assert!(files_present(&folder.0, &MODEL));
        assert_eq!(
            fs::read(folder.0.join("Net.mlmodelc/weights/weight.bin")).unwrap(),
            b"abc"
        );
        assert_eq!(leftovers(&folder.0), ["vocab.json", "weight.bin"]);
        assert_eq!(MODEL.total_bytes(), 8);
        let last = seen.last().expect("progress");
        assert_eq!(
            (
                last.bytes_done,
                last.bytes_total,
                last.files_done,
                last.files_total
            ),
            (8, 8, 2, 2)
        );
        assert!(seen
            .windows(2)
            .all(|pair| pair[0].bytes_done <= pair[1].bytes_done));
        assert!(seen.iter().any(|progress| progress.verifying));
    }

    #[test]
    fn files_already_in_place_with_the_right_hash_are_not_downloaded_again() {
        let folder = Folder::new("resume");
        assert_eq!(run(&folder.0, GOOD).0, Ok(()));
        let (result, asked, _) = run(&folder.0, &[]);
        assert_eq!(result, Ok(()));
        assert!(asked.is_empty());
        // A file of the right size and the wrong contents is replaced.
        fs::write(folder.0.join("vocab.json"), b"hellp").unwrap();
        let (result, asked, _) = run(&folder.0, GOOD);
        assert_eq!(result, Ok(()));
        assert_eq!(asked.len(), 1);
        assert_eq!(fs::read(folder.0.join("vocab.json")).unwrap(), b"hello");
    }

    #[test]
    fn a_wrong_hash_size_or_missing_file_fails_and_leaves_nothing_under_the_file_name() {
        for (name, bodies, message) in [
            (
                "hash",
                &[
                    ("sub/Net.mlmodelc/weights/weight.bin", b"abd".as_slice()),
                    ("sub/vocab.json", b"hello".as_slice()),
                ][..],
                "A downloaded model file failed its integrity check",
            ),
            (
                "short",
                &[("sub/Net.mlmodelc/weights/weight.bin", b"ab".as_slice())][..],
                "A model file on the server is not the expected size",
            ),
            ("missing", &[][..], "not found"),
        ] {
            let folder = Folder::new(name);
            let (result, _, _) = run(&folder.0, bodies);
            assert_eq!(result, Err(message.to_string()), "{name}");
            assert!(leftovers(&folder.0).is_empty(), "{name}");
            assert!(!files_present(&folder.0, &MODEL), "{name}");
        }
    }

    #[test]
    fn a_body_longer_or_shorter_than_announced_is_refused() {
        for body in [b"abcd".as_slice(), b"a".as_slice()] {
            let folder = Folder::new("length");
            let result = install(
                &folder.0,
                &MODEL,
                &mut |_| {
                    Ok(Download {
                        length: None,
                        body: Box::new(Cursor::new(body.to_vec())),
                    })
                },
                &mut |_| {},
            );
            assert_eq!(
                result,
                Err("A downloaded model file was not the expected size".to_string())
            );
            assert!(leftovers(&folder.0).is_empty());
        }
    }

    #[test]
    fn an_interrupted_download_is_cleaned_up_and_the_next_run_finishes_it() {
        struct Broken(u8);
        impl Read for Broken {
            fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
                if self.0 == 0 {
                    self.0 = 1;
                    buffer[0] = b'a';
                    Ok(1)
                } else {
                    Err(std::io::Error::other("connection lost"))
                }
            }
        }
        let folder = Folder::new("interrupted");
        let result = install(
            &folder.0,
            &MODEL,
            &mut |_| {
                Ok(Download {
                    length: Some(3),
                    body: Box::new(Broken(0)),
                })
            },
            &mut |_| {},
        );
        assert_eq!(
            result,
            Err("The model download was interrupted".to_string())
        );
        assert!(leftovers(&folder.0).is_empty());
        // A part file from a run that was killed is removed by the next one.
        let stale = folder.0.join("Net.mlmodelc/weights/.weight.bin.old.part");
        fs::write(&stale, b"a").unwrap();
        assert_eq!(run(&folder.0, GOOD).0, Ok(()));
        assert!(!stale.exists());
        assert!(files_present(&folder.0, &MODEL));
    }

    #[cfg(unix)]
    #[test]
    fn links_and_unsafe_paths_are_refused() {
        use std::os::unix::fs::symlink;
        let folder = Folder::new("links");
        let elsewhere = Folder::new("elsewhere");
        symlink(&elsewhere.0, folder.0.join("Net.mlmodelc")).unwrap();
        let (result, asked, _) = run(&folder.0, GOOD);
        assert_eq!(
            result,
            Err("An unsafe item blocks the local model folder".to_string())
        );
        assert!(asked.is_empty());
        assert!(leftovers(&elsewhere.0).is_empty());

        // A linked file is never counted as present, and is not followed.
        let linked = Folder::new("linked-file");
        assert_eq!(run(&linked.0, GOOD).0, Ok(()));
        fs::remove_file(linked.0.join("vocab.json")).unwrap();
        fs::write(elsewhere.0.join("vocab.json"), b"hello").unwrap();
        symlink(elsewhere.0.join("vocab.json"), linked.0.join("vocab.json")).unwrap();
        assert!(!files_present(&linked.0, &MODEL));
        assert_eq!(
            run(&linked.0, GOOD).0,
            Err("An unsafe item blocks a local model file".to_string())
        );

        // The model folder itself must be a real folder.
        let link = elsewhere.0.join("model-link");
        symlink(&linked.0, &link).unwrap();
        assert!(!files_present(&link, &MODEL));
        assert_eq!(
            run(&link, GOOD).0,
            Err("The local model folder is not safe to use".to_string())
        );

        for path in ["../vocab.json", "/vocab.json", "a//b", "", "a/./b", "a\\b"] {
            assert!(safe_relative(path).is_none(), "{path}");
        }
        assert!(safe_relative("a/b.json").is_some());
        const UNSAFE: PinnedModel = PinnedModel {
            host: Host::HuggingFace,
            repository: "Example/model",
            commit: "0",
            files: &[PinnedFile {
                remote: "vocab.json",
                local: "../vocab.json",
                size: 5,
                sha256: HELLO,
            }],
        };
        let result = install(
            &folder.0,
            &UNSAFE,
            &mut |_| Err("asked".into()),
            &mut |_| {},
        );
        assert_eq!(result, Err("A model file has an unsafe path".to_string()));
    }

    #[test]
    fn only_the_two_model_sites_are_fetched() {
        for refused in [
            "https://example.com/model.bin",
            "http://huggingface.co/model.bin",
            "https://huggingface.co.example.com/model.bin",
            "http://raw.githubusercontent.com/dkaraush/tinyasr/model.bin",
            // GitHub serves anyone's files: only this one project's are taken.
            "https://raw.githubusercontent.com/someone/else/model.bin",
            "https://raw.githubusercontent.com/dkaraush/tinyasr-other/model.bin",
        ] {
            assert_eq!(
                fetch_over_https(refused).err(),
                Some("Model files are downloaded from Hugging Face or TinyASR only".to_string()),
                "{refused}"
            );
        }
    }

    #[test]
    fn every_tinyasr_pack_is_pinned_to_one_commit_of_its_own_repository() {
        for pack in crate::tiny_asr::PACKS {
            let file = &pack.files.files[0];
            assert_eq!(pack.files.host, Host::GitHub);
            assert_eq!(pack.files.commit.len(), 40);
            assert!(safe_relative(file.remote).is_some() && safe_relative(file.local).is_some());
            assert_eq!(file.sha256.len(), 64);
            assert!(file.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
            assert_eq!(
                pack.files.url(file),
                format!(
                    "https://raw.githubusercontent.com/dkaraush/tinyasr/{}/{}",
                    crate::tiny_asr::COMMIT,
                    file.remote
                )
            );
        }
    }

    #[test]
    fn every_pinned_model_has_a_full_commit_safe_paths_real_sizes_and_sha256_hashes() {
        for model in [
            &PARAKEET_UNIFIED_EN,
            &QWEN3_ASR_F32,
            &SENSEVOICE_SMALL_INT8,
            &NEMOTRON_3_5_MULTILINGUAL_2240,
        ] {
            assert!(model.repository.starts_with("FluidInference/"));
            assert_eq!(model.commit.len(), 40);
            assert!(model.commit.bytes().all(|b| b.is_ascii_hexdigit()));
            assert!(!model.files.is_empty());
            let mut locals = std::collections::HashSet::new();
            for file in model.files {
                assert!(safe_relative(file.remote).is_some(), "{}", file.remote);
                assert!(safe_relative(file.local).is_some(), "{}", file.local);
                assert!(locals.insert(file.local), "{} listed twice", file.local);
                assert!(file.size > 0, "{}", file.local);
                assert_eq!(file.sha256.len(), 64, "{}", file.local);
                assert!(
                    file.sha256
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)),
                    "{}",
                    file.local
                );
                assert!(model.url(file).starts_with(&format!(
                    "https://huggingface.co/{}/resolve/{}/",
                    model.repository, model.commit
                )));
            }
        }
        assert_eq!(PARAKEET_UNIFIED_EN.files.len(), 14);
        assert_eq!(PARAKEET_UNIFIED_EN.total_bytes(), 608_833_304);
        assert_eq!(QWEN3_ASR_F32.files.len(), 13);
        assert_eq!(QWEN3_ASR_F32.total_bytes(), 1_880_834_670);
        // The file each presence check needs last is the last one downloaded.
        assert_eq!(
            PARAKEET_UNIFIED_EN.files.last().unwrap().local,
            "vocab.json"
        );
        assert_eq!(QWEN3_ASR_F32.files.last().unwrap().local, "vocab.json");
        assert_eq!(NEMOTRON_3_5_MULTILINGUAL_2240.files.len(), 22);
        assert_eq!(NEMOTRON_3_5_MULTILINGUAL_2240.total_bytes(), 664_855_186);
        assert_eq!(
            NEMOTRON_3_5_MULTILINGUAL_2240.files.last().unwrap().local,
            "metadata.json"
        );
        assert_eq!(SENSEVOICE_SMALL_INT8.files.len(), 10);
        assert_eq!(SENSEVOICE_SMALL_INT8.total_bytes(), 239_913_714);
        assert_eq!(
            SENSEVOICE_SMALL_INT8.files.last().unwrap().local,
            "vocab.json"
        );
    }
}
