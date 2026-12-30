//! TinyASR: a small speech model that comes in language packs. One pack holds a few related
//! languages (Tamil, Telugu, Kannada and Malayalam are one file), and a decode is told exactly
//! one language: there is no Auto-detect. Only the pack of the chosen language is downloaded.

use crate::model_download::PinnedModel;
use std::path::{Path, PathBuf};

/// One downloadable pack.
#[derive(Debug, PartialEq, Eq)]
pub struct Pack {
    /// The id the downloaded-models list gives the pack: `tinyasr:` and its folder name.
    pub inventory_id: &'static str,
    /// The pack's row in the downloaded-models list, with its languages.
    pub name: &'static str,
    /// Each language as OfficeKit names it, and as the pack's own file names it.
    pub languages: &'static [(&'static str, &'static str)],
    pub files: PinnedModel,
}

include!("tinyasr_packs.rs");

impl Pack {
    pub fn folder_name(&self) -> &'static str {
        self.inventory_id
            .strip_prefix("tinyasr:")
            .unwrap_or(self.inventory_id)
    }

    /// Its folder inside `root`, the folder that holds every pack.
    pub fn folder(&self, root: &Path) -> PathBuf {
        root.join(self.folder_name())
    }

    /// The code the pack's file uses for a language, or None when it does not have it.
    pub fn model_code(&self, language: &str) -> Option<&'static str> {
        self.languages
            .iter()
            .find(|(code, _)| *code == language)
            .map(|(_, model_code)| *model_code)
    }
}

/// The pack that holds `language`.
pub fn pack_for(language: &str) -> Option<&'static Pack> {
    PACKS
        .iter()
        .find(|pack| pack.model_code(language).is_some())
}

pub fn pack_by_inventory_id(id: &str) -> Option<&'static Pack> {
    PACKS.iter().find(|pack| pack.inventory_id == id)
}

/// The pack a model folder belongs to, by the folder's name.
pub fn pack_of_folder(folder: &Path) -> Option<&'static Pack> {
    let name = folder.file_name()?.to_str()?;
    PACKS.iter().find(|pack| pack.folder_name() == name)
}

/// Puts recognised words into one line of text. `join` marks a word written without a space
/// before it (Chinese characters, Khmer syllables).
fn join_words<'a>(words: impl Iterator<Item = (&'a str, bool)>) -> String {
    let mut text = String::new();
    for (word, join) in words {
        if !join && !text.is_empty() {
            text.push(' ');
        }
        text.push_str(word);
    }
    text.trim().to_string()
}

const SAMPLE_RATE: usize = 16_000;
/// The library cuts speech that runs past 20 s by itself, and then sometimes loses all the words
/// of a piece. So long sound is cut here first, at the quietest moment between these two lengths.
const PIECE_MIN: usize = 8 * SAMPLE_RATE;
const PIECE_MAX: usize = 15 * SAMPLE_RATE;
/// A piece at least this long that gives no words is cut in two and heard once more. On silence
/// that costs only the silence detector.
const RETRY_MIN: usize = 4 * SAMPLE_RATE;

/// The middle of the quietest 0.2 s between two places in the sound.
fn quietest(samples: &[f32], from: usize, to: usize) -> usize {
    const WINDOW: usize = SAMPLE_RATE / 5;
    let energy = |start: usize| -> f32 {
        samples[start..start + WINDOW]
            .iter()
            .map(|sample| sample * sample)
            .sum()
    };
    (from..to.saturating_sub(WINDOW))
        .step_by(WINDOW / 10)
        .map(|start| (energy(start), start))
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .map_or(from, |(_, start)| start + WINDOW / 2)
}

/// Decodes one piece, and its two halves when it gave no words.
fn transcribe_piece(
    samples: &[f32],
    decode: &mut impl FnMut(&[f32]) -> Result<String, String>,
) -> Result<Vec<String>, String> {
    let text = decode(samples)?;
    if !text.is_empty() || samples.len() < RETRY_MIN {
        return Ok(vec![text]);
    }
    let middle = quietest(samples, samples.len() / 4, samples.len() * 3 / 4);
    let (first, second) = samples.split_at(middle);
    let mut texts = transcribe_piece(first, decode)?;
    texts.extend(transcribe_piece(second, decode)?);
    Ok(texts)
}

/// Decodes sound of any length in pieces the library does not have to cut.
pub fn transcribe_in_pieces(
    samples: &[f32],
    mut decode: impl FnMut(&[f32]) -> Result<String, String>,
) -> Result<String, String> {
    let mut texts = Vec::new();
    let mut rest = samples;
    while rest.len() > PIECE_MAX {
        let (piece, after) = rest.split_at(quietest(rest, PIECE_MIN, PIECE_MAX));
        texts.extend(transcribe_piece(piece, &mut decode)?);
        rest = after;
    }
    texts.extend(transcribe_piece(rest, &mut decode)?);
    texts.retain(|text| !text.is_empty());
    Ok(crate::dictation::join_sensevoice_chunks(&texts))
}

#[cfg(target_os = "macos")]
pub use engine::Engine;

#[cfg(target_os = "macos")]
mod engine {
    use super::{join_words, pack_of_folder, transcribe_in_pieces, Pack};
    use std::io::Read as _;
    use std::panic::{catch_unwind, AssertUnwindSafe};
    use std::path::{Path, PathBuf};

    /// Silero VAD, which TinyASR needs beside every pack to tell speech from silence.
    static SILERO_VAD: &[u8] = include_bytes!("../vendor/tinyasr/silero_vad.onnx.gz");
    /// No pack is near this size unpacked; it bounds what a file can make the app allocate.
    const MAX_UNPACKED_BYTES: u64 = 256 * 1024 * 1024;

    pub struct Engine {
        folder: PathBuf,
        pack: &'static Pack,
        /// None after the library stopped half way through a decode: the next one loads again.
        models: Option<::tinyasr::Models>,
    }

    fn sha256(bytes: &[u8]) -> String {
        use sha2::Digest as _;
        crate::model_download::hex(&sha2::Sha256::digest(bytes))
    }

    /// The buffer is made once, at the size a gzip file gives in its last four bytes. One that
    /// grows as it fills costs the app about 40 MB for good at every load: macOS keeps the memory
    /// of large buffers that were resized.
    fn unpack(packed: &[u8]) -> Result<Vec<u8>, String> {
        let size = packed
            .last_chunk::<4>()
            .map_or(0, |size| u64::from(u32::from_le_bytes(*size)))
            .min(MAX_UNPACKED_BYTES);
        let mut unpacked = Vec::with_capacity(size as usize + 1);
        flate2::read::GzDecoder::new(packed)
            .take(MAX_UNPACKED_BYTES + 1)
            .read_to_end(&mut unpacked)
            .map_err(|_| "Could not unpack the TinyASR language pack".to_string())?;
        if unpacked.len() as u64 > MAX_UNPACKED_BYTES {
            return Err("The TinyASR language pack is larger than expected".into());
        }
        Ok(unpacked)
    }

    /// Checks the file against its pinned SHA-256 and loads it. The library can panic on a
    /// damaged file, so nothing unchecked reaches it and a panic becomes an error.
    fn load(folder: &Path, pack: &Pack) -> Result<::tinyasr::Models, String> {
        let file = pack
            .files
            .files
            .first()
            .ok_or_else(|| "The TinyASR language pack has no file".to_string())?;
        let packed = std::fs::read(folder.join(file.local))
            .map_err(|_| "Could not read the TinyASR language pack".to_string())?;
        if sha256(&packed) != file.sha256 {
            return Err(
                "The TinyASR language pack failed its integrity check. Prepare it again".into(),
            );
        }
        let asr = unpack(&packed)?;
        drop(packed);
        let vad = unpack(SILERO_VAD)?;
        let threads =
            std::thread::available_parallelism().map_or(4, |count| count.get().clamp(1, 8));
        catch_unwind(AssertUnwindSafe(|| {
            let mut models = ::tinyasr::Models::load(::tinyasr::Files {
                asr: &asr,
                vad: &vad,
            })
            .ok()?;
            models.set_threads(threads);
            Some(models)
        }))
        .ok()
        .flatten()
        .ok_or_else(|| "Could not load this TinyASR language pack on this Mac".to_string())
    }

    /// Runs `decode` with the loaded models, loading them first when they are gone. After a panic
    /// they are dropped, since the library may have left them half changed: the next call loads
    /// them again.
    fn decode_with<M, T>(
        models: &mut Option<M>,
        load: impl FnOnce() -> Result<M, String>,
        decode: impl FnOnce(&M) -> Result<T, String>,
    ) -> Result<T, String> {
        let loaded = match models.take() {
            Some(loaded) => loaded,
            None => load()?,
        };
        let result = catch_unwind(AssertUnwindSafe(|| decode(&loaded)))
            .map_err(|_| "Local TinyASR transcription failed".to_string())?;
        *models = Some(loaded);
        result
    }

    impl Engine {
        /// Loads the pack in `folder`, whose name says which pack it is.
        pub fn open(folder: &Path) -> Result<Self, String> {
            let pack = pack_of_folder(folder)
                .ok_or_else(|| "Choose a spoken language for TinyASR first".to_string())?;
            Ok(Self {
                folder: folder.to_path_buf(),
                pack,
                models: Some(load(folder, pack)?),
            })
        }

        /// Turns 16 kHz mono sound into text in `language`, one of the pack's languages.
        pub fn transcribe(
            &mut self,
            samples: &[f32],
            language: Option<&str>,
        ) -> Result<String, String> {
            let code = language
                .and_then(|language| self.pack.model_code(language))
                .ok_or_else(|| "Choose a spoken language for TinyASR first".to_string())?;
            let (folder, pack) = (&self.folder, self.pack);
            decode_with(
                &mut self.models,
                || load(folder, pack),
                |models| {
                    transcribe_in_pieces(samples, |piece: &[f32]| {
                        let mut run =
                            ::tinyasr::Transcription::new(models, code, ::tinyasr::DEFAULT_BEAM)
                                .map_err(|_| "Local TinyASR transcription failed".to_string())?;
                        run.push(piece);
                        run.finish();
                        let words: Vec<_> = run.flatten().collect();
                        Ok(join_words(
                            words.iter().map(|word| (word.text.as_str(), word.join)),
                        ))
                    })
                },
            )
        }

        /// The language codes the loaded file itself says it has.
        pub fn codes(&self) -> Vec<String> {
            self.models
                .as_ref()
                .map(|models| models.langs().iter().map(ToString::to_string).collect())
                .unwrap_or_default()
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn the_silence_detector_is_the_one_of_the_pinned_commit_and_unpacks() {
            assert_eq!(sha256(SILERO_VAD), super::super::SILERO_VAD_SHA256);
            let onnx = unpack(SILERO_VAD).expect("unpack");
            assert_eq!(onnx.capacity(), onnx.len() + 1, "the buffer never grew");
            assert!(::tinyasr::Vad::from_onnx(&onnx).is_ok());
        }

        #[test]
        fn a_panic_in_the_library_is_an_error_and_the_next_decode_loads_the_model_again() {
            let loads = std::cell::Cell::new(0);
            let load = || {
                loads.set(loads.get() + 1);
                Ok(loads.get())
            };
            let mut models = Some(0);
            assert_eq!(decode_with(&mut models, load, |model| Ok(*model)), Ok(0));
            assert!(decode_with(&mut models, load, |_| -> Result<i32, String> {
                panic!("in the library")
            })
            .is_err());
            assert_eq!((models, loads.get()), (None, 0));
            assert_eq!(decode_with(&mut models, load, |model| Ok(*model)), Ok(1));
            // An ordinary error keeps the model, and a load that fails is said.
            assert!(
                decode_with(&mut models, load, |_| Err::<i32, _>("no words".to_string())).is_err()
            );
            assert_eq!((models, loads.get()), (Some(1), 1));
            assert_eq!(
                decode_with(&mut None::<i32>, || Err("gone".into()), |model| Ok(*model)),
                Err("gone".into())
            );
        }

        #[test]
        fn a_folder_that_is_no_pack_a_missing_file_and_a_damaged_file_are_errors() {
            let root = std::env::temp_dir().join(format!("tinyasr-{}", uuid::Uuid::new_v4()));
            let pack = super::super::pack_for("ta").expect("Tamil pack");
            let folder = pack.folder(&root);
            assert!(Engine::open(&root).is_err_and(|error| error.contains("spoken language")));
            assert!(Engine::open(&folder).is_err());
            std::fs::create_dir_all(&folder).expect("folder");
            std::fs::write(folder.join(pack.files.files[0].local), b"not a pack").expect("file");
            assert!(Engine::open(&folder).is_err_and(|error| error.contains("integrity check")));
            std::fs::remove_dir_all(&root).expect("clean up");
            assert!(unpack(&b"not gzip"[..]).is_err());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn every_language_is_in_one_pack_and_every_pack_has_one_pinned_file() {
        let mut codes = BTreeSet::new();
        let mut ids = BTreeSet::new();
        for pack in PACKS {
            assert!(ids.insert(pack.inventory_id), "{} twice", pack.inventory_id);
            assert!(pack.inventory_id.starts_with("tinyasr:"));
            assert!(pack.name.starts_with("TinyASR · "));
            assert!(!pack.languages.is_empty());
            let [file] = pack.files.files else {
                panic!("{} is one file", pack.inventory_id)
            };
            assert_eq!(file.local, format!("{}.tzf.gz", pack.folder_name()));
            assert_eq!(file.remote, format!("models/{}", file.local));
            assert!((30_000_000..40_000_000).contains(&file.size));
            for (code, model_code) in pack.languages {
                assert!(codes.insert(*code), "{code} is in two packs");
                assert!(!model_code.is_empty());
                assert_eq!(pack_for(code), Some(pack));
                assert_eq!(pack.model_code(code), Some(*model_code));
            }
            assert_eq!(pack_by_inventory_id(pack.inventory_id), Some(pack));
            assert_eq!(
                pack_of_folder(&pack.folder(Path::new("/models"))),
                Some(pack)
            );
        }
        assert_eq!((PACKS.len(), codes.len()), (37, 78));
    }

    #[test]
    fn languages_that_share_a_pack_need_one_download() {
        let tamil = pack_for("ta").expect("Tamil");
        for code in ["te", "kn", "ml"] {
            assert_eq!(pack_for(code), Some(tamil));
        }
        assert_ne!(pack_for("hi"), Some(tamil));
        assert_eq!(tamil.model_code("hi"), None);
        assert_eq!(pack_for("auto"), None);
        assert_eq!(pack_for("xx"), None);
        assert_eq!(pack_by_inventory_id("tinyasr"), None);
        assert_eq!(pack_of_folder(Path::new("/")), None);
    }

    /// Speech as a steady tone, with a pause of 0.4 s after every `every` seconds.
    fn talk(seconds: usize, every: usize) -> Vec<f32> {
        (0..seconds * SAMPLE_RATE)
            .map(|at| {
                let paused = at % (every * SAMPLE_RATE) > every * SAMPLE_RATE - SAMPLE_RATE * 2 / 5;
                if paused {
                    0.0
                } else {
                    0.5
                }
            })
            .collect()
    }

    #[test]
    fn long_sound_is_cut_at_pauses_before_the_library_would_cut_it_and_none_is_lost() {
        let sound = talk(60, 5);
        let mut lengths = Vec::new();
        let text = transcribe_in_pieces(&sound, |piece| {
            assert!(piece.last().is_some_and(|sample| *sample == 0.0));
            lengths.push(piece.len());
            Ok(format!("p{}", lengths.len()))
        });
        assert_eq!(lengths.iter().sum::<usize>(), sound.len());
        assert!(lengths.iter().all(|length| *length <= PIECE_MAX));
        assert!(lengths.len() > 3);
        assert!(text.is_ok_and(|text| text.starts_with("p1 p2 p3")));
        // Without any pause it is still cut, and a short sound is one piece.
        for (seconds, least) in [(40, 3), (15, 1), (1, 1), (0, 1)] {
            let (mut pieces, mut heard) = (0, 0);
            let steady = vec![0.5; seconds * SAMPLE_RATE];
            let _ = transcribe_in_pieces(&steady, |piece| {
                pieces += 1;
                heard += piece.len();
                Ok("x".into())
            });
            assert!(pieces >= least && heard == steady.len(), "{seconds} s");
        }
    }

    #[test]
    fn a_piece_that_gives_no_words_is_heard_again_in_halves_and_an_error_ends_it() {
        let sound = talk(12, 5);
        let text = transcribe_in_pieces(&sound, |piece| {
            Ok(if piece.len() > 8 * SAMPLE_RATE {
                ""
            } else {
                "half"
            }
            .into())
        });
        assert_eq!(text.as_deref(), Ok("half half"));
        // Real silence ends, with no words.
        let mut calls = 0;
        let silence = transcribe_in_pieces(&vec![0.0; 15 * SAMPLE_RATE], |_| {
            calls += 1;
            Ok(String::new())
        });
        assert_eq!(silence.as_deref(), Ok(""));
        assert!(calls < 16, "{calls}");
        assert!(transcribe_in_pieces(&sound, |_| Err("stopped".into())).is_err());
        // Chinese pieces meet without a space.
        let mut parts = ["今天。", "明天。"].into_iter();
        let chinese = transcribe_in_pieces(&talk(20, 5), |_| Ok(parts.next().unwrap_or("").into()));
        assert_eq!(chinese.as_deref(), Ok("今天。明天。"));
    }

    #[test]
    fn words_are_joined_with_a_space_unless_the_language_writes_none() {
        let line = |words: &[(&str, bool)]| join_words(words.iter().copied());
        assert_eq!(
            line(&[("Good", false), ("day.", false), ("Bye.", false)]),
            "Good day. Bye."
        );
        assert_eq!(line(&[("今", false), ("天", true), ("。", true)]), "今天。");
        assert_eq!(line(&[]), "");
    }
}
