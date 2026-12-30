//! Opt-in native inference check; never downloads models during the normal suite.
//! Supply a synthetic 16 kHz mono float WAV and its expected sentence.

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

#[test]
#[ignore = "Opt-in: downloads Parakeet and runs actual CoreML inference on Apple silicon"]
fn local_parakeet_transcribes_file_and_repeated_sample_buffers() {
    let fixture = std::env::var("OFFICEKIT_PARAKEET_FIXTURE").expect("set synthetic WAV fixture");
    let expected =
        words(&std::env::var("OFFICEKIT_PARAKEET_EXPECTED").expect("set expected phrase"));
    assert!(!expected.is_empty());
    let samples = fixture_samples(&fs::read(&fixture).expect("read synthetic fixture"));
    let model_version = std::env::var("OFFICEKIT_PARAKEET_VERSION")
        .unwrap_or_else(|_| "3".to_string())
        .parse::<i32>()
        .expect("OFFICEKIT_PARAKEET_VERSION must be 2 or 3");
    assert!(matches!(model_version, 2 | 3));
    let engine = FluidAudio::new().expect("create native engine");
    let start = Instant::now();
    eprintln!("Preparing actual Parakeet model...");
    engine
        .init_asr_version(model_version)
        .expect("download and load model with vocabulary");
    assert!(engine.is_asr_available());
    eprintln!("Model ready after {:.1}s", start.elapsed().as_secs_f64());

    let file = engine
        .transcribe_file(&fixture)
        .expect("transcribe WAV file");
    assert!(
        words(&file.text).contains(&expected),
        "file transcript: {:?}",
        file.text
    );
    for attempt in 1..=2 {
        let result = engine
            .transcribe_samples(&samples)
            .expect("transcribe capture-shaped samples");
        assert!(
            words(&result.text).contains(&expected),
            "sample attempt {attempt}: {:?}",
            result.text
        );
        assert!(result.duration.is_finite() && result.duration > 0.0);
        eprintln!("File/sample inference attempt {attempt} passed");
    }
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

#[test]
#[ignore = "Opt-in: downloads Parakeet Unified English and runs actual CoreML inference on Apple silicon"]
fn local_parakeet_unified_transcribes_a_recording_and_streams_partial_text() {
    let fixture = std::env::var("OFFICEKIT_PARAKEET_FIXTURE").expect("set synthetic WAV fixture");
    let expected =
        words(&std::env::var("OFFICEKIT_PARAKEET_EXPECTED").expect("set expected phrase"));
    assert!(!expected.is_empty());
    let samples = fixture_samples(&fs::read(&fixture).expect("read synthetic fixture"));
    let seconds = samples.len() as f64 / 16_000.0;

    // The pinned download Settings runs. With every file already on disk and matching its
    // SHA-256 nothing is fetched.
    let download = Instant::now();
    let mut last_percent = u64::MAX;
    let directory = officekit_lib::install_pinned_speech_model(
        "parakeet_unified_en",
        None,
        &mut |done, total| {
            let percent = done * 100 / total.max(1);
            if percent != last_percent && percent % 10 == 0 {
                last_percent = percent;
                eprintln!("Parakeet Unified files: {percent}% of {total} bytes");
            }
        },
    )
    .expect("download and verify Parakeet Unified English");
    let install_seconds = download.elapsed().as_secs_f64();

    let engine = FluidAudio::new().expect("create native engine");
    let before_load = footprint_bytes();
    let start = Instant::now();
    engine
        .init_unified_asr_cached(&directory)
        .expect("load Parakeet Unified English from its folder");
    let load_seconds = start.elapsed().as_secs_f64();
    assert!(engine.is_unified_asr_available());
    assert!(engine.is_asr_available());
    let after_load = footprint_bytes();

    // Whole recording: file, then the capture-shaped buffer twice (state must not leak).
    let start = Instant::now();
    let file = engine
        .transcribe_file(&fixture)
        .expect("transcribe WAV file");
    let first_decode_seconds = start.elapsed().as_secs_f64();
    assert!(
        words(&file.text).contains(&expected),
        "file transcript: {:?}",
        file.text
    );
    let mut decode_seconds = f64::MAX;
    let mut batch_text = String::new();
    for attempt in 1..=2 {
        let start = Instant::now();
        let result = engine
            .transcribe_samples(&samples)
            .expect("transcribe capture-shaped samples");
        decode_seconds = decode_seconds.min(start.elapsed().as_secs_f64());
        assert!(
            words(&result.text).contains(&expected),
            "sample attempt {attempt}: {:?}",
            result.text
        );
        assert_eq!(words(&result.text), words(&file.text), "attempt {attempt}");
        assert!(result.duration.is_finite() && result.duration > 0.0);
        batch_text = result.text;
    }
    let uncorrected = engine
        .transcribe_samples_uncorrected(&samples)
        .expect("transcribe without dictionary correction");
    assert_eq!(words(&uncorrected.text), words(&batch_text));
    let after_decode = footprint_bytes();

    // Live session: 0.3 s pieces, as the preview feeds them. Text must appear before the end
    // of the sound and never shrink to nothing once it has.
    let start = Instant::now();
    engine.unified_live_start().expect("start the live session");
    let live_start_seconds = start.elapsed().as_secs_f64();
    let mut first_text_at = None;
    let mut partials = 0;
    let mut slowest_feed = 0.0_f64;
    let mut last_partial = String::new();
    let piece = 4_800;
    for (index, chunk) in samples.chunks(piece).enumerate() {
        let start = Instant::now();
        let partial = engine
            .unified_live_feed(chunk)
            .expect("feed the live session");
        slowest_feed = slowest_feed.max(start.elapsed().as_secs_f64());
        if !partial.is_empty() {
            partials += 1;
            first_text_at.get_or_insert((index + 1) as f64 * piece as f64 / 16_000.0);
            last_partial = partial;
        }
    }
    let after_live = footprint_bytes();
    let live_text = engine
        .unified_live_finish()
        .expect("finish the live session");
    assert!(
        words(&live_text).contains(&expected),
        "live transcript: {live_text:?}"
    );
    assert!(
        first_text_at.is_some_and(|at| at < seconds),
        "no partial text before the end of {seconds:.1} s of sound"
    );
    assert!(words(&live_text).starts_with(&words(&last_partial)) || partials == 0);

    // A second session starts clean, and a stopped session keeps nothing.
    engine
        .unified_live_start()
        .expect("restart the live session");
    engine
        .unified_live_feed(&samples[..piece.min(samples.len())])
        .expect("feed the restarted session");
    engine.unified_live_stop();
    engine.unified_live_start().expect("start after a stop");
    let again = samples
        .chunks(piece)
        .map(|chunk| engine.unified_live_feed(chunk).expect("feed"))
        .last()
        .unwrap_or_default();
    let again_text = engine.unified_live_finish().expect("finish");
    assert_eq!(
        words(&again_text),
        words(&live_text),
        "sessions must not share state"
    );
    assert!(words(&again_text).starts_with(&words(&again)));

    // Wrong input is refused in words, not a crash.
    assert!(engine.unified_live_feed(&[]).is_err());
    assert!(engine
        .init_unified_asr_cached(std::path::Path::new("/nonexistent/officekit-model"))
        .is_err());

    // Numbers only: no transcript text is printed.
    println!(
        "OFFICEKIT_UNIFIED_RUNTIME {{\"audioSeconds\":{seconds:.2},\"installSeconds\":{install_seconds:.2},\"loadSeconds\":{load_seconds:.2},\"firstDecodeSeconds\":{first_decode_seconds:.3},\"decodeSeconds\":{decode_seconds:.3},\"liveStartSeconds\":{live_start_seconds:.2},\"firstPartialAtSeconds\":{:.2},\"partials\":{partials},\"slowestFeedSeconds\":{slowest_feed:.3},\"footprintBeforeLoad\":{before_load},\"footprintLoaded\":{after_load},\"footprintAfterDecode\":{after_decode},\"footprintWithLiveSession\":{after_live},\"matchesExpected\":true}}",
        first_text_at.unwrap_or(-1.0)
    );
}
