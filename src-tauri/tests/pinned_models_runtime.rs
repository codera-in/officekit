//! Opt-in native inference check; never downloads models during the normal suite.
//! For the models OfficeKit downloads from pinned files (scripts/run-speech-model-runtime-check.mjs).

#![cfg(all(target_os = "macos", target_arch = "aarch64"))]

use fluidaudio_rs::FluidAudio;
use std::fs;
use std::time::Instant;

fn words(text: &str) -> String {
    text.split(|character: char| !character.is_ascii_alphabetic())
        .filter(|word| !word.is_empty())
        .map(str::to_ascii_lowercase)
        .collect::<Vec<_>>()
        .join(" ")
}

fn fixture_samples(wav: &[u8]) -> Vec<f32> {
    assert!(wav.len() >= 12, "fixture must be a WAV");
    assert_eq!(&wav[..4], b"RIFF", "fixture must be a WAV");
    assert_eq!(&wav[8..12], b"WAVE", "fixture must be a WAV");
    let mut offset = 12;
    let mut format_checked = false;
    while offset + 8 <= wav.len() {
        let chunk = &wav[offset..offset + 4];
        let length = u32::from_le_bytes(wav[offset + 4..offset + 8].try_into().unwrap()) as usize;
        let start = offset + 8;
        let end = start.checked_add(length).expect("fixture chunk overflow");
        assert!(end <= wav.len(), "truncated fixture chunk");
        if chunk == b"fmt " {
            assert!(length >= 16);
            assert_eq!(
                u16::from_le_bytes(wav[start..start + 2].try_into().unwrap()),
                3
            );
            assert_eq!(
                u16::from_le_bytes(wav[start + 2..start + 4].try_into().unwrap()),
                1
            );
            assert_eq!(
                u32::from_le_bytes(wav[start + 4..start + 8].try_into().unwrap()),
                16000
            );
            assert_eq!(
                u16::from_le_bytes(wav[start + 14..start + 16].try_into().unwrap()),
                32
            );
            format_checked = true;
        } else if chunk == b"data" {
            assert!(format_checked, "expected 16 kHz mono IEEE float WAV");
            assert!(length > 0 && length % 4 == 0);
            let samples: Vec<f32> = wav[start..end]
                .chunks_exact(4)
                .map(|bytes| f32::from_le_bytes(bytes.try_into().unwrap()))
                .collect();
            assert!(samples
                .iter()
                .all(|value| value.is_finite() && value.abs() <= 1.0));
            return samples;
        }
        offset = end + length % 2;
    }
    panic!("fixture lacks audio samples");
}

/// Physical footprint of this process in bytes, as `footprint` reports it.
fn footprint_bytes() -> u64 {
    let output = std::process::Command::new("/usr/bin/footprint")
        .args([
            "--noCategories",
            "-f",
            "bytes",
            &std::process::id().to_string(),
        ])
        .output()
        .expect("macOS footprint");
    assert!(output.status.success());
    String::from_utf8(output.stdout)
        .expect("footprint output")
        .lines()
        .find_map(|line| {
            line.trim()
                .strip_prefix("phys_footprint:")
                .and_then(|value| value.split_whitespace().next())
                .and_then(|value| value.parse::<u64>().ok())
        })
        .expect("physical footprint in bytes")
}

fn fixture(name: &str) -> Vec<f32> {
    let path = std::env::var(name).unwrap_or_else(|_| panic!("set {name}"));
    fixture_samples(&fs::read(path).expect("read synthetic fixture"))
}

/// Downloads a pinned model as Settings does, printing every tenth of the way.
fn install(model_id: &str) -> (std::path::PathBuf, f64) {
    let started = Instant::now();
    let mut last = u64::MAX;
    let directory = officekit_lib::install_pinned_speech_model(model_id, &mut |done, total| {
        let percent = done * 100 / total.max(1);
        if percent != last && percent % 10 == 0 {
            last = percent;
            eprintln!("{model_id} files: {percent}% of {total} bytes");
        }
    })
    .expect("download and verify the pinned model files");
    (directory, started.elapsed().as_secs_f64())
}

#[test]
#[ignore = "Opt-in: downloads SenseVoiceSmall and runs actual CoreML inference on Apple silicon"]
fn local_sensevoice_transcribes_short_long_and_chinese_speech() {
    let expected = words(&std::env::var("OFFICEKIT_SPEECH_EXPECTED").expect("set expected phrase"));
    assert!(!expected.is_empty());
    let short = fixture("OFFICEKIT_SPEECH_FIXTURE");
    let long = fixture("OFFICEKIT_SPEECH_LONG_FIXTURE");
    let (directory, install_seconds) = install("sensevoice_small");

    let engine = FluidAudio::new().expect("create native engine");
    let before_load = footprint_bytes();
    let started = Instant::now();
    engine
        .init_sensevoice_cached(&directory)
        .expect("load SenseVoiceSmall from its folder");
    let load_seconds = started.elapsed().as_secs_f64();
    assert!(engine.is_sensevoice_available());
    let after_load = footprint_bytes();

    // One utterance, language detected and language given; the same sound twice gives the
    // same text (the model keeps no state between calls).
    let started = Instant::now();
    let auto = engine
        .sensevoice_transcribe(&short, officekit_lib::sensevoice_language_index(None))
        .expect("transcribe with the language detected");
    let first_decode_seconds = started.elapsed().as_secs_f64();
    assert!(
        words(&auto).contains(&expected),
        "auto transcript: {auto:?}"
    );
    let started = Instant::now();
    let english = engine
        .sensevoice_transcribe(&short, officekit_lib::sensevoice_language_index(Some("en")))
        .expect("transcribe as English");
    let decode_seconds = started.elapsed().as_secs_f64();
    assert!(
        words(&english).contains(&expected),
        "English transcript: {english:?}"
    );
    assert_eq!(
        engine.sensevoice_transcribe(&short, 0).expect("repeat"),
        auto
    );
    // Text-norm 14 writes a capital letter and punctuation.
    let punctuated = english.chars().any(|c| c.is_ascii_uppercase())
        && english.chars().any(|c| matches!(c, '.' | ',' | '!' | '?'));

    // Longer than one piece: cut into 25 s pieces by the app's own rule, every sentence kept.
    assert!(
        long.len() as u64 > 30 * 16_000,
        "fixture must be cut into pieces"
    );
    let mut pieces = 0;
    let started = Instant::now();
    let long_text = officekit_lib::transcribe_sensevoice_chunks(&long, |chunk| {
        pieces += 1;
        assert!(chunk.len() <= 25 * 16_000);
        engine
            .sensevoice_transcribe(chunk, 0)
            .map_err(|error| format!("SenseVoice inference failed: {error}"))
    })
    .expect("transcribe the long fixture in pieces");
    let long_seconds = started.elapsed().as_secs_f64();
    assert!(pieces >= 2);
    let sentences = words(&long_text).matches(&expected).count();
    let spoken: usize = std::env::var("OFFICEKIT_SPEECH_LONG_SENTENCES")
        .expect("set the number of sentences in the long fixture")
        .parse()
        .expect("a number of sentences");
    // A cut can fall inside a sentence; one sentence per cut may be damaged, no more.
    assert!(
        sentences + (pieces - 1) >= spoken,
        "{sentences} of {spoken} sentences survived {pieces} pieces"
    );

    // Chinese, when this Mac has a Mandarin voice to make the fixture with.
    let mut chinese = "skipped";
    if let Ok(path) = std::env::var("OFFICEKIT_SPEECH_ZH_FIXTURE") {
        let samples = fixture_samples(&fs::read(path).expect("read Chinese fixture"));
        let wanted = std::env::var("OFFICEKIT_SPEECH_ZH_EXPECTED").expect("set expected Chinese");
        for language in [None, Some("zh")] {
            let text = engine
                .sensevoice_transcribe(&samples, officekit_lib::sensevoice_language_index(language))
                .expect("transcribe Mandarin");
            assert!(
                text.contains(&wanted),
                "Mandarin transcript ({language:?}): {text:?}"
            );
        }
        chinese = "ok";
    }
    let after_decode = footprint_bytes();

    // Wrong input is refused, not cut short without a word or crashed on.
    assert!(engine.sensevoice_transcribe(&[], 0).is_err());
    assert!(engine.sensevoice_transcribe(&short, 5).is_err());
    assert!(engine.sensevoice_transcribe(&short, -1).is_err());
    assert!(engine
        .sensevoice_transcribe(&vec![0.0; 100 * 16_000 + 1], 0)
        .is_err());
    assert!(engine
        .init_sensevoice_cached(std::path::Path::new("/nonexistent/officekit-model"))
        .is_err());

    // Numbers only: no transcript text is printed.
    println!(
        "OFFICEKIT_SENSEVOICE_RUNTIME {{\"audioSeconds\":{:.2},\"installSeconds\":{install_seconds:.2},\"loadSeconds\":{load_seconds:.2},\"firstDecodeSeconds\":{first_decode_seconds:.3},\"decodeSeconds\":{decode_seconds:.3},\"longAudioSeconds\":{:.1},\"longDecodeSeconds\":{long_seconds:.2},\"pieces\":{pieces},\"sentencesKept\":\"{sentences}/{spoken}\",\"punctuated\":{punctuated},\"chinese\":\"{chinese}\",\"footprintBeforeLoad\":{before_load},\"footprintLoaded\":{after_load},\"footprintAfterDecode\":{after_decode},\"matchesExpected\":true}}",
        short.len() as f64 / 16_000.0,
        long.len() as f64 / 16_000.0,
    );
}

#[test]
#[ignore = "Opt-in: downloads Nemotron 3.5 ASR Streaming and runs actual CoreML inference on Apple silicon"]
fn local_nemotron_transcribes_a_recording_and_streams_partial_text() {
    let expected = words(&std::env::var("OFFICEKIT_SPEECH_EXPECTED").expect("set expected phrase"));
    assert!(!expected.is_empty());
    let short = fixture("OFFICEKIT_SPEECH_FIXTURE");
    let long = fixture("OFFICEKIT_SPEECH_LONG_FIXTURE");
    let spoken: usize = std::env::var("OFFICEKIT_SPEECH_LONG_SENTENCES")
        .expect("set the number of sentences in the long fixture")
        .parse()
        .expect("a number of sentences");
    let (directory, install_seconds) = install("nemotron_3_5_asr");

    let engine = FluidAudio::new().expect("create native engine");
    let before_load = footprint_bytes();
    let started = Instant::now();
    engine
        .init_nemotron_cached(&directory)
        .expect("load Nemotron 3.5 from its folder");
    let load_seconds = started.elapsed().as_secs_f64();
    assert!(engine.is_nemotron_available());
    let after_load = footprint_bytes();

    // A whole recording: language detected, language given, and twice the same (each call is
    // a session of its own).
    let english = officekit_lib::nemotron_language(Some("en"));
    assert_eq!(english, "en-US");
    let started = Instant::now();
    let auto = engine
        .nemotron_transcribe(&short, officekit_lib::nemotron_language(None))
        .expect("transcribe with the language detected");
    let first_decode_seconds = started.elapsed().as_secs_f64();
    assert!(
        words(&auto).contains(&expected),
        "auto transcript: {auto:?}"
    );
    let started = Instant::now();
    let told = engine
        .nemotron_transcribe(&short, english)
        .expect("transcribe as English");
    let decode_seconds = started.elapsed().as_secs_f64();
    assert!(
        words(&told).contains(&expected),
        "English transcript: {told:?}"
    );
    assert_eq!(
        engine.nemotron_transcribe(&short, english).expect("repeat"),
        told
    );
    let punctuated = told.chars().any(|c| c.is_ascii_uppercase())
        && told.chars().any(|c| matches!(c, '.' | ',' | '!' | '?'));

    // Half a minute in one go: every sentence is there.
    let started = Instant::now();
    let long_text = engine
        .nemotron_transcribe(&long, english)
        .expect("transcribe the long fixture");
    let long_seconds = started.elapsed().as_secs_f64();
    let sentences = words(&long_text).matches(&expected).count();
    assert!(
        sentences + 1 >= spoken,
        "{sentences} of {spoken} sentences in the long transcript"
    );
    let long_marks = long_text
        .chars()
        .filter(|c| matches!(c, '.' | ',' | '!' | '?'))
        .count();

    // Mandarin, when this Mac has a Mandarin voice to make the fixture with.
    let mut chinese = "skipped";
    if let Ok(path) = std::env::var("OFFICEKIT_SPEECH_ZH_FIXTURE") {
        let samples = fixture_samples(&fs::read(path).expect("read Chinese fixture"));
        let wanted = std::env::var("OFFICEKIT_SPEECH_ZH_EXPECTED").expect("set expected Chinese");
        let text = engine
            .nemotron_transcribe(&samples, officekit_lib::nemotron_language(Some("zh")))
            .expect("transcribe Mandarin");
        assert!(text.contains(&wanted), "Mandarin transcript: {text:?}");
        chinese = "ok";
    }
    let after_decode = footprint_bytes();

    // Live session over the long fixture in 0.3 s pieces, as the preview feeds them. Text
    // must appear before the end of the sound, and each partial extends the one before.
    let seconds = long.len() as f64 / 16_000.0;
    let started = Instant::now();
    engine
        .nemotron_live_start(english)
        .expect("start the live session");
    let live_start_seconds = started.elapsed().as_secs_f64();
    let piece = 4_800;
    let mut first_text_at = None;
    let mut changes = 0;
    let mut slowest_feed = 0.0_f64;
    let mut last_partial = String::new();
    for (index, chunk) in long.chunks(piece).enumerate() {
        let started = Instant::now();
        let partial = engine
            .nemotron_live_feed(chunk)
            .expect("feed the live session");
        slowest_feed = slowest_feed.max(started.elapsed().as_secs_f64());
        if partial != last_partial {
            changes += 1;
            first_text_at.get_or_insert((index + 1) as f64 * piece as f64 / 16_000.0);
            last_partial = partial;
        }
    }
    let after_live = footprint_bytes();
    let live_text = engine
        .nemotron_live_finish()
        .expect("finish the live session");
    assert!(
        first_text_at.is_some_and(|at| at < seconds),
        "no partial text before the end of {seconds:.1} s of sound"
    );
    assert!(
        changes >= 3,
        "only {changes} partial updates in {seconds:.1} s"
    );
    let live_sentences = words(&live_text).matches(&expected).count();
    assert!(
        live_sentences + 1 >= spoken,
        "{live_sentences} of {spoken} sentences in the live transcript"
    );

    // A stopped session keeps nothing, and a new one starts clean.
    engine.nemotron_live_start(english).expect("restart");
    engine.nemotron_live_feed(&long[..80_000]).expect("feed");
    engine.nemotron_live_stop();
    engine
        .nemotron_live_start(english)
        .expect("start after a stop");
    engine
        .nemotron_live_feed(&short)
        .expect("feed the short fixture");
    let again = engine.nemotron_live_finish().expect("finish");
    assert_eq!(words(&again), words(&told), "sessions must not share state");

    // Wrong input is refused in words, not a crash.
    assert!(engine.nemotron_transcribe(&[], "auto").is_err());
    assert!(engine.nemotron_transcribe(&short, "el-GR").is_err());
    assert!(engine.nemotron_transcribe(&short, "en").is_err());
    assert!(engine.nemotron_live_start("xx-XX").is_err());
    assert!(engine.nemotron_live_feed(&[]).is_err());
    assert!(engine
        .init_nemotron_cached(std::path::Path::new("/nonexistent/officekit-model"))
        .is_err());

    // Numbers only: no transcript text is printed.
    println!(
        "OFFICEKIT_NEMOTRON_RUNTIME {{\"audioSeconds\":{:.2},\"installSeconds\":{install_seconds:.2},\"loadSeconds\":{load_seconds:.2},\"firstDecodeSeconds\":{first_decode_seconds:.3},\"decodeSeconds\":{decode_seconds:.3},\"longAudioSeconds\":{seconds:.1},\"longDecodeSeconds\":{long_seconds:.2},\"sentencesKept\":\"{sentences}/{spoken}\",\"longPunctuationMarks\":{long_marks},\"punctuated\":{punctuated},\"chinese\":\"{chinese}\",\"liveStartSeconds\":{live_start_seconds:.2},\"firstPartialAtSeconds\":{:.2},\"partialUpdates\":{changes},\"slowestFeedSeconds\":{slowest_feed:.3},\"liveSentencesKept\":\"{live_sentences}/{spoken}\",\"footprintBeforeLoad\":{before_load},\"footprintLoaded\":{after_load},\"footprintAfterDecode\":{after_decode},\"footprintWithLiveSession\":{after_live},\"matchesExpected\":true}}",
        short.len() as f64 / 16_000.0,
        first_text_at.unwrap_or(-1.0),
    );
}
