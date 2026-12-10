# Dictation: microphone confirmed before speech

**Status:** Approved by the product owner on 2026-12-10 (before/after overlay mock).

Holding the dictation key (or starting quick dictation from the menu bar) shows the
overlay with **Starting microphone…**. It changes to **Listening…** only once the
microphone delivers real sound (a non-zero sample). That way people don't start talking
before the microphone is on, so the first words are no longer lost.

If no real sound arrives within 3 seconds (`MIC_START_TIMEOUT`) and the key is still held,
the capture is abandoned and the overlay says so right away:

- no buffers at all: `No sound from “<input>” · check System Settings › Sound › Input`
- only exact-zero samples (muted or dead input): `Only silence from “<input>” · check System Settings › Sound › Input`

Releasing the key afterwards does nothing. The attempt is filed in the history as a
capture error. Nothing new is added to the overlay: no buttons and no layout changes
(button count: 1, the existing cancel).

Code: `mic_start_verdict` in `src-tauri/src/dictation.rs`, `check_microphone_start` in
`src-tauri/src/lib.rs`, `dictationCaptureSignalCode` and `OfficeKitDictationOverlay.listening`
in `src-tauri/macos-dictation.swift`.
