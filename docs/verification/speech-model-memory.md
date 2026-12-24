# Speech model memory verification

version: 1.1.0

CR-335 · 2026-10-27 · Apple silicon, macOS 27.0.1.

## Installed baseline

Process-level profiling of installed OfficeKit 1.0.72 using `footprint` and
`vmmap -summary` measured 1544 MB native physical footprint (1888 MB peak),
130 MB backend, and 26 MB multiprocessing helper. RSS hid most of the native
charge because about 1.4 GB was compressed/swapped. This was a snapshot shortly
after launch, not an allocation-stack trace or a controlled restart experiment.

## Real cached-model experiment

Command: `npm run measure:speech-memory`. This invokes the ignored native test
`tests::cached_speech_first_use_memory_profile` with a synthetic local `say` WAV,
existing cached Whisper Medium, and `footprint --noCategories -f bytes`.
The benchmark neither records the microphone nor downloads a model.

| Phase | Physical footprint, bytes | Approximate MiB |
| --- | ---: | ---: |
| Deferred registration, before first decode | 4,342,408 | 4.1 |
| First speech decode, model loaded | 1,714,980,832 | 1635.5 |
| Second speech decode, model reused | 1,721,829,344 | 1642.0 |

The first call returned a non-empty transcript. The second reused the holder and
returned the same transcript. The test asserts that the first decode adds at least
400 MiB for this specific model, so an eager registration cannot pass unnoticed.
These numbers cover the native decode test process, excluding desktop UI/backend.
They confirm deferral of the large model allocation; they are not a post-fix total
desktop footprint. A desktop rebuild/restart comparison remains unmeasured.

## Parakeet Unified, SenseVoice and Nemotron 3.5 (2026-12-25)

Apple M4, 16 GB, macOS 27.3, FluidAudio 0.18.8. Each model was downloaded by the app's
own pinned installer and loaded and run by the opt-in native tests
(`parakeet_runtime.rs`, `pinned_models_runtime.rs`), through
`OFFICEKIT_PARAKEET_VERSION=unified OFFICEKIT_PARAKEET_ALLOW_DOWNLOAD=1 node scripts/run-parakeet-runtime-check.mjs`
and `OFFICEKIT_SPEECH_ALLOW_DOWNLOAD=1 node scripts/run-speech-model-runtime-check.mjs sensevoice|nemotron`.
The sound is synthetic `say` speech: a 2.1 s sentence, the same sentence 16 times
(34.6 s), and one Mandarin sentence. Other agents were building on the same Mac, so
the times are upper bounds. Footprint is `proc_pid_rusage` physical footprint of the
test process; most CoreML and Neural Engine memory is not charged to the process, so
these are floors, not the cost to the Mac.

| | Parakeet Unified | SenseVoice | Nemotron 3.5 |
| --- | ---: | ---: | ---: |
| Download, files | 608.8 MB, 14 | 239.9 MB, 10 | 664.9 MB, 22 |
| Download and verify, s | 76 | 34 | 85 |
| First load on this Mac, s | 8.7 | 184 (193 again after its folder was renamed) | 20.7 |
| Later load, in a new process, s | 30 (Mac busy) | 0.28 | 25.6 |
| First decode of 2.1 s, s | 0.076 | 0.068 to 0.107 | 0.091 |
| Decode of 2.1 s, s | 0.048 | 0.018 to 0.030 | 0.050 |
| Decode of 34.6 s, s | not run | 0.13 to 0.18, in 2 pieces | 1.11 |
| Sentences kept of 16 | not run | 16 | 16 |
| Live: first words at, s of sound | 1.80 | no live session | 2.40 |
| Live: slowest feed, s | 0.022 | no live session | 0.139 |
| Footprint before load, MB | 7.1 | 9.0 | 11.6 |
| Footprint loaded, MB | 38.5 | 24 to 38 | 46.8 |
| Footprint after decoding, MB | 61.0 | 173 to 186 | 86.0 |
| Footprint with a live session, MB | 89.5 | no live session | 88.5 |

- **SenseVoice** takes about three minutes to load the first time: CoreML compiles the
  8-bit encoder for the Neural Engine. A second process then loaded it in 0.28 s. After
  the model folder was renamed the load took 193 s again, so the compiled copy is kept
  by the system for that folder, not by the app, and may be made again after a system
  update.
- **Nemotron 3.5** returned little punctuation on this sound: 4 marks in 16 sentences,
  and none on the single sentence. Live text changed 15 times in 34.6 s, in steps of
  2.24 s of sound. Mandarin was read correctly with `zh-CN`. It took 20 to 26 s to
  load in each of two processes, so the first words after the app starts wait that long.
- **Parakeet v3** was run again from its cached files and passed. **Parakeet v2 and
  Qwen3 were not on this Mac** and were not run; their loaders are covered by the
  missing-folder and argument tests only.
- `npm run measure:speech-memory` still measures Whisper Medium only.

## Other verification

- Pure Rust lifecycle tests exercise unused registration/drop, first resolution,
  reuse, eight simultaneous requests, retained failures and explicit replacement.
- Native registration tests use a sparse cached-file fixture without loading it;
  missing models do not trigger downloads. Installed deferred engines can capture
  immediately; missing/unregistered models and denied microphone access cannot.
- Client tests cover startup, model selection, installed-shortcut restoration and
  Settings/shortcut enable without eager preparation.
- Cached Parakeet/Qwen3 bridge argument, missing-directory and corrupt-vocabulary
  tests pass, including the Swift cached subset with network denied. Successful
  Parakeet/Qwen3 inference is unverified here because those weights are absent.
- Explicit setup shares an existing deferred holder instead of loading a second
  model beside preview/Coach. Cached failures persist until explicit retry.
- Full `npm test` passed: JavaScript 1105 passed / 1 skipped; Python 3606 passed /
  4 skipped (2477 subtests); native macOS hotkey and focus suites passed. The
  separate Rust library suite passed 433 tests with 1 ignored.
- Mutation checks observed failures when installed-model readiness was rejected,
  cache completeness or pinned integrity checks were removed, or first-load
  failure reporting was bypassed. The deferred lifecycle lines have 100% test
  coverage; this is a targeted module measurement, not whole-repository coverage.
- Final PM, QA, UX and correctness delta reviews could not complete because the
  review agents hit their usage limits. The earlier review catches were fixed
  and covered by regressions, but this change has no final reviewer sign-off.

No UI layout, controls or copy changed. Existing recording/processing feedback is
used during the first decode. The model stays resident for subsequent use until
switching models, removal where permitted, or app exit.
