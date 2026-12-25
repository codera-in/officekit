//! What a long transcription has done so far, and the Stop that ends it.
//!
//! One runs at a time: an audio file the person chose, or an interrupted recording being finished. Every number sent
//! to the page comes from the audio already transcribed; a step that cannot be measured is sent without one.

use super::DICTATION_SAMPLE_RATE;
use serde::Serialize;
use std::ops::Range;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use tauri::Emitter;

/// The answer of a transcription that was stopped. The page looks for these exact words.
pub const STOPPED: &str = "Transcription stopped";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Step {
    /// The file is being turned into plain sound.
    Reading,
    /// The speech model is being loaded into memory.
    Loading,
    Transcribing,
    Translating,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Progress {
    pub step: Step,
    /// Seconds of sound already done, and how many there are. Neither for a step that cannot be measured.
    pub done_seconds: Option<f64>,
    pub total_seconds: Option<f64>,
}

pub struct Watch {
    stop: AtomicBool,
    report: Box<dyn Fn(Progress) + Send + Sync>,
}

impl Watch {
    pub fn new(report: impl Fn(Progress) + Send + Sync + 'static) -> Arc<Self> {
        Arc::new(Self {
            stop: AtomicBool::new(false),
            report: Box::new(report),
        })
    }

    pub fn stopped(&self) -> bool {
        self.stop.load(Ordering::SeqCst)
    }

    pub fn flag(&self) -> &AtomicBool {
        &self.stop
    }

    pub fn step(&self, step: Step) {
        (self.report)(Progress {
            step,
            done_seconds: None,
            total_seconds: None,
        });
    }

    /// `done` of `total` samples.
    pub fn done(&self, step: Step, done: u64, total: u64) {
        let seconds = |samples: u64| Some(samples as f64 / DICTATION_SAMPLE_RATE as f64);
        (self.report)(Progress {
            step,
            done_seconds: seconds(done.min(total)),
            total_seconds: seconds(total),
        });
    }
}

/// Where a decode sits in the whole sound, for an engine that says how far it is.
#[derive(Clone)]
pub struct Live {
    pub watch: Arc<Watch>,
    pub step: Step,
    pub range: Range<u64>,
    pub total: u64,
}

impl Live {
    pub fn percent(&self, percent: i32) {
        let length = self.range.end - self.range.start;
        let done = self.range.start + length * percent.clamp(0, 100) as u64 / 100;
        self.watch.done(self.step, done, self.total);
    }
}

static CURRENT: Mutex<Option<Arc<Watch>>> = Mutex::new(None);

/// Held while a transcription runs; Stop reaches the one that is held.
pub struct Running(Arc<Watch>);

impl Running {
    pub fn begin(watch: Arc<Watch>) -> Result<Self, String> {
        let mut current = CURRENT.lock().unwrap_or_else(PoisonError::into_inner);
        if current.is_some() {
            return Err("Another recording is being transcribed. Wait for it, or stop it".into());
        }
        *current = Some(Arc::clone(&watch));
        Ok(Self(watch))
    }

    pub fn watch(&self) -> &Arc<Watch> {
        &self.0
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        *CURRENT.lock().unwrap_or_else(PoisonError::into_inner) = None;
    }
}

/// A watch that tells the page.
pub fn begin(app: &tauri::AppHandle) -> Result<Running, String> {
    let app = app.clone();
    Running::begin(Watch::new(move |progress| {
        let _ = app.emit("dictation-transcription-progress", progress);
    }))
}

/// Asks the transcription in progress to end. False when there is none.
pub fn stop() -> bool {
    let current = CURRENT.lock().unwrap_or_else(PoisonError::into_inner);
    current
        .as_ref()
        .map(|watch| watch.stop.store(true, Ordering::SeqCst))
        .is_some()
}

const SHORTEST_PIECE: usize = DICTATION_SAMPLE_RATE as usize * 20;
/// A cut needs this much quiet (0.3 s), so it never lands inside a word.
const QUIET: usize = DICTATION_SAMPLE_RATE as usize * 3 / 10;

/// Cuts a long sound into pieces of about half a minute, only where nobody speaks. `runs` are its stretches of
/// speech. A piece grows until there is a pause, and one without speech is left out.
pub fn pieces(runs: &[Range<usize>]) -> Vec<Range<usize>> {
    let mut pieces: Vec<Range<usize>> = Vec::new();
    for run in runs {
        match pieces.last_mut() {
            Some(piece)
                if piece.end - piece.start < SHORTEST_PIECE
                    || run.start.saturating_sub(piece.end) < QUIET =>
            {
                piece.end = run.end;
            }
            _ => pieces.push(run.clone()),
        }
    }
    // A last word or two on their own give the model too little to go on.
    if let [.., before, last] = pieces.as_mut_slice() {
        if last.end - last.start < SHORTEST_PIECE / 4 {
            before.end = last.end;
            pieces.pop();
        }
    }
    pieces
}

/// Widens a piece by a little of the quiet around it: a word's first and last sounds are softer than the speech check.
pub fn padded(piece: &Range<usize>, length: usize) -> Range<usize> {
    piece.start.saturating_sub(QUIET / 2)..(piece.end + QUIET / 2).min(length)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SECOND: usize = DICTATION_SAMPLE_RATE as usize;

    /// The tests share the one place a running transcription is kept.
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());

    #[test]
    fn a_long_sound_is_cut_only_in_pauses() {
        // Ten minutes: four seconds of speech, then one of quiet.
        let runs: Vec<_> = (0..120)
            .map(|index| index * 5 * SECOND..(index * 5 + 4) * SECOND)
            .collect();
        let pieces = pieces(&runs);
        assert!(pieces.len() > 20, "{} pieces", pieces.len());
        for pair in pieces.windows(2) {
            assert!(pair[1].start - pair[0].end >= QUIET);
        }
        for run in &runs {
            assert!(pieces
                .iter()
                .any(|piece| piece.start <= run.start && run.end <= piece.end));
        }
    }

    #[test]
    fn speech_without_a_pause_is_never_cut_and_short_ends_are_joined() {
        assert!(pieces(&[]).is_empty());
        let steady = 0..300 * SECOND;
        assert_eq!(pieces(&[steady.clone()]), [steady]);
        let close = [0..25 * SECOND, 25 * SECOND + QUIET / 2..40 * SECOND];
        assert_eq!(pieces(&close), [0..40 * SECOND]);
        let tail = [0..25 * SECOND, 27 * SECOND..28 * SECOND];
        assert_eq!(pieces(&tail), [0..28 * SECOND]);
        assert_eq!(padded(&(0..SECOND), SECOND), 0..SECOND);
    }

    #[test]
    fn stop_reaches_only_the_transcription_in_progress() {
        let _one = ONE_AT_A_TIME.lock().unwrap_or_else(PoisonError::into_inner);
        assert!(!stop(), "nothing runs");
        let first = Running::begin(Watch::new(|_| {})).unwrap();
        assert!(Running::begin(Watch::new(|_| {})).is_err());
        assert!(!first.watch().stopped());
        assert!(stop());
        assert!(first.watch().stopped());
        drop(first);
        let second = Running::begin(Watch::new(|_| {})).unwrap();
        assert!(!second.watch().stopped(), "an old Stop is not kept");
    }

    #[test]
    fn progress_is_sound_already_done() {
        let sent = Arc::new(Mutex::new(Vec::new()));
        let heard = Arc::clone(&sent);
        let watch = Watch::new(move |progress| heard.lock().unwrap().push(progress));
        watch.step(Step::Reading);
        let live = Live {
            watch,
            step: Step::Transcribing,
            range: 10 * SECOND as u64..110 * SECOND as u64,
            total: 120 * SECOND as u64,
        };
        live.percent(50);
        live.percent(400);
        let sent = sent.lock().unwrap();
        assert_eq!(sent[0].done_seconds, None);
        assert_eq!(sent[1].done_seconds, Some(60.0));
        assert_eq!(sent[1].total_seconds, Some(120.0));
        assert_eq!(sent[2].done_seconds, Some(110.0));
    }
}
