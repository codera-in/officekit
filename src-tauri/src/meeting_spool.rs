//! The temporary copy of a recording in progress, so a crash, a quit or a failed transcription never loses it.
//!
//! Each recording has its own private folder: `meta.json`, `audio.pcm` (16 kHz, 16-bit, interleaved) and
//! `transcript.jsonl` (what has been transcribed so far). The page deletes the folder once the transcript is
//! saved; one that was never finished is deleted after `KEEP_SECONDS`. Nothing here is logged or uploaded.

use crate::meeting_turns::Line;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

pub const SAMPLE_RATE: u64 = 16_000;
/// An interrupted recording nobody finished is deleted after seven days.
pub const KEEP_SECONDS: u64 = 7 * 24 * 60 * 60;
/// Recording never fills the disk: below this much free space the copy stops and the recording goes on.
const RESERVE_BYTES: u64 = 512 * 1024 * 1024;
const SYNC_FRAMES: u64 = SAMPLE_RATE * 5;
const META: &str = "meta.json";
const AUDIO: &str = "audio.pcm";
const TRANSCRIPT: &str = "transcript.jsonl";
/// How long the recording really ran, in frames, a line for each update. Written only once its audio could no
/// longer be saved.
const EXTENT: &str = "extent";

/// The tool that started the recording.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Owner {
    Meeting,
    Voice,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Meta {
    pub started_at: u64,
    pub owner: Owner,
    /// Two when this Mac's audio is recorded beside the microphone.
    pub channels: u8,
}

/// One transcribed stretch of the recording: what was said in it, or nothing.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Piece {
    pub start: u64,
    pub frames: u64,
    pub lines: Vec<Line>,
}

/// Microphone and Mac audio for the same moments. `system` is empty for a microphone-only recording.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Audio {
    pub microphone: Vec<f32>,
    pub system: Vec<f32>,
}

impl Audio {
    pub fn frames(&self) -> u64 {
        self.microphone.len() as u64
    }

    pub fn append(&mut self, other: &Audio) {
        self.microphone.extend_from_slice(&other.microphone);
        self.system.extend_from_slice(&other.system);
    }

    /// Both sides of the call in one track.
    pub fn mixed(&self) -> Vec<f32> {
        if self.system.is_empty() {
            return self.microphone.clone();
        }
        self.microphone
            .iter()
            .zip(&self.system)
            .map(|(left, right)| (left + right).clamp(-1.0, 1.0))
            .collect()
    }

    /// Leaves no speech behind in memory.
    pub fn wipe(&mut self) {
        self.microphone.fill(0.0);
        self.system.fill(0.0);
        self.microphone.clear();
        self.system.clear();
    }
}

pub struct Writer {
    directory: PathBuf,
    file: fs::File,
    channels: usize,
    frames: u64,
    unsynced: u64,
}

impl Writer {
    /// Starts the folder for a new recording. `free` is the free space on its disk, when known.
    pub fn create(root: &Path, id: &str, meta: Meta, free: Option<u64>) -> std::io::Result<Self> {
        if !has_room(free) {
            return Err(std::io::ErrorKind::StorageFull.into());
        }
        let directory = folder(root, id).ok_or(std::io::ErrorKind::InvalidInput)?;
        create_private_directory(root)?;
        create_private_directory(&directory)?;
        let started = (|| {
            let mut file = private_file(&directory.join(META))?;
            file.write_all(&serde_json::to_vec(&meta)?)?;
            file.sync_all()?;
            private_file(&directory.join(AUDIO))
        })();
        match started {
            Ok(file) => Ok(Self {
                directory,
                file,
                channels: usize::from(meta.channels.clamp(1, 2)),
                frames: 0,
                unsynced: 0,
            }),
            Err(error) => {
                let _ = fs::remove_dir_all(&directory);
                Err(error)
            }
        }
    }

    pub fn directory(&self) -> &Path {
        &self.directory
    }

    /// Adds audio. A write that fails part-way is cut back, so the file always ends on a whole frame.
    pub fn append(&mut self, audio: &Audio, free: Option<u64>) -> std::io::Result<()> {
        if !has_room(free) {
            return Err(std::io::ErrorKind::StorageFull.into());
        }
        let mut bytes = Vec::with_capacity(audio.microphone.len() * self.channels * 2);
        for (index, sample) in audio.microphone.iter().enumerate() {
            bytes.extend_from_slice(&to_pcm(*sample));
            if self.channels == 2 {
                bytes.extend_from_slice(&to_pcm(audio.system.get(index).copied().unwrap_or(0.0)));
            }
        }
        if let Err(error) = self.file.write_all(&bytes) {
            let good = self.frames * self.channels as u64 * 2;
            let _ = self.file.set_len(good);
            let _ = self.file.seek(SeekFrom::Start(good));
            return Err(error);
        }
        self.frames += audio.frames();
        self.unsynced += audio.frames();
        if self.unsynced >= SYNC_FRAMES {
            self.file.sync_data()?;
            self.unsynced = 0;
        }
        Ok(())
    }
}

fn has_room(free: Option<u64>) -> bool {
    free.is_none_or(|free| free >= RESERVE_BYTES)
}

fn to_pcm(sample: f32) -> [u8; 2] {
    ((sample.clamp(-1.0, 1.0) * f32::from(i16::MAX)).round() as i16).to_le_bytes()
}

/// Reads `frames` frames from `start`; fewer when the file ends first.
pub fn read(directory: &Path, start: u64, frames: u64) -> std::io::Result<Audio> {
    let channels = usize::from(meta(directory)?.channels.clamp(1, 2));
    let frame_bytes = channels as u64 * 2;
    let mut file = fs::File::open(directory.join(AUDIO))?;
    file.seek(SeekFrom::Start(start * frame_bytes))?;
    let mut bytes = Vec::new();
    file.take(frames * frame_bytes).read_to_end(&mut bytes)?;
    let mut audio = Audio::default();
    for frame in bytes.chunks_exact(frame_bytes as usize) {
        let sample = |at: usize| {
            f32::from(i16::from_le_bytes([frame[at], frame[at + 1]])) / f32::from(i16::MAX)
        };
        audio.microphone.push(sample(0));
        if channels == 2 {
            audio.system.push(sample(2));
        }
    }
    Ok(audio)
}

pub fn meta(directory: &Path) -> std::io::Result<Meta> {
    Ok(serde_json::from_slice(&fs::read(directory.join(META))?)?)
}

pub fn total_frames(directory: &Path) -> std::io::Result<u64> {
    let channels = u64::from(meta(directory)?.channels.clamp(1, 2));
    Ok(fs::metadata(directory.join(AUDIO))?.len() / (channels * 2))
}

/// Notes that the recording has run for `frames`, for the part whose audio could not be saved. Added on its own line,
/// so a write that fails or is cut short leaves the earlier ones readable.
pub fn note_extent(directory: &Path, frames: u64) -> std::io::Result<()> {
    append_line(&directory.join(EXTENT), frames.to_string().into_bytes())
}

/// How long the recording ran: its saved audio, and what was recorded after saving stopped.
pub fn recorded_frames(directory: &Path, pieces: &[Piece]) -> std::io::Result<u64> {
    // A line without its end was cut short, and so may be its number.
    let noted = fs::read_to_string(directory.join(EXTENT))
        .unwrap_or_default()
        .split_inclusive('\n')
        .filter_map(|line| line.strip_suffix('\n')?.parse().ok())
        .max()
        .unwrap_or(0);
    let transcribed = pieces.iter().map(|piece| piece.start + piece.frames).max();
    Ok(total_frames(directory)?
        .max(noted)
        .max(transcribed.unwrap_or(0)))
}

/// Adds one transcribed stretch, on its own line.
pub fn add_piece(directory: &Path, piece: &Piece) -> std::io::Result<()> {
    append_line(&directory.join(TRANSCRIPT), serde_json::to_vec(piece)?)
}

/// Adds a line. It starts on a fresh one, so it never joins what an earlier write left unfinished; readers skip the
/// empty lines.
fn append_line(path: &Path, mut line: Vec<u8>) -> std::io::Result<()> {
    line.insert(0, b'\n');
    line.push(b'\n');
    let mut options = fs::OpenOptions::new();
    options.append(true).create(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)?.write_all(&line)
}

/// What was transcribed before the interruption, in order. A line cut short by a crash is skipped.
pub fn pieces(directory: &Path) -> Vec<Piece> {
    let Ok(text) = fs::read_to_string(directory.join(TRANSCRIPT)) else {
        return Vec::new();
    };
    let mut pieces: Vec<Piece> = text
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect();
    pieces.sort_by_key(|piece| piece.start);
    pieces
}

/// The stretches of a recording of `total` frames that no piece covers, each at most `longest` frames.
pub fn missing(pieces: &[Piece], total: u64, longest: u64) -> Vec<(u64, u64)> {
    let mut gaps = Vec::new();
    let mut at = 0;
    let mut fill = |from: u64, to: u64| {
        let mut start = from;
        while start < to {
            let frames = (to - start).min(longest.max(1));
            gaps.push((start, frames));
            start += frames;
        }
    };
    for piece in pieces {
        fill(at, piece.start.min(total));
        at = at.max(piece.start + piece.frames);
    }
    fill(at, total);
    gaps
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Interrupted {
    pub id: String,
    pub started_at: u64,
    pub seconds: u64,
    pub owner: Owner,
}

/// Recordings that were never finished, newest first, without the one in progress. Shorter than a second is noise.
pub fn interrupted(root: &Path, active: Option<&str>) -> Vec<Interrupted> {
    let mut found: Vec<Interrupted> = folders(root)
        .into_iter()
        .filter(|(id, _)| Some(id.as_str()) != active)
        .filter_map(|(id, directory)| {
            let meta = meta(&directory).ok()?;
            // What is safe: the saved audio, or the words when saving the audio stopped earlier.
            let said = pieces(&directory)
                .iter()
                .filter(|piece| piece.lines.iter().any(|line| !line.text.trim().is_empty()))
                .map(|piece| piece.start + piece.frames)
                .max();
            let seconds = total_frames(&directory).ok()?.max(said.unwrap_or(0)) / SAMPLE_RATE;
            (seconds > 0).then_some(Interrupted {
                id,
                started_at: meta.started_at,
                seconds,
                owner: meta.owner,
            })
        })
        .collect();
    found.sort_by_key(|item| std::cmp::Reverse(item.started_at));
    found
}

/// Deletes one recording. A folder that is already gone counts as deleted.
pub fn remove(root: &Path, id: &str) -> std::io::Result<()> {
    let directory = folder(root, id).ok_or(std::io::ErrorKind::InvalidInput)?;
    match fs::remove_dir_all(directory) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

/// Deletes unfinished recordings older than `KEEP_SECONDS`, and folders too broken to finish.
pub fn sweep(root: &Path, active: Option<&str>, now: u64) -> usize {
    folders(root)
        .into_iter()
        .filter(|(id, _)| Some(id.as_str()) != active)
        .filter(|(_, directory)| {
            meta(directory).map_or(true, |meta| {
                now.saturating_sub(meta.started_at) >= KEEP_SECONDS
            })
        })
        .filter(|(id, _)| remove(root, id).is_ok())
        .count()
}

/// The folder of a recording. Only an id this app makes (a UUID) is accepted, so a path can never leave `root`.
pub fn folder(root: &Path, id: &str) -> Option<PathBuf> {
    let parsed = uuid::Uuid::parse_str(id).ok()?;
    (parsed.hyphenated().to_string() == id).then(|| root.join(id))
}

/// Folders this module made. Anything else in `root`, a link included, is left alone.
fn folders(root: &Path) -> Vec<(String, PathBuf)> {
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| {
            let id = entry.file_name().into_string().ok()?;
            folder(root, &id).map(|directory| (id, directory))
        })
        .collect()
}

fn private_file(path: &Path) -> std::io::Result<fs::File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

fn create_private_directory(directory: &Path) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        fs::DirBuilder::new()
            .recursive(true)
            .mode(0o700)
            .create(directory)?;
        fs::set_permissions(directory, fs::Permissions::from_mode(0o700))
    }
    #[cfg(not(unix))]
    {
        fs::create_dir_all(directory)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_800_000_000;
    const ID: &str = "7d9f2c1e-52ab-4c3d-9e8f-0123456789ab";
    const OTHER: &str = "11111111-2222-4333-8444-555555555555";

    fn root(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "officekit-meeting-spool-{name}-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&path);
        path
    }

    fn meeting(started_at: u64) -> Meta {
        Meta {
            started_at,
            owner: Owner::Meeting,
            channels: 2,
        }
    }

    fn audio(frames: usize) -> Audio {
        Audio {
            microphone: vec![0.25; frames],
            system: vec![-0.5; frames],
        }
    }

    fn piece(start: u64, frames: u64, text: &str) -> Piece {
        Piece {
            start,
            frames,
            lines: vec![Line {
                at: start,
                speaker: None,
                text: text.into(),
                translated: None,
            }],
        }
    }

    #[test]
    fn audio_survives_without_the_recording_being_closed() {
        let root = root("survives");
        let mut writer = Writer::create(&root, ID, meeting(NOW), None).unwrap();
        writer.append(&audio(16_000), None).unwrap();
        writer.append(&audio(8_000), None).unwrap();
        std::mem::forget(writer); // As after a crash: nothing was finished or flushed.
        let directory = folder(&root, ID).unwrap();
        assert_eq!(total_frames(&directory).unwrap(), 24_000);
        let part = read(&directory, 23_999, 100).unwrap();
        assert_eq!(part.frames(), 1, "reading stops at the end");
        assert!((part.microphone[0] - 0.25).abs() < 0.001);
        assert!((part.system[0] + 0.5).abs() < 0.001);
        assert_eq!(
            interrupted(&root, None),
            [Interrupted {
                id: ID.into(),
                started_at: NOW,
                seconds: 1,
                owner: Owner::Meeting
            }]
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_microphone_recording_keeps_one_channel() {
        let root = root("mono");
        let meta = Meta {
            channels: 1,
            owner: Owner::Voice,
            started_at: NOW,
        };
        let mut writer = Writer::create(&root, ID, meta, None).unwrap();
        let mono = Audio {
            microphone: vec![0.5; 10],
            system: Vec::new(),
        };
        writer.append(&mono, None).unwrap();
        let back = read(writer.directory(), 0, 10).unwrap();
        assert_eq!(back.microphone.len(), 10);
        assert!(back.system.is_empty());
        assert_eq!(back.mixed(), back.microphone);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn mixing_adds_both_sides_and_stays_in_range() {
        let loud = Audio {
            microphone: vec![0.9, 0.25],
            system: vec![0.9, 0.5],
        };
        assert_eq!(loud.mixed(), [1.0, 0.75]);
    }

    #[test]
    fn a_nearly_full_disk_stops_the_copy_and_keeps_what_was_written() {
        let root = root("full");
        assert!(Writer::create(&root, OTHER, meeting(NOW), Some(RESERVE_BYTES - 1)).is_err());
        assert!(!root.exists(), "nothing is left behind");
        let mut writer = Writer::create(&root, ID, meeting(NOW), Some(RESERVE_BYTES)).unwrap();
        writer.append(&audio(10), Some(RESERVE_BYTES)).unwrap();
        assert!(writer.append(&audio(10), Some(RESERVE_BYTES - 1)).is_err());
        assert_eq!(total_frames(writer.directory()).unwrap(), 10);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_recording_whose_audio_stopped_being_saved_keeps_its_real_length() {
        let root = root("extent");
        let mut writer = Writer::create(&root, ID, meeting(NOW), None).unwrap();
        writer.append(&audio(100), None).unwrap();
        let directory = writer.directory();
        assert_eq!(recorded_frames(directory, &[]).unwrap(), 100);
        // Nothing noted (the disk refused even that): the last words still show how long it ran.
        let later = [piece(0, 100, "first"), piece(200, 100, "later")];
        assert_eq!(recorded_frames(directory, &later).unwrap(), 300);
        note_extent(directory, 200).unwrap();
        note_extent(directory, 350).unwrap();
        let total = recorded_frames(directory, &later).unwrap();
        assert_eq!(total, 350);
        // A crash in the middle of the next update: the last whole one still counts.
        let mut file = fs::OpenOptions::new()
            .append(true)
            .open(directory.join(EXTENT))
            .unwrap();
        file.write_all(b"45").unwrap();
        assert_eq!(recorded_frames(directory, &later).unwrap(), 350);
        note_extent(directory, 460).unwrap();
        assert_eq!(recorded_frames(directory, &later).unwrap(), 460);
        assert_eq!(missing(&later, total, u64::MAX), [(100, 100), (300, 50)]);
        assert_eq!(total_frames(directory).unwrap(), 100, "what is safe");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_transcript_line_cut_short_is_skipped_and_only_the_gaps_are_left() {
        let root = root("pieces");
        let writer = Writer::create(&root, ID, meeting(NOW), None).unwrap();
        let directory = writer.directory().to_path_buf();
        add_piece(&directory, &piece(200, 100, "later")).unwrap();
        add_piece(&directory, &piece(0, 100, "first")).unwrap();
        let mut file = fs::OpenOptions::new()
            .append(true)
            .open(directory.join(TRANSCRIPT))
            .unwrap();
        file.write_all(b"{\"start\":300,\"fra").unwrap();
        let found = pieces(&directory);
        assert_eq!(
            found
                .iter()
                .map(|p| p.lines[0].text.as_str())
                .collect::<Vec<_>>(),
            ["first", "later"]
        );
        assert_eq!(
            missing(&found, 450, 100),
            [(100, 100), (300, 100), (400, 50)]
        );
        // The next line is whole again, not joined to the one cut short.
        add_piece(&directory, &piece(300, 100, "last")).unwrap();
        assert_eq!(pieces(&directory).len(), 3);
        assert_eq!(missing(&[], 0, 100), []);
        assert_eq!(missing(&[piece(0, 500, "all")], 450, 100), []);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn only_ids_this_app_makes_reach_the_disk() {
        let root = root("ids");
        fs::create_dir_all(root.join("keep-me")).unwrap();
        for id in [
            "",
            "..",
            "../keep-me",
            "keep-me",
            "7D9F2C1E-52AB-4C3D-9E8F-0123456789AB",
        ] {
            assert!(folder(&root, id).is_none(), "{id}");
            assert!(remove(&root, id).is_err(), "{id}");
        }
        assert_eq!(sweep(&root, None, NOW), 0);
        assert!(
            root.join("keep-me").exists(),
            "other folders are left alone"
        );
        assert!(remove(&root, ID).is_ok(), "already gone is fine");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_recording_whose_audio_could_not_be_saved_is_offered_for_its_words() {
        let root = root("words");
        let writer = Writer::create(&root, ID, meeting(NOW), None).unwrap();
        note_extent(writer.directory(), 90 * SAMPLE_RATE).unwrap();
        let stretch = |start: u64, lines| Piece {
            start: start * SAMPLE_RATE,
            frames: 60 * SAMPLE_RATE,
            lines,
        };
        add_piece(writer.directory(), &stretch(60, Vec::new())).unwrap();
        assert!(
            interrupted(&root, None).is_empty(),
            "neither its audio nor any words were saved"
        );
        let words = vec![Line {
            at: 0,
            speaker: None,
            text: "We agreed to ship".into(),
            translated: None,
        }];
        add_piece(writer.directory(), &stretch(0, words)).unwrap();
        assert_eq!(
            interrupted(&root, None)[0].seconds,
            60,
            "silence is not counted"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn the_recording_in_progress_is_never_listed_or_swept() {
        let root = root("sweep");
        for (id, started) in [(ID, NOW - KEEP_SECONDS), (OTHER, NOW - KEEP_SECONDS + 1)] {
            let mut writer = Writer::create(&root, id, meeting(started), None).unwrap();
            writer.append(&audio(16_000), None).unwrap();
        }
        assert_eq!(interrupted(&root, Some(ID)).len(), 1);
        assert_eq!(interrupted(&root, None)[0].id, OTHER, "newest first");
        assert_eq!(sweep(&root, Some(ID), NOW), 0);
        assert_eq!(
            sweep(&root, None, NOW),
            1,
            "exactly seven days old is swept"
        );
        assert_eq!(interrupted(&root, None).len(), 1);
        let _ = fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn everything_is_private_to_the_owner() {
        use std::os::unix::fs::PermissionsExt;
        let root = root("private");
        let writer = Writer::create(&root, ID, meeting(NOW), None).unwrap();
        add_piece(writer.directory(), &piece(0, 1, "x")).unwrap();
        note_extent(writer.directory(), 1).unwrap();
        let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&root), 0o700);
        assert_eq!(mode(writer.directory()), 0o700);
        for name in [META, AUDIO, TRANSCRIPT, EXTENT] {
            assert_eq!(mode(&writer.directory().join(name)), 0o600, "{name}");
        }
        let _ = fs::remove_dir_all(root);
    }
}
