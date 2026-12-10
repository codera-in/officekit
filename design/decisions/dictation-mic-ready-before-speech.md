# Dictation: microphone confirmed before speech

**Status:** Approved by the product owner on 2026-12-10 ("Approve (Recommended)", on the
before/after overlay mock). The overlay states and the warm period were revised the same day
(see *Mic-ready cue* and *Warm microphone* below).

Holding the dictation key (or starting quick dictation from the menu bar) shows a small warming
pill with **Getting mic ready…**. It grows into the full overlay with **Listening — speak now** as
soon as the microphone delivers real sound (any non-zero sample). That way people don't start
talking before the microphone is on.

If no real sound arrives within 3 seconds (`MIC_START_TIMEOUT`) and the key is still held,
the capture is abandoned and the overlay says so right away:

- no buffers at all: `No sound from “<input>” · check System Settings › Sound › Input`
- only exact-zero samples (muted or dead input): `Only silence from “<input>” · check System Settings › Sound › Input`

Releasing the key afterwards does nothing. The attempt is filed in the history as a
capture error. Nothing new is added to the overlay: no buttons and no layout changes
(button count: 1, the existing cancel).

Timing: held key, checked at 3 s (12 ms hotkey loop); menu-bar quick dictation, checked by its
preview thread, between 3.0 and 3.2 s. Meeting recordings never use this overlay state.

## Mic-ready cue

**Status:** Owner decision 2026-12-10 on `design/mocks/dictation-mic-ready-cue.html`: "Approve as
shown"; ready sound "Off by default". Requirement: `review/dictation-mic-ready-cue/requirements.md`;
acceptance MR-1 … MR-7 in `docs/PRD.md`.

> When the shortcut is pressed, maybe produce a beep when it is ready to talk. That could be a
> configurable option. Otherwise, the transcript box can slowly pop up when the mic is ready, so the
> user can understand it is warmed up, it's getting ready.

- **Warming:** at key-down the overlay is a small, dim pill (220 × 40 pt, 82% opaque, fading in from
  92% size) with a pulsing amber dot, **Getting mic ready…** and a thin shimmer. It has no buttons.
  With Speech Coach on, the full HUD stays, as before.
- **Ready:** on the first real sound (the P-001 evidence, unchanged), the pill grows into the full
  360 × 116 panel with a 0.18 s spring, a green dot and **Listening — speak now**. The existing live
  level meter row is the level display; no new meter was added. A preview transcript or a failure
  shown first always wins.
- **Warm press:** a key press while the microphone is kept warm (it already delivered sound and is
  still running with an input) opens straight in the ready state.
- **Ready sound** (Settings › Dictation, off by default): a short, quiet macOS "Tink" at 30% volume
  the moment the ready state shows, including a warm press. Audio in the 120 ms after the tick
  (`dictationReadyTickGuardSeconds`) is ignored for heard-sound and silence decisions, so the tick
  alone never counts as speech. The samples themselves are kept.

## Warm microphone

**Status:** Owner decision 2026-12-10 ("Keep the mic warm", then "u can ship it in the same pr"),
revised the same day: "Don't hold the mic for 30 seconds, maybe five seconds is sufficient, or like
two seconds … or stop it immediately after it is done", then "keep it configurable. 2 seconds by
default".

After a dictation that heard real sound, the microphone stays open for the time chosen in
Settings › Dictation › **Keep mic ready**: Close at once, 1, 2 (default), 5 or 30 seconds
(`dictationWarmMicrophoneChoices`; native command `dictation_set_mic_ready`). Close at once never
keeps it open. A press within that time opens ready at once and the first words are caught. While
warm, nothing is recorded or kept: the audio tap drops every buffer that has no owner, drives no
level meter and counts as no voice activity. The macOS microphone indicator stays on for the hold.
A Bluetooth headset stays in its headset (call) profile for the same time, so its playback quality
is lower until the microphone closes. The period is wall-clock time, so sleep does not stretch it.
A warm engine that stopped (device change, sleep) is closed on the next key press, which then
starts cold. Changing Keep mic ready while the microphone is warm applies at once: Close at once
releases it, another value restarts the hold from now.

The microphone is closed at once, never kept warm, after a meeting recording, after a silent or
dead input (including the 3 s abandon), after a failed capture, when dictation is turned off,
and when a meeting starts. Listen In (Speech Coach) can take over a warm microphone and closes
it when it ends. The first key press after the warm period still starts the microphone from
cold, with the warming pill above.

Code: `mic_start_failure` and `validate_keep_mic_ready_seconds` in `src-tauri/src/dictation.rs`;
`abandon_silent_capture`, `end_capture_if_microphone_silent` and `dictation_set_mic_ready` in
`src-tauri/src/lib.rs`; `dictationFirstSignal`, `dictationKeepsMicrophoneWarm`,
`dictationReadyTickGuardActive`, `OfficeKitDictationOverlay.listening` / `applyStage` and
`officekit_dictation_discard_silent_capture` in `src-tauri/macos-dictation.swift`.
