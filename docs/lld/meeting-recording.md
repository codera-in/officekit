# Meeting recording — low-level design

**Version:** 1.2.2 · Note on test files of the 1.0.190 window named here, 2026-12-25. Earlier: 1.2.1 · Order of own notes, History and release, 2026-12-22. Earlier: 1.2.0 · Own notes and the on-device summary, 2026-12-22. Earlier: 1.1.1 · Speech found once, call end reset; 1.1.0 · Turns, timed lines and call end, 2026-12-22. Earlier: 1.0.1 · Folder deletion, polling, restart and length rules; 1.0.0 · File map for recovery and source health, 2026-12-22. Design: [HLD](../hld/meeting-recording.md).

Test files (2026-12-25): tests named here that are no longer in the tree were the 1.0.190 window's. They were migrated to the redesigned window and deleted; `docs/parity/test-migration/README.md` lists each one with the test files that hold its cases now.

| File | Responsibility |
| --- | --- |
| `src-tauri/macos-meeting-aligner.swift` | `MeetingAudioAligner`: two sources to two equally long channels |
| `src-tauri/macos-dictation.swift` | Meeting capture, `drain_meeting`, `meeting_source_age`, `restart_meeting_source`; one bad buffer or a full buffer never ends a meeting |
| `src-tauri/src/meeting_spool.rs` | The temporary folder: write, read, gaps, list, delete, sweep. No Tauri types, so it is tested on real files |
| `src-tauri/src/meeting_recorder.rs` | Recorder and transcriber threads, retries, health, finishing an interrupted recording |
| `src-tauri/src/meeting_turns.rs` | Turns, echo removal and the written lines; pure |
| `src-tauri/src/call_detect.rs` | `CallEnd`: when the call being recorded has ended |
| `src-tauri/src/meeting_result.rs`, `assets/meeting-result.js`, `assets/officekit-meeting-card.js` | The card's `call-ended` step |
| `src-tauri/macos-meeting-notes.swift` | One question to Apple's model, typed answer as JSON |
| `src-tauri/src/meeting_notes.rs` | Parts, checking against the transcript, shortening; pure apart from `ask_model` |
| `officekit/engines/engine_dictate.py` | The notes' Markdown, and Basic notes from timed lines |
| `src-tauri/src/lib.rs` | Commands; the runtime lock covers taking the last audio at Stop |
| `assets/officekit-audio-tools.js` | Levels, warning, interrupted line (`sourceWarning`, `interruptedText` are pure) |
| `index.html` | `finishMeetingRecording` saves the transcript, then releases the folder; history eviction |

## Rules that are easy to break

- The last pass uses only the audio Stop handed over. Draining the capture there could take a dictation that has just started.
- `Busy` is released before `dictation-meeting-stopped` is sent: the page deletes the folder in response, which is refused while the recording counts as active.
- Folders are deleted only inside `with_active`, which holds the lock `set_active` needs, and a folder is made or opened only after `set_active`. So the hourly sweep and Delete can never take a recording that is just starting or being finished.
- Speech is found once, on the whole stretch. A turn goes to `decode_speech`, never through the silence check again: cropped, soft speech looks like steady noise.
- `forget_last_call` runs as a recording starts. The one-second tick alone can miss the gap between two recordings.
- While recording, the capture is read with the runtime locked and only while `meeting_recording` is set. After Stop it may belong to a dictation.
- A restart does not touch a source's age. Only a buffer that arrives ends the warning.
- Once audio can no longer be saved, `extent` in the folder keeps the real length, so a recovery reports the missing part. `can_retry` is false when none of the missing part has saved audio.
- A stretch too short to hold a word (0.3 s) counts as silence. The speech models reject it, and it must not be reported as failed.
- The runtime lock is held only to read settings, never while transcribing, so Stop is immediate.
- `recordingFinished` releases the audio only after it has tied the own-notes draft to the History entry (`history`), which is how `resumeNotes` finds it after a crash. If that cannot be saved, the audio goes with the saved notes instead. Until then the draft is found by `recording`, the id in `dictation-meeting-progress`, never by time.

- The line label `[11:42] Others: ` is read in three places: `meeting_turns.rs` writes it, `officekit-meeting-card.js` (`LINE_LABEL`) and `engine_dictate.py` (`TRANSCRIPT_LINE_PATTERN`) read it. Change them together.

## Tests

| Suite | Covers |
| --- | --- |
| `meeting_spool::tests` | Audio readable without a clean close, torn transcript line, gaps, ids, sweep, permissions, full disk |
| `meeting_recorder::tests` | Stop during a pass, retry order, failures counted, model failure, restart schedule, one recording at a time |
| `meeting_turns::tests`, `call_detect::tests` | Turns, pauses, echo in spaced and unspaced scripts, line breaks; call end, return, blips |
| `tests/meeting-result-card.test.mjs`, `tests/test_module2_dictate.py` | The question card; notes from timed lines |
| `meeting_notes::tests` | Times and speakers from the transcript, invented items, parts, failures, a newer request; one live test run by hand |
| `scripts/run-macos-dictation-hotkey-tests.mjs` | Channels, late source, limit, damaged buffer, source age |
| `tests/audio-tools.test.mjs` | Warning and interrupted copy, history eviction |
| `ui-tests/audio-tools.spec.mjs` | Levels, Try again, delete only after saving, finish and delete an interrupted meeting, button counts |

Needs a real Mac and a real call: both sides audible, the echo without headphones, the card when the call ends, unplugging a headset mid-call, stopping the sharing from the menu bar, and force-quitting during a meeting.
