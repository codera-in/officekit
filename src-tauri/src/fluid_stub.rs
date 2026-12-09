//! Stands in for the FluidAudio speech library on Intel Macs, where it is not built (its Swift/CoreML code
//! is Apple silicon only; owner decision, 2026-12-09). The same names and shapes as the calls the shell makes,
//! so the speech code compiles unchanged; every call refuses, and `platform_features::require_speech` stops
//! the commands before they get here.

pub struct FluidAudioError;

pub struct AsrResult {
    pub text: String,
}

type ProgressCallback = unsafe extern "C" fn(f64, i32, i32, i32, *mut std::ffi::c_void);

pub struct FluidAudio;

impl FluidAudio {
    pub fn new() -> Result<Self, FluidAudioError> {
        Err(FluidAudioError)
    }

    pub fn is_apple_silicon(&self) -> bool {
        false
    }

    pub fn init_asr_version_cached(
        &self,
        _version: i32,
        _model_dir: &std::path::Path,
    ) -> Result<(), FluidAudioError> {
        Err(FluidAudioError)
    }

    pub fn init_qwen3_asr_cached(
        &self,
        _model_dir: &std::path::Path,
    ) -> Result<(), FluidAudioError> {
        Err(FluidAudioError)
    }

    pub fn init_asr_version_with_progress(
        &self,
        _version: i32,
        _callback: ProgressCallback,
        _context: *mut std::ffi::c_void,
    ) -> Result<(), FluidAudioError> {
        Err(FluidAudioError)
    }

    pub fn init_qwen3_asr_with_progress(
        &self,
        _callback: ProgressCallback,
        _context: *mut std::ffi::c_void,
    ) -> Result<(), FluidAudioError> {
        Err(FluidAudioError)
    }

    pub fn qwen3_transcribe_samples(
        &self,
        _samples: &[f32],
        _language: Option<&str>,
    ) -> Result<AsrResult, FluidAudioError> {
        Err(FluidAudioError)
    }

    pub fn transcribe_samples(&self, _samples: &[f32]) -> Result<AsrResult, FluidAudioError> {
        Err(FluidAudioError)
    }
}
