# Intel Mac support — high-level design

**Version:** 1.0.4 · FluidAudio is not built for Intel (stubbed), 2026-12-09. Earlier: 1.0.3 · Spike result recorded, 2026-12-09. Earlier: 1.0.2 · Updater rule as built: refuse a link naming the Apple Silicon installer, 2026-12-09. Earlier: 1.0.1 · Owner chose Intel minimum macOS 15 ("A"), 2026-12-09. Earlier: 1.0.0 · First design: separate x86_64 installer, speech left out, one masked-feature table.

Status: agreed by the owner, 2026-12-09 ("A"). File map: `docs/lld/intel-mac-support.md`. Requirements: `review/intel-mac-support/requirements.md` (IM-1 … IM-13).

## Problem and scope

OfficeKit ships for Apple Silicon only. Add `OfficeKit_<version>_x64.dmg`, built on the Apple Silicon release Mac.
Speech (dictation, Meeting Notes, Speech Coach) is left out on Intel for now (owner, 2026-12-09). The Apple
Silicon build does not change.

## Decided: the Intel minimum macOS is 15

`pikepdf`, which most PDF tools need, has no Intel build at the pinned 10.18.3. The newest Intel build is 10.13.0
and needs **macOS 15**.

- **A (recommended): Intel needs macOS 15 or later**, with `pikepdf` 10.13.0 on Intel only. No advisories are
  listed for 10.13.0.
- **B: Intel supports macOS 14**, with qpdf and `pikepdf` 10.18.3 built from source for Intel. More build work and
  a second native library to maintain.

Owner chose A on 2026-12-09.

Found while checking, not part of this feature: the `pikepdf` libraries in the current build environment require
macOS 15, while the app declares macOS 14. The Apple Silicon app's PDF tools may fail on macOS 14. Not tested on
a macOS 14 Mac; to be handled separately.

## Masked on Intel

| id | Shown as | Tool ids | How it is masked | Reason |
|---|---|---|---|---|
| `dictation` | Dictation | `voice_transcription` | Hidden; native commands refuse | Left out on Intel for now |
| `meeting_notes` | Meeting Notes | `meeting_notes` | Hidden | Same |
| `speech_coach` | Speech Coach | `speech_coach` | Hidden; menu-bar entry and background worker not started | Same |
| `neural_speech_models` | Parakeet and Qwen3 speech models | none | Covered by hiding speech | Need the Neural Engine |
| `hardware_sensors` | Power and temperature readings | none | Native readers return "no value" | Apple Silicon sensors |
| `rapidocr` | RapidOCR text recognition | none | Not packaged; Apple Vision is used | No Intel `onnxruntime` build |

## Design

### One table (IM-3)

`platform-features.json` at the repository root, next to `release-profile.json`:

```json
{ "x86_64": { "unavailable": [ { "id": "dictation", "label": "Dictation", "tool_ids": ["voice_transcription"] } ] } }
```

- The sidecar loads it once (bundled with `--add-data`), picks the entry for `platform.machine()`, and validates it
  with a Pydantic model. A missing or invalid file stops the start, as an invalid release profile does.
- The shell embeds it with `include_str!` and picks by `cfg!(target_arch)`.
- `arm64` has no entry, so nothing is masked there.
- A Node test checks the table against the tool catalogue and the list in `docs/FEATURE-LIST.md`.

### Masking in the app (IM-4, IM-8, IM-13)

- `GET /api/release` carries the list; the UI's existing `officekitReleaseAllowsTool` and
  `officekitReleaseAllowsTab` refuse masked tool ids and the dictate tab. That one gate already covers the Tools
  page, file intake and direct routes.
- `GET /api/tools/search` still returns masked tools, marked, so search and the launcher show "Needs Apple silicon"
  on a row that opens nothing.
- Native: every dictation and speech-coach command that would capture audio, download or load a model returns the
  fixed refusal. The shortcut is not restored, and the coach menu item and worker thread are not started.
- System overview shows the approved list (`docs/ui-research/2026-12-09-approved-intel-mac-support.md`).

### OCR without RapidOCR (IM-10)

Today only bank-statement parsing falls back to Apple Vision. Two paths would break on Intel:

- Image PII masking calls RapidOCR directly and would report OCR as unavailable.
- PDF editor OCR falls back to Tesseract, which most Macs do not have.

Add one `recognize_observations` function on the Vision side that returns the same pixel boxes as RapidOCR
(Vision's origin is bottom-left, so `y` is flipped). Both callers use RapidOCR when available, else Vision for
English. Masking cannot be undone, so boxes are padded and a test re-reads the masked image and must find none of
the masked values.

### Build and packaging (IM-1)

| Part | Change |
|---|---|
| Command | `npm run build -- --target x86_64-apple-darwin` |
| Python | CPython 3.14 x86_64 in its own environment, run under Rosetta; the build stops if the interpreter and target differ |
| `requirements*.txt` | Architecture markers: no `onnxruntime` or `rawpy` on Intel; `pikepdf==10.13.0` on Intel |
| `cryptography` | Built from source at 50.0.2 with a static x86_64 OpenSSL. 48.0.1 has an Intel build but carries three advisories, so it is rejected |
| `7zz` | Use the package's `mac/x64/7zzc` (a real x86_64 file with the same format list); round-trip tests decide it |
| FluidAudio | Not built for Intel (owner decision 2026-12-09, review round 2): the dependency is Apple silicon only and `fluid_stub.rs` stands in, so the Swift cross-link risk is gone |
| Native bridge, helpers | Already take the target; verified to compile for Intel |
| Minimum macOS | 15.0 in the Intel app's Info.plist, set by a config override; the Swift helpers keep their 14.0 target, which is below it |
| Guard | A script reads every Mach-O file in the app and fails unless it is x86_64 and needs no more than macOS 15.0 |
| Scripts | `build-desktop`, `macos-notarize`, both smoke scripts take the target instead of the host's, and keep release state per architecture |

### Updater (IM-7)

The manifest keeps its top-level `download_url`, `sha256` and `size` for Apple Silicon, so installed apps keep
working. It gains:

```json
{ "installers": { "x86_64": { "download_url": "…_x64.dmg", "sha256": "…", "size": 0 } } }
```

An Intel sidecar reads only `installers.x86_64`. If it is missing or invalid, the check reports "unavailable"; it
never falls back to the top-level link. The shell saves the file as `…_x64.dmg` and refuses an Intel download whose
link names the Apple Silicon installer (`aarch64` or `arm64`). Links may be redirect-style, so the link's own file
name is not required to end `_x64.dmg`.

### Contract and data

Contract: `API-CONTRACT.md`, "Intel Mac support (planned)". No new route, no database or stored-data change, no
tenancy boundary (one local user).

## Pitfalls check

`docs/PITFALLS.md` does not exist yet, so there is no recorded pitfall to avoid.

## Not yet verified

- Spike result (2026-12-09): `cargo check --target x86_64-apple-darwin` passes for the whole crate, including
  `whisper-rs`. `fluidaudio-rs` is not built for Intel (stubbed), which removes the Swift cross-link risk. The final
  link is unverified until `npm run build:x64` runs on a Mac with an x86_64 Python.
- Nothing has run on Intel hardware. Rosetta covers packaging and the sidecar, not GPU, sensors, Vision accuracy
  or Remove Background. `docs/TESTING.md` gets an installed-Intel-Mac checklist (IM-12).
- `pikepdf` 10.13.0 against the current test suite.

## Outside this repository

The private release repository builds and notarizes the second installer, the manifest gains the `installers`
entry, and the website offers the Intel download.
