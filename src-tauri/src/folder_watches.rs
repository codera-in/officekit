//! Watched folders: files that appear in a granted folder are prepared with a saved pipeline, and the copy is saved
//! beside the original. The watching, the folder grant and the saving happen here; Python only prepares the file, so
//! an active watch does not keep it running. Watches last until the app quits and never leave this process: the page
//! gets a folder's name, not its path.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File, Metadata};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde_json::{json, Value};
use uuid::Uuid;

use crate::folder_publish::Folder;
use crate::media_pipelines::{self, Pipeline};

const MAX_WATCHES: usize = 20;
const MAX_FILES: usize = 10_000;
const MAX_ENTRIES: usize = 100_000;
const MAX_OUTCOMES: usize = 10;
const MAX_NAME_ATTEMPTS: usize = 999;
/// How often one file is prepared again after Python ended while working on it.
const MAX_LOST_JOBS: u32 = 2;
const POLL_INTERVAL: Duration = Duration::from_secs(1);
/// Unchanged looks before a file counts as finished. A recording can pause for a few seconds.
const STABLE_LOOKS: u32 = 2;
const STABLE_VIDEO_LOOKS: u32 = 5;

const NOT_PREPARED: &str = "This file could not be prepared. The source was left unchanged.";
const NOT_SAVED: &str = "Prepared copy could not be saved safely. The original was left unchanged.";
const SOURCE_CHANGED: &str =
    "The source changed before the prepared copy could be saved. No output was published.";
const QUEUE_FULL: &str = "The media queue is full. This stable file will be retried.";
const NO_ACCESS: &str =
    "Folder access or preparation failed. Review the folder grant and pipeline.";
const PIPELINE_REMOVED: &str = "The saved pipeline was removed.";
const TOO_MANY_FILES: &str =
    "The folder exceeds the 10,000-file session scan limit. Choose a smaller folder.";
const TRACKING_FULL: &str = "The folder reached its session tracking limit. Review outcomes, then remove and regrant the folder.";

/// What tells one version of a file from another.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Identity {
    file: (u64, u64),
    size: u64,
    modified: i128,
    changed: i128,
}

impl Identity {
    #[cfg(unix)]
    fn of(info: &Metadata) -> Self {
        use std::os::unix::fs::MetadataExt;
        let nanoseconds =
            |seconds: i64, rest: i64| i128::from(seconds) * 1_000_000_000 + i128::from(rest);
        Self {
            file: (info.dev(), info.ino()),
            size: info.size(),
            modified: nanoseconds(info.mtime(), info.mtime_nsec()),
            changed: nanoseconds(info.ctime(), info.ctime_nsec()),
        }
    }

    #[cfg(windows)]
    fn of(info: &Metadata) -> Self {
        use std::os::windows::fs::MetadataExt;
        Self {
            file: (0, info.creation_time()),
            size: info.file_size(),
            modified: info.last_write_time().into(),
            changed: 0,
        }
    }
}

/// One version of one file.
pub type Marker = (PathBuf, Identity);

/// A file Python is preparing: its job and the grant for that one file.
#[derive(Clone, Debug, PartialEq)]
pub struct Job {
    pub id: String,
    pub selection: String,
}

#[derive(Debug, PartialEq)]
pub enum SubmitError {
    QueueFull,
    /// Python is not there right now. The file waits, and nothing is reported.
    Unavailable,
    /// The file is no longer the one that settled. It is looked at again from the start.
    Changed,
    Refused,
}

#[derive(Debug, PartialEq)]
pub enum Progress {
    /// Still working, or Python did not answer.
    Working,
    /// Python ended and forgot the job.
    Lost,
    Failed,
    Ready {
        artifact: String,
        name: String,
        bytes: u64,
    },
}

/// Prepares one file. `media_worker::MediaWorker` asks Python; tests use a stand-in.
pub trait Prepare: Send + Sync {
    fn submit(
        &self,
        source: &Marker,
        pipeline: &Pipeline,
        sequence: u32,
    ) -> Result<Job, SubmitError>;
    fn progress(&self, job: &Job) -> Progress;
    /// Writes the prepared file to `out` and fails unless exactly `bytes` arrived.
    fn copy(&self, artifact: &str, bytes: u64, out: &mut File) -> io::Result<()>;
    /// The job is over: its grant is no longer needed.
    fn finished(&self, job: &Job);
}

struct Running {
    job: Job,
    source: Marker,
}

/// What the watching thread knows about a folder's files.
#[derive(Default)]
struct Files {
    candidates: HashMap<PathBuf, (Identity, u32)>,
    done: HashSet<Marker>,
    running: Vec<Running>,
    lost: HashMap<Marker, u32>,
}

struct Watch {
    id: Uuid,
    root: PathBuf,
    root_file: (u64, u64),
    folder_name: String,
    pipeline: Uuid,
    paused: bool,
    /// Jobs submitted or being submitted. The watch cannot be removed while there are any.
    active: usize,
    processed: u64,
    sequence: u32,
    outcomes: Vec<Value>,
    files: Arc<Mutex<Files>>,
}

#[derive(Default)]
struct Watches {
    all: Vec<Watch>,
    /// Copies saved from here, so a watch on the same or an outer folder does not prepare them again.
    published: HashSet<Marker>,
    is_thread_running: bool,
}

struct Shared {
    watches: Mutex<Watches>,
    pipelines: Option<PathBuf>,
    prepare: Arc<dyn Prepare>,
    has_thread: bool,
}

/// The watched folders of this app session.
#[derive(Clone)]
pub struct FolderWatches(Arc<Shared>);

#[derive(Debug, PartialEq, Eq)]
pub enum WatchError {
    Missing,
    Busy,
}

enum Scan {
    TooMany,
    Failed,
}

fn lock<T>(value: &Mutex<T>) -> MutexGuard<'_, T> {
    value.lock().unwrap_or_else(|error| error.into_inner())
}

fn is_media_file(path: &Path, media: &str) -> bool {
    let extension = path
        .extension()
        .map(|extension| extension.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    match media {
        "image" => match extension.as_str() {
            // Read with macOS's own decoder.
            "heic" | "heif" => cfg!(target_os = "macos"),
            "jpg" | "jpeg" | "png" | "webp" | "bmp" | "tif" | "tiff" | "ico" | "avif" | "jxl" => {
                true
            }
            _ => false,
        },
        "video" => matches!(extension.as_str(), "m4v" | "mov" | "mp4" | "gif"),
        "pdf" => extension == "pdf",
        "audio" => matches!(
            extension.as_str(),
            "m4a" | "wav" | "aiff" | "aif" | "mp3" | "flac" | "caf"
        ),
        _ => false,
    }
}

/// The folder's files of one kind, by path. Links are not followed, and a subfolder that may not be read is left out.
fn scan(root: &Path, root_file: (u64, u64), media: &str) -> Result<Vec<Marker>, Scan> {
    let info = fs::symlink_metadata(root).map_err(|_| Scan::Failed)?;
    if !info.is_dir() || Identity::of(&info).file != root_file {
        return Err(Scan::Failed);
    }
    let (mut entries, mut files) = (0, 0);
    let mut found = Vec::new();
    let mut waiting = vec![root.to_path_buf()];
    while let Some(folder) = waiting.pop() {
        let listing = match fs::read_dir(&folder) {
            Ok(listing) => listing,
            Err(_) if folder != root => continue,
            Err(_) => return Err(Scan::Failed),
        };
        for entry in listing.flatten() {
            entries += 1;
            if entries > MAX_ENTRIES {
                return Err(Scan::TooMany);
            }
            // The entry itself, not what a link points to. A file that is gone already is no file.
            let Ok(info) = entry.metadata() else { continue };
            if info.is_dir() {
                waiting.push(entry.path());
            } else if info.is_file() {
                files += 1;
                if files > MAX_FILES {
                    return Err(Scan::TooMany);
                }
                let path = entry.path();
                if is_media_file(&path, media) {
                    found.push((path, Identity::of(&info)));
                }
            }
        }
    }
    found.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(found)
}

pub fn is_unchanged(source: &Marker) -> bool {
    fs::symlink_metadata(&source.0)
        .is_ok_and(|info| info.is_file() && Identity::of(&info) == source.1)
}

#[cfg(test)]
pub fn marker(path: &Path) -> Marker {
    let info = fs::symlink_metadata(path).unwrap();
    (path.to_path_buf(), Identity::of(&info))
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn outcome(state: &str, message: &str, source: Option<&Marker>) -> Value {
    let mut outcome = json!({ "state": state, "message": message });
    if let Some((path, _)) = source {
        outcome["filename"] = file_name(path).into();
    }
    outcome
}

/// `name`, then `name (2)`, `name (3)` and so on.
fn numbered(name: &str, attempt: usize) -> String {
    if attempt == 1 {
        return name.to_string();
    }
    let path = Path::new(name);
    let stem = path
        .file_stem()
        .map_or(name.into(), |stem| stem.to_string_lossy());
    match path.extension() {
        Some(extension) => format!("{stem} ({attempt}).{}", extension.to_string_lossy()),
        None => format!("{stem} ({attempt})"),
    }
}

impl Watches {
    fn find(&mut self, id: Uuid) -> Option<&mut Watch> {
        self.all.iter_mut().find(|watch| watch.id == id)
    }

    fn report(&mut self, id: Uuid, mut entry: Value) {
        let Some(watch) = self.find(id) else { return };
        let is_same = watch.outcomes.last().is_some_and(|last| {
            ["state", "filename", "message", "outputName"]
                .iter()
                .all(|key| last.get(key) == entry.get(key))
        });
        entry["at"] = crate::unix_now().into();
        if is_same {
            watch.outcomes.pop();
        }
        watch.outcomes.push(entry);
        if watch.outcomes.len() > MAX_OUTCOMES {
            watch.outcomes.remove(0);
        }
    }

    fn pause(&mut self, id: Uuid, state: &str, message: &str) {
        if let Some(watch) = self.find(id) {
            watch.paused = true;
        }
        self.report(id, outcome(state, message, None));
    }

    fn job_ended(&mut self, id: Uuid) {
        if let Some(watch) = self.find(id) {
            watch.active = watch.active.saturating_sub(1);
        }
    }
}

impl Watch {
    fn payload(&self, pipelines: &[Pipeline]) -> Value {
        let name = pipelines
            .iter()
            .find(|pipeline| pipeline.id == self.pipeline)
            .map_or("Unavailable pipeline", |pipeline| pipeline.name.as_str());
        json!({
            "id": self.id,
            "folderName": self.folder_name,
            "pipelineId": self.pipeline,
            "pipelineName": name,
            "state": if self.paused { "paused" } else { "watching" },
            "processedCount": self.processed,
            "lastOutcome": self.outcomes.last(),
            "recentOutcomes": self.outcomes,
        })
    }
}

impl FolderWatches {
    pub fn new(prepare: Arc<dyn Prepare>, pipelines: Option<PathBuf>) -> Self {
        Self::with_thread(prepare, pipelines, true)
    }

    fn with_thread(
        prepare: Arc<dyn Prepare>,
        pipelines: Option<PathBuf>,
        has_thread: bool,
    ) -> Self {
        Self(Arc::new(Shared {
            watches: Mutex::default(),
            pipelines,
            prepare,
            has_thread,
        }))
    }

    fn pipelines(&self) -> Result<Vec<Pipeline>, media_pipelines::Unreadable> {
        self.0
            .pipelines
            .as_deref()
            .map_or(Ok(Vec::new()), media_pipelines::read)
    }

    /// Watches a folder the person just chose. The files already in it are left alone.
    pub fn add(&self, folder: &Path, pipeline: Uuid) -> Result<Value, String> {
        let folder_name = match file_name(folder) {
            name if name.is_empty() => "Selected folder".to_string(),
            name => name,
        };
        let root = fs::canonicalize(folder).map_err(|_| "Choose a folder to watch".to_string())?;
        let info = fs::symlink_metadata(&root)
            .ok()
            .filter(Metadata::is_dir)
            .ok_or("Choose a folder to watch")?;
        let pipelines = self
            .pipelines()
            .map_err(|_| "Saved pipeline settings are unavailable")?;
        let chosen = pipelines
            .iter()
            .find(|saved| saved.id == pipeline)
            .ok_or("Saved pipeline is unavailable")?;
        let root_file = Identity::of(&info).file;
        let existing = scan(&root, root_file, &chosen.media).map_err(|reason| match reason {
            Scan::TooMany => "Choose a folder with at most 10,000 files",
            Scan::Failed => "OfficeKit could not access the selected folder",
        })?;
        let watch = Watch {
            id: Uuid::new_v4(),
            root,
            root_file,
            folder_name,
            pipeline,
            paused: false,
            active: 0,
            processed: 0,
            sequence: 1,
            outcomes: Vec::new(),
            files: Arc::new(Mutex::new(Files {
                done: existing.into_iter().collect(),
                ..Files::default()
            })),
        };
        let (id, payload) = (watch.id, watch.payload(&pipelines));
        let mut watches = lock(&self.0.watches);
        if watches.all.len() >= MAX_WATCHES {
            return Err("The watched-folder limit has been reached".into());
        }
        watches.all.push(watch);
        if self.0.has_thread && !watches.is_thread_running {
            let store = self.clone();
            std::thread::Builder::new()
                .name("officekit-folder-watches".into())
                .spawn(move || store.run())
                .map_err(|_| {
                    watches.all.pop();
                    "Folder automation is unavailable"
                })?;
            watches.is_thread_running = true;
        }
        drop(watches);
        // Reading the folder can take a while, and until now nothing said the pipeline was in use.
        let is_still_saved = self
            .pipelines()
            .is_ok_and(|saved| saved.iter().any(|saved| saved.id == pipeline));
        if !is_still_saved {
            let _ = self.remove(id);
            return Err("Saved pipeline is unavailable".into());
        }
        Ok(payload)
    }

    pub fn list(&self) -> Value {
        let pipelines = self.pipelines().unwrap_or_default();
        lock(&self.0.watches)
            .all
            .iter()
            .map(|watch| watch.payload(&pipelines))
            .collect()
    }

    pub fn set_paused(&self, id: Uuid, paused: bool) -> Result<Value, WatchError> {
        let pipelines = self.pipelines().unwrap_or_default();
        let mut watches = lock(&self.0.watches);
        let watch = watches.find(id).ok_or(WatchError::Missing)?;
        watch.paused = paused;
        Ok(watch.payload(&pipelines))
    }

    pub fn remove(&self, id: Uuid) -> Result<(), WatchError> {
        let mut watches = lock(&self.0.watches);
        if watches.find(id).ok_or(WatchError::Missing)?.active > 0 {
            return Err(WatchError::Busy);
        }
        watches.all.retain(|watch| watch.id != id);
        let Watches { all, published, .. } = &mut *watches;
        published.retain(|(path, _)| all.iter().any(|watch| path.starts_with(&watch.root)));
        Ok(())
    }

    pub fn uses_pipeline(&self, pipeline: Uuid) -> bool {
        lock(&self.0.watches)
            .all
            .iter()
            .any(|watch| watch.pipeline == pipeline)
    }

    /// Looks at every folder once a second, until the last watch is removed.
    fn run(&self) {
        loop {
            let ids: Vec<Uuid> = {
                let mut watches = lock(&self.0.watches);
                if watches.all.is_empty() {
                    watches.is_thread_running = false;
                    return;
                }
                watches.all.iter().map(|watch| watch.id).collect()
            };
            for id in ids {
                self.poll(id);
            }
            std::thread::sleep(POLL_INTERVAL);
        }
    }

    fn report(&self, id: Uuid, entry: Value) {
        lock(&self.0.watches).report(id, entry);
    }

    fn pause(&self, id: Uuid, state: &str, message: &str) {
        lock(&self.0.watches).pause(id, state, message);
    }

    fn poll(&self, id: Uuid) {
        let Some((root, root_file, pipeline, files)) =
            lock(&self.0.watches).find(id).map(|watch| {
                let files = watch.files.clone();
                (watch.root.clone(), watch.root_file, watch.pipeline, files)
            })
        else {
            return;
        };
        let files = &mut *lock(&files);
        self.finish_jobs(id, &root, root_file, files);
        if lock(&self.0.watches)
            .find(id)
            .is_none_or(|watch| watch.paused)
        {
            return;
        }
        let Ok(pipelines) = self.pipelines() else {
            return self.report(id, outcome("error", NO_ACCESS, None));
        };
        let Some(pipeline) = pipelines.into_iter().find(|saved| saved.id == pipeline) else {
            return self.pause(id, "error", PIPELINE_REMOVED);
        };
        match scan(&root, root_file, &pipeline.media) {
            Ok(found) => self.submit_settled(id, &pipeline, found, files),
            Err(Scan::TooMany) => self.pause(id, "paused", TOO_MANY_FILES),
            Err(Scan::Failed) => self.report(id, outcome("error", NO_ACCESS, None)),
        }
    }

    /// Submits each new file once it has looked the same for a few polls.
    fn submit_settled(
        &self,
        id: Uuid,
        pipeline: &Pipeline,
        mut found: Vec<Marker>,
        files: &mut Files,
    ) {
        {
            let watches = lock(&self.0.watches);
            found.retain(|file| !files.done.contains(file) && !watches.published.contains(file));
        }
        let mut previous = std::mem::take(&mut files.candidates);
        let needed = if pipeline.media == "video" {
            STABLE_VIDEO_LOOKS
        } else {
            STABLE_LOOKS
        };
        let mut is_available = true;
        for file in found {
            let looks = match previous.remove(&file.0) {
                Some((identity, looks)) if identity == file.1 => looks.saturating_add(1),
                _ => 1,
            };
            if looks < needed || !is_available {
                files.candidates.insert(file.0, (file.1, looks));
                continue;
            }
            // Python numbers at most as many outputs, and a file prepared again takes a second number.
            let are_numbers_used_up = lock(&self.0.watches)
                .find(id)
                .is_some_and(|watch| watch.sequence as usize > MAX_FILES);
            if files.done.len() >= MAX_FILES || are_numbers_used_up {
                return self.pause(id, "paused", TRACKING_FULL);
            }
            // Counted before the request, so the watch is not removed while it is on its way.
            let sequence = {
                let mut watches = lock(&self.0.watches);
                match watches.find(id) {
                    Some(watch) if !watch.paused => {
                        watch.active += 1;
                        watch.sequence
                    }
                    _ => return,
                }
            };
            match self.0.prepare.submit(&file, pipeline, sequence) {
                Ok(job) => {
                    if let Some(watch) = lock(&self.0.watches).find(id) {
                        watch.sequence += 1;
                    }
                    files.done.insert(file.clone());
                    files.running.push(Running { job, source: file });
                    continue;
                }
                Err(SubmitError::QueueFull) => {
                    self.report(id, outcome("queued", QUEUE_FULL, Some(&file)));
                }
                Err(SubmitError::Unavailable) => {
                    is_available = false;
                    files.candidates.insert(file.0, (file.1, looks));
                }
                Err(SubmitError::Changed) => {}
                Err(SubmitError::Refused) => {
                    self.report(id, outcome("error", NOT_PREPARED, Some(&file)));
                    files.done.insert(file);
                }
            }
            lock(&self.0.watches).job_ended(id);
        }
    }

    fn finish_jobs(&self, id: Uuid, root: &Path, root_file: (u64, u64), files: &mut Files) {
        for running in std::mem::take(&mut files.running) {
            let source = &running.source;
            let mut again_or_failed = || {
                let times = files.lost.entry(source.clone()).or_default();
                *times += 1;
                if *times <= MAX_LOST_JOBS {
                    // Prepared again as if it had just arrived.
                    files.done.remove(source);
                    None
                } else {
                    Some(outcome("error", NOT_PREPARED, Some(source)))
                }
            };
            let ended = match self.0.prepare.progress(&running.job) {
                Progress::Working => {
                    files.running.push(running);
                    continue;
                }
                Progress::Lost => again_or_failed(),
                Progress::Failed => Some(outcome("error", NOT_PREPARED, Some(source))),
                Progress::Ready { .. } if !is_unchanged(source) => {
                    Some(outcome("error", SOURCE_CHANGED, Some(source)))
                }
                Progress::Ready {
                    artifact,
                    name,
                    bytes,
                } => match self.publish(root, root_file, source, &artifact, &name, bytes) {
                    Ok(copy) => {
                        let mut saved = outcome(
                            "ready",
                            "Prepared copy saved. Original unchanged.",
                            Some(source),
                        );
                        saved["outputName"] = file_name(&copy.0).into();
                        files.done.insert(copy.clone());
                        let mut watches = lock(&self.0.watches);
                        watches.published.insert(copy);
                        if let Some(watch) = watches.find(id) {
                            watch.processed += 1;
                        }
                        Some(saved)
                    }
                    // Python may have ended after it said the copy was ready. Then the copy went with it.
                    Err(_) => match self.0.prepare.progress(&running.job) {
                        Progress::Lost | Progress::Working => again_or_failed(),
                        _ => Some(outcome("error", NOT_SAVED, Some(source))),
                    },
                },
            };
            self.0.prepare.finished(&running.job);
            let mut watches = lock(&self.0.watches);
            if let Some(entry) = ended {
                files.lost.remove(source);
                watches.report(id, entry);
            }
            watches.job_ended(id);
        }
    }

    /// Saves the prepared copy beside its source under a name nothing uses yet. The copy is written under a
    /// temporary name first, and is dropped if the source changed meanwhile.
    fn publish(
        &self,
        root: &Path,
        root_file: (u64, u64),
        source: &Marker,
        artifact: &str,
        name: &str,
        bytes: u64,
    ) -> io::Result<Marker> {
        let refused = |reason: &str| io::Error::other(reason.to_string());
        let is_plain =
            Path::new(name).file_name() == Some(name.as_ref()) && !name.contains(['/', '\\', '\0']);
        let parent = source.0.parent().filter(|parent| parent.starts_with(root));
        let (true, Some(parent)) = (is_plain, parent) else {
            return Err(refused("the output is outside the folder"));
        };
        let current = fs::symlink_metadata(root)?;
        if !current.is_dir() || Identity::of(&current).file != root_file {
            return Err(refused("the folder changed"));
        }
        let folder = Folder::open(parent)?;
        let temporary = format!(".officekit-{}.partial", Uuid::new_v4().simple());
        let mut file = folder.create(&temporary)?;
        let saved = (|| {
            self.0.prepare.copy(artifact, bytes, &mut file)?;
            file.sync_all()?;
            for attempt in 1..=MAX_NAME_ATTEMPTS {
                if !is_unchanged(source) {
                    return Err(refused("the source changed"));
                }
                let candidate = numbered(name, attempt);
                match folder.rename_new(&temporary, &candidate) {
                    Ok(()) => {
                        // Read from the open file: this is the copy itself, whatever has the name now.
                        return Ok((parent.join(candidate), Identity::of(&file.metadata()?)));
                    }
                    Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                    Err(error) => return Err(error),
                }
            }
            Err(refused("no unused name"))
        })();
        if saved.is_err() {
            let _ = folder.remove(&temporary);
        }
        saved
    }
}

#[cfg(test)]
#[path = "folder_watches_tests.rs"]
mod tests;
