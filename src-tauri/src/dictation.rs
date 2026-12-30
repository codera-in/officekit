use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

const PARAKEET_MODEL_DIRECTORIES: [&str; 4] = [
    "Preprocessor.mlmodelc",
    "Encoder.mlmodelc",
    "Decoder.mlmodelc",
    "JointDecisionv3.mlmodelc",
];
const PARAKEET_VOCABULARY_FILE: &str = "parakeet_vocab.json";
const PARAKEET_V2_JOINT_MODEL: &str = "JointDecision.mlmodelc";
const PARAKEET_V3_JOINT_MODEL: &str = "JointDecisionv3.mlmodelc";
const QWEN3_MODEL_DIRECTORIES: [&str; 2] = [
    "qwen3_asr_audio_encoder_v2.mlmodelc",
    "qwen3_asr_decoder_stateful.mlmodelc",
];
const QWEN3_MODEL_FILES: [&str; 2] = ["qwen3_asr_embeddings.bin", "vocab.json"];
pub const DICTATION_SAMPLE_RATE: u64 = 16_000;
pub const MIN_DICTATION_SAMPLES: u64 = DICTATION_SAMPLE_RATE / 10;
pub const MAX_DICTATION_SAMPLES: u64 = DICTATION_SAMPLE_RATE * 60 * 5;
pub const DICTATION_PREVIEW_INTERVAL_SAMPLES: u64 = DICTATION_SAMPLE_RATE * 3 / 2;
pub const DICTATION_PREVIEW_OVERLAP_SAMPLES: u64 = DICTATION_SAMPLE_RATE / 3;
pub const QWEN3_MAX_AUDIO_SECONDS: u64 = 30;
const QWEN3_CHUNK_SECONDS: u64 = 25;
const QWEN3_CHUNK_OVERLAP_SECONDS: u64 = 1;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AudioInputError {
    Empty,
    TooShort,
    TooLong,
    IncompleteCopy,
    InvalidSample,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CaptureStartError {
    ModelNotReady,
    AlreadyActive,
    PermissionDenied,
    NoInputDevice,
    Unavailable,
}

pub fn capture_start_allowed(
    model_state: ModelState,
    engine_registered: bool,
    microphone_permission: MicrophonePermission,
    capture_active: bool,
) -> Result<(), CaptureStartError> {
    if !matches!(model_state, ModelState::Ready | ModelState::Installed) || !engine_registered {
        return Err(CaptureStartError::ModelNotReady);
    }
    if microphone_permission != MicrophonePermission::Granted {
        return Err(CaptureStartError::PermissionDenied);
    }
    if capture_active {
        return Err(CaptureStartError::AlreadyActive);
    }
    Ok(())
}

pub fn capture_start_error_from_code(code: i32) -> Option<CaptureStartError> {
    match code {
        0 => None,
        1 => Some(CaptureStartError::AlreadyActive),
        2 => Some(CaptureStartError::PermissionDenied),
        4 => Some(CaptureStartError::NoInputDevice),
        _ => Some(CaptureStartError::Unavailable),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CaptureStopError {
    NotActive,
    DeviceFailure,
    TooLong,
    NoSamples,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TranscriptValidationError {
    Empty,
    TooLong,
    InvalidDuration,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PasteTextError {
    Empty,
    TooLong,
    ContainsNull,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PasteNativeError {
    PermissionRequired,
    Unavailable,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DictionaryError {
    TooManyEntries,
    InvalidEntry,
    DuplicateSource,
}

pub fn validate_dictionary(dictionary: &BTreeMap<String, String>) -> Result<(), DictionaryError> {
    if dictionary.len() > 256 {
        return Err(DictionaryError::TooManyEntries);
    }
    let mut normalized_sources = std::collections::HashSet::with_capacity(dictionary.len());
    for (source, replacement) in dictionary {
        if source.trim().is_empty()
            || replacement.trim().is_empty()
            || source.chars().count() > 64
            || replacement.chars().count() > 64
            || source.chars().any(char::is_control)
            || replacement.chars().any(char::is_control)
        {
            return Err(DictionaryError::InvalidEntry);
        }
        if !normalized_sources.insert(caseless::default_case_fold_str(source)) {
            return Err(DictionaryError::DuplicateSource);
        }
    }
    Ok(())
}

pub fn validate_paste_text(text: &str) -> Result<(), PasteTextError> {
    if text.trim().is_empty() {
        return Err(PasteTextError::Empty);
    }
    if text.len() > 262_144 {
        return Err(PasteTextError::TooLong);
    }
    if text.contains('\0') {
        return Err(PasteTextError::ContainsNull);
    }
    Ok(())
}

pub fn paste_native_error_from_code(code: i32) -> Option<PasteNativeError> {
    match code {
        0 => None,
        1 => Some(PasteNativeError::PermissionRequired),
        _ => Some(PasteNativeError::Unavailable),
    }
}

pub fn validate_transcript(
    text: &str,
    duration_seconds: f64,
) -> Result<(), TranscriptValidationError> {
    if text.trim().is_empty() {
        return Err(TranscriptValidationError::Empty);
    }
    if text.len() > 262_144 {
        return Err(TranscriptValidationError::TooLong);
    }
    if !duration_seconds.is_finite() || duration_seconds <= 0.0 || duration_seconds > 300.0 {
        return Err(TranscriptValidationError::InvalidDuration);
    }
    Ok(())
}

pub fn capture_stop_error_from_code(code: i32) -> Option<CaptureStopError> {
    match code {
        0 => None,
        1 => Some(CaptureStopError::NotActive),
        4 => Some(CaptureStopError::TooLong),
        5 => Some(CaptureStopError::NoSamples),
        _ => Some(CaptureStopError::DeviceFailure),
    }
}

/// What the user sees when a recording cannot be used. Each cause has its own message so a failure
/// says which check it failed, instead of one generic line.
pub fn audio_input_error_message(error: AudioInputError) -> &'static str {
    match error {
        AudioInputError::Empty => {
            "No audio reached OfficeKit from the microphone. Check the input device in System Settings > Sound, then try again."
        }
        AudioInputError::TooShort => "The recording was shorter than a tenth of a second. Hold the key a little longer.",
        AudioInputError::TooLong => "Dictation exceeded the five-minute limit",
        AudioInputError::IncompleteCopy => "Audio was recorded but could not be copied. Please try again.",
        AudioInputError::InvalidSample => "Audio was recorded but contained invalid samples. Please try again.",
    }
}

pub fn collect_audio_samples(
    sample_count: u64,
    mut copy_samples: impl FnMut(&mut [f32]) -> u64,
) -> Result<Vec<f32>, AudioInputError> {
    if sample_count == 0 {
        return Err(AudioInputError::Empty);
    }
    if sample_count > MAX_DICTATION_SAMPLES {
        return Err(AudioInputError::TooLong);
    }
    if sample_count < MIN_DICTATION_SAMPLES {
        return Err(AudioInputError::TooShort);
    }

    let sample_length = usize::try_from(sample_count).map_err(|_| AudioInputError::TooLong)?;
    let mut samples = vec![0.0; sample_length];
    if copy_samples(&mut samples) != sample_count {
        return Err(AudioInputError::IncompleteCopy);
    }
    if samples
        .iter()
        .any(|sample| !sample.is_finite() || !(-1.0..=1.0).contains(sample))
    {
        return Err(AudioInputError::InvalidSample);
    }
    Ok(samples)
}

#[cfg(test)]
mod audio_input_message_tests {
    use super::{audio_input_error_message, AudioInputError};
    use std::collections::HashSet;

    #[test]
    fn each_cause_has_its_own_non_empty_message() {
        let causes = [
            AudioInputError::Empty,
            AudioInputError::TooShort,
            AudioInputError::TooLong,
            AudioInputError::IncompleteCopy,
            AudioInputError::InvalidSample,
        ];
        let messages: HashSet<&str> = causes.into_iter().map(audio_input_error_message).collect();
        assert_eq!(messages.len(), causes.len());
        assert!(messages.iter().all(|message| !message.trim().is_empty()));
        assert!(!messages
            .iter()
            .any(|message| message.contains("empty, incomplete")));
    }
}

pub fn qwen3_chunk_ranges(sample_count: u64) -> Vec<std::ops::Range<usize>> {
    let Ok(sample_count) = usize::try_from(sample_count) else {
        return Vec::new();
    };
    if sample_count == 0 {
        return Vec::new();
    }

    let maximum_samples = (QWEN3_MAX_AUDIO_SECONDS * DICTATION_SAMPLE_RATE) as usize;
    if sample_count <= maximum_samples {
        return vec![0..sample_count];
    }

    let chunk_samples = (QWEN3_CHUNK_SECONDS * DICTATION_SAMPLE_RATE) as usize;
    let overlap_samples = (QWEN3_CHUNK_OVERLAP_SECONDS * DICTATION_SAMPLE_RATE) as usize;
    let stride = chunk_samples - overlap_samples;
    let mut ranges = Vec::new();
    let mut start = 0_usize;
    loop {
        let end = start.saturating_add(chunk_samples).min(sample_count);
        ranges.push(start..end);
        if end == sample_count {
            return ranges;
        }
        start = start.saturating_add(stride);
    }
}

pub fn merge_qwen3_transcript_chunks(chunks: &[String]) -> String {
    let mut merged: Vec<String> = Vec::new();
    for chunk in chunks {
        let words: Vec<&str> = chunk.split_whitespace().collect();
        if words.is_empty() {
            continue;
        }
        let maximum_overlap = merged.len().min(words.len()).min(16);
        let overlap = (1..=maximum_overlap)
            .rev()
            .find(|length| {
                merged[merged.len() - length..]
                    .iter()
                    .zip(&words[..*length])
                    .all(|(left, right)| {
                        normalized_transcript_word(left) == normalized_transcript_word(right)
                    })
            })
            .unwrap_or(0);
        for index in 0..overlap {
            let merged_index = merged.len() - overlap + index;
            merged[merged_index] = words[index].to_string();
        }
        merged.extend(words.into_iter().skip(overlap).map(str::to_string));
    }
    merged.join(" ")
}

pub fn dictation_preview_range(
    processed_samples: u64,
    available_samples: u64,
) -> Option<std::ops::Range<usize>> {
    if available_samples.saturating_sub(processed_samples) < DICTATION_PREVIEW_INTERVAL_SAMPLES {
        return None;
    }
    let start = processed_samples.saturating_sub(DICTATION_PREVIEW_OVERLAP_SAMPLES);
    Some(start as usize..available_samples as usize)
}

/// A live session is fed in pieces of at least this much new sound: 0.28 s, half of one of
/// Parakeet Unified's 0.56 s chunks, so a chunk is never held back by more than one poll.
pub const DICTATION_LIVE_FEED_MIN_SAMPLES: u64 = DICTATION_SAMPLE_RATE * 28 / 100;

/// The new sound to give a model that keeps its own live session (Parakeet Unified). Unlike
/// `dictation_preview_range` it never repeats a sample: the session remembers what it heard.
pub fn dictation_live_feed_range(
    fed_samples: u64,
    available_samples: u64,
) -> Option<std::ops::Range<usize>> {
    if available_samples.saturating_sub(fed_samples) < DICTATION_LIVE_FEED_MIN_SAMPLES {
        return None;
    }
    Some(fed_samples as usize..available_samples as usize)
}

/// The spoken languages Nemotron 3.5 can be told to expect, each with the locale the model
/// is given. These are the locales NVIDIA lists as working out of the box; a language with
/// two of them is given its first. The model's own file names 121 keys, most of them
/// untrained, so nothing outside this list is passed on.
pub const NEMOTRON_LANGUAGES: &[(&str, &str)] = &[
    ("en", "en-US"),
    ("es", "es-US"),
    ("fr", "fr-FR"),
    ("it", "it-IT"),
    ("pt", "pt-BR"),
    ("nl", "nl-NL"),
    ("de", "de-DE"),
    ("tr", "tr-TR"),
    ("ru", "ru-RU"),
    ("ar", "ar-AR"),
    ("hi", "hi-IN"),
    ("ja", "ja-JP"),
    ("ko", "ko-KR"),
    ("vi", "vi-VN"),
    ("uk", "uk-UA"),
    ("pl", "pl-PL"),
    ("sv", "sv-SE"),
    ("cs", "cs-CZ"),
    ("nb", "nb-NO"),
    ("da", "da-DK"),
    ("bg", "bg-BG"),
    ("fi", "fi-FI"),
    ("hr", "hr-HR"),
    ("sk", "sk-SK"),
    ("zh", "zh-CN"),
    ("hu", "hu-HU"),
    ("ro", "ro-RO"),
    ("et", "et-EE"),
];

/// The second locales of the four languages that have two.
pub const NEMOTRON_EXTRA_LOCALES: &[&str] = &["en-GB", "es-ES", "fr-CA", "pt-PT"];

/// What Nemotron 3.5 is told for a spoken-language choice: a locale, or `auto` (the model
/// detects the language) for no choice and for anything it does not take.
pub fn nemotron_language(spoken_language: Option<&str>) -> &'static str {
    let Some(choice) = spoken_language else {
        return "auto";
    };
    NEMOTRON_LANGUAGES
        .iter()
        .find(|(code, locale)| *code == choice || *locale == choice)
        .map(|(_, locale)| *locale)
        .or_else(|| {
            NEMOTRON_EXTRA_LOCALES
                .iter()
                .find(|locale| **locale == choice)
                .copied()
        })
        .unwrap_or("auto")
}

/// SenseVoice reads one utterance at a time and is meant for pieces of up to about 30 s.
pub const SENSEVOICE_MAX_AUDIO_SECONDS: u64 = 30;
const SENSEVOICE_CHUNK_SECONDS: u64 = 25;

/// The language index SenseVoice takes for a spoken-language choice. Anything it was not
/// trained to be told (and no choice at all) is 0: the model detects the language itself.
pub fn sensevoice_language_index(spoken_language: Option<&str>) -> i32 {
    match spoken_language {
        Some("zh") => 3,
        Some("en") => 4,
        Some("yue") => 7,
        Some("ja") => 11,
        Some("ko") => 12,
        _ => 0,
    }
}

/// The spoken languages SenseVoice can be told to expect.
pub const SENSEVOICE_LANGUAGES: &[&str] = &["zh", "yue", "en", "ja", "ko"];

/// Sound of up to 30 s is one piece; longer sound is cut into 25 s pieces with no overlap.
/// Chinese and Japanese have no spaces to line an overlap up on, so a repeated second
/// would be written twice.
pub fn sensevoice_chunk_ranges(sample_count: u64) -> Vec<std::ops::Range<usize>> {
    let Ok(sample_count) = usize::try_from(sample_count) else {
        return Vec::new();
    };
    if sample_count == 0 {
        return Vec::new();
    }
    if sample_count <= (SENSEVOICE_MAX_AUDIO_SECONDS * DICTATION_SAMPLE_RATE) as usize {
        return vec![0..sample_count];
    }
    let chunk = (SENSEVOICE_CHUNK_SECONDS * DICTATION_SAMPLE_RATE) as usize;
    (0..sample_count)
        .step_by(chunk)
        .map(|start| start..start.saturating_add(chunk).min(sample_count))
        .collect()
}

/// True for a character of a script written without spaces between words.
fn written_without_spaces(character: char) -> bool {
    matches!(
        character as u32,
        0x3000..=0x30FF // CJK punctuation, hiragana, katakana
            | 0x3400..=0x4DBF // CJK extension A
            | 0x4E00..=0x9FFF // CJK unified ideographs
            | 0xF900..=0xFAFF // CJK compatibility ideographs
            | 0xFF00..=0xFFEF // full-width forms
            | 0x20000..=0x2FA1F // CJK extensions B and later
    )
}

/// Joins the text of consecutive pieces: with a space, except where Chinese or Japanese
/// text meets Chinese or Japanese text.
pub fn join_sensevoice_chunks(chunks: &[String]) -> String {
    let mut joined = String::new();
    for chunk in chunks.iter().map(|chunk| chunk.trim()) {
        let (Some(last), Some(first)) = (joined.chars().last(), chunk.chars().next()) else {
            joined.push_str(chunk);
            continue;
        };
        if !(written_without_spaces(last) && written_without_spaces(first)) {
            joined.push(' ');
        }
        joined.push_str(chunk);
    }
    joined
}

pub fn transcribe_sensevoice_chunks(
    samples: &[f32],
    mut transcribe: impl FnMut(&[f32]) -> Result<String, String>,
) -> Result<String, String> {
    let ranges = sensevoice_chunk_ranges(samples.len() as u64);
    if ranges.is_empty() {
        return Err("SenseVoice received no audio samples".to_string());
    }
    let mut transcripts = Vec::with_capacity(ranges.len());
    for range in ranges {
        transcripts.push(transcribe(&samples[range])?);
    }
    Ok(join_sensevoice_chunks(&transcripts))
}

pub fn transcribe_qwen3_chunks(
    samples: &[f32],
    mut transcribe: impl FnMut(&[f32]) -> Result<String, String>,
) -> Result<String, String> {
    let ranges = qwen3_chunk_ranges(samples.len() as u64);
    if ranges.is_empty() {
        return Err("Qwen3 received no audio samples".to_string());
    }
    let mut transcripts = Vec::with_capacity(ranges.len());
    for range in ranges {
        transcripts.push(transcribe(&samples[range])?);
    }
    Ok(merge_qwen3_transcript_chunks(&transcripts))
}

fn normalized_transcript_word(word: &str) -> String {
    word.chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ModelState {
    Unsupported,
    NotInstalled,
    Installed,
    Preparing,
    Ready,
    Failed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DictationModel {
    ParakeetV2,
    ParakeetV3,
    ParakeetUnifiedEn,
    Qwen3Asr,
    SenseVoiceSmall,
    Nemotron35Asr,
    /// One language pack at a time; which one follows from the spoken language (`tiny_asr`).
    TinyAsr,
    WhisperTiny,
    WhisperBase,
    WhisperSmall,
    WhisperMedium,
    WhisperLargeV3,
    WhisperLargeV3Turbo,
    WhisperLargeV3TurboQ5,
}

impl DictationModel {
    /// Every model, in the order the downloaded-models list shows them. The Parakeet rows
    /// stay together: their shared dictionary model is listed right after the last of them.
    pub const ALL: [Self; 14] = [
        Self::ParakeetV3,
        Self::ParakeetV2,
        Self::ParakeetUnifiedEn,
        Self::Qwen3Asr,
        Self::SenseVoiceSmall,
        Self::Nemotron35Asr,
        Self::TinyAsr,
        Self::WhisperTiny,
        Self::WhisperBase,
        Self::WhisperSmall,
        Self::WhisperMedium,
        Self::WhisperLargeV3,
        Self::WhisperLargeV3Turbo,
        Self::WhisperLargeV3TurboQ5,
    ];

    pub fn from_id(model_id: &str) -> Option<Self> {
        match model_id {
            "parakeet_v2" => Some(Self::ParakeetV2),
            "parakeet_v3" => Some(Self::ParakeetV3),
            "parakeet_unified_en" => Some(Self::ParakeetUnifiedEn),
            "sensevoice_small" => Some(Self::SenseVoiceSmall),
            "nemotron_3_5_asr" => Some(Self::Nemotron35Asr),
            "tinyasr" => Some(Self::TinyAsr),
            "qwen3_asr" => Some(Self::Qwen3Asr),
            "whisper_tiny" => Some(Self::WhisperTiny),
            "whisper_base" => Some(Self::WhisperBase),
            "whisper_small" => Some(Self::WhisperSmall),
            "whisper_medium" => Some(Self::WhisperMedium),
            "whisper_large_v3" => Some(Self::WhisperLargeV3),
            "whisper_large_v3_turbo" => Some(Self::WhisperLargeV3Turbo),
            "whisper_large_v3_turbo_q5" => Some(Self::WhisperLargeV3TurboQ5),
            _ => None,
        }
    }

    /// The Parakeet models share the dictionary model that corrects their transcripts.
    pub const fn is_parakeet(self) -> bool {
        matches!(
            self,
            Self::ParakeetV2 | Self::ParakeetV3 | Self::ParakeetUnifiedEn
        )
    }

    /// True for a model that streams: the live preview feeds it new sound and it returns the
    /// text so far. The other models decode the preview in separate 1.5 s windows.
    pub const fn keeps_live_session(self) -> bool {
        matches!(self, Self::ParakeetUnifiedEn | Self::Nemotron35Asr)
    }

    /// The models OfficeKit downloads itself, file by file, from a pinned commit with a size
    /// and SHA-256 for every file. Parakeet v2 and v3 are still fetched by FluidAudio, and
    /// Whisper is one pinned file (`whisper_sha256`).
    pub const fn pinned_files(self) -> Option<&'static crate::model_download::PinnedModel> {
        match self {
            Self::ParakeetUnifiedEn => Some(&crate::model_download::PARAKEET_UNIFIED_EN),
            Self::Qwen3Asr => Some(&crate::model_download::QWEN3_ASR_F32),
            Self::SenseVoiceSmall => Some(&crate::model_download::SENSEVOICE_SMALL_INT8),
            Self::Nemotron35Asr => Some(&crate::model_download::NEMOTRON_3_5_MULTILINGUAL_2240),
            _ => None,
        }
    }

    pub const fn id(self) -> &'static str {
        match self {
            Self::ParakeetV2 => "parakeet_v2",
            Self::ParakeetV3 => "parakeet_v3",
            Self::ParakeetUnifiedEn => "parakeet_unified_en",
            Self::Qwen3Asr => "qwen3_asr",
            Self::SenseVoiceSmall => "sensevoice_small",
            Self::Nemotron35Asr => "nemotron_3_5_asr",
            Self::TinyAsr => "tinyasr",
            Self::WhisperTiny => "whisper_tiny",
            Self::WhisperBase => "whisper_base",
            Self::WhisperSmall => "whisper_small",
            Self::WhisperMedium => "whisper_medium",
            Self::WhisperLargeV3 => "whisper_large_v3",
            Self::WhisperLargeV3Turbo => "whisper_large_v3_turbo",
            Self::WhisperLargeV3TurboQ5 => "whisper_large_v3_turbo_q5",
        }
    }

    pub const fn display_name(self) -> &'static str {
        match self {
            Self::ParakeetV2 => "Parakeet v2 · English",
            Self::ParakeetV3 => "Parakeet v3 · Multilingual",
            Self::ParakeetUnifiedEn => "Parakeet Unified · English",
            Self::Qwen3Asr => "Qwen3 ASR 0.6B · Multilingual",
            Self::SenseVoiceSmall => "SenseVoice · Chinese, Japanese, Korean",
            Self::Nemotron35Asr => "Nemotron 3.5 · Multilingual",
            Self::TinyAsr => "TinyASR · 73 languages",
            Self::WhisperTiny => "Whisper Tiny · Multilingual",
            Self::WhisperBase => "Whisper Base · Multilingual",
            Self::WhisperSmall => "Whisper Small · Multilingual",
            Self::WhisperMedium => "Whisper Medium · Multilingual",
            Self::WhisperLargeV3 => "Whisper Large v3 · Multilingual",
            Self::WhisperLargeV3Turbo => "Whisper Large v3 Turbo · Multilingual",
            Self::WhisperLargeV3TurboQ5 => "Whisper Large v3 Turbo Quantized · Multilingual",
        }
    }

    pub const fn supported_languages(self) -> &'static str {
        match self {
            Self::ParakeetV2 | Self::ParakeetUnifiedEn => "English speech",
            Self::ParakeetV3 => "25 European languages",
            Self::Qwen3Asr => "30 languages + 22 Chinese dialects · macOS 15+",
            Self::SenseVoiceSmall => "Mandarin, Cantonese, English, Japanese and Korean",
            Self::Nemotron35Asr => "28 languages",
            Self::TinyAsr => "73 languages, one at a time",
            Self::WhisperTiny
            | Self::WhisperBase
            | Self::WhisperSmall
            | Self::WhisperMedium
            | Self::WhisperLargeV3
            | Self::WhisperLargeV3Turbo
            | Self::WhisperLargeV3TurboQ5 => "99+ languages · Tamil included · Apple Silicon",
        }
    }

    pub const fn cache_slug(self) -> &'static str {
        match self {
            Self::ParakeetV2 => "parakeet-tdt-0.6b-v2",
            Self::ParakeetV3 => "parakeet-tdt-0.6b-v3",
            // FluidAudio's own folder name for this repository.
            Self::ParakeetUnifiedEn => "parakeet-unified-en-0.6b",
            Self::Qwen3Asr => "qwen3-asr-0.6b/f32",
            // FluidAudio's own folder name for this repository.
            Self::SenseVoiceSmall => "sensevoice-small",
            // FluidAudio's own layout: its folder for the model, then the variant and its tier.
            Self::Nemotron35Asr => "nemotron-multilingual/multilingual/2240ms",
            // The folder of every pack; each has its own folder inside.
            Self::TinyAsr => "tinyasr",
            Self::WhisperTiny => "whisper.cpp/tiny",
            Self::WhisperBase => "whisper.cpp/base",
            Self::WhisperSmall => "whisper.cpp/small",
            Self::WhisperMedium => "whisper.cpp/medium",
            Self::WhisperLargeV3 => "whisper.cpp/large-v3",
            Self::WhisperLargeV3Turbo => "whisper.cpp/large-v3-turbo",
            Self::WhisperLargeV3TurboQ5 => "whisper.cpp/large-v3-turbo-q5_0",
        }
    }

    /// True for the models kept in OfficeKit's own folder; the others are in FluidAudio's.
    pub const fn in_officekit_folder(self) -> bool {
        self.whisper_variant().is_some() || matches!(self, Self::TinyAsr)
    }

    /// The folder the model's files are in. For TinyASR it is the pack of the spoken language,
    /// and there is none until a language is chosen.
    pub fn files_directory(self, home: &Path, spoken_language: Option<&str>) -> Option<PathBuf> {
        let directory = self.cache_directory(home);
        if self != Self::TinyAsr {
            return Some(directory);
        }
        Some(crate::tiny_asr::pack_for(spoken_language?)?.folder(&directory))
    }

    pub fn cache_directory(self, home: &Path) -> PathBuf {
        let root = if self.in_officekit_folder() {
            home.join("Library")
                .join("Application Support")
                .join("OfficeKit")
                .join("Models")
        } else {
            home.join("Library")
                .join("Application Support")
                .join("FluidAudio")
                .join("Models")
        };
        root.join(self.cache_slug())
    }

    pub const fn joint_model(self) -> &'static str {
        match self {
            Self::ParakeetV2 => PARAKEET_V2_JOINT_MODEL,
            Self::ParakeetV3 => PARAKEET_V3_JOINT_MODEL,
            Self::ParakeetUnifiedEn
            | Self::Qwen3Asr
            | Self::SenseVoiceSmall
            | Self::Nemotron35Asr
            | Self::TinyAsr => "",
            Self::WhisperTiny
            | Self::WhisperBase
            | Self::WhisperSmall
            | Self::WhisperMedium
            | Self::WhisperLargeV3
            | Self::WhisperLargeV3Turbo
            | Self::WhisperLargeV3TurboQ5 => "",
        }
    }

    pub const fn whisper_variant(self) -> Option<&'static str> {
        match self {
            Self::WhisperTiny => Some("tiny"),
            Self::WhisperBase => Some("base"),
            Self::WhisperSmall => Some("small"),
            Self::WhisperMedium => Some("medium"),
            Self::WhisperLargeV3 => Some("large-v3"),
            Self::WhisperLargeV3Turbo => Some("large-v3-turbo"),
            Self::WhisperLargeV3TurboQ5 => Some("large-v3-turbo-q5_0"),
            Self::ParakeetV2
            | Self::ParakeetV3
            | Self::ParakeetUnifiedEn
            | Self::Qwen3Asr
            | Self::SenseVoiceSmall
            | Self::Nemotron35Asr
            | Self::TinyAsr => None,
        }
    }

    pub const fn whisper_filename(self) -> Option<&'static str> {
        match self {
            Self::WhisperTiny => Some("ggml-tiny.bin"),
            Self::WhisperBase => Some("ggml-base.bin"),
            Self::WhisperSmall => Some("ggml-small.bin"),
            Self::WhisperMedium => Some("ggml-medium.bin"),
            Self::WhisperLargeV3 => Some("ggml-large-v3.bin"),
            Self::WhisperLargeV3Turbo => Some("ggml-large-v3-turbo.bin"),
            Self::WhisperLargeV3TurboQ5 => Some("ggml-large-v3-turbo-q5_0.bin"),
            Self::ParakeetV2
            | Self::ParakeetV3
            | Self::ParakeetUnifiedEn
            | Self::Qwen3Asr
            | Self::SenseVoiceSmall
            | Self::Nemotron35Asr
            | Self::TinyAsr => None,
        }
    }

    pub const fn whisper_file_size(self) -> Option<u64> {
        match self {
            Self::WhisperTiny => Some(77_691_713),
            Self::WhisperBase => Some(147_951_465),
            Self::WhisperSmall => Some(487_601_967),
            Self::WhisperMedium => Some(1_533_763_059),
            Self::WhisperLargeV3 => Some(3_095_033_483),
            Self::WhisperLargeV3Turbo => Some(1_624_555_275),
            Self::WhisperLargeV3TurboQ5 => Some(574_041_195),
            Self::ParakeetV2
            | Self::ParakeetV3
            | Self::ParakeetUnifiedEn
            | Self::Qwen3Asr
            | Self::SenseVoiceSmall
            | Self::Nemotron35Asr
            | Self::TinyAsr => None,
        }
    }

    pub const fn whisper_sha256(self) -> Option<&'static str> {
        match self {
            Self::WhisperTiny => {
                Some("be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21")
            }
            Self::WhisperLargeV3TurboQ5 => {
                Some("394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2")
            }
            Self::WhisperBase => {
                Some("60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe")
            }
            Self::WhisperSmall => {
                Some("1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b")
            }
            Self::WhisperMedium => {
                Some("6c14d5adee5f86394037b4e4e8b59f1673b6cee10e3cf0b11bbdbee79c156208")
            }
            Self::WhisperLargeV3 => {
                Some("64d182b440b98d5203c4f9bd541544d84c605196c4f7b845dfa11fb23594d1e2")
            }
            Self::WhisperLargeV3Turbo => {
                Some("1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69")
            }
            Self::ParakeetV2
            | Self::ParakeetV3
            | Self::ParakeetUnifiedEn
            | Self::Qwen3Asr
            | Self::SenseVoiceSmall
            | Self::Nemotron35Asr
            | Self::TinyAsr => None,
        }
    }

    pub const fn whisper_supports_english_translation(self) -> bool {
        matches!(self, Self::WhisperMedium | Self::WhisperLargeV3)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PrepareDecision {
    Start,
    AlreadyPreparing,
    AlreadyReady,
    Unsupported,
}

pub fn model_switch_allowed(
    state: ModelState,
    capture_active: bool,
    shortcut_enabled: bool,
) -> bool {
    !capture_active && !shortcut_enabled && state != ModelState::Preparing
}

pub fn model_delete_allowed(
    is_selected: bool,
    state: ModelState,
    capture_active: bool,
    shortcut_enabled: bool,
    meeting_recording: bool,
) -> bool {
    !is_selected
        || (model_switch_allowed(state, capture_active, shortcut_enabled) && !meeting_recording)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MicrophonePermission {
    Granted,
    Undetermined,
    Denied,
    Unavailable,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AccessibilityPermission {
    Granted,
    Denied,
    /// macOS 27.3 and later: allowed for the apps the person chose, not for every app.
    ChosenApps,
    Unavailable,
}

pub fn accessibility_permission_from_code(code: i32) -> AccessibilityPermission {
    match code {
        0 => AccessibilityPermission::Granted,
        1 => AccessibilityPermission::Denied,
        2 => AccessibilityPermission::ChosenApps,
        _ => AccessibilityPermission::Unavailable,
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HotkeyMonitorStartError {
    AlreadyActive,
    PermissionRequired,
    Unavailable,
}

pub fn hotkey_monitor_start_error_from_code(code: i32) -> Option<HotkeyMonitorStartError> {
    match code {
        0 => None,
        1 => Some(HotkeyMonitorStartError::AlreadyActive),
        2 => Some(HotkeyMonitorStartError::PermissionRequired),
        _ => Some(HotkeyMonitorStartError::Unavailable),
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum HotkeyState {
    Disabled,
    Ready,
    Recording,
    Processing,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DictationHotkeyKey {
    Fn,
    LeftOption,
    RightOption,
    LeftControl,
    RightControl,
    LeftCommand,
    RightCommand,
    LeftShift,
    RightShift,
    Custom,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DictationCustomHotkey {
    pub key_code: u16,
    pub modifier_mask: u8,
    pub label: String,
}

const SUPPORTED_CUSTOM_HOTKEY_KEY_CODES: &[u16] = &[
    0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26,
    27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
    51, 53, 64, 79, 80, 90, 96, 97, 98, 99, 100, 101, 103, 105, 106, 107, 109, 111, 113, 115, 116,
    117, 118, 119, 120, 121, 122, 123, 124, 125, 126,
];

pub fn validate_custom_hotkey(
    key_code: u16,
    modifier_mask: u8,
    label: String,
) -> Result<DictationCustomHotkey, &'static str> {
    const SAFE_STANDALONE_FUNCTION_KEYS: [u16; 8] = [105, 107, 113, 106, 64, 79, 80, 90];
    if !SUPPORTED_CUSTOM_HOTKEY_KEY_CODES.contains(&key_code) || modifier_mask & !0b1111 != 0 {
        return Err("Choose a supported Mac key and modifier combination.");
    }
    if label.is_empty() || label.chars().count() > 48 || label.chars().any(char::is_control) {
        return Err("Shortcut label is invalid.");
    }
    if modifier_mask == 0 && !SAFE_STANDALONE_FUNCTION_KEYS.contains(&key_code) {
        return Err("Use a modifier with this key, or choose F13 through F20 by itself.");
    }
    let command = modifier_mask & 0b1000 != 0;
    let option = modifier_mask & 0b0010 != 0;
    let control = modifier_mask & 0b0001 != 0;
    if (command && [12, 13, 48, 49].contains(&key_code))
        || (command && option && key_code == 53)
        || (control && [123, 124, 125, 126].contains(&key_code))
    {
        return Err("That key combination is reserved by macOS.");
    }
    Ok(DictationCustomHotkey {
        key_code,
        modifier_mask,
        label,
    })
}

/// Validates a global shortcut that may use Control with the arrow keys together with other
/// modifiers (Mission Control owns Control plus an arrow on its own).
pub fn validate_global_shortcut(key_code: u16, modifier_mask: u8) -> Result<(), &'static str> {
    const SAFE_STANDALONE_FUNCTION_KEYS: [u16; 8] = [105, 107, 113, 106, 64, 79, 80, 90];
    if !SUPPORTED_CUSTOM_HOTKEY_KEY_CODES.contains(&key_code) || modifier_mask & !0b1111 != 0 {
        return Err("Choose a supported Mac key and modifier combination.");
    }
    if modifier_mask == 0 && !SAFE_STANDALONE_FUNCTION_KEYS.contains(&key_code) {
        return Err("Use a modifier with this key, or choose F13 through F20 by itself.");
    }
    let command = modifier_mask & 0b1000 != 0;
    let option = modifier_mask & 0b0010 != 0;
    let arrow = [123, 124, 125, 126].contains(&key_code);
    if (command && [12, 13, 48, 49].contains(&key_code))
        || (command && option && key_code == 53)
        || (modifier_mask == 0b0001 && arrow)
    {
        return Err("That key combination is reserved by macOS.");
    }
    Ok(())
}

impl Default for DictationHotkeyKey {
    fn default() -> Self {
        Self::LeftOption
    }
}

impl DictationHotkeyKey {
    pub fn native_id(self) -> i32 {
        match self {
            Self::Fn => 0,
            Self::LeftOption => 1,
            Self::RightOption => 2,
            Self::LeftControl => 3,
            Self::RightControl => 4,
            Self::LeftCommand => 5,
            Self::RightCommand => 6,
            Self::LeftShift => 7,
            Self::RightShift => 8,
            Self::Custom => 9,
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Fn => "Fn",
            Self::LeftOption => "Left Option",
            Self::RightOption => "Right Option",
            Self::LeftControl => "Left Control",
            Self::RightControl => "Right Control",
            Self::LeftCommand => "Left Command",
            Self::RightCommand => "Right Command",
            Self::LeftShift => "Left Shift",
            Self::RightShift => "Right Shift",
            Self::Custom => "Custom shortcut",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HotkeyEvent {
    Enable,
    Disable,
    KeyDown,
    KeyUp,
    CaptureFailed,
    TranscriptionFinished,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HotkeyAction {
    None,
    StartCapture,
    StopAndTranscribe,
    StopCaptureAndMonitor,
    StopMonitor,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct HotkeyTransition {
    pub state: HotkeyState,
    pub action: HotkeyAction,
}

pub fn transition_hotkey(state: HotkeyState, event: HotkeyEvent) -> HotkeyTransition {
    use HotkeyAction::{None, StartCapture, StopAndTranscribe, StopCaptureAndMonitor, StopMonitor};
    use HotkeyEvent::{CaptureFailed, Disable, Enable, KeyDown, KeyUp, TranscriptionFinished};
    use HotkeyState::{Disabled, Processing, Ready, Recording};

    let (next_state, action) = match (state, event) {
        (Disabled, Enable) => (Ready, None),
        (Ready, Disable) | (Processing, Disable) => (Disabled, StopMonitor),
        (Recording, Disable) => (Disabled, StopCaptureAndMonitor),
        (Ready, KeyDown) => (Recording, StartCapture),
        (Recording, KeyUp) => (Processing, StopAndTranscribe),
        (Recording, CaptureFailed) => (Ready, None),
        (Processing, TranscriptionFinished) => (Ready, None),
        (current, _) => (current, None),
    };
    HotkeyTransition {
        state: next_state,
        action,
    }
}

pub fn microphone_permission_from_code(code: i32) -> MicrophonePermission {
    match code {
        0 => MicrophonePermission::Granted,
        1 => MicrophonePermission::Undetermined,
        2 => MicrophonePermission::Denied,
        _ => MicrophonePermission::Unavailable,
    }
}

/// How long a held-key dictation waits for the microphone to deliver real sound before it
/// says so on the overlay, while the key is still held. Bluetooth headsets can take 1–2 s
/// to switch to their microphone; approved mock 2026-12-10.
pub const MIC_START_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(3_000);

/// What the native capture has delivered since this dictation started.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MicSignal {
    /// No dictation capture is running.
    NotCapturing,
    /// The engine is starting; no buffer has arrived yet.
    Waiting,
    /// Buffers arrive, but every sample is exactly zero (muted or dead input).
    DigitalSilence,
    /// At least one non-zero sample arrived: the microphone is live.
    Live,
}

pub fn mic_signal_from_code(code: i32) -> MicSignal {
    match code {
        0 => MicSignal::Waiting,
        1 => MicSignal::DigitalSilence,
        2 => MicSignal::Live,
        _ => MicSignal::NotCapturing,
    }
}

/// Why a dictation is abandoned at `MIC_START_TIMEOUT` while the key is still held.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MicStartFailure {
    /// Nothing arrived: report it now, not after the person has spoken.
    NoSound,
    /// Only exact zeros arrived.
    OnlySilence,
}

/// Checked once, at `MIC_START_TIMEOUT`. A live microphone already switched the overlay to
/// "Listening — speak now" itself; an ended capture has nothing left to report.
pub fn mic_start_failure(signal: MicSignal) -> Option<MicStartFailure> {
    match signal {
        MicSignal::Waiting => Some(MicStartFailure::NoSound),
        MicSignal::DigitalSilence => Some(MicStartFailure::OnlySilence),
        MicSignal::Live | MicSignal::NotCapturing => None,
    }
}

#[cfg(test)]
mod mic_start_tests {
    use super::{mic_signal_from_code, mic_start_failure, MicSignal, MicStartFailure};

    #[test]
    fn native_signal_codes_map_without_assuming_a_live_microphone() {
        assert_eq!(mic_signal_from_code(0), MicSignal::Waiting);
        assert_eq!(mic_signal_from_code(1), MicSignal::DigitalSilence);
        assert_eq!(mic_signal_from_code(2), MicSignal::Live);
        assert_eq!(mic_signal_from_code(-1), MicSignal::NotCapturing);
        assert_eq!(mic_signal_from_code(7), MicSignal::NotCapturing);
    }

    #[test]
    fn a_dead_microphone_is_reported_while_the_key_is_still_held() {
        assert_eq!(
            mic_start_failure(MicSignal::Waiting),
            Some(MicStartFailure::NoSound)
        );
        assert_eq!(
            mic_start_failure(MicSignal::DigitalSilence),
            Some(MicStartFailure::OnlySilence)
        );
    }

    #[test]
    fn the_microphone_gets_three_seconds_the_approved_limit() {
        // Long enough for a Bluetooth headset to switch on, short enough to beat a sentence.
        assert_eq!(super::MIC_START_TIMEOUT, std::time::Duration::from_secs(3));
    }

    #[test]
    fn a_live_or_ended_capture_is_left_alone() {
        assert_eq!(mic_start_failure(MicSignal::Live), None);
        assert_eq!(mic_start_failure(MicSignal::NotCapturing), None);
    }
}

/// Settings › Dictation › Keep mic ready: how long the microphone stays open after a dictation
/// (0 is "Close at once"). Owner decision 2026-12-10: configurable, 2 seconds by default. Rust
/// applies no default: Settings always sends both values, and the default lives where it is
/// used (Swift `dictationDefaultWarmMicrophoneSeconds`, the UI's `keepMicReadySeconds`).
pub const KEEP_MIC_READY_SECONDS: [u32; 5] = [0, 1, 2, 5, 30];

pub fn validate_keep_mic_ready_seconds(seconds: u32) -> Result<u32, String> {
    if KEEP_MIC_READY_SECONDS.contains(&seconds) {
        Ok(seconds)
    } else {
        Err("Keep mic ready must be 0, 1, 2, 5 or 30 seconds".into())
    }
}

#[cfg(test)]
mod mic_ready_tests {
    use super::{validate_keep_mic_ready_seconds, KEEP_MIC_READY_SECONDS};

    #[test]
    fn keep_mic_ready_offers_close_at_once_and_four_holds() {
        assert_eq!(KEEP_MIC_READY_SECONDS, [0, 1, 2, 5, 30]);
    }

    #[test]
    fn every_listed_hold_is_accepted() {
        for seconds in [0, 1, 2, 5, 30] {
            assert_eq!(validate_keep_mic_ready_seconds(seconds), Ok(seconds));
        }
    }

    #[test]
    fn any_other_hold_is_rejected_with_a_message() {
        for seconds in [3, 4, 10, 29, 31, 60, u32::MAX] {
            let error = validate_keep_mic_ready_seconds(seconds).unwrap_err();
            assert!(error.contains("Keep mic ready"), "{error}");
        }
    }
}

pub fn model_cache_directory(home: &Path, model: DictationModel) -> PathBuf {
    model.cache_directory(home)
}

/// FluidAudio's folder for the small model that corrects dictionary words in Parakeet
/// transcripts (CTC 110M, about 100 MB). Every Parakeet model shares it.
const PARAKEET_VOCABULARY_SLUG: &str = "parakeet-ctc-110m-coreml";
/// The id the downloaded-models list gives the dictionary model. It is not a speech model,
/// so `DictationModel::from_id` rejects it and it can't be selected or deleted on its own.
pub const PARAKEET_VOCABULARY_ID: &str = "parakeet_vocabulary";

pub fn parakeet_vocabulary_directory(home: &Path) -> PathBuf {
    DictationModel::ParakeetV3
        .cache_directory(home)
        .with_file_name(PARAKEET_VOCABULARY_SLUG)
}

/// The files FluidAudio's `CtcModels.modelsExist` requires: a folder missing one is still
/// downloading (or broken), so it is not listed as downloaded.
pub const CTC_VOCABULARY_DIRECTORIES: [&str; 2] =
    ["MelSpectrogram.mlmodelc", "AudioEncoder.mlmodelc"];
pub const CTC_VOCABULARY_FILE: &str = "vocab.json";

pub fn parakeet_vocabulary_present(directory: &Path) -> bool {
    // symlink_metadata describes a link itself, which is neither a file nor a folder, so a
    // symlinked entry (or folder) never counts.
    let is = |path: PathBuf, directory: bool| {
        fs::symlink_metadata(path).is_ok_and(|metadata| {
            if directory {
                metadata.is_dir()
            } else {
                metadata.is_file()
            }
        })
    };
    is(directory.to_path_buf(), true)
        && CTC_VOCABULARY_DIRECTORIES
            .iter()
            .all(|name| is(directory.join(name), true))
        && is(directory.join(CTC_VOCABULARY_FILE), false)
}

/// Removing a Parakeet model also removes the shared vocabulary model, unless another
/// Parakeet model is still installed and needs it.
pub fn removes_parakeet_vocabulary(
    deleted: DictationModel,
    other_parakeet_installed: bool,
) -> bool {
    deleted.is_parakeet() && !other_parakeet_installed
}

pub fn request_prepare(state: ModelState) -> PrepareDecision {
    match state {
        ModelState::Unsupported => PrepareDecision::Unsupported,
        ModelState::Preparing => PrepareDecision::AlreadyPreparing,
        ModelState::Ready => PrepareDecision::AlreadyReady,
        ModelState::NotInstalled | ModelState::Installed | ModelState::Failed => {
            PrepareDecision::Start
        }
    }
}

pub fn model_files_present_for(model_directory: &Path, model: DictationModel) -> bool {
    let Ok(root_metadata) = fs::symlink_metadata(model_directory) else {
        return false;
    };
    if root_metadata.file_type().is_symlink() || !root_metadata.is_dir() {
        return false;
    }

    if model.whisper_variant().is_some() {
        let Some(filename) = model.whisper_filename() else {
            return false;
        };
        let Ok(metadata) = fs::symlink_metadata(model_directory.join(filename)) else {
            return false;
        };
        return !metadata.file_type().is_symlink()
            && metadata.is_file()
            && model
                .whisper_file_size()
                .is_some_and(|expected| metadata.len() == expected);
    }

    // The folder says which pack it is; the folder that holds the packs is never a model.
    if model == DictationModel::TinyAsr {
        return crate::tiny_asr::pack_of_folder(model_directory).is_some_and(|pack| {
            crate::model_download::files_present(model_directory, &pack.files)
        });
    }

    // Qwen3 keeps its older check below: a folder FluidAudio 0.14.8 downloaded holds more
    // files than the pinned list and must still count.
    if model != DictationModel::Qwen3Asr {
        if let Some(files) = model.pinned_files() {
            // Every pinned file, at its pinned size: an interrupted download is never "installed".
            return crate::model_download::files_present(model_directory, files);
        }
    }

    if model == DictationModel::Qwen3Asr {
        for name in QWEN3_MODEL_DIRECTORIES {
            let Ok(metadata) = fs::symlink_metadata(model_directory.join(name)) else {
                return false;
            };
            if metadata.file_type().is_symlink() || !metadata.is_dir() {
                return false;
            }
        }
        for name in QWEN3_MODEL_FILES {
            let Ok(metadata) = fs::symlink_metadata(model_directory.join(name)) else {
                return false;
            };
            if metadata.file_type().is_symlink() || !metadata.is_file() {
                return false;
            }
        }
        return true;
    }

    for name in [
        PARAKEET_MODEL_DIRECTORIES[0],
        PARAKEET_MODEL_DIRECTORIES[1],
        PARAKEET_MODEL_DIRECTORIES[2],
        model.joint_model(),
    ] {
        let Ok(metadata) = fs::symlink_metadata(model_directory.join(name)) else {
            return false;
        };
        if metadata.file_type().is_symlink() || !metadata.is_dir() {
            return false;
        }
    }

    let Ok(vocabulary) = fs::symlink_metadata(model_directory.join(PARAKEET_VOCABULARY_FILE))
    else {
        return false;
    };
    !vocabulary.file_type().is_symlink() && vocabulary.is_file()
}

#[cfg(test)]
mod tests {
    use std::fs;
    #[cfg(unix)]
    use std::os::unix::fs::symlink;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    #[cfg(unix)]
    #[test]
    fn the_dictionary_model_counts_as_downloaded_only_with_every_file_it_needs() {
        use super::{parakeet_vocabulary_present, CTC_VOCABULARY_DIRECTORIES, CTC_VOCABULARY_FILE};
        let root = std::env::temp_dir().join(format!(
            "officekit-ctc-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        // FluidAudio's names (ModelNames.CTC), spelled out so the constants are checked too.
        let entries = [
            ("MelSpectrogram.mlmodelc", true),
            ("AudioEncoder.mlmodelc", true),
            ("vocab.json", false),
        ];
        assert_eq!(
            CTC_VOCABULARY_DIRECTORIES,
            ["MelSpectrogram.mlmodelc", "AudioEncoder.mlmodelc"]
        );
        assert_eq!(CTC_VOCABULARY_FILE, "vocab.json");
        let build = |folder: &std::path::Path, skip: Option<&str>| {
            fs::create_dir_all(folder).unwrap();
            for (name, is_directory) in &entries {
                if Some(*name) == skip {
                    continue;
                }
                if *is_directory {
                    fs::create_dir_all(folder.join(name)).unwrap();
                } else {
                    fs::write(folder.join(name), b"{}").unwrap();
                }
            }
        };

        let complete = root.join("complete");
        build(&complete, None);
        assert!(parakeet_vocabulary_present(&complete));
        assert!(!parakeet_vocabulary_present(&root.join("missing")));

        // Each required entry, missing on its own, means the download is not complete.
        for (name, _) in &entries {
            let folder = root.join(format!("without-{name}"));
            build(&folder, Some(name));
            assert!(!parakeet_vocabulary_present(&folder), "{name} missing");
        }

        // The wrong kind of entry does not count.
        let file_as_folder = root.join("vocab-is-a-folder");
        build(&file_as_folder, Some("vocab.json"));
        fs::create_dir_all(file_as_folder.join("vocab.json")).unwrap();
        assert!(!parakeet_vocabulary_present(&file_as_folder));
        let folder_as_file = root.join("encoder-is-a-file");
        build(&folder_as_file, Some("AudioEncoder.mlmodelc"));
        fs::write(folder_as_file.join("AudioEncoder.mlmodelc"), b"x").unwrap();
        assert!(!parakeet_vocabulary_present(&folder_as_file));

        // Symlinks are not followed: not for an entry, and not for the folder itself.
        let linked_entry = root.join("linked-vocab");
        build(&linked_entry, Some(CTC_VOCABULARY_FILE));
        std::os::unix::fs::symlink(
            complete.join(CTC_VOCABULARY_FILE),
            linked_entry.join(CTC_VOCABULARY_FILE),
        )
        .unwrap();
        assert!(!parakeet_vocabulary_present(&linked_entry));
        let linked_folder = root.join("linked-folder");
        std::os::unix::fs::symlink(&complete, &linked_folder).unwrap();
        assert!(!parakeet_vocabulary_present(&linked_folder));

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn the_vocabulary_model_lives_beside_parakeet_and_goes_with_the_last_one() {
        use super::{parakeet_vocabulary_directory, removes_parakeet_vocabulary, DictationModel};
        let home = PathBuf::from("/Users/someone");
        let folder = parakeet_vocabulary_directory(&home);
        assert_eq!(
            folder,
            home.join("Library/Application Support/FluidAudio/Models/parakeet-ctc-110m-coreml")
        );
        assert_eq!(
            folder.parent(),
            DictationModel::ParakeetV2.cache_directory(&home).parent()
        );
        assert!(removes_parakeet_vocabulary(
            DictationModel::ParakeetV3,
            false
        ));
        assert!(removes_parakeet_vocabulary(
            DictationModel::ParakeetV2,
            false
        ));
        assert!(!removes_parakeet_vocabulary(
            DictationModel::ParakeetV3,
            true
        ));
        assert!(!removes_parakeet_vocabulary(
            DictationModel::Qwen3Asr,
            false
        ));
        assert!(!removes_parakeet_vocabulary(
            DictationModel::WhisperSmall,
            false
        ));
    }

    use super::{
        accessibility_permission_from_code, capture_start_allowed, capture_start_error_from_code,
        capture_stop_error_from_code, collect_audio_samples, hotkey_monitor_start_error_from_code,
        microphone_permission_from_code, paste_native_error_from_code, transition_hotkey,
        validate_custom_hotkey, validate_dictionary, validate_paste_text, validate_transcript,
        AccessibilityPermission, AudioInputError, CaptureStartError, CaptureStopError,
        DictationHotkeyKey, DictionaryError, HotkeyAction, HotkeyEvent, HotkeyMonitorStartError,
        HotkeyState, MicrophonePermission, ModelState, PasteNativeError, PasteTextError,
        TranscriptValidationError, DICTATION_PREVIEW_INTERVAL_SAMPLES,
        SUPPORTED_CUSTOM_HOTKEY_KEY_CODES,
    };
    use super::{
        dictation_preview_range, merge_qwen3_transcript_chunks, model_cache_directory,
        model_delete_allowed, model_files_present_for, model_switch_allowed, qwen3_chunk_ranges,
        request_prepare, transcribe_qwen3_chunks, DictationModel, PrepareDecision,
        DICTATION_SAMPLE_RATE, QWEN3_MODEL_DIRECTORIES, QWEN3_MODEL_FILES,
    };

    struct Fixture(PathBuf);

    static FIXTURE_ID: AtomicU64 = AtomicU64::new(0);

    impl Fixture {
        fn new() -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("clock after unix epoch")
                .as_nanos();
            let sequence = FIXTURE_ID.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "officekit-dictation-{}-{nonce}-{sequence}",
                std::process::id()
            ));
            fs::create_dir(&path).expect("create fixture root");
            Self(path)
        }

        fn complete_model(&self) {
            self.complete_model_for(DictationModel::ParakeetV3);
        }

        fn complete_model_for(&self, model: DictationModel) {
            if model == DictationModel::Qwen3Asr {
                for name in QWEN3_MODEL_DIRECTORIES {
                    fs::create_dir_all(self.0.join(name)).expect("create Qwen model directory");
                }
                for name in QWEN3_MODEL_FILES {
                    fs::write(self.0.join(name), b"{}").expect("write Qwen model metadata");
                }
                return;
            }
            for name in [
                "Preprocessor.mlmodelc",
                "Encoder.mlmodelc",
                "Decoder.mlmodelc",
                model.joint_model(),
            ] {
                fs::create_dir_all(self.0.join(name)).expect("create model directory");
            }
            fs::write(self.0.join("parakeet_vocab.json"), b"{}").expect("write model vocabulary");
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn model_is_present_only_when_every_required_artifact_exists() {
        let fixture = Fixture::new();
        assert!(!model_files_present_for(
            &fixture.0,
            DictationModel::ParakeetV3
        ));

        fixture.complete_model();

        assert!(model_files_present_for(
            &fixture.0,
            DictationModel::ParakeetV3
        ));
        fs::remove_file(fixture.0.join("parakeet_vocab.json")).expect("remove vocabulary");
        assert!(!model_files_present_for(
            &fixture.0,
            DictationModel::ParakeetV3
        ));
    }

    #[test]
    fn qwen3_readiness_requires_all_coreml_and_vocabulary_artifacts() {
        let fixture = Fixture::new();
        assert!(!model_files_present_for(
            &fixture.0,
            DictationModel::Qwen3Asr
        ));
        fixture.complete_model_for(DictationModel::Qwen3Asr);
        assert!(model_files_present_for(
            &fixture.0,
            DictationModel::Qwen3Asr
        ));
        fs::remove_file(fixture.0.join("qwen3_asr_embeddings.bin")).expect("remove embeddings");
        assert!(!model_files_present_for(
            &fixture.0,
            DictationModel::Qwen3Asr
        ));
    }

    #[test]
    fn qwen3_chunks_long_audio_under_the_model_limit_with_a_one_second_overlap() {
        let one_chunk = qwen3_chunk_ranges(30 * DICTATION_SAMPLE_RATE);
        assert_eq!(one_chunk, vec![0..(30 * DICTATION_SAMPLE_RATE) as usize]);

        let two_chunks = qwen3_chunk_ranges(31 * DICTATION_SAMPLE_RATE);
        assert_eq!(two_chunks.len(), 2);
        assert_eq!(two_chunks[0], 0..(25 * DICTATION_SAMPLE_RATE) as usize);
        assert_eq!(
            two_chunks[1],
            (24 * DICTATION_SAMPLE_RATE) as usize..(31 * DICTATION_SAMPLE_RATE) as usize
        );

        let five_minutes = qwen3_chunk_ranges(300 * DICTATION_SAMPLE_RATE);
        assert!(five_minutes
            .iter()
            .all(|range| range.len() <= (25 * DICTATION_SAMPLE_RATE) as usize));
        assert_eq!(
            five_minutes.last().unwrap().end,
            (300 * DICTATION_SAMPLE_RATE) as usize
        );
    }

    #[test]
    fn qwen3_chunk_merge_removes_only_matching_overlap_words_and_skips_empty_chunks() {
        let chunks = vec![
            "We need the model to work.".to_string(),
            " the model to work, and stay local. ".to_string(),
            String::new(),
        ];
        assert_eq!(
            merge_qwen3_transcript_chunks(&chunks),
            "We need the model to work, and stay local."
        );
        assert_eq!(merge_qwen3_transcript_chunks(&[]), "");
    }

    #[test]
    fn dictation_preview_uses_short_overlapping_audio_windows_and_waits_for_enough_audio() {
        assert_eq!(
            dictation_preview_range(0, DICTATION_PREVIEW_INTERVAL_SAMPLES - 1),
            None
        );
        assert_eq!(
            dictation_preview_range(0, DICTATION_PREVIEW_INTERVAL_SAMPLES),
            Some(0..24_000)
        );
        assert_eq!(
            dictation_preview_range(24_000, 48_000),
            Some(18_667..48_000)
        );
        assert_eq!(dictation_preview_range(48_000, 48_100), None);
    }

    #[test]
    fn qwen3_transcription_calls_every_bounded_chunk_and_propagates_failures() {
        let samples = vec![0.0; (31 * DICTATION_SAMPLE_RATE) as usize];
        let mut observed_lengths = Vec::new();
        let result = transcribe_qwen3_chunks(&samples, |chunk| {
            observed_lengths.push(chunk.len());
            Ok(if observed_lengths.len() == 1 {
                "Local dictation is working".to_string()
            } else {
                "dictation is working today".to_string()
            })
        })
        .expect("transcribe both chunks");
        assert_eq!(observed_lengths.len(), 2);
        assert!(observed_lengths
            .iter()
            .all(|length| *length <= (25 * DICTATION_SAMPLE_RATE) as usize));
        assert_eq!(result, "Local dictation is working today");

        let mut attempts = 0;
        let failure = transcribe_qwen3_chunks(&samples, |_| {
            attempts += 1;
            Err("inference failed".to_string())
        });
        assert_eq!(attempts, 1);
        assert_eq!(failure, Err("inference failed".to_string()));
    }

    #[test]
    fn model_picker_only_accepts_supported_models_and_maps_language_labels() {
        assert_eq!(
            DictationModel::from_id("parakeet_v2"),
            Some(DictationModel::ParakeetV2)
        );
        assert_eq!(
            DictationModel::from_id("parakeet_v3"),
            Some(DictationModel::ParakeetV3)
        );
        assert_eq!(
            DictationModel::from_id("qwen3_asr"),
            Some(DictationModel::Qwen3Asr)
        );
        assert_eq!(
            DictationModel::Qwen3Asr.supported_languages(),
            "30 languages + 22 Chinese dialects · macOS 15+"
        );
        assert_eq!(DictationModel::from_id("whisper_large"), None);
        assert_eq!(
            DictationModel::from_id("whisper_medium"),
            Some(DictationModel::WhisperMedium)
        );
        assert_eq!(
            DictationModel::WhisperMedium.whisper_variant(),
            Some("medium")
        );
        assert!(DictationModel::WhisperMedium.whisper_supports_english_translation());
        assert!(!DictationModel::WhisperLargeV3Turbo.whisper_supports_english_translation());
        assert_eq!(
            DictationModel::ParakeetV2.supported_languages(),
            "English speech"
        );
        assert_eq!(
            DictationModel::ParakeetV3.supported_languages(),
            "25 European languages"
        );
    }

    #[test]
    fn model_switching_is_blocked_during_capture_shortcut_or_model_setup() {
        assert!(!model_switch_allowed(ModelState::Ready, true, false));
        assert!(!model_switch_allowed(ModelState::Ready, false, true));
        assert!(!model_switch_allowed(ModelState::Preparing, false, false));
        assert!(model_switch_allowed(ModelState::Ready, false, false));
        assert!(model_switch_allowed(ModelState::Failed, false, false));
    }

    #[test]
    fn deleting_an_unselected_model_does_not_require_disabling_dictation() {
        assert!(model_delete_allowed(
            false,
            ModelState::Ready,
            false,
            true,
            false
        ));
        assert!(model_delete_allowed(
            false,
            ModelState::Ready,
            true,
            true,
            true
        ));
        assert!(!model_delete_allowed(
            true,
            ModelState::Ready,
            false,
            true,
            false
        ));
    }

    #[test]
    fn v2_and_v3_readiness_require_their_own_joint_model() {
        let fixture = Fixture::new();
        fixture.complete_model_for(DictationModel::ParakeetV2);
        assert!(model_files_present_for(
            &fixture.0,
            DictationModel::ParakeetV2
        ));
        assert!(!model_files_present_for(
            &fixture.0,
            DictationModel::ParakeetV3
        ));
        fs::remove_dir(fixture.0.join(DictationModel::ParakeetV2.joint_model()))
            .expect("remove v2 joint model");
        fixture.complete_model_for(DictationModel::ParakeetV3);
        assert!(model_files_present_for(
            &fixture.0,
            DictationModel::ParakeetV3
        ));
    }

    #[test]
    fn model_readiness_rejects_wrong_artifact_types() {
        let fixture = Fixture::new();
        fixture.complete_model();
        fs::remove_dir(fixture.0.join("Encoder.mlmodelc")).expect("remove encoder directory");
        fs::write(fixture.0.join("Encoder.mlmodelc"), b"not a model directory")
            .expect("replace encoder with a file");

        assert!(!model_files_present_for(
            &fixture.0,
            DictationModel::ParakeetV3
        ));
    }

    #[test]
    fn installed_deferred_model_can_capture_before_weights_are_loaded() {
        assert_eq!(
            capture_start_allowed(
                ModelState::Installed,
                true,
                MicrophonePermission::Granted,
                false
            ),
            Ok(())
        );
        assert_eq!(
            capture_start_allowed(
                ModelState::Installed,
                false,
                MicrophonePermission::Granted,
                false
            ),
            Err(CaptureStartError::ModelNotReady)
        );
        assert_eq!(
            capture_start_allowed(
                ModelState::Installed,
                true,
                MicrophonePermission::Denied,
                false
            ),
            Err(CaptureStartError::PermissionDenied)
        );
    }

    #[test]
    fn every_whisper_model_has_a_checked_download() {
        let all = [
            DictationModel::WhisperTiny,
            DictationModel::WhisperBase,
            DictationModel::WhisperSmall,
            DictationModel::WhisperMedium,
            DictationModel::WhisperLargeV3,
            DictationModel::WhisperLargeV3Turbo,
            DictationModel::WhisperLargeV3TurboQ5,
        ];
        let mut ids = std::collections::HashSet::new();
        let mut files = std::collections::HashSet::new();
        for model in all {
            assert_eq!(DictationModel::from_id(model.id()), Some(model));
            assert!(ids.insert(model.id()), "duplicate id {}", model.id());
            let filename = model.whisper_filename().expect("a file name");
            assert!(filename.starts_with("ggml-") && filename.ends_with(".bin"));
            assert!(files.insert(filename), "duplicate file {filename}");
            let sha = model.whisper_sha256().expect("a pinned hash");
            assert_eq!(sha.len(), 64, "{filename}");
            assert!(
                sha.bytes().all(|byte| byte.is_ascii_hexdigit()),
                "{filename}"
            );
            assert!(model.whisper_file_size().expect("a size") > 50_000_000);
            assert!(model.cache_slug().starts_with("whisper.cpp/"));
        }
        assert_eq!(
            DictationModel::WhisperTiny.whisper_file_size(),
            Some(77_691_713)
        );
        assert_eq!(
            DictationModel::WhisperLargeV3TurboQ5.whisper_filename(),
            Some("ggml-large-v3-turbo-q5_0.bin")
        );
        assert!(!DictationModel::WhisperTiny.whisper_supports_english_translation());
        assert!(!DictationModel::WhisperLargeV3TurboQ5.whisper_supports_english_translation());
    }

    #[test]
    fn whisper_model_readiness_requires_a_complete_model_file() {
        let fixture = Fixture::new();
        assert!(!model_files_present_for(
            &fixture.0,
            DictationModel::WhisperMedium
        ));
        let model_file = fixture.0.join("ggml-medium.bin");
        let file = fs::File::create(&model_file).expect("create model fixture");
        file.set_len(1_533_763_059).expect("size model fixture");
        assert!(model_files_present_for(
            &fixture.0,
            DictationModel::WhisperMedium
        ));
        fs::remove_file(&model_file).expect("remove model fixture");
        fs::write(&model_file, b"partial").expect("write partial model fixture");
        assert!(!model_files_present_for(
            &fixture.0,
            DictationModel::WhisperMedium
        ));
    }

    #[test]
    #[cfg(unix)]
    fn model_readiness_rejects_symlinked_artifacts_and_root() {
        let fixture = Fixture::new();
        fixture.complete_model();
        let encoder = fixture.0.join("Encoder.mlmodelc");
        fs::remove_dir(&encoder).expect("remove encoder directory");
        let target = fixture.0.join("encoder-target");
        fs::create_dir(&target).expect("create encoder target");
        symlink(&target, &encoder).expect("symlink encoder directory");

        assert!(!model_files_present_for(
            &fixture.0,
            DictationModel::ParakeetV3
        ));

        let alias = fixture.0.with_extension("alias");
        symlink(&fixture.0, &alias).expect("symlink model root");
        assert!(!model_files_present_for(&alias, DictationModel::ParakeetV3));
        fs::remove_file(alias).expect("remove root symlink");
    }

    #[test]
    fn model_prepare_is_idempotent_while_running_and_ready() {
        assert_eq!(
            request_prepare(ModelState::Preparing),
            PrepareDecision::AlreadyPreparing
        );
        assert_eq!(
            request_prepare(ModelState::Ready),
            PrepareDecision::AlreadyReady
        );
    }

    #[test]
    fn model_prepare_can_start_from_missing_installed_or_failed_states() {
        for state in [
            ModelState::NotInstalled,
            ModelState::Installed,
            ModelState::Failed,
        ] {
            assert_eq!(request_prepare(state), PrepareDecision::Start);
        }
    }

    #[test]
    fn unsupported_architecture_never_starts_a_model_download() {
        assert_eq!(
            request_prepare(ModelState::Unsupported),
            PrepareDecision::Unsupported
        );
    }

    #[test]
    fn model_cache_uses_the_fluid_audio_v3_application_support_location() {
        let home = PathBuf::from("/Users/test-user");

        assert_eq!(
            model_cache_directory(&home, DictationModel::ParakeetV3),
            PathBuf::from(
                "/Users/test-user/Library/Application Support/FluidAudio/Models/parakeet-tdt-0.6b-v3"
            )
        );
        assert_eq!(
            model_cache_directory(&home, DictationModel::ParakeetV2),
            PathBuf::from(
                "/Users/test-user/Library/Application Support/FluidAudio/Models/parakeet-tdt-0.6b-v2"
            )
        );
        assert_eq!(
            model_cache_directory(&home, DictationModel::Qwen3Asr),
            PathBuf::from(
                "/Users/test-user/Library/Application Support/FluidAudio/Models/qwen3-asr-0.6b/f32"
            )
        );
        assert_eq!(
            model_cache_directory(&home, DictationModel::WhisperMedium),
            PathBuf::from(
                "/Users/test-user/Library/Application Support/OfficeKit/Models/whisper.cpp/medium"
            )
        );
    }

    #[test]
    fn native_microphone_permission_codes_are_mapped_without_assuming_access() {
        assert_eq!(
            microphone_permission_from_code(0),
            MicrophonePermission::Granted
        );
        assert_eq!(
            microphone_permission_from_code(1),
            MicrophonePermission::Undetermined
        );
        assert_eq!(
            microphone_permission_from_code(2),
            MicrophonePermission::Denied
        );
        assert_eq!(
            microphone_permission_from_code(-1),
            MicrophonePermission::Unavailable
        );
        assert_eq!(
            microphone_permission_from_code(99),
            MicrophonePermission::Unavailable
        );
    }

    #[test]
    fn audio_samples_require_minimum_duration_and_are_copied_exactly() {
        assert_eq!(
            collect_audio_samples(1599, |_| panic!("short input must not be copied")),
            Err(AudioInputError::TooShort)
        );
        let samples = collect_audio_samples(1600, |output| {
            output.fill(0.25);
            output.len() as u64
        })
        .expect("minimum duration is accepted");
        assert_eq!(samples.len(), 1600);
        assert!(samples.iter().all(|sample| *sample == 0.25));
    }

    #[test]
    fn audio_samples_reject_empty_oversized_and_partial_native_copies() {
        assert_eq!(
            collect_audio_samples(0, |_| panic!("empty input must not be copied")),
            Err(AudioInputError::Empty)
        );
        assert_eq!(
            collect_audio_samples(4_800_001, |_| panic!("oversized input must not be copied")),
            Err(AudioInputError::TooLong)
        );
        assert_eq!(
            collect_audio_samples(1600, |_| 1599),
            Err(AudioInputError::IncompleteCopy)
        );
    }

    #[test]
    fn audio_samples_reject_non_finite_and_out_of_range_values() {
        for invalid in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY, -1.01, 1.01] {
            assert_eq!(
                collect_audio_samples(1600, |output| {
                    output.fill(0.0);
                    output[1599] = invalid;
                    output.len() as u64
                }),
                Err(AudioInputError::InvalidSample)
            );
        }
    }

    #[test]
    fn native_capture_start_codes_have_safe_typed_errors() {
        assert_eq!(capture_start_error_from_code(0), None);
        assert_eq!(
            capture_start_error_from_code(4),
            Some(CaptureStartError::NoInputDevice)
        );
        assert_eq!(
            capture_start_error_from_code(1),
            Some(CaptureStartError::AlreadyActive)
        );
        assert_eq!(
            capture_start_error_from_code(2),
            Some(CaptureStartError::PermissionDenied)
        );
        assert_eq!(
            capture_start_error_from_code(3),
            Some(CaptureStartError::Unavailable)
        );
        assert_eq!(
            capture_start_error_from_code(99),
            Some(CaptureStartError::Unavailable)
        );
    }

    #[test]
    fn native_capture_stop_codes_cover_empty_short_long_and_device_failures() {
        assert_eq!(capture_stop_error_from_code(0), None);
        assert_eq!(
            capture_stop_error_from_code(1),
            Some(CaptureStopError::NotActive)
        );
        assert_eq!(
            capture_stop_error_from_code(3),
            Some(CaptureStopError::DeviceFailure)
        );
        assert_eq!(
            capture_stop_error_from_code(4),
            Some(CaptureStopError::TooLong)
        );
        assert_eq!(
            capture_stop_error_from_code(5),
            Some(CaptureStopError::NoSamples)
        );
        assert_eq!(
            capture_stop_error_from_code(99),
            Some(CaptureStopError::DeviceFailure)
        );
    }

    #[test]
    fn capture_preflight_requires_ready_model_microphone_and_idle_capture() {
        assert_eq!(
            capture_start_allowed(
                ModelState::Installed,
                false,
                MicrophonePermission::Granted,
                false
            ),
            Err(CaptureStartError::ModelNotReady)
        );
        assert_eq!(
            capture_start_allowed(
                ModelState::Ready,
                false,
                MicrophonePermission::Granted,
                false
            ),
            Err(CaptureStartError::ModelNotReady)
        );
        assert_eq!(
            capture_start_allowed(ModelState::Ready, true, MicrophonePermission::Denied, false),
            Err(CaptureStartError::PermissionDenied)
        );
        assert_eq!(
            capture_start_allowed(ModelState::Ready, true, MicrophonePermission::Granted, true),
            Err(CaptureStartError::AlreadyActive)
        );
        assert_eq!(
            capture_start_allowed(
                ModelState::Ready,
                true,
                MicrophonePermission::Granted,
                false
            ),
            Ok(())
        );
    }

    #[test]
    fn transcript_validation_rejects_empty_oversized_and_invalid_durations() {
        assert_eq!(
            validate_transcript(" \n", 1.0),
            Err(TranscriptValidationError::Empty)
        );
        assert_eq!(
            validate_transcript("hello", 0.0),
            Err(TranscriptValidationError::InvalidDuration)
        );
        assert_eq!(
            validate_transcript("hello", f64::NAN),
            Err(TranscriptValidationError::InvalidDuration)
        );
        assert_eq!(
            validate_transcript("hello", 301.0),
            Err(TranscriptValidationError::InvalidDuration)
        );
        assert_eq!(
            validate_transcript(&"a".repeat(262_145), 1.0),
            Err(TranscriptValidationError::TooLong)
        );
        assert_eq!(validate_transcript(&"a".repeat(262_144), 300.0), Ok(()));
    }

    #[test]
    fn paste_text_rejects_empty_oversized_and_nul_inputs() {
        assert_eq!(validate_paste_text(" \n"), Err(PasteTextError::Empty));
        assert_eq!(
            validate_paste_text("hello\0world"),
            Err(PasteTextError::ContainsNull)
        );
        assert_eq!(
            validate_paste_text(&"a".repeat(262_145)),
            Err(PasteTextError::TooLong)
        );
        assert_eq!(validate_paste_text(&"é".repeat(131_072)), Ok(()));
        assert_eq!(validate_paste_text(&"a".repeat(262_144)), Ok(()));
    }

    #[test]
    fn paste_native_codes_fail_closed_without_accessibility_or_event_support() {
        assert_eq!(paste_native_error_from_code(0), None);
        assert_eq!(
            paste_native_error_from_code(1),
            Some(PasteNativeError::PermissionRequired)
        );
        assert_eq!(
            paste_native_error_from_code(2),
            Some(PasteNativeError::Unavailable)
        );
        assert_eq!(
            paste_native_error_from_code(99),
            Some(PasteNativeError::Unavailable)
        );
    }

    #[test]
    fn personal_dictionary_validation_is_bounded_and_case_insensitive() {
        let mut dictionary = std::collections::BTreeMap::from([
            ("OfficeKit".to_string(), "OfficeKit".to_string()),
            ("pike pdf".to_string(), "PyPDF".to_string()),
        ]);
        assert_eq!(validate_dictionary(&dictionary), Ok(()));

        dictionary.insert("officekit".to_string(), "Office Kit".to_string());
        assert_eq!(
            validate_dictionary(&dictionary),
            Err(DictionaryError::DuplicateSource)
        );
        dictionary.remove("officekit");
        dictionary.insert("".to_string(), "invalid".to_string());
        assert_eq!(
            validate_dictionary(&dictionary),
            Err(DictionaryError::InvalidEntry)
        );

        let too_many: std::collections::BTreeMap<_, _> = (0..=256)
            .map(|index| (format!("source{index}"), format!("target{index}")))
            .collect();
        assert_eq!(
            validate_dictionary(&too_many),
            Err(DictionaryError::TooManyEntries)
        );

        let too_long = std::collections::BTreeMap::from([("a".repeat(65), "ok".to_string())]);
        assert_eq!(
            validate_dictionary(&too_long),
            Err(DictionaryError::InvalidEntry)
        );
        let controls =
            std::collections::BTreeMap::from([("term".to_string(), "bad\nvalue".to_string())]);
        assert_eq!(
            validate_dictionary(&controls),
            Err(DictionaryError::InvalidEntry)
        );
    }

    #[test]
    fn accessibility_permission_codes_are_mapped_safely() {
        assert_eq!(
            accessibility_permission_from_code(0),
            AccessibilityPermission::Granted
        );
        assert_eq!(
            accessibility_permission_from_code(1),
            AccessibilityPermission::Denied
        );
        assert_eq!(
            accessibility_permission_from_code(2),
            AccessibilityPermission::ChosenApps
        );
        assert_eq!(
            accessibility_permission_from_code(-1),
            AccessibilityPermission::Unavailable
        );
        assert_eq!(
            accessibility_permission_from_code(9),
            AccessibilityPermission::Unavailable
        );
    }

    #[test]
    fn hotkey_monitor_start_codes_distinguish_duplicate_permission_and_failures() {
        assert_eq!(hotkey_monitor_start_error_from_code(0), None);
        assert_eq!(
            hotkey_monitor_start_error_from_code(1),
            Some(HotkeyMonitorStartError::AlreadyActive)
        );
        assert_eq!(
            hotkey_monitor_start_error_from_code(2),
            Some(HotkeyMonitorStartError::PermissionRequired)
        );
        assert_eq!(
            hotkey_monitor_start_error_from_code(3),
            Some(HotkeyMonitorStartError::Unavailable)
        );
        assert_eq!(
            hotkey_monitor_start_error_from_code(4),
            Some(HotkeyMonitorStartError::Unavailable)
        );
        assert_eq!(
            hotkey_monitor_start_error_from_code(99),
            Some(HotkeyMonitorStartError::Unavailable)
        );
    }

    #[test]
    fn fn_hold_transitions_start_once_stop_and_return_to_ready() {
        let down = transition_hotkey(HotkeyState::Ready, HotkeyEvent::KeyDown);
        assert_eq!(down.state, HotkeyState::Recording);
        assert_eq!(down.action, HotkeyAction::StartCapture);
        let repeated = transition_hotkey(down.state, HotkeyEvent::KeyDown);
        assert_eq!(repeated.state, HotkeyState::Recording);
        assert_eq!(repeated.action, HotkeyAction::None);

        let up = transition_hotkey(down.state, HotkeyEvent::KeyUp);
        assert_eq!(up.state, HotkeyState::Processing);
        assert_eq!(up.action, HotkeyAction::StopAndTranscribe);
        let complete = transition_hotkey(up.state, HotkeyEvent::TranscriptionFinished);
        assert_eq!(complete.state, HotkeyState::Ready);
        assert_eq!(complete.action, HotkeyAction::None);
    }

    #[test]
    fn disabling_selected_key_monitor_stops_active_audio_without_transcribing() {
        let disabled = transition_hotkey(HotkeyState::Recording, HotkeyEvent::Disable);
        assert_eq!(disabled.state, HotkeyState::Disabled);
        assert_eq!(disabled.action, HotkeyAction::StopCaptureAndMonitor);
    }

    #[test]
    fn hotkey_capture_failure_recovers_and_invalid_events_are_ignored() {
        let failed = transition_hotkey(HotkeyState::Recording, HotkeyEvent::CaptureFailed);
        assert_eq!(failed.state, HotkeyState::Ready);
        assert_eq!(failed.action, HotkeyAction::None);
        assert_eq!(
            transition_hotkey(HotkeyState::Disabled, HotkeyEvent::KeyUp),
            super::HotkeyTransition {
                state: HotkeyState::Disabled,
                action: HotkeyAction::None,
            }
        );
    }

    #[test]
    fn dictation_hotkey_ids_are_stable_and_left_option_is_the_default() {
        let keys = [
            DictationHotkeyKey::Fn,
            DictationHotkeyKey::LeftOption,
            DictationHotkeyKey::RightOption,
            DictationHotkeyKey::LeftControl,
            DictationHotkeyKey::RightControl,
            DictationHotkeyKey::LeftCommand,
            DictationHotkeyKey::RightCommand,
            DictationHotkeyKey::LeftShift,
            DictationHotkeyKey::RightShift,
            DictationHotkeyKey::Custom,
        ];
        assert_eq!(
            keys.map(DictationHotkeyKey::native_id),
            [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
        );
        assert_eq!(
            DictationHotkeyKey::default(),
            DictationHotkeyKey::LeftOption
        );
        assert_eq!(DictationHotkeyKey::LeftOption.display_name(), "Left Option");
        assert_eq!(
            serde_json::to_string(&DictationHotkeyKey::RightShift).unwrap(),
            "\"right_shift\""
        );
    }

    #[test]
    fn custom_hotkey_validation_accepts_chords_and_safe_standalone_function_keys() {
        let chord = validate_custom_hotkey(2, 0b1010, "⌥ + ⌘ + D".into()).unwrap();
        assert_eq!(chord.key_code, 2);
        assert_eq!(chord.modifier_mask, 0b1010);
        assert_eq!(chord.label, "⌥ + ⌘ + D");
        assert_eq!(
            validate_custom_hotkey(105, 0, "F13".into())
                .unwrap()
                .key_code,
            105
        );
    }

    #[test]
    fn custom_hotkey_validation_accepts_every_key_offered_by_the_capture_ui() {
        for key_code in SUPPORTED_CUSTOM_HOTKEY_KEY_CODES {
            assert!(
                validate_custom_hotkey(*key_code, 0b0010, format!("Option + key {key_code}"))
                    .is_ok(),
                "capturable key code {key_code} should pass native validation"
            );
        }
    }

    #[test]
    fn custom_hotkey_validation_rejects_unsafe_unmodified_keys_and_malformed_values() {
        for (key_code, modifier_mask, label) in [
            (0, 0, "A"),
            (128, 0b0001, "Ctrl + A"),
            (2, 0b1_0000, "Invalid mask"),
            (12, 0b1000, "Command + Q"),
            (123, 0b0001, "Control + Left"),
            (2, 1, ""),
            (2, 1, "Bad\nlabel"),
        ] {
            assert!(validate_custom_hotkey(key_code, modifier_mask, label.into()).is_err());
        }
    }

    #[test]
    fn custom_hotkey_validation_rejects_modifier_and_unrecordable_keys() {
        for key_code in [
            10, 52, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 102, 104, 108, 110, 112, 114, 127,
        ] {
            assert!(
                validate_custom_hotkey(key_code, 0b0010, format!("Option + key {key_code}"))
                    .is_err(),
                "key code {key_code} cannot be recorded or is itself a modifier"
            );
        }
    }
}

#[cfg(test)]
mod model_catalogue_tests {
    use super::{
        dictation_live_feed_range, model_cache_directory, model_files_present_for,
        removes_parakeet_vocabulary, DictationModel, DICTATION_LIVE_FEED_MIN_SAMPLES,
    };
    use crate::model_download::{PARAKEET_UNIFIED_EN, QWEN3_ASR_F32};
    use std::collections::HashSet;
    use std::fs;
    use std::path::{Path, PathBuf};

    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "officekit-model-catalogue-{name}-{}-{}",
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

    /// A file of `size` bytes that takes no room on disk.
    fn sparse(path: &Path, size: u64) {
        fs::create_dir_all(path.parent().expect("file has a folder")).expect("create folder");
        fs::File::create(path)
            .and_then(|file| file.set_len(size))
            .expect("write sparse file");
    }

    fn install_unified(folder: &Path) {
        for file in PARAKEET_UNIFIED_EN.files {
            sparse(&folder.join(file.local), file.size);
        }
    }

    #[test]
    fn every_model_id_round_trips_and_is_listed_once() {
        let mut ids = HashSet::new();
        for model in DictationModel::ALL {
            assert_eq!(DictationModel::from_id(model.id()), Some(model));
            assert!(ids.insert(model.id()), "{} listed twice", model.id());
            assert!(!model.display_name().is_empty());
            assert!(!model.supported_languages().is_empty());
        }
        assert_eq!(ids.len(), 14);
        assert_eq!(DictationModel::from_id("parakeet_unified"), None);
        assert_eq!(DictationModel::from_id("PARAKEET_UNIFIED_EN"), None);
        assert_eq!(DictationModel::from_id(""), None);
        // The Parakeet rows are next to each other, so the dictionary model follows them all.
        let parakeet: Vec<usize> = DictationModel::ALL
            .iter()
            .enumerate()
            .filter(|(_, model)| model.is_parakeet())
            .map(|(index, _)| index)
            .collect();
        assert_eq!(parakeet, [0, 1, 2]);
    }

    #[test]
    fn parakeet_unified_has_its_own_id_name_languages_and_folder() {
        let model = DictationModel::ParakeetUnifiedEn;
        assert_eq!(DictationModel::from_id("parakeet_unified_en"), Some(model));
        assert_eq!(model.id(), "parakeet_unified_en");
        assert_eq!(model.display_name(), "Parakeet Unified · English");
        assert_eq!(model.supported_languages(), "English speech");
        assert_eq!(
            serde_json::to_string(&model).unwrap(),
            "\"parakeet_unified_en\""
        );
        assert_eq!(
            model_cache_directory(Path::new("/Users/test-user"), model),
            Path::new(
                "/Users/test-user/Library/Application Support/FluidAudio/Models/parakeet-unified-en-0.6b"
            )
        );
        assert!(model.is_parakeet());
        assert!(model.whisper_variant().is_none());
        assert!(model.whisper_filename().is_none());
        assert!(model.whisper_file_size().is_none());
        assert!(model.whisper_sha256().is_none());
        assert!(!model.whisper_supports_english_translation());
        assert_eq!(model.joint_model(), "");
    }

    #[test]
    fn parakeet_unified_downloads_one_streaming_encoder_the_decoder_the_joint_and_two_json_files() {
        let files = DictationModel::ParakeetUnifiedEn
            .pinned_files()
            .expect("pinned files");
        assert_eq!(
            files.repository,
            "FluidInference/parakeet-unified-en-0.6b-coreml"
        );
        assert_eq!(files.commit, "d32e972dd4315f1dc3f6be28fb2aab0ab3e80358");
        let mut top: Vec<&str> = files
            .files
            .iter()
            .map(|file| file.local.split('/').next().unwrap())
            .collect();
        top.dedup();
        assert_eq!(
            top,
            [
                "parakeet_unified_encoder_streaming_70_7_7_int8.mlmodelc",
                "parakeet_unified_decoder.mlmodelc",
                "parakeet_unified_joint_decision_single_step.mlmodelc",
                "metadata.json",
                "vocab.json",
            ]
        );
        // Nothing is renamed on the way down, and no float or offline encoder is fetched.
        assert!(files.files.iter().all(|file| file.remote == file.local));
        assert!(files
            .files
            .iter()
            .all(|file| !file.local.contains("encoder") || file.local.contains("_70_7_7_int8")));
        // About 609 MB: the size the model list quotes.
        assert_eq!(files.total_bytes(), 608_833_304);
        for file in files.files {
            assert_eq!(file.sha256.len(), 64);
            assert!(file.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
            assert!(file.size > 0);
        }
        // Models fetched another way have no pinned table here.
        assert!(DictationModel::ParakeetV3.pinned_files().is_none());
        assert!(DictationModel::WhisperBase.pinned_files().is_none());
        assert_eq!(
            DictationModel::Qwen3Asr
                .pinned_files()
                .map(|files| files.commit),
            Some("c081689ec58bcf29c2ef7c474ef78a164bda672b")
        );
    }

    #[test]
    fn parakeet_unified_is_installed_only_with_every_file_at_its_pinned_size() {
        let model = DictationModel::ParakeetUnifiedEn;
        let folder = Folder::new("unified");
        assert!(!model_files_present_for(&folder.0, model));
        assert!(!model_files_present_for(&folder.0.join("missing"), model));
        install_unified(&folder.0);
        assert!(model_files_present_for(&folder.0, model));
        // Another model's files in the same shape do not count.
        assert!(!model_files_present_for(
            &folder.0,
            DictationModel::ParakeetV3
        ));

        for file in PARAKEET_UNIFIED_EN.files {
            let path = folder.0.join(file.local);
            fs::remove_file(&path).expect("remove file");
            assert!(
                !model_files_present_for(&folder.0, model),
                "{} missing",
                file.local
            );
            sparse(&path, file.size - 1);
            assert!(
                !model_files_present_for(&folder.0, model),
                "{} short",
                file.local
            );
            sparse(&path, file.size);
            assert!(model_files_present_for(&folder.0, model));
        }
    }

    #[cfg(unix)]
    #[test]
    fn parakeet_unified_is_not_installed_through_a_link() {
        use std::os::unix::fs::symlink;
        let model = DictationModel::ParakeetUnifiedEn;
        let real = Folder::new("unified-real");
        install_unified(&real.0);
        let other = Folder::new("unified-link");
        let alias = other.0.join("alias");
        symlink(&real.0, &alias).expect("link folder");
        assert!(!model_files_present_for(&alias, model));

        let vocabulary = real.0.join("vocab.json");
        let moved = other.0.join("vocab.json");
        fs::rename(&vocabulary, &moved).expect("move vocabulary");
        symlink(&moved, &vocabulary).expect("link vocabulary");
        assert!(!model_files_present_for(&real.0, model));
    }

    #[test]
    fn the_dictionary_model_goes_with_the_last_parakeet_model_whichever_it_is() {
        for model in [
            DictationModel::ParakeetV2,
            DictationModel::ParakeetV3,
            DictationModel::ParakeetUnifiedEn,
        ] {
            assert!(removes_parakeet_vocabulary(model, false));
            assert!(!removes_parakeet_vocabulary(model, true));
        }
        for model in DictationModel::ALL {
            if !model.is_parakeet() {
                assert!(!removes_parakeet_vocabulary(model, false));
            }
        }
    }

    /// The folders FluidAudio 0.14.8 left on disk must still count as installed after the
    /// move to 0.18.8: same folder names, same required files, extra files ignored.
    #[test]
    fn models_downloaded_before_the_fluidaudio_upgrade_are_still_installed() {
        let home = Folder::new("home");
        let layouts: [(DictationModel, &str, &[&str], &[&str]); 3] = [
            (
                DictationModel::ParakeetV3,
                "parakeet-tdt-0.6b-v3",
                &[
                    "Preprocessor.mlmodelc",
                    "Encoder.mlmodelc",
                    "Decoder.mlmodelc",
                    "JointDecisionv3.mlmodelc",
                ],
                &[
                    "config.json",
                    "parakeet_v3_vocab.json",
                    "parakeet_vocab.json",
                ],
            ),
            (
                DictationModel::ParakeetV2,
                "parakeet-tdt-0.6b-v2",
                &[
                    "Preprocessor.mlmodelc",
                    "Encoder.mlmodelc",
                    "Decoder.mlmodelc",
                    "JointDecision.mlmodelc",
                ],
                &["config.json", "parakeet_vocab.json"],
            ),
            (
                DictationModel::Qwen3Asr,
                "qwen3-asr-0.6b/f32",
                &[
                    "qwen3_asr_audio_encoder_v2.mlmodelc",
                    "qwen3_asr_decoder_stateful.mlmodelc",
                    // 0.14.8 also fetched the bundles the app never loads.
                    "qwen3_asr_audio_encoder.mlmodelc",
                ],
                &["qwen3_asr_embeddings.bin", "vocab.json", "metadata.json"],
            ),
        ];
        for (model, slug, folders, files) in layouts {
            let directory = model_cache_directory(&home.0, model);
            assert_eq!(
                directory,
                home.0
                    .join("Library/Application Support/FluidAudio/Models")
                    .join(slug)
            );
            for name in folders {
                fs::create_dir_all(directory.join(name).join("weights")).expect("create bundle");
            }
            for name in files {
                fs::write(directory.join(name), b"{}").expect("write file");
            }
            assert!(model_files_present_for(&directory, model), "{slug}");
        }
        // Every file the pinned Qwen3 download writes sits where the old download put it.
        let old_names = [
            "qwen3_asr_audio_encoder_v2.mlmodelc",
            "qwen3_asr_decoder_stateful.mlmodelc",
            "qwen3_asr_embeddings.bin",
            "metadata.json",
            "vocab.json",
        ];
        for file in QWEN3_ASR_F32.files {
            assert_eq!(file.remote, format!("f32/{}", file.local));
            assert!(old_names.contains(&file.local.split('/').next().unwrap()));
        }
    }

    #[test]
    fn sensevoice_has_its_own_id_name_languages_folder_and_pinned_int8_files() {
        use super::{
            join_sensevoice_chunks, sensevoice_chunk_ranges, sensevoice_language_index,
            transcribe_sensevoice_chunks, SENSEVOICE_LANGUAGES,
        };
        let model = DictationModel::SenseVoiceSmall;
        assert_eq!(DictationModel::from_id("sensevoice_small"), Some(model));
        assert_eq!(model.id(), "sensevoice_small");
        assert_eq!(
            model.display_name(),
            "SenseVoice · Chinese, Japanese, Korean"
        );
        assert_eq!(
            model.supported_languages(),
            "Mandarin, Cantonese, English, Japanese and Korean"
        );
        assert_eq!(
            model_cache_directory(Path::new("/Users/test-user"), model),
            Path::new(
                "/Users/test-user/Library/Application Support/FluidAudio/Models/sensevoice-small"
            )
        );
        // Not a Parakeet model: no dictionary model, no live session, no Whisper file.
        assert!(!model.is_parakeet());
        assert!(!removes_parakeet_vocabulary(model, false));
        assert!(!model.keeps_live_session());
        assert!(model.whisper_variant().is_none());
        assert!(!model.whisper_supports_english_translation());

        let files = model.pinned_files().expect("pinned files");
        assert_eq!(files.repository, "FluidInference/sensevoice-small-coreml");
        assert_eq!(files.commit, "74bdbe74b2258f25b5400db72f6cbfbef7c74ded");
        assert_eq!(files.total_bytes(), 239_913_714);
        let mut top: Vec<&str> = files
            .files
            .iter()
            .map(|file| file.local.split('/').next().unwrap())
            .collect();
        top.dedup();
        // The int8 encoder only: no fp16 or fp32 copy.
        assert_eq!(
            top,
            [
                "SenseVoiceSmall_int8.mlmodelc",
                "SenseVoicePreprocessor.mlmodelc",
                "config.json",
                "vocab.json"
            ]
        );
        for file in files.files {
            assert_eq!(file.remote, file.local);
            assert_eq!(file.sha256.len(), 64);
            assert!(file.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
            assert!(file.size > 0);
        }

        // Installed only with every file at its pinned size.
        let folder = Folder::new("sensevoice");
        assert!(!model_files_present_for(&folder.0, model));
        for file in files.files {
            sparse(&folder.0.join(file.local), file.size);
        }
        assert!(model_files_present_for(&folder.0, model));
        for file in files.files {
            let path = folder.0.join(file.local);
            fs::remove_file(&path).expect("remove file");
            assert!(
                !model_files_present_for(&folder.0, model),
                "{} missing",
                file.local
            );
            sparse(&path, file.size + 1);
            assert!(
                !model_files_present_for(&folder.0, model),
                "{} long",
                file.local
            );
            sparse(&path, file.size);
        }
        assert!(model_files_present_for(&folder.0, model));

        // The language the model is told: its five, or 0 to detect it.
        for (language, index) in [("zh", 3), ("en", 4), ("yue", 7), ("ja", 11), ("ko", 12)] {
            assert_eq!(sensevoice_language_index(Some(language)), index);
            assert!(SENSEVOICE_LANGUAGES.contains(&language));
        }
        assert_eq!(SENSEVOICE_LANGUAGES.len(), 5);
        for language in [None, Some("auto"), Some("ta"), Some(""), Some("ZH")] {
            assert_eq!(sensevoice_language_index(language), 0);
        }

        // Up to 30 s is one piece; longer sound is 25 s pieces that cover it once, in order.
        assert!(sensevoice_chunk_ranges(0).is_empty());
        assert_eq!(sensevoice_chunk_ranges(1), [0..1]);
        assert_eq!(sensevoice_chunk_ranges(480_000), [0..480_000]);
        assert_eq!(
            sensevoice_chunk_ranges(480_001),
            [0..400_000, 400_000..480_001]
        );
        assert_eq!(
            sensevoice_chunk_ranges(1_200_000),
            [0..400_000, 400_000..800_000, 800_000..1_200_000]
        );

        // Pieces are joined with a space, except Chinese or Japanese next to itself.
        let join = |parts: &[&str]| {
            join_sensevoice_chunks(
                &parts
                    .iter()
                    .map(|part| part.to_string())
                    .collect::<Vec<_>>(),
            )
        };
        assert_eq!(
            join(&["Hello there.", " Next part. "]),
            "Hello there. Next part."
        );
        assert_eq!(
            join(&["今天天气很好，", "我们去公园。"]),
            "今天天气很好，我们去公园。"
        );
        assert_eq!(join(&["こんにちは", "世界"]), "こんにちは世界");
        assert_eq!(join(&["안녕하세요", "반갑습니다"]), "안녕하세요 반갑습니다");
        assert_eq!(join(&["今天", "OK"]), "今天 OK");
        assert_eq!(join(&["", "only", ""]), "only");
        assert_eq!(join(&[]), "");

        let samples = vec![0.0_f32; 900_000];
        let mut lengths = Vec::new();
        let text = transcribe_sensevoice_chunks(&samples, |chunk| {
            lengths.push(chunk.len());
            Ok(format!("piece {}", lengths.len()))
        });
        assert_eq!(text, Ok("piece 1 piece 2 piece 3".to_string()));
        assert_eq!(lengths, [400_000, 400_000, 100_000]);
        assert_eq!(
            transcribe_sensevoice_chunks(&[], |_| Ok(String::new())),
            Err("SenseVoice received no audio samples".to_string())
        );
        let mut attempts = 0;
        let failed = transcribe_sensevoice_chunks(&samples, |_| {
            attempts += 1;
            Err("inference failed".to_string())
        });
        assert_eq!((attempts, failed), (1, Err("inference failed".to_string())));
    }

    #[test]
    fn nemotron_has_its_own_id_name_folder_pinned_files_and_working_languages() {
        use super::{nemotron_language, NEMOTRON_EXTRA_LOCALES, NEMOTRON_LANGUAGES};
        let model = DictationModel::Nemotron35Asr;
        assert_eq!(DictationModel::from_id("nemotron_3_5_asr"), Some(model));
        assert_eq!(model.id(), "nemotron_3_5_asr");
        assert_eq!(model.display_name(), "Nemotron 3.5 · Multilingual");
        assert_eq!(model.supported_languages(), "28 languages");
        assert_eq!(
            model_cache_directory(Path::new("/Users/test-user"), model),
            Path::new(
                "/Users/test-user/Library/Application Support/FluidAudio/Models/nemotron-multilingual/multilingual/2240ms"
            )
        );
        // It streams, but it is not a Parakeet model: no dictionary model goes with it.
        assert!(model.keeps_live_session());
        assert!(!model.is_parakeet());
        assert!(!removes_parakeet_vocabulary(model, false));
        assert!(model.whisper_variant().is_none());
        assert!(!model.whisper_supports_english_translation());
        // Only the two streaming models keep a live session.
        for other in DictationModel::ALL {
            assert_eq!(
                other.keeps_live_session(),
                matches!(
                    other,
                    DictationModel::ParakeetUnifiedEn | DictationModel::Nemotron35Asr
                ),
                "{}",
                other.id()
            );
        }

        let files = model.pinned_files().expect("pinned files");
        assert_eq!(
            files.repository,
            "FluidInference/Nemotron-3.5-ASR-Streaming-Multilingual-0.6b-CoreML"
        );
        assert_eq!(files.commit, "a70b9d1c33594f1f4cf3f4eca9b4a0a8f44a9f59");
        assert_eq!(files.total_bytes(), 664_855_186);
        let mut top: Vec<&str> = files
            .files
            .iter()
            .map(|file| file.local.split('/').next().unwrap())
            .collect();
        top.dedup();
        assert_eq!(
            top,
            [
                "encoder_v2.mlmodelc",
                "decoder_joint.mlmodelc",
                "decoder.mlmodelc",
                "joint.mlmodelc",
                "preprocessor.mlmodelc",
                "tokenizer.json",
                "metadata.json",
            ]
        );
        for file in files.files {
            // The multilingual 2.24 s tier, with the second encoder build put beside it. The
            // first encoder build and the Latin-only model are never fetched.
            let from_tier = file.remote == format!("multilingual/2240ms/{}", file.local);
            let encoder = file.remote == format!("encoder-v2/2240ms/{}", file.local);
            assert!(from_tier ^ encoder, "{}", file.remote);
            assert_eq!(encoder, file.local.starts_with("encoder_v2.mlmodelc/"));
            assert!(!file.local.starts_with("encoder.mlmodelc"));
            assert_eq!(file.sha256.len(), 64);
            assert!(file.sha256.bytes().all(|b| b.is_ascii_hexdigit()));
            assert!(file.size > 0);
        }

        // Installed only with every file at its pinned size.
        let folder = Folder::new("nemotron");
        assert!(!model_files_present_for(&folder.0, model));
        for file in files.files {
            sparse(&folder.0.join(file.local), file.size);
        }
        assert!(model_files_present_for(&folder.0, model));
        for file in files.files {
            let path = folder.0.join(file.local);
            fs::remove_file(&path).expect("remove file");
            assert!(
                !model_files_present_for(&folder.0, model),
                "{} missing",
                file.local
            );
            sparse(&path, file.size);
        }
        assert!(model_files_present_for(&folder.0, model));

        // 28 languages, 32 locales; a code and its locale mean the same; the rest is auto.
        assert_eq!(NEMOTRON_LANGUAGES.len(), 28);
        assert_eq!(NEMOTRON_EXTRA_LOCALES.len(), 4);
        let mut codes = HashSet::new();
        for (code, locale) in NEMOTRON_LANGUAGES {
            assert!(codes.insert(*code), "{code} listed twice");
            assert!(locale.starts_with(&format!("{code}-")), "{locale}");
            assert_eq!(nemotron_language(Some(code)), *locale);
            assert_eq!(nemotron_language(Some(locale)), *locale);
        }
        for locale in NEMOTRON_EXTRA_LOCALES {
            assert_eq!(nemotron_language(Some(locale)), *locale);
            assert!(codes.contains(&locale[..2]));
        }
        assert_eq!(nemotron_language(Some("ja")), "ja-JP");
        assert_eq!(nemotron_language(Some("zh")), "zh-CN");
        // Languages the model file names but NVIDIA lists as needing fine-tuning, and
        // anything else, are never passed on.
        for other in [
            None,
            Some("auto"),
            Some("el"),
            Some("th"),
            Some("he-IL"),
            Some("ta"),
            Some(""),
            Some("JA"),
        ] {
            assert_eq!(nemotron_language(other), "auto", "{other:?}");
        }
    }

    #[test]
    fn a_live_session_is_fed_new_sound_once_with_no_overlap() {
        assert_eq!(DICTATION_LIVE_FEED_MIN_SAMPLES, 4_480);
        assert_eq!(dictation_live_feed_range(0, 0), None);
        assert_eq!(dictation_live_feed_range(0, 4_479), None);
        assert_eq!(dictation_live_feed_range(0, 4_480), Some(0..4_480));
        assert_eq!(dictation_live_feed_range(4_480, 8_959), None);
        assert_eq!(dictation_live_feed_range(4_480, 9_000), Some(4_480..9_000));
        // A capture that was cleared under the session yields nothing rather than a bad range.
        assert_eq!(dictation_live_feed_range(9_000, 100), None);
    }
}
