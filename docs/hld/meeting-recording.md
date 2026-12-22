# Meeting recording — high-level design

**Version:** 1.0.1 · `can_retry`, 2026-12-22. Earlier: 1.0.0 · Recording that survives a crash and says when a side goes silent, 2026-12-22.

## Problem and scope

A meeting cannot be recorded twice. Before this, the audio lived only in memory until it was transcribed, transcription ran on the recording thread, a source that stopped was never mentioned, and recordings started from a reminder, Quick Controls or the launcher had only the microphone.

Owner decisions, 2026-12-22: reliability first, then who said what and better notes, all on this Mac with no cloud model. The mock `meeting-recording-upgrade` was approved ("approved"), including its line "Audio is kept only while a meeting records and is deleted once its transcript is saved."

In scope here: the recorder behind Meeting Notes and Voice Transcription. Later changes build on the two separate channels: "You" and "Others" in the transcript, a card when a call ends, own notes and an on-device summary.

## Flow

1. **Capture** (`macos-dictation.swift`, `macos-meeting-aligner.swift`). The microphone and this Mac's audio stay two channels, lined up by arrival within 0.25 s; a side without a partner is recorded beside silence. The Mac does not idle-sleep and the app does not nap while a meeting records.
2. **Recorder thread** (`meeting_recorder.rs`). Every 200 ms it takes the captured audio, writes it to the temporary folder and hands ten-second chunks to the transcriber. It does nothing slow, so recording never waits for transcription.
3. **Transcriber thread.** Reads each chunk back from the folder, transcribes the two sides mixed, and saves the text beside the audio. A failed chunk is tried once more after Stop.
4. **Stop.** The remaining audio is taken while no other recording can start. When the last words are transcribed, the page gets the whole transcript in order, saves it to History and only then asks for the folder to be deleted. The next recording waits until this is done.
5. **After an interruption** (crash, quit, model failure, History that cannot be written). The folder stays. The Record tab offers "Make the notes", which transcribes only what is missing, and "Delete".

## Temporary folder

`<app data>/meeting-recovery/<uuid>/`, folder 0700, files 0600:

| File | Content |
| --- | --- |
| `meta.json` | Start time, tool (meeting or voice), number of channels |
| `audio.pcm` | 16 kHz, 16-bit, interleaved; about 230 MB an hour for a call, half for the microphone alone |
| `transcript.jsonl` | One line for each transcribed stretch: start, length, text, translation |

- Deleted as soon as the transcript is in History, or nothing was said. An unfinished one is deleted after seven days, checked at start and every hour.
- Below 512 MB free the copy stops, the page says so, and the recording goes on from memory.
- Never uploaded, never logged. Only ids this app makes (UUIDs) reach the file system.

## Sources that go silent

Both sources deliver buffers several times a second, silence included (measured for ScreenCaptureKit on macOS 27: longest gap 0.35 s). Five seconds without one is therefore a fault, not a quiet room. The recorder restarts the source up to three times (at once, then after 4 and 10 seconds) while the page names the silent side and what still records. "Try again" restarts it on request. When the person stopped the sharing themselves from the menu bar, it is never restarted for them.

## Contract surface

No API route and no stored entity: Tauri commands and events only.

| Command | Result |
| --- | --- |
| `dictation_meeting_record_start {source, owner}` | Refused while the last recording is still being transcribed |
| `dictation_meeting_restart_source {source}` | `microphone` or `system` |
| `dictation_meeting_interrupted` | `[{id, startedAt, seconds, owner}]`, newest first; empty while recording |
| `dictation_meeting_finish_interrupted {id}` | The same payload as `dictation-meeting-stopped` |
| `dictation_meeting_delete_recording {id}` | Refused for the recording in progress |

| Event | Payload |
| --- | --- |
| `dictation-meeting-progress` | Duration, a level and state (`off`, `ok`, `missing`) for each side, `recoverable` |
| `dictation-meeting-chunk` | Live words of one chunk |
| `dictation-meeting-stopped` | Duration, whole transcript and translation, `recording_id`, `failed_seconds`, `can_retry` (some of those seconds have saved audio), owner. After a model failure only the duration: the page then keeps the live words and the folder stays |

Agents: excluded, as the recorder already was (it captures the user's private speech). No route was added.

## History

Dictations and recordings share 25 places, a limit older builds enforce when reading. A dictation now makes room by replacing the oldest dictation while more than ten remain, so a day of dictating cannot push out a meeting.

## Not covered

- Audio is lost for up to 200 ms when the app is killed, and up to about five seconds when the Mac loses power.
- The two sides are lined up by arrival, not by a shared clock.
