# Approved dictation model catalog and shell contrast

**Version:** 1.1.0 · 2026-12-25
**Date:** 2026-10-13
**Approval:** The user reviewed the model catalog mock with per-model speed and accuracy fields, spoken-language and transcript-output controls, high-contrast banner dismissal and sidebar navigation, and a footer version label, then said **"ok build it"**.

## Approved behavior

- Show Speed and Accuracy beside every model in the expanded speech-model picker.
- **Update 2026-11-19 (owner: use reference scores for now, mock `stt-model-ratings` approved):** show reference Speed and Accuracy scores (0–10, ten dots plus number) for Parakeet v3/v2 (9.9/9.4), Whisper Base (8.5/7.2), Whisper Large v3 (3.0/9.5) and Large v3 Turbo (7.5/9.4). Models without a reference score (Qwen3 ASR, Whisper Small, Medium) show "—". The hint says these are reference scores, not measured on this Mac. Replace with OfficeKit's own measured results when available. **Owner rule (2026-11-19): no third-party product is named anywhere in the open-source frontend, tests or docs.**
- **Tags (2026-11-19, mock `stt-model-tags` approved):** each picker row shows tags instead of a free-text subtitle: language scope (English or Multilingual), download size, and "Translates to English" only on Whisper Medium and Large v3. No "Streaming" tag, because live preview is identical for every shipped model.
- **Two more Whisper models (2026-11-19, milestone 6a):** Whisper Tiny (78 MB, reference 9.5/6.0) and Whisper Large v3 Turbo Quantized (574 MB, reference 7.5/9.4), both multilingual, MIT-licensed whisper.cpp files pinned to the same Hugging Face commit and SHA-256 as the existing Whisper models, neither translating. They reuse the approved row layout, tags and scores exactly (a longer list, no new control, no new button), so no new mock was made; the owner can ask for one. Parakeet Ultra/Unified and Nemotron need a newer FluidAudio and SenseVoice a licence review, so they are not included yet.
- **Update 2026-12-02 (owner approved the list layout in an inspected Superset Browser mock; the mock was then removed):** the speech-model list is an opaque panel, so text behind it does not show through. Each row has the model name with language and size tags on the left, Speed and Accuracy in aligned columns on the right (“—” where no reference score exists), and a download status on the far right: `✓ Ready` for the selected model when installed, `✓ Downloaded` for other installed models, or `Not downloaded`. Status comes from the downloaded-model inventory and shows nothing until that inventory has loaded.
- **Update 2026-12-13 (owner approved the `parakeet-size-text` mock in the Superset Browser: "Approve as shown"; the mock was then removed):** Parakeet's quoted size includes the ~100 MB dictionary model it downloads the first time it loads. The model card says "About 560 MB on disk after setup, including a 100 MB dictionary model" (v2: 540 MB). First-run setup shows "Parakeet v3 · 560 MB". Downloaded models lists "Parakeet dictionary model" after the Parakeet rows, once its download is complete and while a Parakeet model is installed (engineering default during review: a leftover with no Parakeet model is not listed, since its note would be untrue), with its size from disk, the note "Removed with the last Parakeet model" and no Delete action. The total includes its size, but the model count does not count it. Removing the last Parakeet model names it in the dialog: "Remove Parakeet v3 (461 MB) and its dictionary model (100 MB) from this Mac?". No button was added.
- **Three more models, native side only (2026-12-25; the owner accepted each licence the same day, see `docs/THIRD-PARTY-LICENSE-AUDIT.md`).** The Settings and first-run rows are a separate step and are not built yet. None is the default. All three need Apple silicon and nothing newer than the app's own macOS floor. Sizes are the pinned downloads, in decimal MB.

  | Id | Name | Languages | Download | Words while speaking | Spoken-language choice |
  |---|---|---|---|---|---|
  | `parakeet_unified_en` | Parakeet Unified · English | English | 608.8 MB, 14 files (about 709 MB with the 100 MB dictionary model, which it shares with Parakeet v2 and v3) | Its own live session: new words about every 1.1 s | None |
  | `sensevoice_small` | SenseVoice · Chinese, Japanese, Korean | Mandarin, Cantonese, English, Japanese, Korean | 239.9 MB, 10 files | As the whole-utterance models: 1.5 s windows | Auto, `zh`, `yue`, `en`, `ja`, `ko` |
  | `nemotron_3_5_asr` | Nemotron 3.5 · Multilingual | 28 languages (32 locales) | 664.9 MB, 22 files | Its own live session: new words every 2.24 s of sound | Auto, or one of its 28 languages |

  - **Parakeet Unified** takes dictionary words like the other Parakeet models. Its files are the 8-bit streaming encoder, decoder and joint from `FluidInference/parakeet-unified-en-0.6b-coreml`.
  - **SenseVoice** reads one utterance at a time: sound longer than 30 s is cut into 25 s pieces, with no overlap, and the texts are joined (no space where Chinese or Japanese meets itself). It returns punctuation and capitals. The first load on a Mac compiles the model for the Neural Engine and took about three minutes on an M4; later loads take under a second. The makers' name, "SenseVoiceSmall", must stay visible where the model is used.
  - **Nemotron 3.5** languages, as NVIDIA lists them: English, Spanish, French, Italian, Portuguese, Dutch, German, Turkish, Russian, Arabic, Hindi, Japanese, Korean, Vietnamese, Ukrainian (transcription-ready), and Polish, Swedish, Czech, Norwegian Bokmål, Danish, Bulgarian, Finnish, Croatian, Slovak, Mandarin, Hungarian, Romanian, Estonian (broad coverage). The eight locales NVIDIA marks as needing fine-tuning are not offered. The install is the `multilingual/2240ms` tier with the second encoder build (`encoder_v2`), which is the one M2 and M3 Neural Engines accept.
  - **The "No Streaming tag" rule above no longer holds for every model:** Parakeet Unified and Nemotron keep a live session, the rest decode windows. Whether to show that is a UI decision still to be made.
- Original rule (superseded above for the five scored models): keep benchmark values empty until OfficeKit has comparable results for the selected language and device. Do not copy unverified model scores from unrelated sources.
- Expose both the spoken language and transcript output language. Current native translation support remains limited to Whisper-to-English on Whisper Medium and Large v3; unsupported target languages must not be presented as available translations.
- Make the notice dismiss control and collapsed-sidebar icons easy to see and focus.
- Show the application version in the compact footer.

## Benchmark basis

models.dev includes a general benchmark metadata field but documents its currently supported catalog type as `decision`; it does not provide comparable local ASR speed and accuracy results for OfficeKit's speech models. OfficeKit's accuracy values require reviewed reference transcripts. Speed requires measured inference on the current device and audio sample. Until then the picker displays an unavailable marker.

## Mock

`design/mocks/notice-and-rail-contrast.html` is the inspected Superset Browser mock. It was updated after review to put per-model Speed and Accuracy directly in the model picker rows.
