# tinyasr, vendored

Source: https://github.com/dkaraush/tinyasr at commit `c2e03f26442ab2e4b9e14c3919a85eede2f86d84`
(2026-12-29), Apache License 2.0 (`LICENSE`). The project publishes no tagged releases, so the
source is kept here. Versions before that day were GPL: do not move to an older commit.

- `src/` and `LICENSE` are exactly the files of that commit. Do not edit them.
- `Cargo.toml` is ours: the same crate without its `staticlib` output and release profile.
- `silero_vad.onnx.gz` is `models/silero_vad.onnx.gz` of the same commit (Silero VAD, MIT License,
  https://github.com/snakers4/silero-vad). The library needs it with every language pack, so it is
  built into the app.
- The language packs are not here. The app downloads the one a user chooses; their addresses,
  sizes and SHA-256 values are in `src-tauri/src/tinyasr_packs.rs`.

To update: copy the files of the new commit, take the pack sizes and hashes at the same commit, and run
`node scripts/run-speech-model-runtime-check.mjs tinyasr`.
