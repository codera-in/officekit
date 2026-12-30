# tinyasr, vendored

Source: https://github.com/dkaraush/tinyasr at commit `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`
(2026-12-29), Apache License 2.0 (`LICENSE`). The project publishes no tagged releases, so the
source is kept here. Versions before that day were GPL: do not move to an older commit.

- `src/` and `LICENSE` are exactly the files of that commit. Do not edit them:
  `tests/tinyasr-vendor.test.mjs` compares them with the git ids below.
- `Cargo.toml` is ours: the same crate without its `staticlib` output and release profile.
- `silero_vad.onnx.gz` is `models/silero_vad.onnx.gz` of the same commit (Silero VAD, MIT License,
  https://github.com/snakers4/silero-vad). The library needs it with every language pack, so it is
  built into the app. `SILERO-VAD-LICENSE` is its licence.
- The language packs are not here. The app downloads the one a user chooses; their addresses,
  sizes and SHA-256 values are in `src-tauri/src/tinyasr_packs.rs`.

| Path | Git id at that commit |
|---|---|
| `src` | `f596a55ada330c910aa9c13bd56b6475279cfb08` |
| `LICENSE` | `d645695673349e3947e8e5ae42332d0ac3164cd7` |

To update:

1. Copy the files of the new commit, and take its git ids from
   `gh api repos/dkaraush/tinyasr/git/trees/<commit>`.
2. Take the pack sizes and hashes at the same commit.
3. Run `node scripts/run-speech-model-runtime-check.mjs tinyasr` (real speech in three languages).
4. Put every pack in one folder and run `OFFICEKIT_TINYASR_PACKS=<folder> node
   scripts/run-speech-model-runtime-check.mjs tinyasr-packs`: each pack must know its languages.
