# Dictation: microphone confirmed before speech

**Status:** Approved by the product owner on 2026-12-10 ("Approve (Recommended)", on the
before/after overlay mock).

Holding the dictation key (or starting quick dictation from the menu bar) shows the
overlay with **Starting microphone…**. It changes to **Listening…** as soon as the
microphone delivers real sound (any non-zero sample). That way people don't start talking
before the microphone is on.

If no real sound arrives within 3 seconds (`MIC_START_TIMEOUT`) and the key is still held,
the capture is abandoned and the overlay says so right away:

- no buffers at all: `No sound from “<input>” · check System Settings › Sound › Input`
- only exact-zero samples (muted or dead input): `Only silence from “<input>” · check System Settings › Sound › Input`

Releasing the key afterwards does nothing. The attempt is filed in the history as a
capture error. Nothing new is added to the overlay: no buttons and no layout changes
(button count: 1, the existing cancel).

Timing: held key, checked at 3 s (12 ms hotkey loop); menu-bar quick dictation, checked by its
preview thread, between 3.0 and 3.2 s. Meeting recordings never use this overlay state.

## Warm microphone

**Status:** Owner decision 2026-12-10 ("Keep the mic warm", then "u can ship it in the same pr").

After a dictation that heard real sound, the microphone stays open for 30 seconds
(`dictationWarmMicrophoneSeconds`), so the next key press shows **Listening…** at once and
the first words are caught. While warm, nothing is recorded or kept: the audio tap drops every
buffer that has no owner, drives no level meter and counts as no voice activity. The macOS
microphone indicator stays on for those 30 seconds. A Bluetooth headset stays in its
headset (call) profile for the same 30 seconds, so its playback quality is lower until the
microphone closes. The period is wall-clock time, so sleep does not stretch it. A warm engine that
stopped (device change, sleep) is closed on the next key press, which then starts cold.

The microphone is closed at once, never kept warm, after a meeting recording, after a silent or
dead input (including the 3 s abandon), after a failed capture, when dictation is turned off,
and when a meeting starts. Listen In (Speech Coach) can take over a warm microphone and closes
it when it ends. The first key press after the warm period still starts the microphone from
cold, with the **Starting microphone…** cue above.

Code: `mic_start_failure` in `src-tauri/src/dictation.rs`; `abandon_silent_capture` and
`end_capture_if_microphone_silent` in `src-tauri/src/lib.rs`; `dictationFirstSignal`,
`OfficeKitDictationOverlay.listening` and `officekit_dictation_discard_silent_capture` in
`src-tauri/macos-dictation.swift`.
