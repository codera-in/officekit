# Intel Mac support — low-level design

**Version:** 1.0.2 · FluidAudio stub on Intel instead of a cross-built Swift package, 2026-12-09. Earlier: 1.0.1 · Updater rule as built, 2026-12-09. Earlier: 1.0.0 · File map and build order for `docs/hld/intel-mac-support.md`, 2026-12-09.

Decided: Intel needs macOS 15 or later, with `pikepdf` 10.13.0 on Intel (owner, "A", 2026-12-09). Speech is left out.
Contract: `API-CONTRACT.md`, "Intel Mac support (planned)". Criteria: `docs/PRD.md` IM-1 … IM-13.

## Build order (each step ends green, then a local checkpoint commit; nothing is pushed)

| # | Step | Ends when |
|---|---|---|
| 1 | Spike: `rustup target add x86_64-apple-darwin`, `cargo check --target x86_64-apple-darwin` | Crate (including `whisper-rs`, FluidAudio) compiles for Intel, or `whisper-rs` is cfg-gated off on `x86_64` and the result is recorded in the HLD |
| 2 | Masked-feature table and sidecar loader | IM-3 |
| 3 | Release, search and update API changes | IM-7 (sidecar half), IM-8 (data) |
| 4 | Shell: speech guard, sensors, updater file name | IM-4, IM-5, IM-7 (shell half) |
| 5 | UI gate, search rows, System overview | IM-8, IM-13 |
| 6 | OCR through Apple Vision | IM-10 |
| 7 | Dependencies and sidecar build for Intel | IM-1, IM-9 |
| 8 | Intel DMG build, check script, smoke under Rosetta | IM-1, IM-12 |
| 9 | Docs and the published list | IM-11 |

## File map

### Table and sidecar (steps 2–3)

| Path | Change | Ref |
|---|---|---|
| `platform-features.json` (new) | The table: `{"x86_64": {"unavailable": [{id, label, tool_ids}]}}`; six rows from the HLD; `arm64` absent | IM-3 |
| `officekit/engines/engine_platform_features.py` (new) | Pydantic `UnavailableFeature` and `PlatformFeatures`; `load_platform_features(machine=platform.machine, path=…)` returns the list for the machine; invalid or missing file raises at start; `is_intel()` helper | IM-3 |
| `officekit/engines/engine_license_gate.py` | `ReleaseResponse` gains `unavailable_features: list[UnavailableFeature]` (max 20) | contract |
| `app.py` | Load once beside `RELEASE_PROFILE`; return in `/api/release`; `/api/tools/search` keeps masked tools and sets `unavailable` | contract |
| `officekit/engines/engine_comms.py` | `_tool_search_record` takes the masked tool ids and adds `unavailable`; `check_for_updates` reads `installers.x86_64` on Intel and returns the unavailable status when it is missing or invalid; same size, checksum and URL checks as today | IM-7 |

### Shell (step 4)

| Path | Change | Ref |
|---|---|---|
| `src-tauri/src/platform_features.rs` (new) | `include_str!("../../platform-features.json")`; `speech_available()` is `cfg!(target_arch = "aarch64")`; `SPEECH_REFUSAL = "Speech features need Apple silicon."` | IM-5 |
| `src-tauri/src/lib.rs` | Refuse with `SPEECH_REFUSAL` at the top of the commands that capture, transcribe, record, download or load a model: `dictation_capture_start`, `dictation_transcribe_audio_file`, `dictation_meeting_record_start`, `dictation_hotkey_enable`, `dictation_model_select`, the model download and speech-coach commands; do not start the `officekit-speech-coach-asr` thread (≈6543), restore the shortcut, or add the coach menu item on Intel; keep the existing `Unsupported` model state | IM-4, IM-5 |
| `src-tauri/src/system_sensors.rs` | `system_sensor_metrics` returns no readings on non-`aarch64` | table row `hardware_sensors` |
| `src-tauri/src/update_download.rs` | `installer_file_name` returns `_x64.dmg` on `x86_64`; the download refuses a URL that names the Apple Silicon installer (`aarch64`/`arm64`); tests for both architectures | IM-7 |
| `src-tauri/Cargo.toml`, `src-tauri/src/fluid_stub.rs` | `fluidaudio-rs` is an Apple silicon only dependency; on Intel a stub with the same calls (all refusing) takes its place, so nothing Swift is cross-built | IM-1, IM-4 |
| `src-tauri/tauri.x64.conf.json` (new) | Override: `bundle.macOS.minimumSystemVersion` is `15.0`; the Intel build passes `--config` with it | IM-1 |

### UI (step 5)

| Path | Change | Ref |
|---|---|---|
| `index.html` | `officekitSetReleaseProfile` keeps `unavailable_features`; `officekitReleaseAllowsTool` refuses masked tool ids and `officekitReleaseAllowsTab` the dictate tab; Tools page and file intake drop masked tools; search and launcher rows for `unavailable` tools show "Needs Apple silicon" and open nothing | IM-4, IM-13 |
| `src-tauri/src/global_clipboard.rs` | Launcher search rows carry `unavailable` and do nothing when chosen | IM-13 |
| `assets/officekit-system-overview.js` | Intel on a supported macOS gets the approved cards from `unavailable_features`; "below requirements" stays for macOS under 15 on Intel and under 14 on Apple Silicon | IM-8 |

### OCR (step 6)

| Path | Change | Ref |
|---|---|---|
| `officekit/engines/engine_macos_ocr.py` | `recognize_observations(image, timeout)` returns `{text, x, y, width, height}` in pixels (`y` flipped from Vision's bottom-left origin, one box per word) | IM-10 |
| `officekit/engines/engine_pii_redaction.py` | `_run_ocr` uses RapidOCR when available, else Vision; boxes padded by a named constant | IM-10 |
| `officekit/engines/engine_pdf_editor.py` | `_default_recognizer`: RapidOCR, else Vision for English, else Tesseract as today | IM-10 |
| `officekit/engines/engine_parser.py` | No change (already falls back to Vision); a test pins that | IM-10 |

### Dependencies and build (steps 7–8)

| Path | Change | Ref |
|---|---|---|
| `requirements.txt` | `onnxruntime==1.25.1; sys_platform != "darwin" or platform_machine != "x86_64"`; `pikepdf==10.13.0; sys_platform == "darwin" and platform_machine == "x86_64"` and the existing pin for everything else | IM-9 |
| `requirements-build.txt` | `rawpy==0.27.1` not on Intel macOS | IM-1 |
| `scripts/build-backend-sidecar.mjs` | Add `platform-features.json` as data; skip the RapidOCR collection on Intel; use `mac/x64/7zzc` as `7zz` on Intel; stop if the Python architecture and the target triple differ; build `cryptography` with `OPENSSL_STATIC=1` and `OPENSSL_DIR` for Intel (variable documented in `BUILDING.md`); clear the output folder before each build so two architectures never mix | IM-1, IM-9 |
| `scripts/build-desktop.mjs` | Accept `--target`; read bundles from `target/<triple>/release` | IM-1 |
| `scripts/macos-notarize.mjs` | `dmgFileName` and state folder take the target architecture, not `os.arch()` | IM-1 |
| `scripts/smoke-macos-dmg.mjs` | Pick the DMG by target | IM-12 |
| `scripts/check-app-arch.mjs` (new) | Reads every Mach-O file in an app or sidecar folder; fails unless each is the target architecture and needs no more than the stated minimum macOS | IM-1 |
| `package.json` | `build:x64` runs the Intel build; `check:app-arch` | IM-1 |
| `THIRD-PARTY-NOTICES.md`, `docs/THIRD-PARTY-LICENSE-AUDIT.md` | Regenerate; record the Intel-only `pikepdf` pin | IM-9 |

### Docs (step 9)

`BUILDING.md` (Intel build, Rosetta, x86_64 Python, OpenSSL), `README.md` and `docs/FEATURE-LIST.md` (support line and
masked list), `docs/TESTING.md` (Rosetta run and the installed-Intel-Mac checklist), `docs/TOOL-GUIDE.md` (platform
note), `docs/MACOS-SIGNING.md` (second installer), `docs/hld/intel-mac-support.md` (spike result), each with its
version bump and `docs/VERSION-HISTORY.md` row.

## Tests (written first, each red before its code)

| Test | Covers |
|---|---|
| `tests/test_platform_features_unittest.py` | Loader: Intel list, `arm64` empty, invalid and missing file, bounds, duplicate ids, unknown tool ids against the catalogue |
| `tests/test_release_profile_unittest.py` | `/api/release` carries the list on Intel and an empty list on arm64 |
| `tests/test_tool_search_unittest.py` | Masked tools stay in results with `unavailable`; none are marked on arm64 |
| `tests/test_support_and_comms.py` | Intel reads only `installers.x86_64`; missing, malformed and oversized entries give the unavailable status; arm64 unchanged |
| `tests/test_macos_ocr_observations_unittest.py` (new) | Pixel boxes from fake Vision output, flipped `y`, bounds, padding |
| `tests/test_pii_redaction_*` (existing) and a new Vision case | Masked output re-read by OCR contains none of the masked values |
| `src-tauri/src/platform_features.rs`, `update_download.rs`, `system_sensors.rs` tests | Guard refusal, file name per architecture, sensors empty on Intel |
| `tests/sidecar-build.test.mjs` | Intel plan: 7zzc, no RapidOCR, data file, arch mismatch error, clean output |
| `tests/check-app-arch.test.mjs` (new) | Passes an x86_64 file, fails an arm64 file and a too-new minimum |
| `tests/macos-notarize.test.mjs`, `tests/macos-dmg-fallback.test.mjs` | Target-based names |
| `tests/system-overview-ui.test.mjs` | Intel cards, count and list from the data |
| `tests/platform-features-docs.test.mjs` (new) | Table, `FEATURE-LIST.md` and README list agree |
| `ui-tests/intel-masked.spec.mjs` (new, CI only) | Tools page hides masked tools; search rows disabled; at most 3 buttons; phone and desktop |

## Error handling

A masked native command returns `SPEECH_REFUSAL` and starts nothing. A missing or invalid table stops the sidecar at
start with a named error, like an invalid release profile. A bad Intel manifest entry means "no update for this Mac".
Vision failing leaves the existing OCR errors.

## Verification

Focused tests per step, then `npm test`, `cargo test` for the host, then `npm run build:x64`, `check:app-arch`, and
the DMG and sidecar smoke tests under Rosetta. Playwright runs in CI only (no local WebKit). Installed-Intel-Mac
acceptance is a checklist for a person with that hardware.
