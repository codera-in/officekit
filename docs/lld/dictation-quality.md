# Dictation quality pipeline — low-level design

**Version:** 1.2.2 · Note on test files of the 1.0.190 window named here, 2026-12-25. Earlier: 1.2.1 · 2026-12-13 · Implements `docs/hld/dictation-quality.md` 1.3.0. 1.2.1 lists the dictionary model in the downloaded-models inventory. 1.2.0 adds the Parakeet vocabulary booster and the Whisper glossary-echo guard. Earlier: 1.1.0 · 2026-10-20 · Implements `docs/hld/dictation-quality.md` 1.1.0. 1.1.0 replaces the planned design with what was built (pause-aligned R2, Swift bridges, Rust-side guards).

Test files (2026-12-25): tests named here that are no longer in the tree were the 1.0.190 window's. They were migrated to the redesigned window and deleted; `docs/parity/test-migration/README.md` lists each one with the test files that hold its cases now.

## Principles

- Every enhancement fails open to today’s behavior.
- `mode: "rules"` (default) keeps the original behaviour, with one deliberate fix: punctuation spacing no longer splits `4:15`, `3.5` or `1,000`. R7 filler and self-correction rules apply only under `mode: "smart"` and only to English.
- Pure logic lives in `src-tauri/src/dictation_quality.rs` with unit tests; `lib.rs` only wires it. No transcript, audio, prompt or field text in any log or error string; `FocusContext` redacts field text in `Debug`, and `CommitState` is deliberately not `Debug`.
- Locks: runtime → engine, and `commit_state` and `focus_context` are leaf locks never held while taking another lock. The Accessibility read runs on a short background thread, never under the runtime lock, because it hops to the main queue.

## File map (as built)

| Path | Change | Ref |
| --- | --- | --- |
| `src-tauri/src/dictation_quality.rs` (new) | `trim_silence`, `find_commit_boundary`, `CommitState`, `join_committed`, `build_initial_prompt`, `validate_vocabulary_terms`, `ContextOptions`, `FocusContext`, `parse_focus_context`, `cleanup_request_body`, `accept_llm_output` | R1 R2 R3 R4 R5 |
| `src-tauri/src/lib.rs` | trim before decode; `initial_prompt`; runtime fields `vocabulary_terms`, `context_options`, `focus_context` (leaf lock), `streaming_commit`, `llm_polish`, `commit_state`; `commit_ready_segment`; `polish_with_system_model`; commands `dictation_set_vocabulary`, `dictation_set_context_options`, `dictation_set_streaming_commit`, `dictation_set_llm_polish`, `dictation_polish_available`; `dictation_cleanup_and_paste` takes `mode` and `language` | R1–R5 |
| `src-tauri/src/dictation_quality.rs` (1.2.0) | `DecodeHints { prompt, terms, correct_terms }`, `decode_hints` and `DecodeHints::for_preview` (live preview only) replace the bare prompt argument of `transcribe_samples_buffer`; `echoes_prompt` (reuses `guard_words`: an unbroken run of the prompt that includes the "glossary" label) and `accept_whisper_text` empty a Whisper result that only reads its prompt back | R3 R3b |
| `src-tauri/vendor/fluidaudio-rs/swift/ParakeetVocabularyBoost.swift` (new, 1.2.0) | `ParakeetVocabularyBoostSettings` (min similarity 0.65, term length 3–64, 256 terms, 5 min audio) and `ParakeetVocabularyBooster` (`prepareInBackground`: offline `loadCached` via `CtcModels.loadDirect`, else one download; `setTerms`, which clears the vocabulary when a rebuild fails; `apply`; `unload` on bridge cleanup); every failure returns the transcript unchanged | R3b |
| `src-tauri/src/dictation.rs` (1.2.0) | `parakeet_vocabulary_directory` and `removes_parakeet_vocabulary`: `dictation_model_delete` removes the CTC folder with the last installed Parakeet model. 1.2.1: `PARAKEET_VOCABULARY_ID` (rejected by `DictationModel::from_id`), `DictationModel::is_parakeet`, and `parakeet_vocabulary_present` (the files `CtcModels.modelsExist` requires: `MelSpectrogram.mlmodelc`, `AudioEncoder.mlmodelc`, `vocab.json`) | R3b |
| `src-tauri/src/lib.rs` inventory (1.2.1) | `inventory_for_home` sizes the CTC folder only when `parakeet_vocabulary_present`; `with_parakeet_vocabulary` adds a "Parakeet dictionary model" row (`removable: false`) after the Parakeet rows only while a Parakeet model is installed (a leftover folder with none is not listed, because its note would be untrue), and sets `also_removes_bytes` on the last installed Parakeet row using `removes_parakeet_vocabulary`, the rule `dictation_model_delete` runs | R3b |
| `index.html` Downloaded models (1.2.1) | Reads only `removable` and `also_removes_bytes`: a non-removable row has no Delete, is left out of the model count and shows a `text-xs` caption; `deleteDictationModelCopy` names what a delete also frees, and `deleteDictationModel` ignores a non-removable row | R3b |
| `.github/workflows/ci.yml` | `swift test --package-path src-tauri/vendor/fluidaudio-rs` runs the bridge's own tests | R3b |
| `src-tauri/vendor/fluidaudio-rs/swift/FluidAudioBridge.swift`, `src/ffi/bridge.rs`, `src/lib.rs` (1.2.0) | `fluidaudio_set_asr_vocabulary` / `set_asr_vocabulary` (newline-joined terms, returns active count); `transcribeSamples` applies the booster unless called through `fluidaudio_transcribe_samples_with_options` with correction off (`transcribe_samples_uncorrected`); both Parakeet init paths call `prepareInBackground` (offline load, else one download; Parakeet does not wait) and `cleanup` calls `unload` | R3b |
| `src-tauri/macos-dictation-context.swift` (new) | AX reader, `officekit_dictation_focus_context`; secure fields never read | R5 |
| `src-tauri/macos-dictation-polish.swift` (new) | `officekit_dictation_polish_available`, `officekit_dictation_polish` using Apple Foundation Models behind `canImport` and `#available(macOS 26)` | R4 |
| `src-tauri/build.rs` | compile the two new Swift files with `-wmo`; when the SDK has `FoundationModels.framework`, suppress autolink and link it weakly | R4 |
| `officekit/engines/engine_dictation_cleanup.py` | `mode`, `language`, `context`, `smart_rules` (fillers, repeated function words, marked number corrections, “scratch that” only at a clause boundary), `_looks_english`, `_space_punctuation` | R7 |
| `app.py` | request fields `mode`, `language`, `context`; response `engine`, `fallback_reason` | contract |
| `API-CONTRACT.md` | cleanup row; five Tauri command rows; versions logged in `docs/VERSION-HISTORY.md` | contract |
| `index.html` | Smart dictation card (four switches), preference store, vocabulary sync, edit-learned suggestions panel (`createOfficeKitDictationSuggestions`, inline), cleanup call passes `mode` and `language` | R3 R6 |
| `tests/` | Rust `dictation_quality::tests`; Python cleanup unit and API tests; `tests/dictation-ui.test.mjs`; `tests/macos-dictation-focus-context-tests.swift`; Playwright `ui-tests/dictation-smart-settings.spec.mjs`, `ui-tests/dictation-suggestions.spec.mjs` | all |

Not built (and not needed): `CleanupProvider` seam, `engine_dictation_llm.py`, model download commands, a `dictation-transcript` `context` or `committed_ms` field, a separate `assets/dictation-suggestions.mjs`. See HLD 1.1.0 for why the runtime is the OS model instead.

## Interfaces

```rust
pub struct TrimResult { pub range: Range<usize>, pub had_speech: bool }
pub fn trim_silence(samples: &[f32]) -> TrimResult;
pub fn find_commit_boundary(pending: &[f32]) -> Option<usize>;   // 700 ms pause, >= 1 s speech, >= 3 s pending, cut mid-silence
pub struct CommitState { /* generation, committed_end, texts */ }
pub fn accept_llm_output(input: &str, output: &str) -> Result<String, &'static str>;
// length 0.4..=1.25 of input; no changed digit run; every word equals an input word or shares a 4-letter prefix with one
```

Cleanup request body: `{transcript, dictionary}` in rules mode; smart mode adds `mode`, `language` and `context` with only `app_name`, `bundle_id` and `field_role`. Optional field text is never sent to the sidecar; it stays in the native runtime and is read only when both “Use text around the cursor” and on-device cleanup are on. Response: `cleaned_text`, `engine` (`rules` | `smart_rules`, echoing the mode requested), and `fallback_reason`, which is reserved: the model field exists but nothing sets it today. Whether the on-device rewrite ran is not reported to the page; the guards’ rejection reasons stay in Rust.

On-device rewrite: runs in smart mode only, off by default, on the rules result, with a 4 s timeout, before paste when enabled; any failure or guard rejection keeps the rules text.

## Commits (as shipped)

R1 trimming → R3 vocabulary prompt → R5 focus context → R7 and contract → UI card → R6 suggestions → R2 pause-aligned commit → R4 guards and spike record → R4 on-device polish → docs. Review-round fixes follow.

## Error handling

Each stage returns “no change” on internal error: trim failure → untrimmed samples; prompt failure → no prompt; context failure → no context; background decode failure → one full decode; polish timeout, unavailability or guard rejection → rules text. User-visible failures stay limited to today’s states.

## Test hooks

Rust `dictation_quality::tests`; Python `tests/test_dictation_cleanup_unittest.py` and `tests/test_dictation_cleanup_api.py`; Node `tests/dictation-ui.test.mjs`; Swift `tests/macos-dictation-focus-context-tests.swift` run by `scripts/run-macos-dictation-hotkey-tests.mjs`; Playwright specs above. Not covered by automation (needs a microphone and a real focused app): the stop-path join with background commits, the polish path inside `dictation_cleanup_and_paste`, and clearing of captured text on cancel; these are listed for manual verification in `docs/TESTING.md`.
