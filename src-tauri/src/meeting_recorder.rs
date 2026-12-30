//! Records a meeting (or a Voice Transcription recording) and transcribes it as it goes.
//!
//! Two threads: one takes audio from the capture every 200 ms and writes it to the recording's temporary folder
//! (`meeting_spool`), the other transcribes it in ten-second chunks. A slow or failed transcription therefore
//! never holds up the recording, and what failed is tried again from the saved audio.

use super::{
    decode_speech, dictation_quality, meeting_spool, meeting_turns, register_deferred_speech_model,
    report_speech_model_failure, speech_model, speech_model_available, transcription_watch,
    unix_now, update_install, DictationEngine, DictationRuntime,
};
use meeting_spool::{Audio, Meta, Owner, Piece};
use meeting_turns::{Line, Speaker};
use serde::Serialize;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{Receiver, TryRecvError};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

const CHUNK_FRAMES: u64 = meeting_spool::SAMPLE_RATE * 10;
/// Too short to hold a word, and the shortest audio the speech models accept.
const SHORTEST_SAMPLES: usize = meeting_spool::SAMPLE_RATE as usize * 3 / 10;
const POLL: Duration = Duration::from_millis(200);
const PROGRESS: Duration = Duration::from_millis(500);
/// Both sources deliver buffers many times a second, silence included, so this long without one is a fault.
const MISSING_SECONDS: f64 = 5.0;
/// Waits before each automatic restart of a source that stopped. After the last, the person can try again.
const RETRY_WAITS: [f64; 3] = [0.0, 4.0, 10.0];

unsafe extern "C" {
    fn officekit_dictation_stop_capture() -> i32;
    fn officekit_dictation_sample_count() -> u64;
    fn officekit_dictation_drain_meeting(
        microphone: *mut f32,
        system: *mut f32,
        capacity: u64,
    ) -> u64;
    fn officekit_dictation_meeting_source_age(source: i32) -> f64;
    fn officekit_dictation_restart_meeting_source(source: i32) -> i32;
}

/// One of the two sources of a call, numbered as the native capture numbers them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Microphone = 0,
    System = 1,
}

/// How a recording ended: `Stopped` keeps its transcript, `Abandoned` has nothing to report.
#[derive(Debug, PartialEq, Eq)]
enum End {
    Stopped,
    Abandoned,
}

/// Runs `step` until the recording ends; `step` gets the last audio on its last pass.
/// Only the channel ends the loop. The runtime's `meeting_recording` flag is cleared as Stop is sent, so
/// reading it here could end the thread before the last words were taken and the transcript saved.
/// A message sent before its sender is dropped is always received first.
fn recorder_loop(
    rx: &Receiver<Audio>,
    interval: Duration,
    mut step: impl FnMut(Option<Audio>),
) -> End {
    loop {
        thread::sleep(interval);
        match rx.try_recv() {
            Ok(last) => {
                step(Some(last));
                return End::Stopped;
            }
            Err(TryRecvError::Empty) => step(None),
            Err(TryRecvError::Disconnected) => return End::Abandoned,
        }
    }
}

/// Closes the capture and takes everything it still holds, the moments that were waiting for the other side of
/// the call included. Call with the runtime locked: another recording clears the capture's audio as it starts,
/// and it needs that lock to start.
pub fn stop_capture_and_take_audio() -> Audio {
    unsafe { officekit_dictation_stop_capture() };
    take_audio()
}

/// A stretch to transcribe. `audio` is set only when it could not be saved to disk.
struct Job {
    start: u64,
    frames: u64,
    audio: Option<Audio>,
}

/// Why a chunk has no transcript: `Model` means the speech model itself will not load, so none will.
#[derive(Debug, PartialEq)]
enum Failure<M> {
    Chunk,
    Model(M),
    /// The person stopped it. What was transcribed before stays.
    Stopped,
}

struct Finished<M> {
    pieces: Vec<Piece>,
    model: Option<M>,
    stopped: bool,
}

/// Transcribes jobs as they arrive, then tries the failed ones once more.
fn transcribe_jobs<M>(
    jobs: Receiver<Job>,
    directory: Option<&Path>,
    mut transcribe: impl FnMut(&Audio, u64) -> Result<Piece, Failure<M>>,
    mut done: impl FnMut(&Piece),
) -> Finished<M> {
    let mut finished = Finished {
        pieces: Vec::new(),
        model: None,
        stopped: false,
    };
    let mut failed = Vec::new();
    let mut run = |mut job: Job, finished: &mut Finished<M>| -> Option<Job> {
        let mut audio = match (&job.audio, directory) {
            (Some(audio), _) => audio.clone(),
            (None, Some(directory)) => {
                meeting_spool::read(directory, job.start, job.frames).unwrap_or_default()
            }
            (None, None) => Audio::default(),
        };
        if audio.frames() == 0 {
            return Some(job);
        }
        let result = transcribe(&audio, job.start);
        audio.wipe();
        match result {
            Ok(piece) => {
                if let Some(audio) = job.audio.as_mut() {
                    audio.wipe();
                }
                if let Some(directory) = directory {
                    let _ = meeting_spool::add_piece(directory, &piece);
                }
                done(&piece);
                finished.pieces.push(piece);
                None
            }
            Err(Failure::Chunk) => Some(job),
            Err(Failure::Model(model)) => {
                finished.model = Some(model);
                Some(job)
            }
            Err(Failure::Stopped) => {
                finished.stopped = true;
                Some(job)
            }
        }
    };
    for job in jobs {
        failed.extend(run(job, &mut finished));
        if finished.model.is_some() || finished.stopped {
            break;
        }
    }
    for job in failed {
        if finished.model.is_none() && !finished.stopped {
            run(job, &mut finished);
        }
    }
    finished.pieces.sort_by_key(|piece| piece.start);
    finished
}

/// Seconds of a recording of `total` frames that have no transcript.
fn failed_seconds(pieces: &[Piece], total: u64) -> u64 {
    meeting_spool::missing(pieces, total, u64::MAX)
        .iter()
        .map(|(_, frames)| frames)
        .sum::<u64>()
        .div_ceil(meeting_spool::SAMPLE_RATE)
}

/// Whether trying again can still help: a stretch without a transcript has audio among the first `saved` frames.
fn can_retry(pieces: &[Piece], total: u64, saved: u64) -> bool {
    !meeting_spool::missing(pieces, total.min(saved), u64::MAX).is_empty()
}

fn transcript(pieces: &[Piece], owner: Owner) -> String {
    let lines = pieces.iter().flat_map(|piece| &piece.lines);
    written(lines.map(|line| (line, line.text.as_str())), owner)
}

fn translation(pieces: &[Piece], owner: Owner) -> Option<String> {
    let lines = pieces.iter().flat_map(|piece| &piece.lines);
    let translated = lines.filter_map(|line| Some((line, line.translated.as_deref()?)));
    let text = written(translated, owner);
    (!text.is_empty()).then_some(text)
}

/// A meeting is written as timed lines, a voice recording as plain text.
fn written<'a>(lines: impl Iterator<Item = (&'a Line, &'a str)>, owner: Owner) -> String {
    match owner {
        Owner::Meeting => meeting_turns::transcript(lines),
        Owner::Voice => lines
            .map(|(_, text)| text.trim())
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
            .join(" "),
    }
}

/// One turn's own audio, already known to be speech, and where it starts and ends in the stretch it was cut from.
struct Part {
    speaker: Option<Speaker>,
    range: Range<usize>,
    samples: Vec<f32>,
}

/// What to transcribe in a stretch: each side's turns in a meeting with both sides, otherwise all that was said.
/// Silence, or a sound too short to be a word, leaves nothing.
fn parts(audio: &Audio, owner: Owner) -> Vec<Part> {
    if owner == Owner::Voice || audio.system.is_empty() {
        let mut samples = audio.mixed();
        let range = dictation_quality::trim_silence(&samples).range;
        let part = (range.len() >= SHORTEST_SAMPLES).then(|| Part {
            speaker: None,
            samples: samples[range.clone()].to_vec(),
            range,
        });
        samples.fill(0.0);
        return part.into_iter().collect();
    }
    // Judged on the whole stretch, whose quiet parts show how loud speech is. A turn on its own has little quiet left,
    // so judging it again could call soft speech noise.
    meeting_turns::turns(audio)
        .into_iter()
        .filter(|turn| turn.range.len() >= SHORTEST_SAMPLES)
        .map(|turn| {
            let side = match turn.speaker {
                Speaker::You => &audio.microphone,
                Speaker::Others => &audio.system,
            };
            Part {
                speaker: Some(turn.speaker),
                samples: side[turn.range.clone()].to_vec(),
                range: turn.range,
            }
        })
        .collect()
}

/// Empties what the microphone only picked up from the speakers.
fn drop_echo(parts: &[Part], texts: &mut [String]) {
    for index in 0..parts.len() {
        if parts[index].speaker != Some(Speaker::You) {
            continue;
        }
        let played: Vec<&str> = parts
            .iter()
            .zip(texts.iter())
            .filter(|(part, _)| {
                part.speaker == Some(Speaker::Others)
                    && meeting_turns::overlap(&part.range, &parts[index].range)
            })
            .map(|(_, text)| text.as_str())
            .collect();
        if !played.is_empty() {
            texts[index] = meeting_turns::without_echo(&texts[index], &played.join(" "));
        }
    }
}

/// Whether a source is delivering, from the seconds since its last buffer (negative: not recorded).
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum SideState {
    Off,
    Ok,
    Missing,
}

fn side_state(age: f64) -> SideState {
    if age < 0.0 {
        SideState::Off
    } else if age < MISSING_SECONDS {
        SideState::Ok
    } else {
        SideState::Missing
    }
}

/// When to restart a source that stopped by itself.
#[derive(Default)]
struct Retries {
    made: usize,
    last_at: f64,
    /// A restarted source may stop again at once, so it stays reported as missing until it has lasted.
    missing: bool,
}

impl Retries {
    /// Takes the seconds since the source's last buffer, `at` seconds into the recording; returns what to show and
    /// whether to restart. An infinite age means the person stopped the source, so only they start it again.
    fn step(&mut self, age: f64, at: f64) -> (SideState, bool) {
        match side_state(age) {
            SideState::Missing => {
                self.missing = true;
                let due = age.is_finite()
                    && RETRY_WAITS
                        .get(self.made)
                        .is_some_and(|wait| at - self.last_at >= *wait);
                if due {
                    self.made += 1;
                    self.last_at = at;
                }
                (SideState::Missing, due)
            }
            SideState::Ok if self.missing && at - self.last_at < MISSING_SECONDS => {
                (SideState::Missing, false)
            }
            state => {
                *self = Self::default();
                (state, false)
            }
        }
    }
}

/// Loudness from 0 to 1 on a scale that fills the meter at normal speech.
fn level(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let mean = samples.iter().map(|sample| sample * sample).sum::<f32>() / samples.len() as f32;
    (mean.sqrt() * 6.0).min(1.0)
}

#[derive(Clone, Serialize)]
struct Progress {
    /// The person's own notes are kept under it, so a crash cannot mix up two meetings.
    recording_id: String,
    duration_seconds: f64,
    microphone_level: f32,
    system_level: f32,
    microphone: SideState,
    system: SideState,
    /// False when the recording could not be saved as it goes, so a crash would lose it.
    recoverable: bool,
}

#[derive(Clone, Serialize)]
struct Chunk {
    text: String,
    translated_text: Option<String>,
    owner: Owner,
}

/// A finished recording. The page saves the transcript, then deletes `recording_id`.
#[derive(Clone, Serialize)]
pub struct Stopped {
    duration_seconds: f64,
    text: String,
    translated_text: Option<String>,
    recording_id: Option<String>,
    /// Seconds that could not be transcribed.
    failed_seconds: u64,
    /// Some of them have saved audio, which is kept so they can be tried again.
    can_retry: bool,
    owner: Owner,
}

static BUSY: AtomicBool = AtomicBool::new(false);
static ACTIVE: Mutex<Option<String>> = Mutex::new(None);

/// Held while a recording runs or its last words are being transcribed: the page shows one at a time.
pub struct Busy;

impl Busy {
    pub fn take() -> Option<Self> {
        // Built only when it was free: a guard made and dropped here would free the running recording.
        (!BUSY.swap(true, Ordering::SeqCst)).then(|| Self)
    }
}

/// Whether a recording runs or its last words are still being transcribed. Those words need the loaded model and
/// the language they were spoken in, so neither changes until this is false.
pub fn busy() -> bool {
    BUSY.load(Ordering::SeqCst)
}

impl Drop for Busy {
    fn drop(&mut self) {
        set_active(None);
        BUSY.store(false, Ordering::SeqCst);
    }
}

fn set_active(id: Option<String>) {
    *ACTIVE.lock().unwrap_or_else(PoisonError::into_inner) = id;
}

/// Runs `work` with the recording in progress, which cannot change until it returns. Folders are deleted only in
/// here, and one is made or opened only after `set_active`: a recording that starts meanwhile waits.
fn with_active<T>(work: impl FnOnce(Option<&str>) -> T) -> T {
    let active = ACTIVE.lock().unwrap_or_else(PoisonError::into_inner);
    work(active.as_deref())
}

fn root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|directory| directory.join("meeting-recovery"))
        .map_err(|_| "The recording folder is unavailable".to_string())
}

/// The temporary copy of a new recording. None when it cannot be made: the recording still runs, from memory.
fn open_spool(
    app: &tauri::AppHandle,
    id: &str,
    owner: Owner,
    dual: bool,
) -> Option<meeting_spool::Writer> {
    let root = root(app).ok()?;
    let meta = Meta {
        started_at: unix_now()?,
        owner,
        channels: if dual { 2 } else { 1 },
    };
    let parent = root.parent()?;
    meeting_spool::Writer::create(&root, id, meta, update_install::free_bytes(parent)).ok()
}

type Engine = Arc<Mutex<speech_model::SpeechModel<DictationEngine>>>;

/// Transcribes one stretch with the current speech settings. The runtime is locked only to read them, so Stop
/// never waits for a transcription.
fn transcribe_chunk(
    app: &tauri::AppHandle,
    audio: &Audio,
    start: u64,
    owner: Owner,
    live: Option<&transcription_watch::Live>,
) -> Result<Piece, Failure<(Engine, String)>> {
    let runtime = app.state::<DictationRuntime>();
    let (engine, model, language, translate, hints) = {
        let current = runtime.0.lock().map_err(|_| Failure::Chunk)?;
        (
            current.engine.clone().ok_or(Failure::Chunk)?,
            current.model,
            current.spoken_language.clone(),
            current.translate_to_english,
            dictation_quality::decode_hints(&current.vocabulary_terms, None),
        )
    };
    let mut parts = parts(audio, owner);
    let mut lines = Ok(Vec::new());
    let mut problem = None;
    if !parts.is_empty() {
        let mut loaded = engine.lock().map_err(|_| Failure::Chunk)?;
        let run = |samples: &[f32], to_english: bool| {
            let language = language.as_deref();
            decode_speech(
                &mut loaded,
                model,
                samples,
                to_english,
                language,
                &hints,
                live,
            )
        };
        lines = say(&parts, start, translate, run);
        problem = loaded.error().map(str::to_owned);
    }
    for part in &mut parts {
        part.samples.fill(0.0);
    }
    if let Some(problem) = problem {
        return Err(Failure::Model((engine, problem)));
    }
    if live.is_some_and(|live| live.watch.stopped()) {
        return Err(Failure::Stopped);
    }
    Ok(Piece {
        start,
        frames: audio.frames(),
        lines: lines.map_err(|_| Failure::Chunk)?,
    })
}

/// Transcribes each part, drops echoes, then translates what is left.
fn say(
    parts: &[Part],
    start: u64,
    translate: bool,
    mut run: impl FnMut(&[f32], bool) -> Result<String, String>,
) -> Result<Vec<Line>, String> {
    let mut texts = Vec::with_capacity(parts.len());
    for part in parts {
        texts.push(run(&part.samples, false)?.trim().to_string());
    }
    let heard = texts.clone();
    drop_echo(parts, &mut texts);
    let mut translations = Vec::with_capacity(parts.len());
    for (part, text) in parts.iter().zip(&texts) {
        translations.push(if translate && !text.is_empty() {
            run(&part.samples, true).unwrap_or_default()
        } else {
            String::new()
        });
    }
    // A turn that was partly an echo is translated from its whole audio, so the echo is dropped there too. If that
    // would leave nothing, the reply is worth more than a clean line.
    let mut clean = translations.clone();
    drop_echo(parts, &mut clean);
    for (index, clean) in clean.into_iter().enumerate() {
        if texts[index] != heard[index] && !clean.is_empty() {
            translations[index] = clean;
        }
    }
    let mut lines = Vec::new();
    for ((part, text), translated) in parts.iter().zip(texts).zip(translations) {
        if text.is_empty() {
            continue;
        }
        lines.push(Line {
            at: start + part.range.start as u64,
            speaker: part.speaker,
            text,
            translated: (!translated.trim().is_empty()).then_some(translated),
        });
    }
    Ok(lines)
}

fn take_audio() -> Audio {
    let count = unsafe { officekit_dictation_sample_count() };
    let mut microphone = vec![0.0_f32; count as usize];
    let mut system = vec![0.0_f32; count as usize];
    let taken = if count == 0 {
        0
    } else {
        unsafe {
            officekit_dictation_drain_meeting(microphone.as_mut_ptr(), system.as_mut_ptr(), count)
        }
    } as usize;
    microphone.truncate(taken);
    system.truncate(taken);
    Audio { microphone, system }
}

/// What the capture holds now, or nothing once Stop has taken the rest: from then on it may belong to a dictation.
fn poll_audio(app: &tauri::AppHandle) -> Audio {
    match app.state::<DictationRuntime>().0.lock() {
        Ok(current) if current.meeting_recording => take_audio(),
        _ => Audio::default(),
    }
}

/// Starts the recorder thread. The caller has already started the capture.
pub fn spawn(
    app: tauri::AppHandle,
    rx: Receiver<Audio>,
    busy: Busy,
    owner: Owner,
    dual: bool,
) -> std::io::Result<()> {
    thread::Builder::new()
        .name("officekit-meeting-recorder".into())
        .spawn(move || record(app, rx, busy, owner, dual))
        .map(|_| ())
}

fn record(app: tauri::AppHandle, rx: Receiver<Audio>, busy: Busy, owner: Owner, dual: bool) {
    let started = Instant::now();
    let id = uuid::Uuid::new_v4().to_string();
    // Named before its folder exists, so the hourly sweep never takes a folder that is still being made.
    set_active(Some(id.clone()));
    let mut spool = open_spool(&app, &id, owner, dual);
    let directory = spool.as_ref().map(|spool| spool.directory().to_path_buf());
    let (jobs, queue) = std::sync::mpsc::channel::<Job>();
    let worker_app = app.clone();
    let worker_directory = directory.clone();
    let worker = thread::Builder::new()
        .name("officekit-meeting-transcriber".into())
        .spawn(move || {
            let finished = transcribe_jobs(
                queue,
                worker_directory.as_deref(),
                |audio, start| transcribe_chunk(&worker_app, audio, start, owner, None),
                |piece| {
                    let piece = std::slice::from_ref(piece);
                    let text = transcript(piece, owner);
                    if !text.is_empty() {
                        let translated_text = translation(piece, owner);
                        let _ = worker_app.emit(
                            "dictation-meeting-chunk",
                            Chunk {
                                text,
                                translated_text,
                                owner,
                            },
                        );
                    }
                },
            );
            // Said at once, not when the meeting ends: it stops the recording, whose saved audio can be finished
            // once the model works again.
            if let Some((engine, problem)) = &finished.model {
                let elapsed = started.elapsed().as_secs_f64();
                report_speech_model_failure(&worker_app, engine, problem, elapsed);
            }
            finished.pieces
        });

    let mut elapsed = 0.0;
    let mut shown = Instant::now();
    let mut pending = Audio::default();
    let mut pending_saved = true;
    let mut next_start = 0_u64;
    let mut levels = (0.0_f32, 0.0_f32);
    let mut retries = [Retries::default(), Retries::default()];
    let end = recorder_loop(&rx, POLL, |last| {
        elapsed = started.elapsed().as_secs_f64();
        let is_last = last.is_some();
        // The last pass has only what Stop handed over: the capture may already belong to a dictation.
        let mut audio = last.unwrap_or_else(|| poll_audio(&app));
        if !dual {
            audio.system.clear();
        }
        if audio.frames() > 0 {
            levels = (level(&audio.microphone), level(&audio.system));
            let free = directory.as_deref().and_then(update_install::free_bytes);
            let saved = spool
                .as_mut()
                .is_some_and(|spool| spool.append(&audio, free).is_ok());
            if !saved {
                // From here on the recording lives in memory; what was saved stays readable.
                spool = None;
                pending_saved = false;
            }
            pending.append(&audio);
            audio.wipe();
        }
        if pending.frames() >= CHUNK_FRAMES || (is_last && pending.frames() > 0) {
            let frames = pending.frames();
            let audio = (!pending_saved).then(|| pending.clone());
            if let (false, Some(directory)) = (pending_saved, &directory) {
                let _ = meeting_spool::note_extent(directory, next_start + frames);
            }
            let _ = jobs.send(Job {
                start: next_start,
                frames,
                audio,
            });
            next_start += frames;
            pending.wipe();
            pending_saved = spool.is_some();
        }
        if is_last {
            return;
        }
        let mut states = [SideState::Off; 2];
        for (index, source) in [Source::Microphone, Source::System].into_iter().enumerate() {
            let age = unsafe { officekit_dictation_meeting_source_age(source as i32) };
            let (state, restart) = retries[index].step(age, elapsed);
            states[index] = state;
            if restart {
                let _ = unsafe { officekit_dictation_restart_meeting_source(source as i32) };
            }
        }
        if shown.elapsed() >= PROGRESS {
            shown = Instant::now();
            let _ = app.emit(
                "dictation-meeting-progress",
                Progress {
                    recording_id: id.clone(),
                    duration_seconds: elapsed,
                    microphone_level: levels.0,
                    system_level: levels.1,
                    microphone: states[0],
                    system: states[1],
                    recoverable: spool.is_some(),
                },
            );
            levels = (0.0, 0.0);
        }
    });
    pending.wipe();
    drop(spool);
    drop(jobs);
    let pieces = worker
        .ok()
        .and_then(|worker| worker.join().ok())
        .unwrap_or_default();
    if end == End::Stopped {
        let saved = directory
            .as_deref()
            .and_then(|directory| meeting_spool::total_frames(directory).ok())
            .unwrap_or(0);
        // Before the page hears of it: it deletes the recording once the transcript is saved.
        drop(busy);
        let _ = app.emit(
            "dictation-meeting-stopped",
            Stopped {
                duration_seconds: elapsed,
                text: transcript(&pieces, owner),
                translated_text: translation(&pieces, owner),
                recording_id: directory.map(|_| id),
                failed_seconds: failed_seconds(&pieces, next_start),
                can_retry: can_retry(&pieces, next_start, saved),
                owner,
            },
        );
    }
}

/// Deletes unfinished recordings that are too old, now and then every hour.
pub fn start_sweeper(app: &tauri::AppHandle) {
    let Ok(root) = root(app) else { return };
    let _ = thread::Builder::new()
        .name("meeting-recovery-sweep".into())
        .spawn(move || loop {
            if let Some(now) = unix_now() {
                with_active(|active| meeting_spool::sweep(&root, active, now));
            }
            thread::sleep(Duration::from_secs(60 * 60));
        });
}

/// Recordings that were interrupted, for the "was interrupted" line.
pub fn interrupted(app: &tauri::AppHandle) -> Result<Vec<meeting_spool::Interrupted>, String> {
    // The id in progress is unknown for a moment as a recording starts, so nothing is offered while one runs.
    if BUSY.load(Ordering::SeqCst) {
        return Ok(Vec::new());
    }
    Ok(meeting_spool::interrupted(&root(app)?, None))
}

pub fn delete(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    let root = root(app)?;
    with_active(|active| {
        if active == Some(id) {
            return Err("This recording is still in progress".into());
        }
        meeting_spool::remove(&root, id)
            .map_err(|_| "The recording could not be deleted".to_string())
    })
}

/// Finishes the transcript of an interrupted recording, keeping what was already transcribed.
pub fn finish_interrupted(app: &tauri::AppHandle, id: &str) -> Result<Stopped, String> {
    const GONE: &str = "This recording is no longer available";
    let _busy = Busy::take()
        .ok_or("Another recording is still in progress. Try again when it has finished")?;
    // Before the folder is opened, so it is not deleted while it is being read. `_busy` clears it again.
    set_active(Some(id.to_string()));
    let directory = meeting_spool::folder(&root(app)?, id).ok_or(GONE)?;
    let meta = meeting_spool::meta(&directory).map_err(|_| GONE)?;
    let mut pieces = meeting_spool::pieces(&directory);
    let saved = meeting_spool::total_frames(&directory).map_err(|_| GONE)?;
    let total = meeting_spool::recorded_frames(&directory, &pieces).map_err(|_| GONE)?;
    {
        let runtime = app.state::<DictationRuntime>();
        let mut current = runtime
            .0
            .lock()
            .map_err(|_| "Dictation state is unavailable")?;
        register_deferred_speech_model(&mut current)?;
        if !speech_model_available(&current) {
            return Err(
                "Prepare the local speech model in Settings › Dictation, then try again".into(),
            );
        }
    }
    let running = transcription_watch::begin(app)?;
    let watch = running.watch();
    let (jobs, queue) = std::sync::mpsc::channel();
    let mut done = total;
    for (start, frames) in meeting_spool::missing(&pieces, total, CHUNK_FRAMES) {
        done -= frames.min(done);
        let _ = jobs.send(Job {
            start,
            frames,
            audio: None,
        });
    }
    drop(jobs);
    let finished = transcribe_jobs(
        queue,
        Some(&directory),
        |audio, start| {
            // The empty range: Whisper starts from nought again for each turn, so only whole stretches are counted.
            let live = transcription_watch::Live {
                watch: Arc::clone(watch),
                step: transcription_watch::Step::Transcribing,
                range: done..done,
                total,
            };
            live.percent(0);
            let result = transcribe_chunk(app, audio, start, meta.owner, Some(&live));
            if result.is_ok() {
                done += audio.frames();
                watch.done(live.step, done, total);
            }
            result
        },
        |_| {},
    );
    if finished.stopped || watch.stopped() {
        return Err(transcription_watch::STOPPED.into());
    }
    if finished.model.is_some() {
        return Err("The speech model could not be loaded. The recording is still saved".into());
    }
    pieces.extend(finished.pieces);
    pieces.sort_by_key(|piece| piece.start);
    Ok(Stopped {
        duration_seconds: total as f64 / meeting_spool::SAMPLE_RATE as f64,
        text: transcript(&pieces, meta.owner),
        translated_text: translation(&pieces, meta.owner),
        recording_id: Some(id.to_string()),
        failed_seconds: failed_seconds(&pieces, total),
        can_retry: can_retry(&pieces, total, saved),
        owner: meta.owner,
    })
}

/// Restarts a source on request ("Try again").
pub fn restart(source: Source) -> Result<(), String> {
    match unsafe { officekit_dictation_restart_meeting_source(source as i32) } {
        0 => Ok(()),
        1 => Err("No recording is in progress".into()),
        _ => Err(match source {
            Source::Microphone => "The microphone could not be started. Check it in macOS Sound settings",
            Source::System => "This Mac’s audio could not be started. Check Screen & System Audio Recording in System Settings",
        }
        .into()),
    }
}

/// Where a recording started outside the page takes its sound from: both sides of the call when allowed.
pub fn native_source(screen_recording_allowed: bool) -> &'static str {
    if screen_recording_allowed {
        "dual"
    } else {
        "microphone"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stop_during_a_busy_pass_still_takes_the_last_words() {
        let tail = Audio {
            microphone: vec![0.5; 6_400],
            system: vec![0.25; 6_400],
        };
        let (tx, rx) = std::sync::mpsc::channel();
        let mut stop = Some(tx);
        let mut passes = Vec::new();
        // Stop lands while the second pass is busy; its sender is gone by the next pass.
        let end = recorder_loop(&rx, Duration::ZERO, |last| {
            passes.push(last);
            if passes.len() == 2 {
                stop.take().unwrap().send(tail.clone()).unwrap();
            }
        });
        assert_eq!(end, End::Stopped);
        assert_eq!(
            passes,
            [None, None, Some(tail)],
            "one last pass gets the rest"
        );
    }

    #[test]
    fn a_failed_recording_ends_without_reporting_a_saved_meeting() {
        let (tx, rx) = std::sync::mpsc::channel();
        drop(tx);
        let end = recorder_loop(&rx, Duration::ZERO, |_| panic!("nothing is left to take"));
        assert_eq!(end, End::Abandoned);
    }

    fn job(start: u64, frames: usize) -> Job {
        Job {
            start,
            frames: frames as u64,
            audio: Some(Audio {
                microphone: vec![0.5; frames],
                system: Vec::new(),
            }),
        }
    }

    fn queue(jobs: Vec<Job>) -> Receiver<Job> {
        let (tx, rx) = std::sync::mpsc::channel();
        for job in jobs {
            tx.send(job).unwrap();
        }
        rx
    }

    #[test]
    fn stopping_keeps_what_was_done_and_tries_nothing_again() {
        let jobs = queue(vec![job(0, 10), job(10, 10), job(20, 10), job(30, 10)]);
        let mut asked = Vec::new();
        let finished = transcribe_jobs(
            jobs,
            None,
            |audio, start| {
                asked.push(start);
                match start {
                    0 => Err(Failure::<()>::Chunk),
                    20 => Err(Failure::Stopped),
                    _ => Ok(said(audio, start)),
                }
            },
            |_| {},
        );
        assert!(finished.stopped);
        assert_eq!(asked, [0, 10, 20], "the failed stretch is not tried again");
        assert_eq!(finished.pieces.len(), 1);
        assert_eq!(finished.pieces[0].start, 10);
    }

    fn said(audio: &Audio, start: u64) -> Piece {
        Piece {
            start,
            frames: audio.frames(),
            lines: vec![line(start, None, &format!("part {start}"), None)],
        }
    }

    fn line(at: u64, speaker: Option<Speaker>, text: &str, translated: Option<&str>) -> Line {
        Line {
            at,
            speaker,
            text: text.into(),
            translated: translated.map(Into::into),
        }
    }

    #[test]
    fn a_failed_chunk_is_tried_again_and_lands_in_its_place() {
        let mut failures = 1;
        let mut shown = Vec::new();
        let finished = transcribe_jobs::<()>(
            queue(vec![job(0, 10), job(10, 10), job(20, 10)]),
            None,
            |audio, start| {
                if start == 10 && failures > 0 {
                    failures -= 1;
                    return Err(Failure::Chunk);
                }
                Ok(said(audio, start))
            },
            |piece| shown.push(piece.start),
        );
        assert_eq!(shown, [0, 20, 10], "live words do not wait for the retry");
        assert_eq!(
            transcript(&finished.pieces, Owner::Voice),
            "part 0 part 10 part 20"
        );
        assert_eq!(failed_seconds(&finished.pieces, 30), 0);
    }

    #[test]
    fn a_chunk_that_keeps_failing_is_counted_and_the_rest_is_kept() {
        let finished = transcribe_jobs::<()>(
            queue(vec![job(0, 10), job(10, 7)]),
            None,
            |audio, start| {
                if start == 10 {
                    Err(Failure::Chunk)
                } else {
                    Ok(said(audio, start))
                }
            },
            |_| {},
        );
        assert_eq!(
            failed_seconds(&finished.pieces, 17),
            1,
            "any part of a second is said"
        );
        assert_eq!(failed_seconds(&finished.pieces, 10 + 16_001), 2);
        assert_eq!(transcript(&finished.pieces, Owner::Voice), "part 0");
    }

    #[test]
    fn trying_again_is_offered_only_for_audio_that_was_saved() {
        let heard = |start, frames| Piece {
            start,
            frames,
            lines: Vec::new(),
        };
        // Saving stopped at 10 of 30; 10 to 20 was never transcribed.
        let pieces = [heard(0, 10), heard(20, 10)];
        assert_eq!(failed_seconds(&pieces, 30), 1);
        assert!(!can_retry(&pieces, 30, 10), "that audio is gone");
        assert!(can_retry(&pieces, 30, 11), "part of it was saved");
        assert!(can_retry(&pieces[1..], 30, 10));
        assert!(!can_retry(&pieces, 30, 0), "nothing was saved");
    }

    #[test]
    fn a_recording_that_starts_waits_until_old_folders_are_deleted() {
        let (events, seen) = std::sync::mpsc::channel();
        let starting = with_active(|_| {
            let started = events.clone();
            let starting = thread::spawn(move || {
                set_active(None);
                started.send("started").unwrap();
            });
            thread::sleep(Duration::from_millis(50));
            events.send("swept").unwrap();
            starting
        });
        starting.join().unwrap();
        assert_eq!(seen.recv(), Ok("swept"));
        assert_eq!(seen.recv(), Ok("started"));
    }

    #[test]
    fn a_model_that_will_not_load_stops_at_once() {
        let mut calls = 0;
        let finished = transcribe_jobs(
            queue(vec![job(0, 10), job(10, 10)]),
            None,
            |_, _| {
                calls += 1;
                Err(Failure::Model("broken"))
            },
            |_| {},
        );
        assert_eq!((calls, finished.model), (1, Some("broken")));
    }

    #[test]
    fn saved_audio_is_read_from_disk_and_its_text_is_saved_beside_it() {
        let root = std::env::temp_dir().join(format!("officekit-recorder-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let meta = Meta {
            started_at: 1,
            owner: Owner::Meeting,
            channels: 1,
        };
        let id = "7d9f2c1e-52ab-4c3d-9e8f-0123456789ab";
        let mut writer = meeting_spool::Writer::create(&root, id, meta, None).unwrap();
        writer
            .append(job(0, 30).audio.as_ref().unwrap(), None)
            .unwrap();
        let on_disk = |start, frames| Job {
            start,
            frames,
            audio: None,
        };
        let finished = transcribe_jobs::<()>(
            // The last job lies past the end of the file, so there is nothing to transcribe.
            queue(vec![on_disk(0, 10), on_disk(10, 20), on_disk(30, 5)]),
            Some(writer.directory()),
            |audio, start| Ok(said(audio, start)),
            |_| {},
        );
        assert_eq!(finished.pieces.len(), 2);
        assert_eq!(finished.pieces[1].frames, 20);
        assert_eq!(failed_seconds(&finished.pieces, 35), 1);
        assert_eq!(meeting_spool::pieces(writer.directory()), finished.pieces);
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn silence_is_skipped_in_the_transcript_and_the_translation() {
        let piece = |lines: Vec<Line>| Piece {
            start: 0,
            frames: 1,
            lines,
        };
        let pieces = [
            piece(vec![line(0, None, " hola ", Some("hello"))]),
            piece(Vec::new()),
            piece(vec![line(16_000, None, "mundo", Some("world"))]),
        ];
        assert_eq!(transcript(&pieces, Owner::Voice), "hola mundo");
        assert_eq!(
            translation(&pieces, Owner::Voice).as_deref(),
            Some("hello world")
        );
        assert_eq!(translation(&pieces[1..2], Owner::Voice), None);
        assert_eq!(transcript(&pieces, Owner::Meeting), "[00:00] hola mundo");
        assert_eq!(
            translation(&pieces, Owner::Meeting).as_deref(),
            Some("[00:00] hello world")
        );
    }

    /// Two seconds of quiet with a tone from `from` to `to` tenths of a second.
    fn tone(from: usize, to: usize) -> Vec<f32> {
        (0..32_000)
            .map(|at| {
                let on = (from..to).contains(&(at / 1_600));
                (at as f32 * 0.17).sin() * if on { 0.3 } else { 0.0005 }
            })
            .collect()
    }

    #[test]
    fn a_call_is_transcribed_side_by_side_with_the_time_of_each_turn() {
        let audio = Audio {
            microphone: tone(12, 18),
            system: tone(3, 9),
        };
        let parts = parts(&audio, Owner::Meeting);
        assert_eq!(parts.len(), 2);
        let mut answers = ["Ship on Friday?", "Yes, let's", "¿?", "Sí"].into_iter();
        let mut asked = Vec::new();
        let lines = say(&parts, 160_000, true, |samples, to_english| {
            asked.push((samples.len(), to_english));
            Ok(answers.next().unwrap().to_string())
        })
        .unwrap();
        assert_eq!(
            asked.iter().map(|call| call.1).collect::<Vec<_>>(),
            [false, false, true, true]
        );
        assert!(asked[0].0 < 20_000, "only the turn's own audio is decoded");
        assert_eq!(lines[0].speaker, Some(Speaker::Others));
        assert_eq!(lines[0].at, 160_000 + parts[0].range.start as u64);
        assert_eq!(lines[1].speaker, Some(Speaker::You));
        assert_eq!(lines[1].translated.as_deref(), Some("Sí"));
    }

    #[test]
    fn an_echo_from_the_speakers_is_neither_written_nor_translated() {
        let audio = Audio {
            microphone: tone(3, 9),
            system: tone(3, 9),
        };
        let parts = parts(&audio, Owner::Meeting);
        let mut calls = 0;
        let lines = say(&parts, 0, true, |_, _| {
            calls += 1;
            Ok("Can we ship on Friday".into())
        })
        .unwrap();
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].speaker, Some(Speaker::Others));
        assert_eq!(calls, 3, "two sides, one translation");
        assert!(say(&parts, 0, false, |_, _| Err("decoder".into())).is_err());
    }

    #[test]
    fn a_reply_after_an_echo_is_kept_and_translated_without_the_echo() {
        let audio = Audio {
            microphone: tone(3, 9),
            system: tone(3, 9),
        };
        let parts = parts(&audio, Owner::Meeting);
        let others = usize::from(parts[0].speaker != Some(Speaker::Others));
        let mut say_with = |reply_in_english: &str| {
            let mut texts = [""; 2];
            texts[others] = "¿Lo enviamos hoy mismo?";
            texts[1 - others] = "¿Lo enviamos hoy mismo? No, todavía no.";
            let mut english = [""; 2];
            english[others] = "Do we ship it today?";
            english[1 - others] = reply_in_english;
            let mut answers = texts.into_iter().chain(english);
            say(&parts, 0, true, |_, _| Ok(answers.next().unwrap().into())).unwrap()
        };
        let lines = say_with("Do we ship it today? No, not yet.");
        assert_eq!(lines[1 - others].speaker, Some(Speaker::You));
        assert_eq!(lines[1 - others].text, "No, todavía no.");
        let translated = |lines: &[Line], index: usize| lines[index].translated.clone().unwrap();
        assert_eq!(translated(&lines, 1 - others), "No, not yet.");
        assert_eq!(translated(&lines, others), "Do we ship it today?");
        let lines = say_with("Do we ship it today?");
        assert_eq!(translated(&lines, 1 - others), "Do we ship it today?");
    }

    #[test]
    fn a_soft_turn_after_a_long_silence_is_still_transcribed() {
        // Seven seconds of silence, then three of soft, even speech: on its own the turn looks like steady noise.
        let soft: Vec<f32> = (0..160_000)
            .map(|at| {
                if at < 112_000 {
                    0.0
                } else {
                    (at as f32 * 0.17).sin() * 0.014
                }
            })
            .collect();
        let audio = Audio {
            system: vec![0.0; soft.len()],
            microphone: soft,
        };
        let parts = parts(&audio, Owner::Meeting);
        assert_eq!(parts.len(), 1);
        assert!(!dictation_quality::trim_silence(&parts[0].samples).had_speech);
        let lines = say(&parts, 0, false, |_, _| Ok("Sounds good".into())).unwrap();
        assert_eq!(lines[0].text, "Sounds good");
    }

    #[test]
    fn silence_and_a_click_leave_nothing_to_transcribe() {
        for owner in [Owner::Meeting, Owner::Voice] {
            for microphone in [vec![0.0; 32_000], tone(0, 0), vec![0.3; 1_000]] {
                let audio = Audio {
                    system: vec![0.0; microphone.len()],
                    microphone,
                };
                assert!(parts(&audio, owner).is_empty());
            }
        }
    }

    #[test]
    fn a_voice_recording_and_a_microphone_only_meeting_have_no_names() {
        let both = Audio {
            microphone: tone(3, 9),
            system: tone(12, 18),
        };
        let voice = parts(&both, Owner::Voice);
        assert_eq!((voice.len(), voice[0].speaker), (1, None));
        assert_eq!(voice[0].samples, both.mixed()[voice[0].range.clone()]);
        let room = Audio {
            microphone: tone(3, 9),
            system: Vec::new(),
        };
        let room = parts(&room, Owner::Meeting);
        assert_eq!((room.len(), room[0].speaker), (1, None));
        assert!(room[0].range.start > 0, "timed from the first word");
    }

    #[test]
    fn a_source_is_missing_only_after_five_seconds_without_a_buffer() {
        assert_eq!(side_state(-1.0), SideState::Off);
        assert_eq!(side_state(0.0), SideState::Ok);
        assert_eq!(side_state(4.99), SideState::Ok);
        assert_eq!(side_state(5.0), SideState::Missing);
    }

    #[test]
    fn a_stopped_source_is_restarted_three_times_then_left_for_the_person() {
        let mut retries = Retries::default();
        let mut restarts = Vec::new();
        for tick in 0..60 {
            let at = 100.0 + f64::from(tick);
            // The source is dead: a restart that brings no sound leaves its age growing.
            let (shown, restart) = retries.step(5.0 + f64::from(tick), at);
            assert_eq!(
                shown,
                SideState::Missing,
                "the warning does not flicker at {at}"
            );
            if restart {
                restarts.push(at);
            }
        }
        assert_eq!(restarts, [100.0, 104.0, 114.0]);
    }

    #[test]
    fn a_source_that_comes_back_clears_the_warning_and_starts_over() {
        let mut retries = Retries::default();
        assert_eq!(retries.step(5.0, 50.0), (SideState::Missing, true));
        assert_eq!(retries.step(0.1, 52.0), (SideState::Missing, false));
        assert_eq!(retries.step(0.1, 55.0), (SideState::Ok, false));
        assert_eq!(retries.step(5.0, 90.0), (SideState::Missing, true));
        assert_eq!(retries.step(-1.0, 91.0), (SideState::Off, false));
    }

    #[test]
    fn a_source_the_person_stopped_is_never_restarted_for_them() {
        let mut retries = Retries::default();
        for at in 0..60 {
            let step = retries.step(f64::INFINITY, f64::from(at));
            assert_eq!(step, (SideState::Missing, false));
        }
    }

    #[test]
    fn the_meter_stays_between_nothing_and_full() {
        assert_eq!(level(&[]), 0.0);
        assert_eq!(level(&[0.0; 4]), 0.0);
        assert!((level(&[0.05; 4]) - 0.3).abs() < 0.001);
        assert_eq!(level(&[1.0; 4]), 1.0);
    }

    #[test]
    fn a_recording_started_outside_the_page_has_both_sides_when_allowed() {
        assert_eq!(native_source(true), "dual");
        assert_eq!(native_source(false), "microphone");
    }

    #[test]
    fn only_one_recording_is_handled_at_a_time() {
        let first = Busy::take().expect("free");
        assert!(Busy::take().is_none());
        assert!(
            Busy::take().is_none(),
            "a refused recording must not free the one still running"
        );
        drop(first);
        assert!(Busy::take().is_some());
    }
}
