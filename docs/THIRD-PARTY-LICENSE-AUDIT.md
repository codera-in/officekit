# Third-party licence and history audit

**Version:** 1.2.1 · 2026-12-30 (TinyASR) · 2026-12-25 (models) · first written 2026-11-20 · Milestone 6c, groundwork for publishing the source under GPL-3.0-only. Nothing here is pushed or published.

## Verdict

- **Dependencies:** no dependency blocks a GPL-3.0-only release of the app. The only copyleft-style licences are file-level (MPL-2.0) or carry an exception (PyInstaller), and both are compatible with GPLv3.
- **Git history:** no real secret was found. Two things must not reach a public repository as they are: `node_modules/` committed once in the first week, and a test-only private key fixture. Publish from a fresh, squashed history (the plan already says so) rather than pushing this one.

## Dependencies (counted 2026-11-20, from the lockfiles and the build environment)

| Ecosystem | Count | Licences | Needs attention |
|---|---|---|---|
| npm, production tree | 32 | Apache-2.0 (28), MIT (3), 0BSD (1) | None |
| cargo crates, full resolved graph | 863 | MIT, Apache-2.0, `MIT OR Apache-2.0`, Unicode-3.0, BSD, ISC, Zlib | MPL-2.0: `colored`, `cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext`, `selectors`. `r-efi` is `MIT OR Apache-2.0 OR LGPL-2.1-or-later`: use it under MIT. |
| Python distributions in the build environment | 111 | MIT, BSD, Apache-2.0, PSF-2.0 | MPL-2.0: `pikepdf`, `certifi`, `tqdm` (MPL-2.0 AND MIT). `pyinstaller` and `pyinstaller-hooks-contrib` are GPLv2 with the PyInstaller exception, which allows bundled applications under any licence. |

- **MPL-2.0** is file-level copyleft and may be combined with GPLv3. Keep each MPL-covered file's notice and offer its source (the upstream crate or wheel).
- **Not Python dependencies:** PyMuPDF (AGPL) is not used. `pytesseract` is an Apache-2.0 wrapper; the Tesseract binary is the user's system install, not bundled.

## Bundled fonts

Copied from `@fontsource-variable` dev dependencies into `dist-ui/assets/fonts/` by `scripts/build-ui-assets.mjs`, each with its licence text in `dist-ui/assets/licenses/`. The SIL Open Font License 1.1 allows bundling with any software; the fonts may not be sold on their own.

| Font | Package version | Licence | Use |
|---|---|---|---|
| Instrument Sans | 5.3.1 | OFL-1.1 | Interface text (redesign, 2026-12-19) |
| Bricolage Grotesque | 5.3.2 | OFL-1.1 | Display headings (redesign, 2026-12-19) |
| Spline Sans Mono | 5.3.1 | OFL-1.1 | Numbers, keys and code (redesign, 2026-12-19) |
| Plus Jakarta Sans, JetBrains Mono | as locked | OFL-1.1 | Earlier interface fonts, kept until every screen is redesigned |

## Models

| Model | Licence | Note |
|---|---|---|
| Whisper family (whisper.cpp ggml files) | MIT | Downloaded on demand from a pinned Hugging Face commit, size and SHA-256 verified |
| Parakeet TDT v2 and v3, Parakeet CTC 110m (NVIDIA; Core ML files by FluidInference) | CC-BY-4.0 | Needs an attribution line in the app's About screen |
| FluidAudio runtime 0.18.8 (Swift package) and the `fluidaudio-rs` bridge crate | Apache-2.0, MIT | Statically linked. The Qwen3 decoder sources FluidAudio removed in 0.15.3 are kept from 0.14.8 in `src-tauri/vendor/fluidaudio-rs/swift/Qwen3Asr/`, Apache-2.0, each file headed with where it came from and what changed |
| Qwen3-ASR 0.6B (Alibaba Cloud; Core ML files by FluidInference) | Apache-2.0 | Downloaded on demand from a pinned commit, size and SHA-256 verified |
| Parakeet Unified English 0.6b (NVIDIA; Core ML files by FluidInference) | NVIDIA Open Model License | **Owner decision, 2026-12-25: accepted.** See below |
| SenseVoiceSmall (FunAudioLLM / FunASR, Alibaba Group; Core ML files by FluidInference) | FunASR Model Open Source License Agreement v1.1 | **Owner decision, 2026-12-25: accepted.** See below |
| Nemotron 3.5 ASR Streaming 0.6b (NVIDIA; Core ML files by FluidInference) | OpenMDW-1.1 | **Owner decision, 2026-12-25: accepted.** See below |
| TinyASR language packs and library (dkaraush) | Apache-2.0 | Packs downloaded on demand from a pinned GitHub commit, size and SHA-256 verified. The library's source is in `src-tauri/vendor/tinyasr` and is linked into the app. Versions before 2026-12-29 were GPL: never move to an older commit |
| Silero VAD (Silero Team) | MIT | The one model file **inside the app** (`src-tauri/vendor/tinyasr/silero_vad.onnx.gz`, 1.9 MB). Its notice is in `THIRD-PARTY-NOTICES.md`, and its licence and TinyASR's ship in the app (`dist-ui/assets/licenses/`) |

Except Silero VAD, none of the model files is inside the app or its installer. The app downloads a model to the user's Mac, when the user asks for it, straight from Hugging Face or, for TinyASR, from its GitHub repository. So OfficeKit is a user of each model and does not hand out copies of it. The notices below are carried anyway, in `THIRD-PARTY-NOTICES.md` (section "Speech models", written by `scripts/generate-third-party-notices.mjs`), so that a later change to bundling or mirroring starts from a correct record.

### Parakeet Unified English: NVIDIA Open Model License

- **What the cards say.** NVIDIA's card (`nvidia/parakeet-unified-en-0.6b`) declares `nvidia-open-model-license` and says use is governed by the NVIDIA Open Model License Agreement (https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/, last modified 2025-10-24, read 2026-12-25). FluidInference's Core ML card declares CC-BY-4.0 and does not explain the difference. The maker's licence is the one followed.
- **What it allows.** Commercial use, and making and sharing copies and changed versions. NVIDIA claims no ownership of what the model outputs.
- **What it asks.** Its Redistribution clause, word for word: "If you distribute the Model, You must give any other recipients of the Model a copy of this Agreement and include the following attribution notice within a “Notice” text file with such copies: “Licensed by NVIDIA Corporation under the NVIDIA Open Model License”". The rights end for anyone who gets round a guardrail or safety measure in the model without a comparable replacement, or who sues NVIDIA claiming the model infringes.
- **What the app does.** It does not distribute the model, so the clause does not bind today. The notices carry the attribution line and the link to the agreement. **Still to do in the UI:** show the same line and link where the model is offered (see "Still to do").
- **If the model is ever bundled or mirrored:** ship the full agreement text and a `Notice` file with that line beside the model files.

### SenseVoiceSmall: FunASR Model Open Source License Agreement v1.1

- **Source.** The makers' own statement for this model, pinned: https://github.com/QwenAudio/SenseVoice/blob/995f3f014d60436dd3f0272b1cad4daa6a46d35c/MODEL_LICENSE.md (read 2026-12-25). It says commercial use is permitted, including in paid apps and with converted or quantised weights such as Core ML and INT8, and that section 3 ("for reference and learning purposes only") allocates risk and does not restrict commercial use.
- **What it asks (section 2.2).** "you must attribute the source and author information and retain relevant model names". The makers suggest an About or Licences screen and this wording: "SenseVoiceSmall by FunAudioLLM / FunASR, Alibaba Group", with links to the original model and the licence.
- **Two unusual terms the owner accepted.** Section 4.2: a user who engages in "unjustified denigration, malicious smearing, or baseless insults" against the model forfeits the licence. Section 6: the agreement can be revised, and continued use means acceptance. The governing-law clause is an unfilled placeholder ("[Country/Region]").
- **What the app does.** The notices carry the attribution, the model name and the full agreement text. In the app the model is named "SenseVoice"; **still to do in the UI:** the model's row or licence line must say "SenseVoiceSmall by FunAudioLLM / FunASR, Alibaba Group" so the name and the authors are kept where the model is used.

### Nemotron 3.5 ASR Streaming: OpenMDW-1.1

- **What the cards say.** NVIDIA's card (`nvidia/nemotron-3.5-asr-streaming-0.6b`) and FluidInference's Core ML card both declare OpenMDW-1.1 (https://openmdw.ai/license/1-1/, read 2026-12-25).
- **What it allows.** To "deal in the Model Materials without restriction". No restriction on outputs.
- **What it asks.** "If you distribute any portion of the Model Materials, you shall retain in your distribution (1) a copy of this agreement, and (2) all copyright notices and other notices of origin included in the Model Materials that are applicable to your distribution." The rights end for anyone who sues claiming the model infringes a patent or copyright.
- **What the app does.** It does not distribute the model. The notices carry the full agreement text and the attribution to NVIDIA and to FluidInference's conversion.
- **Languages.** Only the 32 locales NVIDIA lists as working out of the box are offered; this is a quality decision, not a licence term.

## Still to do before a public push

1. Add `THIRD-PARTY-NOTICES` generated from the three lists above (names, versions, licence text) to the installer and the repository.
2. Model attribution in the app (UI change, mock first): the CC-BY line for Parakeet; "Licensed by NVIDIA Corporation under the NVIDIA Open Model License" with a link to the agreement for Parakeet Unified; "SenseVoiceSmall by FunAudioLLM / FunASR, Alibaba Group" with its licence link for SenseVoice; "Nemotron 3.5 ASR Streaming by NVIDIA, OpenMDW-1.1" with its link for Nemotron. The notices file has all four; the app does not show them yet.
3. Review `services/licensing/` and `infra/licensing/` ownership: they stay private per the plan, so they are removed from the public tree.
4. Reserve the OfficeKit name and logo (trademark) and add `CONTRIBUTING.md` and `SECURITY.md`.

## Git history scan

Every added line in all 1,396 commits was matched against private-key blocks, AWS access key ids, GitHub, Slack and `sk-` tokens, KMS and AWS ARNs, hard-coded secret assignments and personal email addresses. Every committed path was matched against key, certificate, environment and installer file names.

| Finding | Assessment | Action |
|---|---|---|
| No AWS access keys, GitHub or Slack tokens, `sk-` keys, Apple `.p8` or `.p12` files | Clean | None |
| `src-tauri/tests/fixtures/license-test-private.pem` (RSA private key) | Test fixture paired with `license-test-public.pem`; not a production key (production signing uses KMS) | Keep out of the public history; regenerate fixtures in the test run when the history is squashed |
| ARNs with account `123456789012`, emails `Buyer@Example.com` | AWS and RFC documentation placeholders | None |
| `node_modules/` committed in `77c26bb9` (2026-10-04) and removed in `2b6987b9` | Third-party code and personal emails from package metadata live in history; bloats the repository | Publish from a fresh squashed history |
| A few personal-looking addresses in test strings and one mock | Sample data | Review while squashing |

The scan is a pattern search, not a replacement for a dedicated scanner. Run `gitleaks` over the squashed history once before the public push; it is not installed on this machine.
