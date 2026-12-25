use fluidaudio_rs::FluidAudio;
use std::path::Path;

#[test]
fn cached_loaders_reject_invalid_arguments_and_missing_models() {
    let audio = FluidAudio::new().expect("bridge creation");
    assert!(audio.init_asr_version_cached(99, Path::new("/")).is_err());
    assert!(audio.init_asr_version_cached(3, Path::new("bad\0path")).is_err());
    assert!(audio.init_qwen3_asr_cached(Path::new("bad\0path")).is_err());
    let missing = std::env::temp_dir().join(format!("officekit-missing-model-{}", std::process::id()));
    assert!(!missing.exists());
    assert!(audio.init_asr_version_cached(2, &missing).is_err());
    assert!(audio.init_asr_version_cached(3, &missing).is_err());
    assert!(audio.init_qwen3_asr_cached(&missing).is_err());
    assert!(audio.init_qwen3_streaming(&missing).is_err());
}

#[test]
fn parakeet_unified_needs_a_model_folder_and_a_loaded_model_for_a_live_session() {
    let audio = FluidAudio::new().expect("bridge creation");
    assert!(audio.init_unified_asr_cached(Path::new("bad\0path")).is_err());
    let missing = std::env::temp_dir().join(format!(
        "officekit-missing-unified-model-{}",
        std::process::id()
    ));
    assert!(!missing.exists());
    assert!(audio.init_unified_asr_cached(&missing).is_err());
    assert!(!audio.is_unified_asr_available());
    assert!(!audio.is_asr_available());
    assert!(audio.unified_live_start().is_err());
    assert!(audio.unified_live_feed(&[0.0; 160]).is_err());
    assert!(audio.unified_live_feed(&[]).is_err());
    assert!(audio.unified_live_finish().is_err());
    // Stopping with nothing loaded is a no-op, not an error.
    audio.unified_live_stop();
}

#[test]
fn nemotron_needs_a_model_folder_a_loaded_model_and_a_known_language() {
    let audio = FluidAudio::new().expect("bridge creation");
    assert!(audio.init_nemotron_cached(Path::new("bad\0path")).is_err());
    let missing = std::env::temp_dir().join(format!(
        "officekit-missing-nemotron-model-{}",
        std::process::id()
    ));
    assert!(!missing.exists());
    assert!(audio.init_nemotron_cached(&missing).is_err());
    assert!(!audio.is_nemotron_available());
    assert!(audio.nemotron_transcribe(&[0.0; 160], "auto").is_err());
    assert!(audio.nemotron_transcribe(&[], "auto").is_err());
    assert!(audio.nemotron_transcribe(&[0.0; 160], "ja\0JP").is_err());
    assert!(audio.nemotron_live_start("auto").is_err());
    assert!(audio.nemotron_live_start("xx-XX").is_err());
    assert!(audio.nemotron_live_feed(&[0.0; 160]).is_err());
    assert!(audio.nemotron_live_feed(&[]).is_err());
    assert!(audio.nemotron_live_finish().is_err());
    audio.nemotron_live_stop();
}

#[test]
fn sensevoice_needs_a_model_folder_and_a_loaded_model() {
    let audio = FluidAudio::new().expect("bridge creation");
    assert!(audio.init_sensevoice_cached(Path::new("bad\0path")).is_err());
    let missing = std::env::temp_dir().join(format!(
        "officekit-missing-sensevoice-model-{}",
        std::process::id()
    ));
    assert!(!missing.exists());
    assert!(audio.init_sensevoice_cached(&missing).is_err());
    assert!(!audio.is_sensevoice_available());
    assert!(audio.sensevoice_transcribe(&[0.0; 160], 0).is_err());
    assert!(audio.sensevoice_transcribe(&[], 0).is_err());
}

#[test]
fn vocabulary_rejects_unsafe_terms_and_is_inactive_without_the_vocabulary_model() {
    let audio = FluidAudio::new().expect("bridge creation");
    assert!(audio
        .set_asr_vocabulary(&["kube\nctl".to_string()])
        .is_err());
    assert!(audio
        .set_asr_vocabulary(&["kube\0ctl".to_string()])
        .is_err());
    // No ASR or CTC model is loaded here, so the terms are kept but none are active yet.
    assert_eq!(
        audio
            .set_asr_vocabulary(&["kubectl".to_string(), "machan".to_string()])
            .expect("terms accepted"),
        0
    );
    assert_eq!(audio.set_asr_vocabulary(&[]).expect("empty list accepted"), 0);
}
