# On-demand speech model implementation

version: 1.2.1

Implements `docs/hld/speech-model-lifecycle.md`.

1. `src-tauri/src/speech_model.rs`: deferred/loaded/failed generic holder; resolving
   under the existing engine mutex initializes once and retains either outcome.
2. `src-tauri/src/lib.rs`: register a cached deferred engine at native speech entry
   points; resolve it in the shared sample decoder after silence validation. Reconcile
   installed/ready/failed status from the holder without blocking on its mutex.
3. `src-tauri/src/dictation.rs`: permit an installed model with a registered deferred
   engine to record. Missing/unregistered/preparing models remain rejected.
4. `src-tauri/vendor/fluidaudio-rs`: cached-only Parakeet/Qwen3 FFI and Swift loaders;
   retain explicit download APIs. Whisper first use opens its cached model directly.
5. `src-tauri/src/speech_coach.rs`: register deferred ASR on explicit Coach enable;
   saved settings/background status do not initialize it.
6. `index.html`, `assets/officekit-setup.js`: remove eager preparation on startup,
   model selection and shortcut enable; restore shortcuts for installed cached models.
7. Tests: lifecycle and cached-loader native tests, installed readiness regression,
   client startup/selection/shortcut tests, full Node/Python/macOS checks.

8. FluidAudio 0.18.8 and the pinned downloader (2026-12-25).
   `src-tauri/src/model_download.rs` installs a model from a pinned Hugging Face commit:
   one `PinnedFile` per file with its size and SHA-256 (`model_manifests.rs`), a `.part`
   file, a size and hash check, then a rename. Files already verified are kept; symlinks,
   unsafe names and any address but `https://huggingface.co/` and
   `https://raw.githubusercontent.com/dkaraush/tinyasr/` are refused. It serves
   Parakeet Unified (14 files, 608,833,304 bytes), Qwen3 (13 files, 1,880,834,670 bytes;
   FluidAudio dropped its Qwen3 backend in 0.15.3, so its 0.14.8 sources are kept in the
   bridge and the old downloader is gone), SenseVoice (10 files, 239,913,714 bytes) and
   Nemotron 3.5 (22 files, 664,855,186 bytes). Parakeet v2, v3 and the dictionary model
   still download through FluidAudio; their folder and file names did not change, and
   `UpgradeCompatibilityTests.swift` holds that.
9. A model is installed when every pinned file is there at its pinned size
   (`model_files_present_for`). FluidAudio 0.18.8 is stricter for Parakeet v2/v3 and the
   dictionary model: each `.mlmodelc` needs `coremldata.bin`, a complete `model.mil`
   and no `*.partial` file. A complete download passes; a cut-off one is now refused
   at load instead of failing inside CoreML.
10. Cached-only loaders in the bridge, one Swift file per model:
    `ParakeetUnifiedBridge.swift`, `SenseVoiceBridge.swift`, `NemotronBridge.swift`.
    None downloads or deletes. Parakeet Unified and Nemotron
    (`DictationModel::keeps_live_session`) hold two sessions over one set of loaded
    models: one decodes whole buffers, one is the live preview, fed only new sound
    (`LivePreviewSession` in `lib.rs`; dropping it clears what it heard). The other
    models preview by decoding 1.5 s windows, as before.
11. Spoken language: `spoken_language_allowed` accepts Whisper's list for Whisper,
    `zh yue en ja ko` for SenseVoice and Nemotron's 28 languages (or their locales) for
    Nemotron; every other model takes none. SenseVoice long sound goes in 25 s pieces
    (`transcribe_sensevoice_chunks`); a single call over 100 s is refused in the bridge
    rather than cut short by FluidAudio.

12. TinyASR (2026-12-30), `src-tauri/src/tiny_asr.rs` over the vendored crate
    `src-tauri/vendor/tinyasr`. The model is a pack, and the pack follows from the spoken
    language: `DictationModel::files_directory` gives its folder,
    `~/Library/Application Support/OfficeKit/Models/tinyasr/<pack>`, and None without a
    language, when Prepare is refused. The pack's SHA-256 is checked before every load; a
    panic in the library becomes an error, and the next decode loads the model again.
    `change_spoken_language` treats a language in another pack as a model switch. The
    inventory lists one entry per pack (`tinyasr:<pack>`), which `dictation_model_delete`
    takes. Long sound is cut at the quietest moment between 8 and 15 s
    (`transcribe_in_pieces`), and a piece of 4 s or more that gives no words is heard again
    in halves: past 20 s the library cuts speech itself and sometimes loses a whole piece.
    On 24 minutes of synthetic English that took missing words from 257 to 0 of 4,580.
    Live preview decodes 1.5 s windows. At launch the window sends the saved language
    and reads the model status again, since that decides which pack is meant.
    Neither the model nor the language changes, and the pack in use is not removed, while a
    stopped recording is still being transcribed (`meeting_recorder::busy`): its last words
    need the engine and the language they were spoken for.
    Risk: every pack comes from one personal GitHub repository. The pins protect what is
    downloaded, not whether it can be: if the repository goes away, no new pack can be
    downloaded, while packs already on a Mac keep working. Fallback: publish the same files
    on a mirror (Apache-2.0 allows it, and the SHA-256 values stay valid), add that host to
    `model_download.rs` and release the app. There is no mirror today.

Lock order is unchanged: runtime → engine for final decoding. Lazy initialization
must not reacquire runtime or capture an AppHandle; cached loaders return directly
to the engine owner. Preview/Coach already release runtime before locking engine.
Model switches/drop discard an unloaded holder without executing it. Errors remain
local and fixed; microphone samples retain existing clearing and duration limits.

Review refinements: `verified_cached_whisper_file` preserves pinned checksum and
safe-ancestor validation without file mutation. Coach preparation runs before the
CoachRuntime mutex. `mark_speech_model_failed` rejects stale slots and active retries;
background failures stop affected capture, clear samples, update analysis readiness
and send existing meeting-stopped/dictation-error events. Installed-model selection
reuses the existing idle Prepare action.
