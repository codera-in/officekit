# Parked browser specs: media, audio, meetings, dictation, clipboard

What became of each test in the seventeen 1.0.190 Playwright specs of this batch that were parked in `legacy/ui-tests/` (2026-12-24). A test with two outcomes is counted under the first one named. "Node ledger" is `node-media-images-dictation.md` in this folder; a gap it already lists is cited as "GAP (known)" and not repeated under Gaps. New tests ran green on `desktop-webkit` and `compact-webkit`, and each was seen red once with one expected value changed.

| parked file | tests | COVERED | PORTED | NOT APPLICABLE | GAP |
|---|---|---|---|---|---|
| `media-action-bar.spec.mjs` | 1 | 0 | 1 | 0 | 0 |
| `media-parity.spec.mjs` | 3 | 0 | 2 | 0 | 1 |
| `media-preview.spec.mjs` | 4 | 0 | 1 | 0 | 3 |
| `media-toolkit.spec.mjs` | 20 | 3 | 9 | 1 | 7 |
| `audio-tools.spec.mjs` | 15 | 5 | 10 | 0 | 0 |
| `meeting-notes-export.spec.mjs` | 4 | 0 | 2 | 2 | 0 |
| `meeting-notes-layout.spec.mjs` | 2 | 0 | 2 | 0 | 0 |
| `meeting-notes-real-api.spec.mjs` | 2 | 0 | 2 | 0 | 0 |
| `speech-coach-card.spec.mjs` | 3 | 0 | 2 | 1 | 0 |
| `speech-coach.spec.mjs` | 2 | 0 | 2 | 0 | 0 |
| `dictation-raw-audio.spec.mjs` | 4 | 0 | 4 | 0 | 0 |
| `dictation-smart-settings.spec.mjs` | 6 | 1 | 4 | 1 | 0 |
| `dictation-steps.spec.mjs` | 9 | 1 | 8 | 0 | 0 |
| `dictation-suggestions.spec.mjs` | 4 | 0 | 0 | 1 | 3 |
| `dictation-transcript-history.spec.mjs` | 2 | 1 | 1 | 0 | 0 |
| `clipboard-mode-switch.spec.mjs` | 2 | 0 | 1 | 1 | 0 |
| `clipboard-snippets.spec.mjs` | 2 | 0 | 1 | 0 | 1 |
| **all** | **85** | **11** | **52** | **7** | **15** |

Of the 15 GAP tests, 8 are gaps the Node ledger already lists and 7 are new (gaps 1, 6 and 7 below). All seventeen parked files are removed. New specs: `ui-tests/media-parity.spec.mjs` (12 tests), `ui-tests/audio-parity.spec.mjs` (14), `ui-tests/dictation-parity.spec.mjs` (9), `ui-tests/clipboard-parity.spec.mjs` (2).

## media-action-bar.spec.mjs

| test name | outcome | where |
|---|---|---|
| the bottom action bar carries the media Run button instead of floating empty over the form | PORTED | `ui-tests/media-parity.spec.mjs` › "Prepare keeps to three buttons empty, with the link, Advanced settings and the file list open, and when done" (Choose files… in the drop zone and not in the bar, "Prepare" waiting, strip instead of drop zone, the task follows the file, one bar button, Add files… in the list, button count). The empty page and the bar label are also in `ui-tests/media-real.spec.mjs` › "the page opens empty, a mixed batch gets one task per kind…". The old ids, the "switch sits clear of its label" pixel check and the converter's hidden dock are old markup. |

## media-parity.spec.mjs

| test name | outcome | where |
|---|---|---|
| mixed batch retains per-type settings and retries only the failed file | PORTED | `ui-tests/media-parity.spec.mjs` › "each kind keeps its own settings, and after a failed file is tried again both results are on the card". Wording changed on purpose: a mixed batch is "ready", not "compressed". |
| logo is explicitly staged once and unchecked batch items are omitted | PORTED | `ui-tests/media-parity.spec.mjs` › "a logo is staged once for one job, a file that is not a logo is refused, and an unticked file is left out". The message is in the status line now, not an error dialog. |
| loudness results use LUFS and handoffs require a separate explicit action | GAP (known) | "Continue with another app" / `media_handoff_open` is the known missing "open result in app / Shortcut" (being restored separately; `docs/parity/README.md:64` lists "app handoffs"). **Closed 2026-12-25 by "feat(media): a saved copy can go straight on to an app or a Shortcut, chosen once under “After saving”"** (owner approval 2026-12-25, mock `media-open-result`; one menu for the batch and a row action “Save and continue”, and the last choice is remembered)**:** `ui-tests/media-automatic.spec.mjs` › the eight "after saving: …" tests; `tests/app-media-automatic.test.mjs` › the six "after saving: …" tests. The LUFS and dBTP line is COVERED: `tests/app-media.test.mjs` › "help, warnings, result lines and failure reasons say it plainly" and `ui-tests/media-backend.spec.mjs` › "a tone and a clip are normalized and muted in one batch…". |

## media-preview.spec.mjs

| test name | outcome | where |
|---|---|---|
| selected images show a thumbnail, pixel size and a larger preview; unsupported ones show a type tile | PORTED | `ui-tests/media-parity.spec.mjs` › "each file shows its own picture, frame or sound shape, read once; one without a preview keeps its type tile" (thumbnail, type tile, one request per file). The pixel size line and the larger preview are GAP 1. |
| video, audio and PDF rows get previews, locked and unknown files get a type tile | GAP | GAP 1. The video frame and the sound shape are in the ported test above; duration, page count, "password protected" and the PDF page stepper are gone. A file of an unknown type is now left out of the batch (`ui-tests/media-real.spec.mjs` › "a file it cannot work on is left out and said…"). Closed 2026-12-25, see gap 1. |
| the expanded viewer zooms, steps through files, pages a PDF and closes with Escape | GAP | GAP 1. Closed 2026-12-25, see gap 1. |
| double-clicking a thumbnail opens the viewer, and clicking outside closes it | GAP | GAP 1. Closed 2026-12-25, see gap 1. |

## media-toolkit.spec.mjs

| test name | outcome | where |
|---|---|---|
| Media Toolkit discovers all operations and gates them by local adapter availability | PORTED | `ui-tests/media-parity.spec.mjs` › "real service: Automatic counts this Mac's operations and offers only the ones it can run" (real `/api/media-capabilities`). Tiles for what this Mac cannot do: `ui-tests/media-real.spec.mjs` › "the page opens empty…" ("Not in this version yet: Crop."). The PDF picture warning has new words: `tests/app-media.test.mjs` › "help, warnings, result lines and failure reasons say it plainly". |
| Media Toolkit keeps all expanded preparation disclosures within the visible button limit | PORTED | `ui-tests/media-parity.spec.mjs` › "Prepare keeps to three buttons empty, with the link, Advanced settings and the file list open, and when done". "← Other converter tools" is old markup (Node ledger, first row). |
| preset zones bind to saved pipelines and enable only for the current session | GAP (known) | Node ledger › "Media Toolkit: preset zones are gone". Closed 2026-12-25 by `ec9bb15`, see the Node ledger entry. |
| pinned pipeline runs on explicit drop-zone drops through the ordinary safe job path | GAP (known) | Node ledger › "Media Toolkit: saved pipelines cannot be seen, run on a batch or deleted, and a drop no longer runs the pinned one". Closed 2026-12-25 by `7b01145`, see the Node ledger entry. |
| a media-mismatched pinned drop preserves the existing batch and releases only the rejected grant | GAP (known) | Same pipelines gap. The part that still applies is ported: `ui-tests/media-parity.spec.mjs` › "a drop that cannot be added keeps the batch and releases only the dropped files". Closed 2026-12-25 by `7b01145`, see the Node ledger entry. |
| a media-mismatched preset-zone drop preserves the existing batch and releases only the rejected grant | GAP (known) | Node ledger › preset zones. Closed 2026-12-25 by `ec9bb15`, see the Node ledger entry. |
| operation defaults persist through the shared private API and can be cleared | PORTED | `ui-tests/media-parity.spec.mjs` › "settings saved for next time are kept by the local service, used again, listed under Automatic and forgotten on request". |
| dropping onto an enabled preset zone submits its allowlisted pipeline and preserves the source grant | GAP (known) | Node ledger › preset zones, and "Latest outcome is worked out but never shown". Closed 2026-12-25 by `ec9bb15`, see the Node ledger entry. Latest outcome: closed by `fb99f85`. |
| opt-in Control+Shift+C prepares the current clipboard image and ignores non-image clipboard items | COVERED | `tests/app-media-parity.test.mjs` › "⌃⇧C prepares the clipboard picture without its hidden details, or with the pinned recipe, and only a finished copy reaches the clipboard" and "the ⌃⇧C message uses the shared readable size, and says plainly when there is no picture"; the switch is `ui-tests/media-real.spec.mjs` › "Automatic: a folder prepares what is put in it…". The `clipboardAutomation` line is the known clipboard-monitoring gap. Closed 2026-12-25, see the Node ledger entry. |
| clipboard hotkey runs the pipeline pinned through shared local settings | COVERED | `tests/app-media-parity.test.mjs` › "⌃⇧C prepares the clipboard picture without its hidden details, or with the pinned recipe…". |
| Finder image Quick Action installs and removes through explicit native actions | GAP (known) | Node ledger › "Media Toolkit: Finder Quick Action". Closed 2026-12-25, see the Node ledger entry. |
| Media Toolkit settings match validated operation choices and synchronize MiB values | PORTED | `ui-tests/media-parity.spec.mjs` › "each task shows its own typed settings and the formats this Mac offers, and the job gets what the fields say" (stubbed capabilities; the fields come from the bundle's rules). A size is typed in decimal MB now, on purpose (Node ledger). "Use settings" from a saved default: `tests/app-media-parity.test.mjs` › "opening a saved default applies it…". The JSON box that followed the fields is GAP 2. |
| capability-probed AV1 is available in the video result format bar | PORTED | Same test (the video part: "MP4 (.m4v)", "MOV", "AV1", and `targetFormat: 'av1'` in the job). |
| Automation view grants, pauses, resumes and removes a watched folder with an allowlisted pipeline | COVERED | `ui-tests/media-real.spec.mjs` › "Automatic: a folder prepares what is put in it, with steps, a pause and a remove…". Resume was not asserted and is ported: `ui-tests/media-parity.spec.mjs` › "a paused watched folder is switched back on". Clipboard monitoring, Bypass and the "Saved pipelines" heading are known gaps. All three closed 2026-12-25, see the Node ledger entries. |
| Media Toolkit result compares sizes and reports an unmet target honestly | PORTED | `ui-tests/media-parity.spec.mjs` › "a size target that was not met is said on the result, and Download saves every copy under its own name with its own bytes". |
| Media Toolkit Save all downloads every ready artifact with its own name and bytes | PORTED | Same test. |
| Media Toolkit Save all identifies an expired copy, retains completed saves and retries only the unavailable file | PORTED | `ui-tests/media-parity.spec.mjs` › "one expired copy keeps the copy already saved, and its Retry prepares and saves only that file". The fresh copy is saved from its row; the bar's Download after the retry is GAP 3. |
| a native audio selection opens in Media Toolkit without copying its path | NOT APPLICABLE | `officekitMediaToolkit.addAudioSelection` had no caller in 1.0.190 once "Optimize audio copy" was removed (2026-12-04); the test called it by hand. The new page takes files from the picker, a drop or the tool choice (`ui/wire/media.js:141` keeps only `addStagedImage`). |
| saved pipelines persist paused and run through the ordinary typed media job | GAP (known) | Node ledger › saved pipelines. Closed 2026-12-25 by `7b01145`, see the Node ledger entry. |
| a YouTube or X link says it is a page, not a video file, and adds nothing to the batch | PORTED | `ui-tests/media-parity.spec.mjs` › "a YouTube link is refused in the service's words and adds nothing; a real file link is checked first and fetched only by the job". Found while porting: GAP 4. |

## audio-tools.spec.mjs

New tests are in `ui-tests/audio-parity.spec.mjs` (14 tests, stubbed shell from `ui-tests/audio-shell.mjs`; three use the real notes or search service and say "real service").

| test name | outcome | where |
|---|---|---|
| the three audio tools have their own tabs, a status line and Related links to each other | PORTED | `audio-parity` › "each audio tool has its own tabs, a line that says what is ready, links to the other two, and one Start control". Start is the round control in the card, not a counted button. |
| the setup checklist appears only while something is missing, and its actions are row actions | COVERED | `ui-tests/audio-real.spec.mjs` › "missing setup shows the steps; Download and Allow call the native commands". The ready line's link to Settings › Dictation is ported in the test above. |
| a voice recording shows its transcript with Copy and Download, saved to History automatically | PORTED | `audio-parity` › "a voice recording is saved to History by itself; Copy and Download hold it, and Delete asks first". The text is always editable, so there is no "Edit" link. |
| Meeting Notes makes the notes when a recording stops, names them after the calendar meeting and saves them | PORTED | `audio-parity` › "Meeting Notes names the notes after the calendar meeting, saves only the Markdown, and Copy and Download follow the open tab". The first button reads "Copy notes" on the Notes tab. |
| Meeting Notes records the microphone only when chosen, and asks for Mac audio only when it is recorded | PORTED | `audio-parity` › "Meeting Notes opens on Record with the two sources side by side, and asks for Mac audio only when it is recorded". |
| a meeting shows both sides, names the one that went silent and lets the person try again | COVERED | `ui-tests/meeting-real.spec.mjs` › "while a meeting records: a conversation with names and times, two live levels…" and "a side that goes silent says so once, and Try again restarts that source". |
| the recorder's transcript replaces the live words, and its audio is deleted only once that is saved | COVERED | `ui-tests/meeting-real.spec.mjs` › "the recording is deleted only when nothing in it can be lost". The whole-transcript and no-second-try parts are ported: `audio-parity` › "the recorder's transcript replaces the live words; a part with no saved sound offers no second try and the sound goes". |
| a meeting is written as timed lines with who spoke, and a call that ends asks before stopping | COVERED | `ui-tests/meeting-real.spec.mjs` › "while a meeting records…" and "when the call app lets go of the microphone a card asks; it never stops by itself…". |
| own notes sit beside the transcript, go into the notes, and guide the summary made on this Mac | COVERED | `ui-tests/meeting-real.spec.mjs` › "while a meeting records…", "the summary made on this Mac goes into the notes; Basic never asks for it, and it can be skipped", "Basic in Settings makes the notes without Apple Intelligence". |
| own notes survive a crash with the recording they belong to, and are kept when nothing was heard | PORTED | `audio-parity` › "real service: own notes are kept when nothing was heard, and another recording's own notes are never used". The crash half is also `ui-tests/meeting-real.spec.mjs` › "an interrupted meeting is finished with real progress…". |
| own notes belong to one recording, and History leads back to them when the notes were never saved | PORTED | Same test (another recording's draft is not used and stays; the expired one is deleted), and `audio-parity` › "the sound goes at once when History leads back to the own notes…". Opening from History: `ui-tests/meeting-real.spec.mjs` › "opening a transcript whose notes were never saved goes on with them". Small difference: GAP 5. |
| the audio stays until the notes are saved when the own notes could not be tied to History | PORTED | `audio-parity` › "the sound stays until the notes are saved when the own notes could not be tied to History". |
| an interrupted meeting can be finished or deleted from Record, with two buttons at most | PORTED | `audio-parity` › "an interrupted meeting that cannot be finished says why and stays; finished, it is saved and leaves Record". Delete: `ui-tests/meeting-real.spec.mjs` › "an interrupted meeting can be deleted". |
| Transcribe a file keeps Choose file… in the drop zone and shows the result | PORTED | `audio-parity` › same name. |
| Speech Coach shows pace and filler tiles, a session list and a practice session button | PORTED | `audio-parity` › "Speech Coach says where the pace and the filler words stand, lists every session, and Clear coach history asks first". Practice: `ui-tests/audio-real.spec.mjs` › "Speech Coach shows this Mac's sessions, records pattern feedback and starts a practice session". |

## meeting-notes-export.spec.mjs

| test name | outcome | where |
|---|---|---|
| meeting notes can be edited and downloaded as Markdown from the real API result | PORTED | `audio-parity` › "real service: decisions still open stay out of Decisions; the notes are changed, downloaded as changed, kept after a restart, and Delete asks first". Notes are changed line by line now, not in one Markdown box; `<` and `>` typed into a line are kept as `&lt;` `&gt;` in the Markdown and shown as typed. |
| editing the transcript invalidates previously generated notes until they are regenerated | NOT APPLICABLE | Replaced on purpose: a changed transcript keeps the notes and offers new ones (`ui-tests/meeting-real.spec.mjs` › "notes and transcript are changed where they stand; a changed transcript keeps the notes and offers new ones"). The link that makes them again is ported in `audio-parity` › "Meeting Notes names the notes after the calendar meeting…". |
| a slow notes response cannot replace results after the transcript changes mid-request | NOT APPLICABLE | While notes are made the page shows the work card and the transcript read-only with no tabs (`ui/wire/audio.js:590-592`), so the transcript cannot change mid-request. The guard itself is still there (`late()`, `ui/wire/audio.js:293-295`). |
| meeting notes save themselves, edits replace the saved copy, and they reopen after reload unchanged | PORTED | Same real-service test (one saved copy, only `markdown`, reopened from Saved meetings after a reload, script text stays text, Delete removes it). The History page's Open, Download and Delete: `ui-tests/history-real.spec.mjs` › "meeting notes download as the Markdown saved; Delete removes a result". |

## meeting-notes-layout.spec.mjs

| test name | outcome | where |
|---|---|---|
| Meeting Notes opens on Record with the two sources side by side and one Start button | PORTED | `audio-parity` › "Meeting Notes opens on Record with the two sources side by side…" and "each audio tool has its own tabs…" (Both sides chosen, no "Generate meeting notes"). |
| Meeting Notes shows at most three buttons, even with notes made | PORTED | `audio-parity` › "Meeting Notes names the notes after the calendar meeting…" (two buttons, Notes and Transcript tabs, "Make the notes again" as a link that works). |

## meeting-notes-real-api.spec.mjs

| test name | outcome | where |
|---|---|---|
| meeting notes keep unresolved decisions out of Decisions and show them as discussion/actions | PORTED | `audio-parity` › "real service: decisions still open stay out of Decisions…" (real `/api/dictate/format-notes`). |
| Voice Transcription and Meeting Notes are separate tools with their own tabs | PORTED | `audio-parity` › "each audio tool has its own tabs…". |

## speech-coach-card.spec.mjs

| test name | outcome | where |
|---|---|---|
| Speech Coach has its own card in Audio & Dictation and opens its section | PORTED | `audio-parity` › "real service: searching for what Speech Coach measures finds it, and it opens from Audio & Dictation" (real `/api/tools/search`). |
| searching for pace or filler words finds Speech Coach | PORTED | Same test ("filler words", "speaking pace" in ⌘K). |
| a model status message that is not a failure has no Report bug link, and neither has a red Delete button | NOT APPLICABLE | Tested the old `officekitOutcome` component, which guessed failures from wording. The new window offers Report bug only on an error toast or the "didn't finish" sheet: `ui-tests/dictation-real.spec.mjs` › "a push-to-talk failure shows the error toast with Report bug…". |

## speech-coach.spec.mjs

| test name | outcome | where |
|---|---|---|
| Speech Coach shows real session measures, language suggestions and a baseline state | PORTED | `audio-parity` › "Speech Coach with one session: its pitch, the habit heard twice, the first-session line, and why grammar tips are missing". The Settings half (five focus choices, seven pace zones, the zone saved) is `ui-tests/dictation-parity.spec.mjs` › "Speech Coach in Settings…" and `ui-tests/settings-dictation-real.spec.mjs` › "opens on this Mac's dictation settings…". |
| a saved note explains the rule behind a repeated pattern, and a dismissed pattern hides it | PORTED | Same test. Redesigned: the habit has a short tip and the rule's example ("For example: …"), not the rule's full sentence, and a hidden habit stays listed as "Hidden" so it can be brought back. |

## dictation-raw-audio.spec.mjs

New tests are in `ui-tests/dictation-parity.spec.mjs` (9 tests; Settings on `ui-tests/settings-stub.mjs`, History on `ui-tests/audio-shell.mjs`).

| test name | outcome | where |
|---|---|---|
| keeping raw audio is off by default, turns on with a status line, and can be cleared | PORTED | `dictation-parity` › "keeping raw audio is off until switched on; the line counts what is kept, the two links call the shell, and a refusal puts the switch back". The size is in decimal MB (4.3 MB for 4,300,000 bytes). The line is always shown ("No recordings saved yet." when empty) instead of hidden when off. Not read again after a dictation: Node ledger gap (known; closed 2026-12-25 by 097b50c, `ui-tests/gaps-dictation-settings.spec.mjs`). |
| the raw audio switch goes back when the native side refuses it, and no button is added | PORTED | Same test. |
| an opened transcript says when its raw audio is deleted, and says nothing for one that was not kept | PORTED | `dictation-parity` › "a push-to-talk transcript opens its steps, from what the microphone heard to what was pasted, and they go with the transcript". "Show in Finder" is a link. |
| a transcript saved without raw audio, or with an expired copy, shows no raw audio line | PORTED | Same test. |

## dictation-smart-settings.spec.mjs

| test name | outcome | where |
|---|---|---|
| smart dictation defaults, persistence and context consent | PORTED | `dictation-parity` › "smart dictation starts on its defaults, every switch reaches the shell and the next dictation, and the choices are kept after a restart". The separate "On/Off" word beside "Use text around the cursor" is old markup; the switch says it. |
| Fix grammar is off by default, persists, and travels with each dictation | PORTED | Same test. |
| changing context switches tells the native layer and cleanup mode follows the switch | PORTED | Same test. |
| Ready sound and Keep mic ready default to off and 2 s, persist and reach the native layer | PORTED | Same test. |
| a switch goes back to its saved state when the native side rejects the change | COVERED | `ui-tests/settings-dictation-real.spec.mjs` › "a smart setting the native side refuses is put back and says so". |
| the smart dictation card keeps every control inside its own box | NOT APPLICABLE | Pixel check of the old card. Settings is one shared row component now (`ui/wire/settings.js` `R.tg`, `R.sel`). No live spec measures overflow in the Dictation pane; none was added. |

## dictation-steps.spec.mjs

| test name | outcome | where |
|---|---|---|
| plain words are added without a source, split on commas, and shown as Word next to Replace | PORTED | `dictation-parity` › "plain words are added without a "misheard as", several at once by commas, and shown as Word next to a replacement". A replacement reads "Often misheard as “ecdp”", not "ecdp → easydp · Replace". |
| plain words travel to the cleanup separately from fixed replacements | COVERED | `ui-tests/dictation-real.spec.mjs` › "a finished dictation is cleaned and pasted with the dictionary and settings, saved to History, and counted by Speech Coach" (`dictionary` and `words`). |
| a push-to-talk transcript opens a steps view from raw capture to the final text | PORTED | `dictation-parity` › "a push-to-talk transcript opens its steps…". Copy raw and Copy final are links (no button); an unchanged step reads "No changes from the step above." |
| a Fix grammar step shows what Harper changed, and an unused one says so | PORTED | `dictation-parity` › "a Fix grammar step shows what was changed and why, and says "Not used" when it was off". |
| steps survive a reload and are removed with the transcript | PORTED | `dictation-parity` › "a push-to-talk transcript opens its steps…" (last part). |
| entries without steps say so and meeting transcripts have no steps chip | PORTED | `dictation-parity` › "History says where an attempt broke: nothing heard, words lost, or a cleanup that failed; older entries say they have no steps". |
| a silent attempt is recorded as a row that says where it broke | PORTED | Same test. Copy raw stays a link there instead of a disabled button. |
| a level that drops many words is flagged on the row and in the steps view | PORTED | Same test. |
| a failed cleanup keeps the raw text in history and says nothing was pasted | PORTED | Same test. |

## dictation-suggestions.spec.mjs

| test name | outcome | where |
|---|---|---|
| editing a dictated name offers a dictionary suggestion that can be added | GAP | GAP 6: an edit is never looked at. Adding a suggestion that is already kept is ported: `dictation-parity` › "a suggestion kept from an earlier edit is added to the dictionary or dismissed, and a dismissed one stays away after a restart". Closed 2026-12-25, see gap 6. |
| dismissed suggestions stay dismissed and ordinary rewrites suggest nothing | GAP | GAP 6. Dismiss is ported in the same test. The rules that decide what is suggested are in `tests/dictation-ui.test.mjs` (Node ledger). Closed 2026-12-25, see gap 6. |
| suggestions never appear without an edit and survive a reload until handled | GAP | GAP 6. Closed 2026-12-25, see gap 6. |
| the suggestions panel keeps its controls inside the dictionary card | NOT APPLICABLE | Pixel check of the old card; Add and Dismiss are links in a Settings row now. |

## dictation-transcript-history.spec.mjs

| test name | outcome | where |
|---|---|---|
| recognized meeting segments appear in the live view and remain in local transcript history | COVERED | `ui-tests/audio-real.spec.mjs` › "a recording streams its words, saves to History on stop, and asks before Quit while it runs" and "History lists 1.0.190 entries with their source and removes one"; the "Recording" row, Open and Delete are also in `audio-parity` › "a voice recording is saved to History by itself…"; the cleaned push-to-talk text in History is `ui-tests/dictation-real.spec.mjs` › "a finished dictation is cleaned and pasted…". The window no longer shows the push-to-talk words as they arrive: Node ledger, Dictation gaps 2 and 3 (known; closed 2026-12-25 by 93b2332 and d89814f: the Record card shows the live words and the outcome, `ui-tests/gaps-dictation-settings.spec.mjs`). |
| transcript retention expires old entries, lets users change the period, and persists the preference | PORTED | `dictation-parity` › "old transcripts leave History after the chosen number of days; the period is changed in Settings and kept". The 44 px touch-target measurements at 390 px are old markup. The hourly clean-up timer: Node ledger, Dictation gap 6 (known; closed 2026-12-25 by b1ab59c, `ui-tests/gaps-dictation-settings.spec.mjs`). |

## clipboard-mode-switch.spec.mjs

New tests are in `ui-tests/clipboard-parity.spec.mjs` (2 tests).

| test name | outcome | where |
|---|---|---|
| each view label is whole and sits below its icon without overlapping it | NOT APPLICABLE | The old three-part switch with an icon above each label was replaced by the standard tab strip every tool uses (`tabsHTML`, `ui/proto/render.js:47`). |
| the switch is a segmented toggle: one option pressed, none counted as a button | PORTED | `clipboard-parity` › "History, Snippets and Dictation are three tabs: one is chosen at a time, each shows its own list, and none counts as a button". |

## clipboard-snippets.spec.mjs

| test name | outcome | where |
|---|---|---|
| Clipboard & Snippets Studio supports deleting history clips and removing snippets | PORTED | `clipboard-parity` › "real service: a clip is deleted from its preview, the preview goes back to empty, and the store no longer has it". Removing a snippet against the real service: `ui-tests/editors-backend.spec.mjs` › "Clipboard: a clip in the store is listed and pinned; a snippet saved in the form is in the store and can be removed". Remove is on the snippet's row and preview and asks first; the edit sheet no longer has "Remove Snippet". |
| the Dictation tab lists saved transcripts, searches them and keeps them read-only | GAP | GAP 7. Closed 2026-12-25, see gap 7. |

## Gaps

New gaps only. Nothing here was fixed and no failing test was committed when the ledger was written (2026-12-24). All seven were closed on 2026-12-25; each entry ends with the commit that closed it and the tests that hold it.

### Media Toolkit

1. **File details and the preview viewer are gone** (`media-preview.spec.mjs`, all four tests). 1.0.190 wrote under each file its pixel size ("4032 × 3024 px"), a video's size and length ("1920 × 1080 · 1:24"), an audio file's length, a PDF's page count and "password protected" for a locked PDF; showed a larger preview of the chosen file with a PDF page stepper ("1 / 3", Next page); and opened an expanded viewer (Enter or a double-click) with zoom (100%, +, −, 0), arrow keys through the files, PageDown through PDF pages, a frame slider for a video, full screen, Escape, and focus returned to the opener. The new page asks `/api/media-previews/…?size=640` once per file and draws only the picture or the sound shape with the name and bytes (`ui/wire/media.js:299-315`); `width`, `height`, `durationSeconds`, `pageCount` and `locked` in the answer are not read, `page=` and `position=` are never asked for, and there is no viewer. Why it matters: a person can no longer check which page, frame or picture they are about to change, and a locked PDF is not said to be locked until the job fails. `docs/parity/README.md:64` mentions "file previews" as unfinished; no decision to drop them was found. **Closed 2026-12-25 by `fefc558`:** `ui-tests/gaps-media.spec.mjs` › "each file says what its preview learned: pixel size, length, pages, "password protected" or that there is no preview", "a PDF steps through its pages in place, and each page is asked for once", "the viewer opens with Return, zooms, steps through the files, pages a PDF, moves a video frame, fills the window and gives focus back", "a double-click on a picture opens the viewer, a drag moves the zoomed picture, and a click outside closes it"; `tests/app-gaps-media.test.mjs` › "the preview rules are 1.0.190's own, cut by the build, and a change to them stops the build by name", "a file's preview is asked for once per size, page and frame, one request at a time, and never for a file that left the batch", "a locked PDF, a refused preview, an answer of the wrong kind and markup in the picture are each said or left out, never drawn", "nothing is asked for while another page is on screen, and the line under a file waits for its preview". Within the 3-button rule the viewer's controls are in-text links with one Close button, and the picture itself opens it (Return, Space or a double-click).
2. **Advanced settings: the JSON box and the fields do not follow each other** (`media-toolkit.spec.mjs` › "Media Toolkit settings match validated operation choices and synchronize MiB values" polled the JSON box after every field change). With Advanced settings open, typing Quality 71 leaves the box at `"quality": 82` (a number field calls `set` and `bar()` only; `ui/wire/media.js:478`, `:511`). The other way round, the box's own help says "Edits here update the fields above", but an edit sets `R.options` and redraws only the bar (`ui/wire/media.js:508`): the fields keep the old values while the job sends the new ones. A box that is not valid JSON says so in the status line but leaves the action enabled, and the run uses the last valid settings. Why it matters: what is on screen is not what is sent. **Closed 2026-12-25 by `1e8101d`:** `ui-tests/gaps-media.spec.mjs` › "the settings fields and the JSON box follow each other, a box that is not JSON stops the action, and the job gets what is on screen", "a size typed in MB is bytes in the box, and choosing another task leaves a broken box behind"; `tests/app-gaps-media.test.mjs` › "the JSON box becomes the settings only when it is a JSON object; otherwise the last settings stay and the box is marked", "a job is not sent while the JSON box is not valid, and a field or another task makes it valid again".
3. **After an expired copy is retried from the bar, the bar offers "Show in Finder" instead of the download** (`media-toolkit.spec.mjs` › "Media Toolkit Save all identifies an expired copy…" expected "Download image" and a second save). Download 2 images saves the first and finds the second gone; the bar shows "Retry second.png"; after the retry the bar's button should be "Download image" but reads "Show in Finder", and pressing it shows the first file in Finder (`result_reveal`) and saves nothing. Cause: the saved state in `ui/wire/results.js:42-64` ends on a press inside `#v-tool` only (`:64`); Retry is a bar button, so `SAVED.spec` survives and `savedBar` (`results.js:44-51`) relabels the new primary Download. The fresh copy can still be saved from its row's Save link. Why it matters: the recovery path ends on a button that does the wrong thing. **Closed 2026-12-25 by `05c7c2b`:** `ui-tests/gaps-media.spec.mjs` › "after an expired copy is retried from the bar, the bar offers Download image and saves the fresh copy", "a save panel closed halfway leaves Download for the copy that is not saved yet"; `tests/app-gaps-media.test.mjs` › "a saved file turns the bar's Download into Show in Finder until another bar button is pressed; Copy keeps it", "the Media Toolkit's Download is for the copies not saved yet, so it ends the saved state before it is drawn".
4. **A job that has only a link (or only the Screenshot Editor's edited copy) shows no progress and no result card** (found while porting the link test). `prepareHTML` returns the empty drop zone whenever there are no files, no link and no staged copy (`ui/wire/media.js:367-369`), and `run` clears the link and the staged copy as soon as the job is accepted (`:238-239`). So the page goes back to "Drop images, videos, PDFs or audio" while the job runs and after it ends; only the bar says "✓ 1 image compressed. Results are ready." and offers Download. The size comparison, "target not met", the failure reason ("Job failed. Review each file result below." has nothing below) and "Prepare more" are not shown. 1.0.190 showed the results whenever a job had finished (`assets/officekit-media.js:179`). **Closed 2026-12-25 by `8e10fc0`:** `ui-tests/gaps-media.spec.mjs` › "a job with only a link shows its progress while it runs and its result card when it ends", "a link job that fails says why under "Review each file result below", and an unmet size target is said", "a job with only the Screenshot Editor's edited copy shows its result card", "files and a link in one job: the strip keeps counting the link while its result is on screen"; `tests/app-gaps-media.test.mjs` › "what a job was given by link or as an edited copy stays known, by host and file name only, while the job is on screen", "the page is not the empty drop zone while a job is on screen, and the link is remembered before it is given up". "Change the tasks and run again" is offered only while a file is still chosen.

### Meeting Notes

5. **An expired own-notes draft is not deleted when Meeting Notes opens (minor)** (`audio-tools.spec.mjs` › "own notes belong to one recording…" expected "an expired draft is deleted, not hidden" straight after opening). Drafts older than seven days are deleted when the list is read (`assets/officekit-audio-tools.js:827-835`). 1.0.190 read it on opening the tool; the new page reads it only when an interrupted recording is finished, own notes are typed, a recording stops, or a meeting transcript is opened from History (`ui/wire/audio.js:65`, `:145`, `:172`, `:277`, `:664`). Until then the expired text stays in local storage. Why it matters: small, privacy. Someone who stops using Meeting Notes keeps an old draft on disk past the seven days. **Closed 2026-12-25 by `0eaf6e5`:** `ui-tests/gaps-dictation.spec.mjs` › "an expired own-notes draft is deleted, not hidden, as soon as Meeting Notes opens; the others stay"; `tests/app-gaps-dictation.test.mjs` › "opening Meeting Notes deletes the own-notes drafts older than seven days and keeps the rest".

### Dictation

6. **Editing a transcript never suggests a dictionary word** (`dictation-suggestions.spec.mjs`, three tests). In 1.0.190, changing "sedu" to "Sedhu" in a dictated transcript and leaving the field put "sedu → Sedhu" under "Suggested from your edits" in Settings › Dictation (`learnFromDictationEdit`, `legacy/index.html:9341`), with Add and Dismiss. The new window still has the store and its rules (`OfficeKitDictationCode`, `ui/wire/dictation.js:19`) and Settings still draws, adds and dismisses what the store holds (`ui/wire/settings.js:126-127`, `:177-181`), but nothing under `ui/` calls the store's `learn`: the transcript editor's handler only updates the text and the word count (`ui/wire/audio.js:547-552`). So the section shows only suggestions left over from 1.0.190 and never a new one. Why it matters: this was how the dictionary filled itself with the names a person keeps correcting; now each has to be typed in by hand. **Closed 2026-12-25 by `1288ecf`:** `ui-tests/gaps-dictation.spec.mjs` › "correcting a dictated name offers it under "Suggested from your edits", and Add puts it in the dictionary", "a dismissed suggestion stays dismissed, and an ordinary rewrite suggests nothing", "nothing is suggested without an edit, a second correction in the same transcript is learned from the first, and a suggestion outlives a reload"; `tests/app-gaps-dictation.test.mjs` › "a corrected name is suggested once, measured from the text as it was last left", "a word already in the dictionary, an English translation, and a missing or broken store suggest nothing and never throw", "the transcript editor keeps the text as it was before the first keystroke and learns when the field is left". The fourth parked test (the panel's controls stay inside the card, 40 or 44 px buttons) does not apply: Add and Dismiss are in-text links in Settings.

### Clipboard & Snippets Studio

7. **The Dictation tab is always empty** (`clipboard-snippets.spec.mjs` › "the Dictation tab lists saved transcripts, searches them and keeps them read-only"). 1.0.190 listed the saved dictation transcripts there (`assets/officekit-clipboard.js:159`), filtered them with the search box, and showed the chosen one read-only without Delete, Save as Snippet or Transform. The new page has the tab, but its list is fixed to nothing: `tab()==='Dictation'?[]` (`ui/wire/editors.js:563`), so it always says "No dictation transcripts yet. Dictate with your shortcut and they appear here." (`:568`), even with transcripts in Voice Transcription › History (checked with one saved transcript). The search box does nothing on that tab. Why it matters: the tab promises transcripts and never shows any; a person who used it to paste an earlier dictation has to go to Voice Transcription › History or the ⌥V panel's Dictation tab instead. **Closed 2026-12-25 by `6755845`:** `ui-tests/gaps-dictation.spec.mjs` › "the Dictation tab lists the saved transcripts, searches them and shows the chosen one read-only", "with no transcripts the Dictation tab says how they get there"; `tests/app-gaps-dictation.test.mjs` › "the Dictation tab lists the transcripts of History that have words, in its order, filtered by the search", "a transcript is read-only in the Studio: no Delete, Pin, Save as Snippet, Transform or template, and no row actions".
