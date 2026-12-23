use super::*;
use std::io::Write;

/// Prepares files at once by writing `prepared` as the copy, unless told otherwise.
#[derive(Default)]
struct FakePrepare {
    submitted: Mutex<Vec<(PathBuf, u32)>>,
    refusals: Mutex<Vec<SubmitError>>,
    progress: Mutex<Vec<Progress>>,
    /// Changes this file while the copy is being written.
    changes_while_copying: Mutex<Option<PathBuf>>,
    fails_copy: Mutex<bool>,
    finished: Mutex<usize>,
}

impl Prepare for FakePrepare {
    fn submit(&self, source: &Marker, _: &Pipeline, sequence: u32) -> Result<Job, SubmitError> {
        let path = &source.0;
        if let Some(refusal) = lock(&self.refusals).pop() {
            return Err(refusal);
        }
        lock(&self.submitted).push((path.to_path_buf(), sequence));
        let stem = path.file_stem().unwrap().to_string_lossy().into_owned();
        Ok(Job {
            id: stem,
            selection: "s".into(),
        })
    }

    fn progress(&self, job: &Job) -> Progress {
        let ready = Progress::Ready {
            artifact: "a".into(),
            name: format!("{}_prepared.png", job.id),
            bytes: 8,
        };
        lock(&self.progress).pop().unwrap_or(ready)
    }

    fn copy(&self, _: &str, _: u64, out: &mut File) -> io::Result<()> {
        out.write_all(b"prepared")?;
        if let Some(path) = lock(&self.changes_while_copying).take() {
            fs::write(path, "changed while copying")?;
        }
        if *lock(&self.fails_copy) {
            return Err(io::Error::other("cut short"));
        }
        Ok(())
    }

    fn finished(&self, _: &Job) {
        *lock(&self.finished) += 1;
    }
}

const PIPELINE: &str = "4f2a7c1e-8d3b-4e5f-9a6b-7c8d9e0f1a2b";

struct Fixture {
    base: PathBuf,
    folder: PathBuf,
    prepare: Arc<FakePrepare>,
    watches: FolderWatches,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.base);
    }
}

fn fixture(media: &str) -> Fixture {
    let base = std::env::temp_dir().join(format!("officekit-watch-{}", Uuid::new_v4()));
    let folder = base.join("incoming");
    fs::create_dir_all(&folder).unwrap();
    let folder = fs::canonicalize(folder).unwrap();
    let pipelines = base.join("media-pipelines.json");
    fs::write(
        &pipelines,
        json!([{ "id": PIPELINE, "name": "Clean", "media": media,
            "operations": [{ "operationId": "x", "options": {} }], "state": "paused" }])
        .to_string(),
    )
    .unwrap();
    let prepare = Arc::new(FakePrepare::default());
    let watches = FolderWatches::with_thread(prepare.clone(), Some(pipelines), false);
    Fixture {
        base,
        folder,
        prepare,
        watches,
    }
}

impl Fixture {
    fn add(&self) -> Uuid {
        let watch = self
            .watches
            .add(&self.folder, PIPELINE.parse().unwrap())
            .unwrap();
        watch["id"].as_str().unwrap().parse().unwrap()
    }

    fn poll(&self, id: Uuid, times: usize) {
        for _ in 0..times {
            self.watches.poll(id);
        }
    }

    fn write(&self, name: &str, content: &str) -> PathBuf {
        let path = self.folder.join(name);
        fs::write(&path, content).unwrap();
        path
    }

    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(&self.folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    fn watch(&self) -> Value {
        self.watches.list()[0].clone()
    }

    fn message(&self) -> String {
        self.watch()["lastOutcome"]["message"]
            .as_str()
            .unwrap_or_default()
            .to_string()
    }

    fn submissions(&self) -> usize {
        lock(&self.prepare.submitted).len()
    }
}

#[test]
fn only_new_settled_files_are_prepared_and_the_copy_takes_a_free_name() {
    let test = fixture("image");
    test.write("existing.png", "old");
    test.write("new_prepared.png", "the person's own file");
    let id = test.add();
    let watch = test.watch();
    assert_eq!(watch["folderName"], "incoming");
    assert_eq!(watch["pipelineName"], "Clean");
    assert!(!watch.to_string().contains(&*test.base.to_string_lossy()));

    test.write("new.png", "source");
    test.write("notes.txt", "not an image");
    test.poll(id, 1);
    assert_eq!(test.submissions(), 0, "one look is not settled");
    test.poll(id, 1);
    assert_eq!(test.submissions(), 1);
    assert_eq!(test.watches.remove(id), Err(WatchError::Busy));
    test.poll(id, 1);

    assert_eq!(
        test.names(),
        [
            "existing.png",
            "new.png",
            "new_prepared (2).png",
            "new_prepared.png",
            "notes.txt"
        ]
    );
    let read = |name: &str| fs::read_to_string(test.folder.join(name)).unwrap();
    assert_eq!(read("new_prepared (2).png"), "prepared");
    assert_eq!(read("new_prepared.png"), "the person's own file");
    assert_eq!(read("new.png"), "source");
    let watch = test.watch();
    assert_eq!(watch["processedCount"], 1);
    assert_eq!(watch["lastOutcome"]["state"], "ready");
    assert_eq!(watch["lastOutcome"]["filename"], "new.png");
    assert_eq!(watch["lastOutcome"]["outputName"], "new_prepared (2).png");
    assert_eq!(*lock(&test.prepare.finished), 1);

    // The copy is not prepared again, here or by a second watch on the same folder.
    test.poll(id, 4);
    assert_eq!(test.submissions(), 1);
    assert_eq!(test.watches.remove(id), Ok(()));
    assert_eq!(test.watches.list(), json!([]));
}

#[test]
fn a_copy_saved_by_one_watch_is_not_prepared_by_a_watch_on_the_outer_folder() {
    let test = fixture("image");
    let outer = test.add();
    let inner_folder = test.folder.join("inner");
    fs::create_dir(&inner_folder).unwrap();
    let inner = test
        .watches
        .add(&inner_folder, PIPELINE.parse().unwrap())
        .unwrap();
    let inner: Uuid = inner["id"].as_str().unwrap().parse().unwrap();
    test.watches.set_paused(outer, true).unwrap();
    fs::write(inner_folder.join("a.png"), "source").unwrap();
    test.poll(inner, 3);
    assert!(inner_folder.join("a_prepared.png").exists());
    test.watches.set_paused(outer, false).unwrap();
    test.poll(outer, 2);
    let submitted: Vec<_> = lock(&test.prepare.submitted)
        .iter()
        .map(|(path, _)| file_name(path))
        .collect();
    assert_eq!(submitted, ["a.png", "a.png"], "the source, not the copy");
}

#[test]
fn a_pause_stops_new_files_and_a_resume_picks_them_up() {
    let test = fixture("image");
    let id = test.add();
    let paused = test.watches.set_paused(id, true).unwrap();
    assert_eq!(paused["state"], "paused");
    test.write("later.png", "source");
    test.poll(id, 3);
    assert_eq!(test.submissions(), 0);
    let resumed = test.watches.set_paused(id, false).unwrap();
    assert_eq!(resumed["state"], "watching");
    test.poll(id, 3);
    assert!(test.folder.join("later_prepared.png").exists());
    let other = Uuid::new_v4();
    assert_eq!(
        test.watches.set_paused(other, true),
        Err(WatchError::Missing)
    );
    assert_eq!(test.watches.remove(other), Err(WatchError::Missing));
}

#[test]
fn a_recording_waits_for_five_unchanged_looks() {
    let test = fixture("video");
    let id = test.add();
    test.write("a.mov", "recording");
    test.poll(id, 4);
    test.write("a.mov", "recording, now finished");
    test.poll(id, 4);
    assert_eq!(test.submissions(), 0);
    test.poll(id, 1);
    assert_eq!(test.submissions(), 1);
}

#[test]
fn a_source_that_changes_is_never_published() {
    let test = fixture("image");
    let id = test.add();
    let source = test.write("a.png", "source");
    test.poll(id, 2);
    fs::write(&source, "changed before the copy").unwrap();
    test.poll(id, 1);
    assert_eq!(test.message(), SOURCE_CHANGED);
    assert_eq!(test.names(), ["a.png"]);

    // The changed file is a new one: it is prepared again, and this time changes during the copy.
    *lock(&test.prepare.changes_while_copying) = Some(source.clone());
    test.poll(id, 2);
    assert_eq!(test.message(), NOT_SAVED);
    assert_eq!(test.names(), ["a.png"], "no copy and no temporary file");
    assert_eq!(test.watch()["processedCount"], 0);
}

#[test]
fn a_copy_that_stops_midway_leaves_nothing_behind() {
    let test = fixture("image");
    let id = test.add();
    *lock(&test.prepare.fails_copy) = true;
    test.write("a.png", "source");
    test.poll(id, 5);
    assert_eq!(test.names(), ["a.png"]);
    assert_eq!(test.message(), NOT_SAVED);
    assert_eq!(test.submissions(), 1, "a failure is not repeated");
    assert_eq!(test.watches.remove(id), Ok(()));
}

#[test]
fn a_full_queue_is_reported_and_retried_and_the_sequence_only_counts_accepted_files() {
    let test = fixture("image");
    let id = test.add();
    lock(&test.prepare.refusals).push(SubmitError::QueueFull);
    test.write("a.png", "source");
    test.poll(id, 2);
    assert_eq!(test.watch()["lastOutcome"]["state"], "queued");
    assert_eq!(test.message(), QUEUE_FULL);
    test.poll(id, 3);
    test.write("b.png", "source");
    test.poll(id, 3);
    let sequences: Vec<u32> = lock(&test.prepare.submitted).iter().map(|s| s.1).collect();
    assert_eq!(sequences, [1, 2]);
    assert_eq!(test.watch()["processedCount"], 2);
}

#[test]
fn files_wait_quietly_while_python_is_away_and_a_forgotten_job_is_done_again() {
    let test = fixture("image");
    let id = test.add();
    lock(&test.prepare.refusals).push(SubmitError::Unavailable);
    test.write("a.png", "source");
    test.write("b.png", "source");
    test.poll(id, 2);
    assert_eq!(
        test.submissions(),
        0,
        "one failed request holds the rest back"
    );
    assert!(test.watch()["lastOutcome"].is_null());
    *lock(&test.prepare.progress) = vec![Progress::Lost, Progress::Lost];
    test.poll(id, 1);
    assert_eq!(test.submissions(), 2);
    test.poll(id, 3);
    assert_eq!(test.submissions(), 4);
    assert_eq!(test.watch()["processedCount"], 2);
}

#[test]
fn a_copy_lost_with_python_is_prepared_again() {
    let ready = || Progress::Ready {
        artifact: "a".into(),
        name: "a_prepared.png".into(),
        bytes: 8,
    };
    // Python ended after "ready": it has forgotten the job, or does not answer yet.
    for after in [Progress::Lost, Progress::Working] {
        let test = fixture("image");
        let id = test.add();
        test.write("a.png", "source");
        test.poll(id, 2);
        *lock(&test.prepare.fails_copy) = true;
        *lock(&test.prepare.progress) = vec![after, ready()];
        test.poll(id, 1);
        assert!(test.watch()["lastOutcome"].is_null());
        *lock(&test.prepare.fails_copy) = false;
        test.poll(id, 3);
        assert_eq!(test.submissions(), 2);
        assert_eq!(test.names(), ["a.png", "a_prepared.png"]);
        assert_eq!(test.watches.remove(id), Ok(()));
    }
}

#[test]
fn a_file_that_changed_before_its_job_settles_again_and_nothing_is_reported() {
    let test = fixture("image");
    let id = test.add();
    lock(&test.prepare.refusals).push(SubmitError::Changed);
    test.write("a.png", "source");
    test.poll(id, 2);
    assert_eq!(test.submissions(), 0);
    assert!(test.watch()["lastOutcome"].is_null());
    test.poll(id, 2);
    assert_eq!(test.submissions(), 1);
}

#[test]
fn a_watch_that_used_every_number_stops_before_the_next_file() {
    let test = fixture("image");
    let id = test.add();
    lock(&test.watches.0.watches).find(id).unwrap().sequence = MAX_FILES as u32;
    test.write("a.png", "source");
    test.poll(id, 3);
    assert_eq!(test.submissions(), 1, "the last number is used");
    test.write("b.png", "source");
    test.poll(id, 3);
    assert_eq!(test.submissions(), 1);
    assert_eq!(test.watch()["state"], "paused");
    assert_eq!(test.message(), TRACKING_FULL);
}

#[test]
fn a_file_that_keeps_ending_python_is_given_up() {
    let test = fixture("image");
    let id = test.add();
    *lock(&test.prepare.progress) = (0..10).map(|_| Progress::Lost).collect();
    test.write("a.png", "source");
    test.poll(id, 20);
    assert_eq!(test.submissions(), 3);
    assert_eq!(test.message(), NOT_PREPARED);
    assert_eq!(test.watches.remove(id), Ok(()));
}

#[test]
fn a_refused_or_failed_file_is_reported_once_and_working_jobs_wait() {
    let test = fixture("image");
    let id = test.add();
    lock(&test.prepare.refusals).push(SubmitError::Refused);
    *lock(&test.prepare.progress) = vec![Progress::Failed, Progress::Working];
    test.write("a.png", "source");
    test.write("b.png", "source");
    test.poll(id, 2);
    assert_eq!(test.watch()["lastOutcome"]["filename"], "a.png");
    test.poll(id, 1);
    assert_eq!(test.watches.remove(id), Err(WatchError::Busy));
    test.poll(id, 3);
    assert_eq!(test.watch()["lastOutcome"]["filename"], "b.png");
    assert_eq!(test.message(), NOT_PREPARED);
    assert_eq!(test.submissions(), 1);
    assert_eq!(test.watch()["recentOutcomes"].as_array().unwrap().len(), 2);
}

#[test]
fn a_replaced_folder_and_a_removed_pipeline_stop_the_work() {
    let test = fixture("image");
    let id = test.add();
    let moved = test.base.join("moved");
    fs::rename(&test.folder, &moved).unwrap();
    fs::create_dir(&test.folder).unwrap();
    test.write("a.png", "source");
    test.poll(id, 3);
    assert_eq!(test.message(), NO_ACCESS);
    assert_eq!(test.submissions(), 0);
    fs::remove_dir_all(&test.folder).unwrap();
    fs::rename(&moved, &test.folder).unwrap();

    let pipeline: Uuid = PIPELINE.parse().unwrap();
    assert!(test.watches.uses_pipeline(pipeline));
    assert!(!test.watches.uses_pipeline(id));
    let file = test.base.join("media-pipelines.json");
    fs::write(&file, "damaged").unwrap();
    test.poll(id, 1);
    assert_eq!(test.watch()["state"], "watching");
    assert_eq!(test.watch()["pipelineName"], "Unavailable pipeline");
    fs::write(&file, "[]").unwrap();
    test.poll(id, 1);
    assert_eq!(test.watch()["state"], "paused");
    assert_eq!(test.message(), PIPELINE_REMOVED);
}

#[test]
fn a_folder_or_pipeline_that_cannot_be_used_is_refused() {
    let test = fixture("image");
    let pipeline: Uuid = PIPELINE.parse().unwrap();
    let file = test.write("a.png", "source");
    for (path, pipeline) in [
        (file, pipeline),
        (test.base.join("missing"), pipeline),
        (test.folder.clone(), Uuid::new_v4()),
    ] {
        assert!(test.watches.add(&path, pipeline).is_err());
    }
    for _ in 0..MAX_WATCHES {
        test.add();
    }
    assert!(test.watches.add(&test.folder, pipeline).is_err());
}

#[test]
fn links_are_not_followed_and_only_the_last_outcomes_are_kept() {
    let test = fixture("image");
    let id = test.add();
    #[cfg(unix)]
    {
        let outside = test.base.join("outside");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("secret.png"), "source").unwrap();
        std::os::unix::fs::symlink(&outside, test.folder.join("link")).unwrap();
        std::os::unix::fs::symlink(outside.join("secret.png"), test.folder.join("b.png")).unwrap();
        test.poll(id, 3);
        assert_eq!(test.submissions(), 0);
    }
    for index in 0..12 {
        test.write(&format!("{index:02}.png"), "source");
    }
    test.poll(id, 3);
    let watch = test.watch();
    assert_eq!(watch["processedCount"], 12);
    let recent = watch["recentOutcomes"].as_array().unwrap();
    assert_eq!(recent.len(), MAX_OUTCOMES);
    assert_eq!(recent[9]["filename"], "11.png");
    assert_eq!(&recent[9], &watch["lastOutcome"]);
}

#[test]
fn the_watching_thread_ends_with_the_last_watch() {
    let test = fixture("image");
    let watches = FolderWatches::new(test.prepare.clone(), test.watches.0.pipelines.clone());
    let watch = watches
        .add(&test.folder, PIPELINE.parse().unwrap())
        .unwrap();
    assert!(lock(&watches.0.watches).is_thread_running);
    test.write("a.png", "source");
    let wait_for = |condition: &dyn Fn() -> bool| {
        let started = std::time::Instant::now();
        while !condition() && started.elapsed() < Duration::from_secs(15) {
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(condition());
    };
    wait_for(&|| watches.list()[0]["processedCount"] == 1);
    assert!(test.folder.join("a_prepared.png").exists());
    watches
        .remove(watch["id"].as_str().unwrap().parse().unwrap())
        .unwrap();
    wait_for(&|| !lock(&watches.0.watches).is_thread_running);
}

/// Needs a licensed Python API with a saved image pipeline that names its copies `%f-%i.{ext}`, and an empty
/// `incoming` folder in its home: `OFFICEKIT_LIVE_ADDR`, `_API_TOKEN`, `_GRANT`, `_HOME` and `_PIPELINE`.
#[test]
#[ignore = "needs a running Python API with ephemeral port and tokens"]
fn prepares_files_with_a_running_python() {
    let set = |name: &str| std::env::var(format!("OFFICEKIT_LIVE_{name}")).unwrap();
    let home = PathBuf::from(set("HOME"));
    let folder = home.join("incoming");
    let worker = crate::media_worker::MediaWorker {
        address: set("ADDR").parse().unwrap(),
        api_token: set("API_TOKEN"),
        native_token: set("GRANT"),
    };
    let pipelines = home.join("Library/Application Support/OfficeKit/media-pipelines.json");
    let watches = FolderWatches::new(Arc::new(worker), Some(pipelines));
    let watch = watches
        .add(&folder, set("PIPELINE").parse().unwrap())
        .unwrap();
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("icons");
    fs::copy(fixtures.join("32x32.png"), folder.join("first.png")).unwrap();
    fs::write(folder.join("broken.png"), "not an image").unwrap();
    let started = std::time::Instant::now();
    while started.elapsed() < Duration::from_secs(20) {
        let outcomes = watches.list()[0]["recentOutcomes"].clone();
        if outcomes.as_array().unwrap().len() == 2 {
            break;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    println!("{:#}", watches.list());
    assert_eq!(watches.list()[0]["processedCount"], 1);
    let copies: Vec<_> = fs::read_dir(&folder)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .filter(|name| name.starts_with("first-"))
        .collect();
    assert_eq!(copies.len(), 1, "{copies:?}");
    watches
        .remove(watch["id"].as_str().unwrap().parse().unwrap())
        .unwrap();
}

#[test]
fn numbered_names_keep_the_extension() {
    assert_eq!(numbered("a.png", 1), "a.png");
    assert_eq!(numbered("a.b.png", 2), "a.b (2).png");
    assert_eq!(numbered("plain", 3), "plain (3)");
}
