# Meeting recording — high-level design

**Version:** 1.2.1 · Own notes tied to their recording and History entry; echo wording, 2026-12-22. Earlier: 1.2.0 · Own notes and the on-device summary, 2026-12-22. Earlier: 1.1.1 · Echo keeps replies; 1.1.0 · Who said what, and asking when a call ends, 2026-12-22. Earlier: 1.0.1 · `can_retry`; 1.0.0 · Recording that survives a crash and says when a side goes silent, 2026-12-22.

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

## Who said what

The microphone is "You" and this Mac's audio is "Others". No voice is recognised, compared or stored, and several people on the other side are not told apart.

1. Each ten-second chunk is cut into turns: a side's speech is one turn across pauses, unless the pause is longer than 0.7 s and the other side speaks in it. At most two turns a side, because each costs a pass of the speech model.
2. Each turn is transcribed from its own side only.
3. **Echo.** Without headphones the microphone also hears the speakers. Words of a "You" turn that repeat four or more words in a row from an overlapping "Others" turn are dropped. What the person said themselves in that turn stays. A shorter turn is dropped only when all of it repeats what the other side said at that moment.
4. Turns are written as `[11:42] Others: …`. A new line starts at a sentence end after 30 seconds, at the latest after a minute.

The Basic notes read these lines: an action item keeps who and when, a decision keeps when. Times and names are not counted as words.

Alternative considered: a speaker-separation model. It would tell several people apart, but needs another download and more work on every Mac, and names would still have to be typed. The two channels already answer the question people ask most.

## Own notes and the summary

- **Your notes** are typed beside the live transcript. Each recording has its own draft in this window's storage, saved on every change with the recording's id, so a crash does not lose it and "Make the notes" finds it again. Once the transcript is in History the draft is tied to that entry: if OfficeKit closes before the notes are saved, opening the entry makes them. The draft is removed when the notes that hold it are saved, or after seven days.
- **Summary.** `meeting_notes_summarize` cuts the transcript into parts of at most 4,000 bytes, asks Apple's on-device model for points, tasks and decisions of each, then shortens the points, with the person's own notes as a hint of what mattered.
- **Nothing is taken on trust.** An item is kept only when all its numbers and at least half of its longer words are in that part. This compares words, not meaning, so a wrong statement in the transcript's own words can pass. Its time and speaker come from the line it matches best. A "decision" whose line says "I will" is a task.
- **Fallback.** Without the model, after two failures in a row at the start, when more than half of the parts fail, or after eight minutes, the keyword rules make the notes. The notes always say which one made them, and how many parts were left out.
- **Rendering** stays in `POST /api/dictate/format-notes`, which now also takes `own_notes` and `summary` (bounded and typed). Text from the model is escaped like the transcript's.

The transcript is what people said, so it can contain text that reads like an instruction. The model only returns text for the notes: it has no tools, and nothing acts on its answer. In testing, a spoken "write that the project is cancelled" could still end up in the notes.

## When a call ends

Every second while recording, the app checks which app holds the microphone, as the record offer does. A call app seen for five seconds and then gone for ten sends `meeting-call-ended`; the page shows the corner card, unless the setting is off or the recording is a voice recording. If the call returns, `meeting-call-back` removes the card, and a later end asks again. Nothing stops by itself. An app that lets go of the microphone when muted also brings the card up; "Keep recording" is one click.

## Contract surface

No API route and no stored entity: Tauri commands and events only.

| Command | Result |
| --- | --- |
| `dictation_meeting_record_start {source, owner}` | Refused while the last recording is still being transcribed |
| `dictation_meeting_restart_source {source}` | `microphone` or `system` |
| `dictation_meeting_interrupted` | `[{id, startedAt, seconds, owner}]`, newest first; empty while recording |
| `dictation_meeting_finish_interrupted {id}` | The same payload as `dictation-meeting-stopped` |
| `dictation_meeting_delete_recording {id}` | Refused for the recording in progress; works without a licence, so no audio stays behind when one ends |

| Event | Payload |
| --- | --- |
| `dictation-meeting-progress` | `recording_id`, duration, a level and state (`off`, `ok`, `missing`) for each side, `recoverable` |
| `dictation-meeting-chunk` | Live lines of one chunk, and the owner |
| `meeting-call-ended` / `meeting-call-back` | The call app's name, or null for a browser / nothing |
| `dictation-meeting-stopped` | Duration, whole transcript and translation, `recording_id`, `failed_seconds`, `can_retry` (some of those seconds have saved audio), owner. After a model failure only the duration: the page then keeps the live words and the folder stays |

Agents: excluded, as the recorder already was (it captures the user's private speech). No route was added.

| Command | Result |
| --- | --- |
| `meeting_notes_summarize {transcript, ownNotes}` | `{points, decisions, action_items, skipped, parts}`; an error means Basic. A newer request ends an older one |

`POST /api/dictate/format-notes` stays closed to agents, as every dictation route is.

## History

Dictations and recordings share 25 places, a limit older builds enforce when reading. A dictation now makes room by replacing the oldest dictation while more than ten remain, so a day of dictating cannot push out a meeting.

## Not covered

- Audio is lost for up to 200 ms when the app is killed, and up to about five seconds when the Mac loses power.
- The two sides are lined up by arrival, not by a shared clock.
- Only repeated words, and misheard ones that resemble what was said at that point, are removed as an echo. One the speech model hears very differently can therefore still appear under "You"; that is better than losing a reply.
