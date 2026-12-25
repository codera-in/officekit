# Parked Node tests: media, images, dictation, screenshots

What became of each test case in the eighteen 1.0.190 UI test files of this batch that were parked in `legacy/tests/` (2026-12-24). All eighteen are gone from `legacy/tests/`. A case with two outcomes is counted under the first one named. "(Playwright)" means the test cited is a spec in `ui-tests/`, which `node --test` does not run; those specs were read, not run, for this ledger.

| parked file | cases | RESTORED | COVERED | PORTED | NOT APPLICABLE | GAP |
|---|---|---|---|---|---|---|
| `media-toolkit-ui.mjs` | 22 | 5 | 4 | 8 | 4 | 1 |
| `audio-tools.mjs` | 14 | 9 | 0 | 2 | 3 | 0 |
| `meeting-result-card.mjs` | 14 | 14 | 0 | 0 | 0 | 0 |
| `clipboard-panel-dictation-tab.mjs` | 3 | 2 | 0 | 1 | 0 | 0 |
| `dictation-native-settings-reapply.mjs` | 5 | 0 | 0 | 4 | 0 | 1 |
| `dictation-ui.mjs` | 85 | 49 | 3 | 22 | 10 | 1 |
| `image-metadata-ui.mjs` | 4 | 0 | 1 | 1 | 2 | 0 |
| `image-resize-ui.mjs` | 6 | 1 | 1 | 2 | 2 | 0 |
| `image-text.mjs` | 31 | 27 | 1 | 2 | 1 | 0 |
| `image-tools-ui.mjs` | 43 | 7 | 4 | 12 | 19 | 1 |
| `markdown-view-ui.mjs` | 24 | 5 | 4 | 13 | 2 | 0 |
| `screenshot-autocrop.mjs` | 31 | 29 | 0 | 2 | 0 | 0 |
| `screenshot-editor-canvas-ui.mjs` | 3 | 0 | 0 | 2 | 1 | 0 |
| `screenshot-editor-ui.mjs` | 21 | 11 | 1 | 9 | 0 | 0 |
| `screenshot-frame.mjs` | 23 | 21 | 0 | 2 | 0 | 0 |
| `capture-bar-privacy-settings.mjs` | 6 | 0 | 0 | 5 | 0 | 1 |
| `capture-bar-settings-parity.mjs` | 9 | 0 | 0 | 6 | 3 | 0 |
| `main-window-glass.mjs` | 11 | 0 | 0 | 0 | 0 | 11 |
| **all** | 355 | 180 | 19 | 93 | 47 | 16 |

## media-toolkit-ui.mjs

Moved to `tests/media-toolkit-ui.test.mjs` (the cases whose code still ships) and ported to `tests/app-media-parity.test.mjs`. The page code of `assets/officekit-media.js` is not run by the new window; only its rules are cut (`mediaCodeSource`). "(Playwright)" means `ui-tests/media-real.spec.mjs`.

| test name | outcome | where |
|---|---|---|
| Media Toolkit returns to the converter through a semantic link | NOT APPLICABLE | Old markup. Media Toolkit is its own tool page now; there is no converter panel to go back to. |
| Media Toolkit picks the operation type from the files and hides JPEG as a target for JPEG-only batches | PORTED | `tests/app-media-parity.test.mjs` › "JPEG is not offered as a target when every file is already a JPEG". The kind following the files is also in (Playwright) "the page opens empty, a mixed batch gets one task per kind…" and "one kind names the action…". |
| Choose files lives in the drop zone, never in the bottom bar | PORTED | `tests/app-media-parity.test.mjs` › "the drop zone and the link help say what OfficeKit can and cannot do, and choosing files is in the drop zone". |
| Media Toolkit has one Operation-free layout: no step chips, no Next card, no numbered or repeated headings | NOT APPLICABLE | Old markup ids and headings; the page is the prototype's layout (`ui/wire/media.js` prepareHTML). |
| opening Media Toolkit scrolls only the tool body, never the app shell | NOT APPLICABLE | Old shell (`#app-main`, scrollIntoView). The new shell opens a tool as a view; nothing scrolls into view. |
| every catalogue operation has a task tile and the tile copy names no removed controls | RESTORED | `tests/media-toolkit-ui.test.mjs`, same name (now asks the cut rules, `OfficeKitMediaCode.taskTiles`). |
| the main button names the task and the count, and never claims a file when none is chosen | COVERED | `tests/app-media.test.mjs` › "kinds, labels and verbs are 1.0.190's"; (Playwright) "one kind names the action, a bad setting blocks it…". Wording changed on purpose: "Compress 3 images" is "Make 3 images smaller", and a task without a verb says "Prepare 1 video". The saved-pipeline case is part of the pipelines gap below. The link-only case is asserted in `tests/app-media-parity.test.mjs` › "the drop zone and the link help…". |
| result formats read as names, and M4V is called MP4 only when no real MP4 is offered | RESTORED | `tests/media-toolkit-ui.test.mjs`, same name (`OfficeKitMediaCode.formatLabel`). |
| Result format is an ordinary field in the settings grid, labelled like its neighbours | NOT APPLICABLE | Old markup. The field is `fiF.sel(…,'Result format',…)` now; its label and choices are asserted in the JPEG test above. |
| Smaller, Balanced and Higher is a segmented choice backed by one hidden value | PORTED | `tests/app-media-parity.test.mjs` › "Smaller, Balanced and Higher is one segmented choice, and a target size is shown in MB". |
| the drop zone and the YouTube / X link message state what OfficeKit can and cannot do | RESTORED | Engine half: `tests/media-toolkit-ui.test.mjs` › "the import engine refuses YouTube and X pages in plain words". Page copy: `tests/app-media-parity.test.mjs` › "the drop zone and the link help…". |
| Media Toolkit UI contains all desktop transform operation IDs | RESTORED | `tests/media-toolkit-ui.test.mjs` › "Media Toolkit rules contain all desktop transform operation IDs" (stricter: each id has defaults and a tile in the cut rules). |
| Media Toolkit discovers build capability and never offers unavailable actions to run | COVERED | (Playwright) "the page opens empty, a mixed batch gets one task per kind…" (only this Mac's tiles, "Not in this version yet: Crop.", `/api/media-jobs` body, results, saves) and "without the desktop app… unreadable availability is said, not faked". "Save paused pipeline" is part of the pipelines gap. |
| Media Toolkit never sends a failed artifact response to the native save bridge | PORTED | `tests/app-media-parity.test.mjs` › "a failed artifact answer is never sent to the native save panel". |
| image preparation summaries use the shared readable size formatter | PORTED | `tests/app-media-parity.test.mjs` › "the ⌃⇧C message uses the shared readable size, and says plainly when there is no picture". Only the ⌃⇧C summary exists now; the automatic-monitoring summary is part of the known clipboard-monitoring gap. |
| Media Toolkit rejects an expired artifact response before reading it as a result file | PORTED | `tests/app-media-parity.test.mjs` › "an expired copy is never read as a result file…" (also (Playwright) "a copy that expired asks for a retry…"). The old error code `MEDIA_ARTIFACT_UNAVAILABLE` is now the save state `missing`. |
| Media Toolkit recognises an expired artifact when the shared fetch throws on the HTTP error | PORTED | Same two tests in `tests/app-media-parity.test.mjs`: 404 and 410 mark the copy as gone, 500, 403 and an unreachable service say "The result could not be saved." The new page asks with `window.fetch`, not `officekitDirectFetch`, so nothing throws on the status. |
| existing image tools route to the shared workbench while PDF compression keeps its PDF workspace | COVERED | `ui-tests/images-real.spec.mjs` › "an old tool name opens on its one step, and Strip EXIF opens on Remove location & camera info" (Playwright); `tests/app-images.test.mjs` › "a page for one job starts on a setting that changes these photos". The PDF picture warning: `tests/app-media.test.mjs` › "help, warnings, result lines and failure reasons say it plainly" (new wording). |
| media workbench exposes manual automation controls and honest build availability | GAP | Watched folders, the ⌃⇧C switch, saved defaults and the CLI/MCP line are COVERED by (Playwright) "Automatic: a folder prepares what is put in it…" and "a window drop is added to the batch…" ("7 of 9 operations available in this build."). Missing: clipboard monitoring and its Bypass (GAP, known), the Finder Quick Action (GAP, known), preset zones and the "Latest outcome" line (gaps below). |
| Media Toolkit labels non-operation workflows that are not implemented yet | COVERED | (Playwright) "the page opens empty…" ("Not in this version yet: Crop.", the saved default 70 used, an invalid one ignored) and "a copy that expired asks for a retry, and Save as local default stores the settings". `validLocalDefault` is checked by the build: `tests/app-media.test.mjs` › "the Media Toolkit rules are cut from 1.0.190…". |
| Media Toolkit drag and drop imports only native opaque file grants | RESTORED | Vendored Tauri half: `tests/media-toolkit-ui.test.mjs` › "a drop on the window never gives the page a file path". The 30-file limits: `tests/app-media-parity.test.mjs` › "a batch holds at most 30 files, and nothing is added while a job runs". The drop target on and off: (Playwright) "a window drop is added to the batch…". Missing: a drop on a preset zone, a drop on the pinned drop-zone pipeline, and the Windows pixel scale (gaps below). |
| Use settings applies the saved default even when a draft is remembered for that media type | PORTED | `tests/app-media-parity.test.mjs` › "opening a saved default applies it even when a draft is remembered for that media type". |

## audio-tools.mjs

Moved to `tests/audio-tools.test.mjs`. `assets/officekit-audio-tools.js` runs whole in the bundle (`audioCodeSource`), but only its model is called by `ui/wire/audio.js`; the cases on its page half and on the old screen were taken out.

| test name | outcome | where |
|---|---|---|
| the setup checklist shows only what each panel still needs | RESTORED | `tests/audio-tools.test.mjs`, same name. |
| the status line says what is ready, and recording replaces it | RESTORED | `tests/audio-tools.test.mjs`, same name. |
| Related shows the two siblings from the catalogue, at most three, and respects the release | NOT APPLICABLE | `relatedLinks` is not called by the new window: the three tools are separate pages in the sidebar and search, with no Related row. |
| History badges say what made each transcript, and old entries still read | RESTORED | `tests/audio-tools.test.mjs`, same name. |
| the history store keeps the Voice marker, and an older build can still read the entry | RESTORED | `tests/audio-tools.test.mjs`, same name (the store is cut from `legacy/index.html`). |
| a day of dictating never pushes a meeting out of the history, and the total still reads in older builds | RESTORED | `tests/audio-tools.test.mjs`, same name. |
| a silent source is named with what still records, and only a real fault offers Try again | RESTORED | `tests/audio-tools.test.mjs`, same name. |
| an interrupted recording says when it was and how much is safe | RESTORED | `tests/audio-tools.test.mjs`, same name. |
| time, trend and session helpers stay honest about missing data | RESTORED | `tests/audio-tools.test.mjs` › "the recording clock and durations read as time" (`clockText`, `durationText`). `trendPoints`, `fillerChange`, `paceNote` and `sessionRow` are not called any more: Speech Coach is drawn from `ui/data/speech.js`, tested in `tests/app-speech.test.mjs` › "the trend compares like with like and leaves out what was not measured" and "a coach session says one thing to improve, only from its own numbers". |
| the Coaching tab lists corrections in the order said, then fillers as one row, and counts tips honestly | RESTORED | `tests/audio-tools.test.mjs`, same name (without the two `sessionRow` lines, which the new window does not call). |
| the Coaching tab is a fourth result tab, kept out of the notes, with the button count unchanged | PORTED | `tests/app-audio-parity.test.mjs` › "Copy and Download take the tab on screen: coaching has its own text and is never part of the notes". The tab itself and the saved coach id: `ui-tests/audio-real.spec.mjs` › "a meeting recording makes notes, saves them to Saved meetings, and a coached meeting gets a Coaching tab" (Playwright); `tests/app-records.test.mjs` › "meeting notes may carry their coach session and nothing else". |
| views and panels fall back to the first tab of a known tool | NOT APPLICABLE | `viewFor`, `panelFor` and `VIEWS` are not called: each tool is its own page (`spec.custom` in `ui/wire/audio.js`) with its own tabs. |
| each screen keeps to three counted buttons and Choose file… stays in the drop zone | NOT APPLICABLE | Old markup. The button limit is asserted on the new pages by `ui-tests/audio-real.spec.mjs` and `ui-tests/meeting-real.spec.mjs` (`buttonCount` ≤ 3, Playwright). "The module never logs" is kept: `tests/audio-tools.test.mjs` › "the audio module never logs". |
| a coach note left by a recording without a transcript is not given to the next meeting | PORTED | `tests/app-audio-parity.test.mjs`, same name (the page half that did this is not used; `ui/wire/audio.js` does it with `A.pendingCoach`). |

## meeting-result-card.mjs

Moved to `tests/meeting-result-card.test.mjs`. The driver (`assets/officekit-meeting-card.js`) runs whole in the bundle and the card page (`assets/meeting-result.html`, `meeting-result.js`) ships as a side window. The lines that read the old `index.html` now read `ui/wire/audio.js`, `ui/wire/native.js`, `ui/data/native.js` and `scripts/build-app-ui.mjs`.

| test name | outcome | where |
|---|---|---|
| the summary is the first two discussion points as plain text, and action items are counted | RESTORED | `tests/meeting-result-card.test.mjs`, same name. |
| the title is the calendar event, one line and bounded, or the time the recording stopped | RESTORED | same file, same name. |
| a meeting moves the card from finishing to notes to saved, sending counts and the summary only | RESTORED | same file, same name. |
| no speech shows the empty card; a stop without "stopping" (model failure) still gets a card | RESTORED | same file, same name. |
| own notes are made into notes even when nothing was heard | RESTORED | same file, same name. |
| failed notes show the reason, Try again goes back to writing, and a later success saves | RESTORED | same file, same name. |
| Open… runs once and ends the card; Close ends it without reopening; another id is ignored | RESTORED | same file, same name. |
| nothing is shown while the Meeting recorder is in front, and a new recording closes the last card | RESTORED | same file, same name. |
| a call that ends asks once, and only the person stops the recording | RESTORED | same file, same name. |
| Keep recording, a call that returns and a stop in the app all end the question | RESTORED | same file, same name. |
| each step shows the mock's text and at most two buttons | RESTORED | same file, same name. |
| a coached meeting adds "N coaching tips" to the saved card, now or once the notes are saved | RESTORED | same file, same name (the two wiring lines now read `ui/wire/audio.js`). |
| the card page puts text in with textContent only, and the build ships its files | RESTORED | same file, same name (the script tag is now the bundle's `audioCodeSource` call). |
| the native side: content protected, shown without focus, every native start is a meeting, and stops are announced | RESTORED | same file, same name (the three listener lines now read the new wiring). |

## clipboard-panel-dictation-tab.mjs

Moved to `tests/clipboard-panel-dictation-tab.test.mjs`.

| test name | outcome | where |
|---|---|---|
| the main window hands transcripts to the panel in memory only | PORTED | `tests/clipboard-panel-dictation-tab.test.mjs`, same name: `syncPanel` is cut out of `ui/wire/audio.js` and run (newest 50, id, text and time only, empty ones left out, nothing when locked). The Rust lines are unchanged. Also `ui-tests/audio-real.spec.mjs` › "a recording streams its words, saves to History on stop…" (Playwright). |
| the clipboard panel adds a read-only Dictation chip and pastes rows verbatim | RESTORED | same file, same name (Rust, unchanged). |
| the native panel hides pin and delete on the Dictation tab and keeps transcripts off All | RESTORED | same file, same name. The native panel was redrawn (Phase I): pin goes through `canPin`, and a hint row replaced the footer, so the two footer lines became the hint-row lines. The "Search dictation" placeholder is gone (gap below). |

## dictation-native-settings-reapply.mjs

Moved to `tests/dictation-native-settings-reapply.test.mjs` and rewritten: `ui/wire/dictation.js` runs whole on the 1.0.190 stores the build cuts for it, and `smartPref` is cut out of `ui/wire/settings.js`.

| test name | outcome | where |
|---|---|---|
| changing Keep mic ready or Ready sound is saved and sent to native at once | PORTED | `tests/dictation-native-settings-reapply.test.mjs`, same name. Also `ui-tests/settings-dictation-real.spec.mjs` › "the shortcut switch, key, language and smart settings go through 1.0.190's commands" (Playwright). |
| a hold the native side refuses goes back to the saved choice | PORTED | same file, same name. Also `ui-tests/settings-dictation-real.spec.mjs` › "a smart setting the native side refuses is put back and says so" (Playwright, for Faster results). |
| a Ready sound the native side refuses goes back to the saved choice | PORTED | same file, same name. |
| raw audio and dictation settings are re-sent when the licence becomes active | PORTED | same file › "raw audio and dictation settings are sent when the licence becomes active, and not before" and "a locked Mac sends no dictation setting". The new window sends nothing while the licence is checking (1.0.190 sent, was refused, and sent again). The Apple Intelligence line: `ui-tests/settings-dictation-real.spec.mjs` › "Meetings: … a Mac without Apple Intelligence says so" (Playwright). The recordings line is read when Settings › Dictation opens and when raw audio is switched: same file › "turning raw audio on or off reads the recordings line again". |
| a dictation transcript refreshes the raw audio status line | GAP | See below. |

## dictation-ui.mjs

85 tests. Moved to `tests/dictation-ui.test.mjs` (47 tests: the cases that still run shipped code) and ported to `tests/app-dictation-parity.test.mjs` (29 tests). The restored store tests no longer cut `legacy/index.html` by their own patterns: they run the text `dictationCodeSource` and `audioCodeSource` (scripts/build-app-ui.mjs) put into the bundle. "(Playwright)" means the citing spec is in `ui-tests/` and is not part of `node --test`. Old assertions that `index.html` equals `dist-ui/index.html` are dropped everywhere: the old page is no longer shipped.

| test name | outcome | where |
|---|---|---|
| dictation uses native local ASR, Fn, cleanup and paste-back commands | PORTED | app-dictation-parity: "the smart dictation settings and the dictionary vocabulary go to the native side at start", "a finished dictation is cleaned with the dictionary, plain words and per-app choices, saved once, and never claims it was inserted", "the window records and recognises no speech itself: no browser speech or recording API in the app sources" |
| voice transcription and meeting notes are separate routes with a shared local audio importer | RESTORED | dictation-ui: "voice transcription, meeting notes and Speech Coach are registered tools, and the audio importer is bounded natively" (registry and Rust half). The old tab markup is replaced by three tool pages (ui/wire/audio.js). |
| meeting notes are made when a recording stops, so there is no Generate button, and an empty transcript sends nothing | COVERED | (Playwright) audio-real.spec: "a meeting recording makes notes, saves them to Saved meetings, and a coached meeting gets a Coaching tab". The empty-transcript line ("There is no transcript to make notes from yet.", ui/wire/audio.js:290) exists but no test asserts it. |
| a result docks Copy and Download only, and Save, Clear and Optimize audio copy are gone | NOT APPLICABLE | Old dock markup and ids. The result's actions are the page action bar of the new audio pages. |
| dictation reports a missing microphone, model setup progress, and local model cleanup | RESTORED | dictation-ui: "a missing microphone, model setup progress and local model cleanup are reported natively"; the page half is ported as app-dictation-parity: "the setup steps say what is missing: the model, a microphone that is not allowed or not there, and a retry after a failed download". "Check microphone again" is replaced by a re-read every 2 s while a step is open (audio.js schedulePoll). |
| downloaded model inventory failures stay visible and can be retried | PORTED | app-dictation-parity: "a model list that cannot be read says so and offers a retry" |
| the Parakeet dictionary model is listed and counted in size, with no Delete of its own | PORTED | app-dictation-parity: "downloaded models: the Parakeet dictionary model is listed and counted in size, with no Remove of its own", "removing a downloaded model asks first, names the dictionary model it also frees, and keeps the transcripts". Sizes are decimal MB now (1.0.190 divided by 1024²). |
| the Parakeet model card quotes the approved size with the dictionary model | RESTORED | dictation-ui: "the Parakeet model details quote the approved size with the dictionary model"; the text Settings shows is ported as app-dictation-parity: "the model text Settings shows says what 1.0.190 said about languages, fit and size for every model" |
| global appearance preference supports System, Light, and Dark before first paint | COVERED | (Playwright) settings-general-real.spec: "Theme is remembered as 1.0.190 kept it, and the ? menu shows the choice". The assertions on `assets/officekit.input.css` are of the old stylesheet. |
| dictation transcript history persists bounded, local transcripts with reopen and deletion support | RESTORED | dictation-ui, same name |
| transcript retention is opt-in, persists supported periods, and removes expired entries | RESTORED | dictation-ui, same name |
| transcript history keeps opt-in retention in Settings and a Clear all link that asks first | PORTED | app-dictation-parity: "automatic transcript cleanup is set in Settings, says what it will remove, and refuses an unsupported period". Clear all asks first (audio.js:542) but no test asserts it. The hourly refresh is a GAP (6). |
| dictation shortcut enable choice persists across app restarts and explicit disable clears it | RESTORED | dictation-ui, same name |
| saved shortcut restores only after the model and both permissions are ready | PORTED | app-dictation-parity: "a saved shortcut comes back on only when the model is on this Mac and both permissions are granted" |
| native push-to-talk preview updates the live transcript before final transcription | RESTORED | dictation-ui: "the native push-to-talk preview is emitted before the final transcription, and the overlay shows the actual words" (native half; the `finish` pattern follows its new `outcome` argument). The window half is GAP (3). |
| native dictation delivery status preserves complete recovery and never claims confirmed insertion | PORTED | app-dictation-parity: "a finished dictation is cleaned with the dictionary, plain words and per-app choices, saved once, and never claims it was inserted". The message is composed but never shown: GAP (2). |
| dictation screen exposes actual live words and local recent transcript history | RESTORED | dictation-ui: "the native push-to-talk preview is emitted before the final transcription, and the overlay shows the actual words" (overlay half). Old page ids are gone; saving to History is asserted by the finished-dictation test above. |
| dictation offers a persisted modifier-key choice and sends it to the native monitor | RESTORED | dictation-ui: "the native monitor takes the modifier-key choice by id and reads the key state from the event"; the window half is app-dictation-parity: "the saved key goes to the native monitor at start: a modifier, a custom chord, or Left Option when the saved one is unusable" |
| native push-to-talk does not report ready when either event monitor is missing | RESTORED | dictation-ui, same name |
| macOS microphone permission requests TCC without requiring a discovered audio device | RESTORED | dictation-ui, same name |
| dictation records a custom hold-to-talk key chord and validates it natively | RESTORED | dictation-ui: "a custom hold-to-talk key chord is validated natively"; recording it in Settings is (Playwright) settings-dictation-real.spec: "a custom shortcut is recorded with 1.0.190's rules; the dictionary adds and removes words" |
| dictation capture UI and native command accept the same physical key codes | RESTORED | dictation-ui, same name |
| dictation screen exposes model, permissions, shortcut, personal dictionary and notes review | NOT APPLICABLE | Old element ids and classes. The pane is drawn by ui/wire/settings.js (PANE.dictation); the events retry it names is ported as app-dictation-parity: "event setup is all or nothing: a listener that cannot be added removes the ones before it, and a retry connects". |
| dictation explains model language coverage, storage, tradeoffs and licensing | RESTORED | dictation-ui: "the model details and the approved catalog explain language coverage, storage and licensing" |
| the speech model is chosen in Settings › Dictation and the rated pop-up list is gone | NOT APPLICABLE | Old hidden select and `data-gs-model` markup. The model is one select in Settings › Dictation (settings.js modelRows, `data-sk="dict.model"`). |
| first speech-model failures reach the existing Coach and meeting error fields | PORTED | app-dictation-parity: "a dictation error is an error toast: the native text, a first speech-model failure, or a plain fallback". The meeting page also keeps it beside the recorder (audio.js:189, not asserted); the Speech Coach line is replaced by the toast. |
| selecting an installed model keeps its prepare action idle without loading weights | PORTED | app-dictation-parity: "choosing a model that is already on this Mac switches without loading its weights; one that is not is downloaded" |
| a model chosen in Settings updates the language, the details and the downloaded models | PORTED | app-dictation-parity: "a model switched in setup or another window gets the saved language again, and Parakeet goes back to Auto-detect". A change made in Settings › Dictation itself drops the language: GAP (1). |
| the next launch uses the model chosen in Settings, not an older one from local storage | PORTED | app-dictation-parity, same name. Also (Playwright) dictation-real.spec: "the choice in the app's own settings wins over an older one in local storage". |
| startup and downloaded model selection never prepare speech weights | PORTED | app-dictation-parity: "starting up and following a model choice never prepare speech weights" |
| dictation permission status refreshes when OfficeKit returns from System Settings | GAP | GAP (4). The audio pages do read permissions again on window focus (audio.js:97), but the saved shortcut is not turned on after the grant. |
| denied microphone permission opens macOS Microphone Settings from the card action | PORTED | app-dictation-parity: "a denied permission opens its pane in System Settings; one not asked yet asks macOS, and a failure is said beside the recorder" |
| microphone authorization shows progress while the native request is pending | NOT APPLICABLE | The "Requesting…" button label of the old setup card. The new steps are read again when macOS answers (asserted in the test above). |
| enabling a shortcut registers it without preparing speech weights and remembers the request | RESTORED | dictation-ui: "turning the shortcut on before the model is ready is remembered as pending, not failed" (assets/officekit-setup.js half). The enable-and-remember half is (Playwright) settings-dictation-real.spec: "the shortcut switch, key, language and smart settings go through 1.0.190's commands". |
| shortcut toggle shows immediate progress feedback while native command is pending | NOT APPLICABLE | `toggleDictationHotkey` drove `#dictation-hotkey-toggle`, a button 1.0.190 had already removed. The switch is Settings › Dictation's (settings.js dict.on). |
| shortcut toggle shows a visible error notice when the native command fails | NOT APPLICABLE | Same removed button. The Settings switch says "The speech to text shortcut could not be changed." (settings.js:165), as 1.0.190's Settings did (assets/officekit-general-settings.js:245). |
| the Parakeet credit line names the creator, the conversion, the licence and its link (CC BY 4.0) | RESTORED | dictation-ui, same name (the model table in the bundle). The line Settings shows has lost the link: GAP (5). |
| dictation lets users choose supported open local speech models and routes selection natively | RESTORED | dictation-ui: "the open local speech models, translation and the spoken language are routed natively" |
| Settings › Dictation offers the spoken language and the transcript output choices | PORTED | app-dictation-parity: "English translation is applied again only on a model that can translate". The spoken language select is (Playwright) settings-dictation-real.spec: "the shortcut switch, key, language and smart settings go through 1.0.190's commands". |
| the main Tauri window is granted the event capability required by native dictation listeners | RESTORED | dictation-ui, same name |
| personal dictionary persists locally and rejects invalid or ambiguous entries | RESTORED | dictation-ui, same name |
| plain words need no source, stay unique without regard to case and count toward the limit | RESTORED | dictation-ui, same name |
| comma-separated variants become one entry each and skip terms already saved | RESTORED | dictation-ui, same name |
| export writes versioned JSON and import round-trips it, JSON arrays and CSV | RESTORED | dictation-ui, same name |
| import rejects unreadable files and stays within the 256-entry and size limits | RESTORED | dictation-ui, same name |
| dictionary card offers variants, Import and Export as text links, not buttons | NOT APPLICABLE | Old card markup. Import… and Export are links in the new pane too (settings.js `R.links`). |
| personal dictionary fails safely on corrupt storage and storage exceptions | RESTORED | dictation-ui, same name |
| dictation event setup rolls back partial listeners and can retry without restarting the app | PORTED | app-dictation-parity: "event setup is all or nothing: a listener that cannot be added removes the ones before it, and a retry connects" |
| dictation operation errors use the global toast instead of a setup-card alert | PORTED | app-dictation-parity: "a dictation error is an error toast: the native text, a first speech-model failure, or a plain fallback", "a cleanup that fails keeps the raw words in History and says why; a cancelled one is not an error". Also (Playwright) dictation-real.spec: "a push-to-talk failure shows the error toast with Report bug, which opens Help & feedback with the error". |
| meeting-recording failures remain visible beside the recorder after the global toast closes | PORTED | app-dictation-parity: "a recording that cannot start says why beside the recorder, and the button works again" |
| whole meeting recording UI, audio source toggling, and event listeners exist | NOT APPLICABLE | Old ids and handler names. The recorder is ui/wire/audio.js; (Playwright) audio-real.spec: "a meeting recording makes notes, saves them to Saved meetings, and a coached meeting gets a Coaching tab". |
| meeting translation accumulates separately and survives untranslated segments | PORTED | app-dictation-parity: "a meeting translation accumulates beside the transcript and survives segments that have none" |
| audio tools switch through the audio module, and every inline handler is delegated | NOT APPLICABLE | The old delegated-action table. The new window has no inline handlers at all: app-ui-build: "the bundle runs under the app CSP: no eval, no inline handlers, no remote fonts". |
| dictionary replacement targets become a deduplicated, bounded Whisper vocabulary | RESTORED | dictation-ui, same name |
| vocabulary sync calls the native command only in the desktop app and never throws | PORTED | app-dictation-parity: "vocabulary sync never throws when the native command fails, and does nothing outside the desktop app" |
| edits that fix a name or brand become dictionary suggestions immediately | RESTORED | dictation-ui, same name |
| plain lowercase and case-only fixes need a second sighting before they are suggested | RESTORED | dictation-ui, same name |
| capital-only fixes never suggest short words and need three sightings for longer ones | RESTORED | dictation-ui, same name |
| pending sightings and dismissals stay bounded in storage | RESTORED | dictation-ui, same name |
| rewrites, long edits and unrelated word swaps never produce suggestions | RESTORED | dictation-ui, same name |
| suggestions skip known dictionary sources, dismissed pairs and duplicates, and stay bounded | RESTORED | dictation-ui, same name |
| accepting removes one suggestion, and removing an unknown index changes nothing | RESTORED | dictation-ui, same name |
| suggestion storage fails open: corrupt data is ignored and write errors never throw | RESTORED | dictation-ui, same name |
| smart dictation preferences default to cleanup and app context on, field text off | RESTORED | dictation-ui, same name |
| smart dictation preferences persist, reject unknown names and survive broken storage | RESTORED | dictation-ui, same name |
| mic-ready settings default to no ready sound and a 2 s hold, persist and reject other holds | RESTORED | dictation-ui, same name |
| Settings › Dictation shows Ready sound and Keep mic ready under Faster results and sends them to native | RESTORED | dictation-ui: "the mic-ready, context, faster-results and vocabulary commands are registered, and mic-ready is paid"; sending them is app-dictation-parity: "the smart dictation settings and the dictionary vocabulary go to the native side at start". The old row markup is replaced by the pane's rows. |
| per-app settings remember apps newest first, keep choices and reject bad bundle ids | RESTORED | dictation-ui, same name |
| per-app choices are validated and become native modes only when explicit | RESTORED | dictation-ui, same name |
| per-app settings are bounded to 64 apps, sanitize names and survive corrupt or blocked storage | RESTORED | dictation-ui, same name |
| Smart dictation card has the Per app table with dropdowns only and sends the choices to the native cleanup | PORTED | app-dictation-parity: "a finished dictation is cleaned with the dictionary, plain words and per-app choices, saved once, and never claims it was inserted", "the app typed into is remembered only while \"Use the app you are typing in\" is on". The table markup is the pane's (settings.js perapp). |
| cleanup mode and language hint follow the saved preference, the spoken language and the model | PORTED | app-dictation-parity, same name |
| smart dictation card exposes accessible switches and wires cleanup and context to the native commands | RESTORED | dictation-ui: "the mic-ready, context, faster-results and vocabulary commands are registered, and mic-ready is paid"; the wiring is app-dictation-parity: "the smart dictation settings and the dictionary vocabulary go to the native side at start". Old ids and aria attributes are the old card's. |
| rendering the dictionary keeps the native vocabulary in sync and the command is registered | RESTORED | dictation-ui: "the mic-ready, context, faster-results and vocabulary commands are registered, and mic-ready is paid". The sync after an edit is (Playwright) settings-dictation-real.spec: "a custom shortcut is recorded with 1.0.190's rules; the dictionary adds and removes words". |
| history keeps the processing steps with the transcript and drops malformed ones | RESTORED | dictation-ui, same name |
| history steps are bounded and unknown fields are stripped on read | RESTORED | dictation-ui, same name |
| the steps record maps the native result and settings, and is absent without steps | RESTORED | dictation-ui, same name |
| the steps record carries the model, pieces and translation from the native event | RESTORED | dictation-ui, same name |
| a failed attempt record keeps the numbers and kind, and has no text unless the raw text exists | RESTORED | dictation-ui, same name |
| history stores attempts that produced no text, but never an empty finished transcript | RESTORED | dictation-ui, same name |
| word counts name the level that lost words and the history row says so | RESTORED | dictation-ui, same name |
| the failed-attempt event is registered and saves one entry without text | PORTED | app-dictation-parity: "the failed-attempt event saves one entry without text" |
| removed words are found by comparing the raw and smart text, ignoring case and punctuation | NOT APPLICABLE | `dictationRemovedWords` was never called in 1.0.190 and is not in the bundle. The steps view uses `dictationWordDiff`, tested in dictation-ui: "the steps view word diff keeps every raw word, marks what cleanup removed and added, and skips oversized comparisons". |
| the transcript history exposes a steps view with a back link, Escape and exactly two actions | PORTED | app-dictation-parity: "\"How it was made\" shows the transcript as text, never as markup, with a back link and exactly two copy actions", "Esc closes the \"How it was made\" view and claims the key, so the page does not also go back to Tools" |
| editing the transcript re-checks whether Generate meeting notes is offered | COVERED | (Playwright) meeting-real.spec: "notes and transcript are changed where they stand; a changed transcript keeps the notes and offers new ones" |

## image-metadata-ui.mjs

The old page and its client (`/* IMAGE METADATA CLIENT */` in `legacy/index.html`, posting one file to `/api/image/metadata`) do not ship. Strip EXIF is the "Remove location & camera info" step of Resize, convert & compress (`ui/wire/images.js:15`, `ui/data/images.js:13`), run as a file job on the photos chosen through the native selection.

| test name | outcome | where |
|---|---|---|
| EXIF cleanup has a dedicated searchable screen with local-copy and clear states | NOT APPLICABLE | Old markup ids. The screen is a step of Resize, convert & compress now; that the entry opens there is `tests/app-images-parity.test.mjs` › every image catalogue entry opens the page that replaced its 1.0.190 view. |
| metadata cleanup client posts one supported image to the local endpoint and validates output | NOT APPLICABLE | The page no longer uploads a file or receives one back: the engine writes the copies (file job `image-batch`). What the step reports is `tests/app-images.test.mjs` › Remove location says what was found and what is gone, never a coordinate. |
| metadata cleanup refuses unsupported, empty, oversized, malformed and mislabeled files | COVERED | Unsupported and too many: `tests/app-images.test.mjs` › a selection keeps only photos, sorted, and 1.0.190's bounds and messages hold. Size limits and file contents are the engine's now (`tests/test_image_batch_unittest.py`). The attachment checks (type, signature) have nothing to check: no file comes back. |
| tool search route opens the exact metadata cleanup workbench | PORTED | `tests/app-images-parity.test.mjs` › every image catalogue entry opens the page that replaced its 1.0.190 view (`image_exif_strip` → `strip`); also `ui-tests/images-real.spec.mjs` › an old tool name opens on its one step, and Strip EXIF opens on Remove location & camera info (Playwright). |

## image-resize-ui.mjs

Same change: the old resize client (`/* IMAGE RESIZE CLIENT */`, `/api/image/resize` and `/api/images/resize`) does not ship. Resize is a step of Resize, convert & compress.

| test name | outcome | where |
|---|---|---|
| image resize mock describes the dimensions, preservation and download behavior | RESTORED | `tests/image-resize-mock.test.mjs` (the mock is still in `design/mocks/`). |
| resize workbench is searchable and clearly describes limits and preservation behavior | PORTED | Entry: `tests/app-images-parity.test.mjs` › every image catalogue entry opens the page that replaced its 1.0.190 view. The old markup ids are not applicable; "never enlarges" is now "Small photos are never made bigger." (`ui/wire/images.js:141`). |
| single-image resize sends bounded form data and validates attachment dimensions and signature | NOT APPLICABLE | No upload and no attachment: a file job on the chosen paths. The request the page sends is `ui-tests/images-real.spec.mjs` › Resize, convert & compress opens empty, reads photos from the native selection and saves them with 1.0.190's steps (Playwright). |
| batch resize posts at most 50 supported files and accepts only a bounded ZIP | NOT APPLICABLE | No ZIP comes back. The bound is 500 photos now: `tests/app-images.test.mjs` › a selection keeps only photos, sorted, and 1.0.190's bounds and messages hold. |
| resize client rejects unsafe sizes, count, dimensions and malformed attachments before download | COVERED | Count and file types: same `tests/app-images.test.mjs` test. The size is a fixed list (800–3840 px, `ui/wire/images.js:141`), so there is no free number to bound; typed step numbers are clamped (`ui-tests/images-real.spec.mjs` › a number typed into a step is clamped…, Playwright). |
| resize client surfaces the batch pixel-work limit as a clear recoverable error | PORTED | `tests/app-images-parity.test.mjs` › a file job that fails is reported with the engine's own reason, and a cancelled one is told apart. |

## image-text.mjs

`assets/officekit-image-text.js` and `assets/officekit-screenshot-text.js` run whole in the bundle. 26 cases run as before in `tests/image-text.test.mjs`.

| test name | outcome | where |
|---|---|---|
| validResult accepts the route contract, with or without a language | RESTORED | `tests/image-text.test.mjs`, same name |
| validResult refuses every malformed or out-of-bounds reply | RESTORED | same |
| readImageText posts the image as multipart and returns the checked result | RESTORED | same |
| readImageText refuses an empty or oversized image before any request | RESTORED | same |
| readImageText turns every failure into a message fit to show | RESTORED | same |
| summary, languageName and chosenText | RESTORED | same |
| choosing Copy text reads the edited image and shows the strip, the lines and one primary action | RESTORED | same |
| Copy text reads the image as edited now, never the last saved file (P-004) | RESTORED | same |
| while Copy text is on, the strip names it and only it is pressed in the rail | RESTORED | same |
| the editor strip asks the modal tool for its name before the drawing tool | RESTORED | same |
| Copy text with nothing chosen copies all of it; a chosen line copies only that line | RESTORED | same |
| click, ⇧-click and a drag box choose lines; a click on the only chosen line or on empty space clears | RESTORED | same |
| lineAt and linesIn work in image pixels | RESTORED | same |
| G toggles the tool; Esc clears the choice first, then leaves; ⌘C copies while it is on | RESTORED | same |
| the keys leave typing, other modifiers and a selection alone | RESTORED | same |
| no image means no tool | RESTORED | same |
| a hidden editor tab ignores the shortcut and leaves the tool | RESTORED | same |
| an unavailable reader or a failed read shows the message and leaves the tool | RESTORED | same |
| an image with no text says so and keeps Copy text disabled | RESTORED | same |
| an edit after reading makes Copy text read the image again instead of copying stale text | RESTORED | same |
| a read that finishes after the tool was left is dropped | RESTORED | same |
| a clipboard failure is reported, not thrown | RESTORED | same |
| the rail ends with Copy text after Frame, with the scan-frame icon and its G tip | PORTED | `tests/image-text.test.mjs` › the rail ends with Copy text after Frame, with the scan icon and its G tip (against the new editor markup in `ui/wire/screenshot.js`) |
| the strip, the dock group and the shortcut sheet carry Copy text | RESTORED | same name |
| the scripts load in order and ship with the UI | NOT APPLICABLE | There are no script tags: both modules are inside the bundle. That they are used whole is `tests/app-images.test.mjs` › the four 1.0.190 image files are used whole, and the build stops by name when one moves, and the Screenshot Editor's module order is in `tests/screenshot-editor-ui.test.mjs`. |
| the client limits match the Python engine and route | RESTORED | same name |
| choosing any other tool or Remove background ends Copy text | RESTORED | same name |
| the scan-frame icon is available to catalogue entries and the text is never logged | RESTORED (half), NOT APPLICABLE (half) | `tests/image-text.test.mjs` › the read text is never logged. The icon half asserted the old icon table; the new look has its own icons (`tests/app-icons.test.mjs`). |
| Image to text sits under Inspect and routes from its catalogue entry | PORTED | `tests/image-text.test.mjs` › Image to text is a search entry of the catalogue with its OCR keywords; `tests/app-images-parity.test.mjs` › every image catalogue entry opens the page that replaced its 1.0.190 view. The "Inspect" rail group is gone with the rail. |
| Image to text: one Choose image in the drop zone, then Copy text and Download .txt (two buttons) | COVERED | `ui-tests/images-real.spec.mjs` › Image to text reads the image through /api/image-texts, Copy text copies it, and 503 says reading is unavailable; › Image to text with nothing found is read-only and says so (Playwright). The page still has Download .txt and Copy text (`ui/wire/images.js:459`). |
| an iPhone photo keeps its name, and only Image to text offers to open one | RESTORED | same name |

## image-tools-ui.mjs

`assets/officekit-slice-image.js` runs whole in the bundle, but only its model is called: `tests/image-tools-ui.test.mjs` › the new Image tools pages call only what this suite checks lists the fourteen names `ui/wire/images.js` uses and fails when the page starts calling another. The module's page half (`viewMarkup`, `comparisonMarkup`, `bindView`, `dock`, the rendition and metadata builders, `html`) is in the bundle and never called.

| test name | outcome | where |
|---|---|---|
| the register call is the first statement and lists one destination per line | NOT APPLICABLE | The old shell's destination registry. The bundle answers `register` and ignores it. |
| each slice image tool ID routes to the tab and view of the tool that replaced it | PORTED | `tests/app-images-parity.test.mjs` › every image catalogue entry opens the page that replaced its 1.0.190 view |
| the destinations match the image catalogue records one for one | PORTED | same test (the catalogue's image ids equal the routed ids) |
| core destination IDs are not overridden and a second registration is refused | NOT APPLICABLE | The extension hook of the old shell is not in the new UI. |
| view slugs are unique and the groups match the approved rail | NOT APPLICABLE | The Image tools rail was replaced by one page per tool (`ui/specs/specs-img.js`). |
| every view mounts in both the empty and the loaded state and shows at most three buttons (UX-7, QA-1) | NOT APPLICABLE | Old markup. The new pages' button counts are the Playwright sweep's (`ui-tests/sweep.spec.mjs`). |
| the compare result states stay within three buttons in every compare mode (UX-4, UX-7) | NOT APPLICABLE | Old markup; the new Compare page has one Save button in its bar (`tests/app-images-parity.test.mjs` compare tests assert the bar). |
| the dock refuses a fourth button (QA-2) | NOT APPLICABLE | `dock` is not called by the new pages. |
| approved controls from the mock are present in their views (UX-5, UX-8, UX-10, UX-2) | NOT APPLICABLE | Old markup. The collage and compare controls are `ui-tests/images-real.spec.mjs` › Collage builds a live preview…; › Compare images shows the size mismatch and its fix… (Playwright). |
| the single-image views and the EXIF and icon views do not repeat Media Toolkit in an "Also here" row (UX-3) | NOT APPLICABLE | Old markup. |
| the Compare pickers are shown only for a missing image (UX-4) | PORTED | `tests/app-images-parity.test.mjs` › a picker is shown only for a missing image, and a file name is written as text |
| status text is empty on load and the collage and contact-sheet actions sit in the sticky dock (UX-11, UX-1) | NOT APPLICABLE | Old stylesheet; the action bar is the shell's now. |
| the standalone page heading is gone and the section is labelled for assistive tech (UX-15) | NOT APPLICABLE | Old source structure. |
| the data URI result is a block element, so the action dock is not nested in a paragraph (UX-12) | NOT APPLICABLE | Old source structure. |
| rendition operations match the server union and keep identity changes out of the request | NOT APPLICABLE | `renditionOperations` is not called. Rotate, adjust, border and DPI are steps of Resize, convert & compress; their bounds and defaults are `tests/app-images.test.mjs` › step titles cover 1.0.190's step types in its order, and each default is 1.0.190's, and the engine's (`tests/test_image_batch_unittest.py`). |
| rendition form carries the operations, format and optional quality and preview size | NOT APPLICABLE | `buildRenditionForm` is not called (no upload; a file job). |
| metadata requests keep location withheld unless asked | COVERED | `ui-tests/images-real.spec.mjs` › the Photo card reads photo details through a file job, hides the location until Show, and hands a clean copy to Strip EXIF (Playwright); the job is sent `include_location` only on Show (`ui/wire/images.js:223`). |
| collage canvas uses the server formula and refuses oversize layouts before upload | RESTORED | `tests/image-tools-ui.test.mjs`, same name |
| contact sheet pages and form follow the bounds | RESTORED | same |
| comparison, palette and icon pack requests are bounded | RESTORED (palette half NOT APPLICABLE) | `tests/image-tools-ui.test.mjs` › comparison and icon pack requests are bounded. `buildPaletteForm` is not called: colours come with the photo-details job. |
| data URI text is checked against the grammar and size before any request | RESTORED | same name |
| metadata reports are validated and location is only shown when present | NOT APPLICABLE | `parseMetadataReport` is not called; the Photo card reads the `photo-details` job report. Its rows: `tests/app-images.test.mjs` › the Photo card rows are 1.0.190's. |
| palette, comparison and data URI responses are validated | RESTORED (palette half NOT APPLICABLE) | `tests/image-tools-ui.test.mjs` › comparison and data URI responses are validated |
| comparison wording never claims the images are identical | PORTED | `tests/app-images-parity.test.mjs` › no change is said plainly, with no counts, and never as "identical" |
| error states use the server detail text or a fixed message, never raw bodies | RESTORED | same name |
| dynamic values are escaped in every template path (P-011) | PORTED (in part) | The `html` template is not called. The new pages escape with `esc`; a hostile file name on the Compare page is `tests/app-images-parity.test.mjs` › a picker is shown only for a missing image, and a file name is written as text. The other image pages' escaping has no Node test. |
| a saved difference image is decoded from its data URI without fetch, so the packaged CSP is not loosened (DEVOPS-1) | RESTORED | same name |
| the print size and palette CSV helpers produce exact text | NOT APPLICABLE | Neither helper is called. Print size is `ui/data/images.js:110` (centimetres), used by the DPI step; the palette CSV had no caller in 1.0.190 either once the palette moved to the Photo card. |
| every image tool is an ordinary gallery card from the shared tool-card component, not a special family card | NOT APPLICABLE | The old gallery. The new catalogue: `tests/app-catalogue.test.mjs`. |
| the Photo section loads once per photo, clears stale state and keeps the location hidden until Show | COVERED | `ui-tests/images-real.spec.mjs` › the Photo card reads photo details through a file job, hides the location until Show…; › a photo with no camera or date says so (Playwright). A failed read leaves no card (`ui/wire/images.js:223-226`). |
| file-to-URI encoding keeps the shared dock and clears stale copy/save data | COVERED | `ui-tests/images-real.spec.mjs` › Image ↔ data URI encodes through the route, copies the URI and checks pasted URIs as 1.0.190 did (Playwright). The old assertion was a regex on the old source. |
| decode failures stay editable and use the shared action status | COVERED | same Playwright test; the field keeps its text and is marked `aria-invalid` (`ui/wire/images.js:384`, `:392`). |
| a changed Difference result shows the three stat tiles from the approved mock | PORTED | `tests/app-images-parity.test.mjs` › a changed Difference result shows the three counts, and the threshold only in Difference |
| a zero-change result keeps the approved sentence and shows no stat tiles | PORTED | `tests/app-images-parity.test.mjs` › no change is said plainly, with no counts, and never as "identical" |
| difference maps scale to the available width while preserving their pixel grid | NOT APPLICABLE | Old stylesheet and old render routine. |
| the changed region is written as inclusive pixel ranges under the stat tiles | GAP | The new Compare page never shows the region. See Gaps. |
| a size mismatch shows the approved dock with Save disabled, within three buttons | PORTED | `tests/app-images-parity.test.mjs` › a size mismatch waits for a choice with Save off, in every mode, and shows no threshold |
| the threshold slider sits outside the compare result, so a re-render cannot drop its focus | NOT APPLICABLE | The old re-render replaced one element; the new page redraws differently. Where the threshold shows is the two tests below. |
| the compare view binds its threshold readout and shows the slider only in Difference mode | PORTED | `tests/app-images-parity.test.mjs` › a changed Difference result shows the three counts, and the threshold only in Difference |
| a size mismatch keeps the threshold slider hidden even in Difference mode | PORTED | `tests/app-images-parity.test.mjs` › a size mismatch waits for a choice with Save off, in every mode, and shows no threshold |
| a mismatch that arrives after a comparable result hides the slider without a click (QA-13) | PORTED | `tests/app-images-parity.test.mjs` › a mismatch that arrives after a comparable result replaces it, and its threshold goes |
| a failed comparison clears stale output and keeps an accessible dock with saving disabled | PORTED | `tests/app-images-parity.test.mjs` › a failed comparison clears the last result, says why as an alert and keeps Save off |
| the workbench stylesheet hides the rail below 761 px and shows the menu | NOT APPLICABLE | The rail is gone. |

`tests/app-images-parity.test.mjs` also has › before two images are chosen nothing is compared and Save is off, which no parked case named.

## markdown-view-ui.mjs

`assets/officekit-markdown-view.js` runs whole in the bundle; the page is `ui/wire/editors.js`. `tests/markdown-view-ui.test.mjs` keeps the model's cases and › the Markdown editor page calls only what this suite checks. The old tests of the page ran the old DOM; they are ported to the new page code in `tests/app-markdown-parity.test.mjs` or covered by `ui-tests/editors-real.spec.mjs`.

| test name | outcome | where |
|---|---|---|
| requests and helpers follow the contract | RESTORED | `tests/markdown-view-ui.test.mjs`, same name |
| the render response is checked before it reaches the page | RESTORED | same |
| no Markdown view code writes HTML into the page | RESTORED | same |
| blocks become DOM with text only: links are spans with a tooltip, images are labels | RESTORED | `tests/markdown-view-ui.test.mjs` › blocks become DOM with text only: links are spans that keep their address aside, images are labels |
| the bar has exactly three buttons and the Download dialog two | PORTED | Bar: `tests/app-markdown-parity.test.mjs` › an empty draft shows the start line with its two links, and Write Markdown / Paste HTML is a two-way switch (Copy, Export HTML or PDF…, Save .md). Empty draft: › Download does not open for an empty draft, and a PDF that fails is explained and never saved. The sheet's Cancel and Download are `ui/wire/editors.js:122`. |
| the Download dialog is a native modal dialog and returns focus to Download… however it closes | NOT APPLICABLE | The native `<dialog>` was replaced by the shell's shared sheet (`ui/proto/core.js:680`, `ui/proto/polish.js:59-70`). Focus return for that sheet is not asserted by any test found. |
| Download writes an HTML page or a PDF with the chosen options | COVERED | `ui-tests/editors-real.spec.mjs` › Markdown: Download saves the API's full HTML page or the Documents to PDF answer (Playwright); failures: `tests/app-markdown-parity.test.mjs` › Download does not open for an empty draft, and a PDF that fails is explained and never saved |
| ⌘-click opens a link through the native command only with the modifier and a safe address | PORTED | `tests/app-markdown-parity.test.mjs` › a link opens in the browser only on ⌘-click and only with a safe address |
| the unsaved guard asks only while the draft differs from what was saved | PORTED | `tests/app-markdown-parity.test.mjs` › a reload asks only while the draft differs from what was saved, and a cancelled save keeps it unsaved |
| Copy copies the Markdown, or the HTML on the HTML tab | COVERED | `ui-tests/editors-real.spec.mjs` › Markdown: the draft renders through the API, textContent only, the latest answer wins; Copy holds the draft or the HTML (Playwright); `tests/app-markdown-parity.test.mjs` › Copy with nothing written copies nothing and says so |
| Full page on the HTML tab re-renders the whole page and Copy copies what is shown | PORTED | `tests/app-markdown-parity.test.mjs` › Full page re-renders the whole page, and Copy on the HTML tab copies what is shown |
| shortcuts, the file limit and the link and image notes are in the ⓘ popover only | NOT APPLICABLE | The copy moved: the keys are a line under the editor (`ui/wire/editors.js:169`), the file limit and the link and image notes are the page's ⓘ tip (`ui/wire/editors.js:190`). The same facts are said; "only in the popover" no longer holds by design of the new page. |
| shortcuts wrap the selection or prefix the lines | PORTED | `tests/app-markdown-parity.test.mjs` › ⌘B, ⌘I and ⌘K wrap the selection; ⌘⇧7 and ⌘⇧8 prefix the lines; other keys are left alone |
| outline rows move the cursor and Insert table of contents sends a code-point cursor | PORTED | `tests/app-markdown-parity.test.mjs` › an outline row puts the cursor at the start of its heading's line; › Insert table of contents sends a code-point cursor, says inserted or updated, and refuses an empty draft |
| an outline with no headings says so and an empty draft clears the output | PORTED | `tests/app-markdown-parity.test.mjs` › an outline with no headings says so, and an empty draft clears the preview and the reading time |
| render errors and over-size drafts show a message instead of a preview | COVERED | `ui-tests/editors-real.spec.mjs` › Markdown: a refused or unreachable render shows the 1.0.190 message; over 1 MB is not sent (Playwright); the messages: `tests/markdown-view-ui.test.mjs` › the draft limit and the messages the page shows are 1.0.190's |
| an empty draft shows the approved line with its two links | PORTED | `tests/app-markdown-parity.test.mjs` › an empty draft shows the start line with its two links, and Write Markdown / Paste HTML is a two-way switch |
| Write Markdown / Paste HTML is a segmented toggle and the file bar has no checkbox | PORTED | same test |
| Paste HTML converts into the editor and reports what was removed | PORTED | `tests/app-markdown-parity.test.mjs` › Use in editor sends nothing for empty HTML, asks before it replaces an unsaved draft, and reports what was removed; also `ui-tests/editors-real.spec.mjs` › Markdown: Paste HTML converts through the API… (Playwright) |
| opening a file checks its type, size and encoding, and asks before replacing unsaved work | COVERED | `ui-tests/editors-real.spec.mjs` › Markdown: Open file checks type, size and UTF-8, asks before replacing a draft, and Save .md marks it saved; Quit asks only while unsaved (Playwright) |
| Use in editor asks before it replaces an unsaved draft | PORTED | `tests/app-markdown-parity.test.mjs` › Use in editor sends nothing for empty HTML, asks before it replaces an unsaved draft, and reports what was removed |
| presets open the HTML tab, Paste HTML or the outline | PORTED | `tests/app-markdown-parity.test.mjs` › each Markdown entry opens on its own part of the editor |
| the Markdown view sits after Find in the strip and every catalogue entry has a destination | PORTED | `tests/markdown-view-ui.test.mjs` › the Markdown tools are one browsed editor and three search entries, each with a page in the new UI. The strip order is the old Developer strip and is not applicable. |
| every shell open call carries the same deprecation allowance | RESTORED | same name |

## screenshot-autocrop.mjs

Moved to `tests/screenshot-autocrop.test.mjs` (29 tests). `assets/officekit-screenshot-autocrop.js` and `assets/officekit-screenshot-remove-bg.js` run whole in the bundle (`SCREENSHOT_MODULES`, `scripts/build-app-ui.mjs`).

| test name | outcome | where |
|---|---|---|
| a window capture: clear edges around the content are trimmed as shadow | RESTORED | `tests/screenshot-autocrop.test.mjs`, same name |
| the soft, part-transparent shadow is border, while the opaque window edge is content | RESTORED | same file, same name |
| a plain margin with slight noise is trimmed as a border, to the pixel | RESTORED | same file, same name |
| one stray pixel in a border line does not stop the trim, but a hairline across it does | RESTORED | same file, same name |
| a margin that wraps a corner is trimmed on both sides, and a clear edge needs no neighbour | RESTORED | same file, same name |
| a flat strip of content touching one edge (a title bar, a solid panel) is not taken for a margin | RESTORED | same file, same name |
| nothing to trim, a gradient edge, one plain colour or a sliver left all return null | RESTORED | same file, same name |
| bad input returns null rather than throwing | RESTORED | same file, same name |
| a box from a scaled scan is widened to whole image pixels and clamped | RESTORED | same file, same name |
| Auto scans the image as it is now, switches to Crop and proposes the content as the pending crop | RESTORED | same file, same name |
| a plain border reads as such, and an image with no border says so and proposes nothing | RESTORED | same file, same name |
| a large image is scanned at 4096 px on its longer side and the box is widened back to image pixels | RESTORED | same file, same name |
| a result that went stale while scanning (undo, a new edit or another image) is dropped | RESTORED | same file, same name |
| Auto runs one scan at a time, shows busy, and clears it after | RESTORED | same file, same name |
| Auto without an image, or when the render fails, says so and leaves the image alone | RESTORED | same file, same name |
| Auto leaves Remove background first, so its subject overlay does not sit over the crop | RESTORED | same file, same name |
| the Auto chip runs Auto; Shift+C runs it from any tool and keeps C for the Crop tool | RESTORED | same file, same name |
| the Crop strip leads with the Auto chip, and the shortcut sheet lists Shift+C | PORTED | `tests/app-screenshot-parity.test.mjs`, same name (markup is `ui/wire/screenshot.js` now; keys are `.kc` spans, not `<kbd>`) |
| the Auto crop script ships and loads after the editor scripts it calls | RESTORED | `tests/screenshot-autocrop.test.mjs` › "the Auto crop script ships in the app bundle and runs after the editor scripts it calls" (script tags replaced by the bundle's module order, checked on the build's own output) |
| Remove background reads the image through the editor, never the last saved (framed or lossy) file | RESTORED | same file, same name |
| Panel finds the card under a click, even a click on its text | RESTORED | same file, same name |
| a click on the page itself, a sliver, or bad input finds no panel | RESTORED | same file, same name |
| with Panel on, a click in Crop proposes the card; a drag, Panel off or another tool does not | RESTORED | same file, same name |
| Panel scans a large image at 1600 px and widens the card back to image pixels | RESTORED | same file, same name |
| a Panel result that went stale while scanning is dropped, and Auto turns Panel off | RESTORED | same file, same name |
| a click just inside a card's corner still finds the card | RESTORED | same file, same name |
| a Panel result is dropped when another tool is picked or Panel is turned off while scanning | RESTORED | same file, same name |
| Remove background counts one subject, not all of them together | RESTORED | same file, same name |
| Panel without an image says so; Shift+P turns Panel on from any tool and leaves Remove background | RESTORED | same file, same name |
| the Crop strip has Panel beside Auto with its hint, the shortcut sheet lists Shift+P, and switches keep their size | PORTED | `tests/app-screenshot-parity.test.mjs` › "the Crop strip has Panel beside Auto with its hint, and the shortcut sheet lists Shift+P". The "switches keep their size" half was two rules of the old Tailwind stylesheet (`assets/officekit.input.css`, 28 px strip controls and a daisyUI `.toggle`); the new strip has neither, its Shadow switch is a plain checkbox (`.se-check`, `ui/screenshot-editor.css`). |
| Remove background hands a whole-image subject to Panel instead of cutting it | RESTORED | same file, same name |

## screenshot-editor-canvas-ui.mjs

Deleted. All three asserted the old stylesheet (`design/officekit-tokens.css`, `assets/officekit.input.css`).

| test name | outcome | where |
|---|---|---|
| the preview canvas token is defined for light and dark, so the dark theme no longer falls back to light | PORTED | `tests/app-screenshot-parity.test.mjs` › "the preview surface is drawn from colours that exist in light and in dark" (the surface is `.wsurface`, a checkerboard of `--raised` and `--card`; `--ok-canvas` is gone) |
| the dark canvas gets a dot grid and the image a shadow | NOT APPLICABLE | The dark-only dot grid is replaced by the prototype's checkerboard surface in both themes (`.wsurface`, `ui/screenshot-editor.css`). The image shadow is kept and asserted in the ported test above. |
| the Save format menu opens upward, opaque, wide enough for its longest label | PORTED | `tests/app-screenshot-parity.test.mjs` › "the Save format menu opens upward on the opaque popup surface and never wraps a label" (`.se-up`, `.sepop`, `.se-list`; min-width is 200 px with `white-space:nowrap`, was 13rem) |

## screenshot-editor-ui.mjs

Moved to `tests/screenshot-editor-ui.test.mjs` (13 tests). It reads only the cut the build takes from `legacy/index.html` (`/* SCREENSHOT EDITOR CLIENT START */` … `let currentExtractedData`), which runs whole in the bundle. The markup cases are ported to `ui/wire/screenshot.js`.

| test name | outcome | where |
|---|---|---|
| screenshot editor is discoverable and provides accessible paste, preview, edit, undo and export controls | PORTED | `tests/app-screenshot-parity.test.mjs` › "the editor is a catalogue tool and its page has the paste, preview, edit, undo and export controls" and "every element the 1.0.190 editor code looks up by id is in the new markup" (the old `screenshot_editor: { tab }` route is `ui/tools.json` + `custom: "screenshot-editor"` now) |
| empty state shows one counted button, Choose image, and nothing else | PORTED | `tests/app-screenshot-parity.test.mjs` › "the empty editor shows Capture and Choose image in the drop zone, Paste as a link, and no rail, strip or canvas". Changed on purpose: Capture is a second button now ("Capture part of the screen", `ui/wire/screenshot.js:23`), still in the drop zone and under the limit of three. |
| loaded editor shows Copy, Save and the image menu, never more than three counted buttons | PORTED | `tests/app-screenshot-parity.test.mjs` › "the loaded editor shows Copy and Save in its bar; crop, subject and Copy text actions start hidden with one button each" (the image menu is a text link now, so two counted buttons, not three) |
| Save and its format caret are one counted button and the Save menu offers the four formats | PORTED + RESTORED | markup: `tests/app-screenshot-parity.test.mjs` › "Save and its format caret are one button, and the Save menu offers the four formats with PNG chosen"; page code: `tests/screenshot-editor-ui.test.mjs` › "the editor keeps the chosen save format for the session and Save exports in it" |
| image menu holds replace, rotate both ways and clear, and the top row holds undo, redo and zoom | PORTED | `tests/app-screenshot-parity.test.mjs` › "the image menu holds replace, rotate both ways and clear, and the top row holds undo, redo, zoom and fit" |
| the rail, the options strip and the dock are shown and hidden with the hidden attribute | PORTED + RESTORED | markup and CSS: `tests/app-screenshot-parity.test.mjs` › "the shell, the rail, the file bar and the bar start hidden by attribute, and the stylesheet honours it"; page code: `tests/screenshot-editor-ui.test.mjs` › "the editor shows and hides its parts with the hidden attribute, never a class". The old-stylesheet negatives (no forced inline-flex, no 66vh cap) have nothing to refer to in `ui/screenshot-editor.css`. |
| the editor drops the More menu, Pan, Delete selected and the annotation list from its markup | PORTED | `tests/app-screenshot-parity.test.mjs` › "the editor has no More menu, Pan tool, Delete selected button, annotation list or shortcut picker" |
| the screenshot shortcut picker lives in Settings › Screenshots, next to the capture bar | COVERED | (Playwright) `ui-tests/settings-mac-real.spec.mjs` › "Screenshots: the capture bar as saved, and each change through capture_bar_settings_save" picks the shortcut in Settings › Screenshots and sees `screenshot_shortcut_configure {choice: 2}`. The "not in the editor" half is in the ported "…or shortcut picker" test above. The old row markup (`.ok-gs-row`, `#screenshot-shortcut`) is replaced by `ui/wire/settings.js:462` (`SHOT`, key `shot.shortcut`). |
| screenshot editor controls expose hover tooltips and shape menus use an opaque theme surface | PORTED (and a GAP) | `tests/app-screenshot-parity.test.mjs` › "every control in the rail, the top row and the strip says what it is on hover". GAP 1 below: the reason a disabled Remove background button gives is no longer shown. |
| the client counts a rotate like the engine: one full pass of work, quarter_turns 1 to 3, sides swap only for odd turns (ARCH-1) | RESTORED | `tests/screenshot-editor-ui.test.mjs`, same name |
| screenshot client sends original bytes and ordered operations to the authenticated local API | RESTORED | same file, same name |
| screenshot client rejects invalid file, operation bounds, formats, MIME, signatures and output limits | RESTORED | same file, same name |
| screenshot client accepts a WebP response by MIME type and RIFF/WEBP signature, and names the .webp file | RESTORED | same file, same name |
| the client validator accepts line breaks in text, caps them at twenty lines and still rejects other control characters | RESTORED | same file, same name |
| clipboard is read only after the explicit user action and editor cleanup releases image resources | RESTORED | same file, same name |
| native screenshot paste converts a bounded Tauri clipboard image to a PNG file | RESTORED | same file, same name |
| native screenshot paste rejects excessive dimensions before reading RGBA and keeps the browser fallback | RESTORED | same file, same name |
| native screenshot copy writes image pixels to Tauri clipboard and closes native resources | RESTORED | same file, same name |
| screenshot copy falls back to browser clipboard and reports empty clipboard as no image | RESTORED | same file, same name |
| Tauri registers only the explicit native image clipboard permissions used by screenshot editing | RESTORED | same file, same name. The exact list gained `core:window:allow-internal-toggle-maximize`, which the redesign's top bar added in 79c9537 (also asserted by `tests/app-shell.test.mjs`); it is still an exact list. |
| the options strip has a markup slot for every control in the STRIP table, and blur has no strength slider | PORTED | `tests/app-screenshot-parity.test.mjs` › "the options strip has a slot for every control in the editor STRIP table, and blur has no strength slider" (runs `assets/officekit-screenshot.js` for the table) |

## screenshot-frame.mjs

Moved to `tests/screenshot-frame.test.mjs` (21 tests). `assets/officekit-screenshot-frame.js` runs whole in the bundle; the page-code cases read the build's cut of `legacy/index.html`.

| test name | outcome | where |
|---|---|---|
| the strip offers None and the eight gradients as radio swatches, None first | RESTORED | `tests/screenshot-frame.test.mjs`, same name |
| the swatch gradients match the engine presets | RESTORED | same file, same name |
| choosing a swatch sets the frame operation that Copy and Save append; None removes it | RESTORED | same file, same name |
| padding, corners and shadow change the frame and show which is chosen | RESTORED | same file, same name |
| a frame change makes an earlier saved file out of date, and is not an undo step | RESTORED | same file, same name |
| with no image open, the frame controls change nothing | RESTORED | same file, same name |
| the last choice is remembered and opening the Frame tool on the next image applies it | RESTORED | same file, same name |
| a remembered None leaves the next image without a frame when the tool opens | RESTORED | same file, same name |
| opening the tool keeps a frame the image already has | RESTORED | same file, same name |
| unreadable or blocked storage falls back to the defaults and the frame still works | RESTORED | same file, same name |
| reset clears the frame for a new or cleared image | RESTORED | same file, same name |
| the preview puts the gradient behind the canvas, padded by the share of its longer side | RESTORED | same file, same name |
| the preview follows shadow off and None | RESTORED | same file, same name |
| the file bar reads the framed size while a frame is on | RESTORED | same file, same name |
| framed size and corner radius follow the engine rules | RESTORED | same file, same name |
| Copy and Save append the frame as the last operation, after the marks or a full-image crop | RESTORED | same file, same name |
| the client validator takes a frame only as the last edit, and one- or two-point sized stamps | RESTORED | same file, same name |
| the API client sends a frame operation | RESTORED | same file, same name |
| the rail has a Frame button under Remove background, and the strip has the frame and stamp size controls | PORTED | `tests/app-screenshot-parity.test.mjs` › "the rail has Frame after Remove background and the five stamps; the strip has the frame and stamp size controls" (the rail's tip is `title` now, not `data-tip`) |
| the bottom bar still shows only Copy and Save with a frame on | PORTED | `tests/app-screenshot-parity.test.mjs` › "the bar still shows only Copy and Save with a frame on: the Frame tool adds no button" |
| the frame script ships with the UI and loads after the editor | RESTORED | `tests/screenshot-frame.test.mjs` › "the frame script ships in the app bundle and runs after the editor" (script tags replaced by the bundle's module order; the page-code and workspace assertions are unchanged) |
| the exact render keeps its unframed PNG with the edits it was made from, apart from what Save writes | RESTORED | same file, same name |
| Clear drops the cached preview render along with the last export (CR-3) | RESTORED | same file, same name |

## capture-bar-privacy-settings.mjs

The old card (`assets/officekit-capture-bar.js`) is still copied to `dist-ui/assets` but no page loads it. Settings › Screenshots › Capture bar is `PANE.screenshots` in `ui/wire/settings.js`, on the prototype's rows (`ui/proto/parity-settings.js`).

| test name | outcome | where |
|---|---|---|
| the Privacy group follows Behaviour with the mock rows, labels and help text | PORTED | `tests/app-capture-bar-parity.test.mjs` › the Privacy group follows Behaviour with the same rows, labels, help text and mask styles |
| the Privacy group adds no counted buttons (AGENTS.md button limit) | PORTED | `tests/app-capture-bar-parity.test.mjs` › the Capture bar card adds no counted buttons (AGENTS.md button limit) |
| the saved privacy values show, and the defaults show for settings without a privacy block | PORTED | `tests/app-capture-bar-parity.test.mjs` › the saved privacy values show, and the defaults show for settings without a privacy block |
| each Privacy control saves only its own field, and the other privacy values are kept | PORTED | `tests/app-capture-bar-parity.test.mjs` › each Privacy control saves only its own field, and the other privacy values are kept |
| an unknown mask style is never sent | GAP (minor) | The new pane sends whatever the select holds (`ui/wire/settings.js:717`). See Gaps. |
| the Privacy rows are disabled with the rest while the bar is off | PORTED | The new pane does not draw them while the bar is off (1.0.190 hid the same block). `tests/app-capture-bar-parity.test.mjs` › the Screenshots pane shows the choices and values 1.0.190's card showed: off, older settings without privacy (and: off, dropped convert format saved). Also `ui-tests/settings-mac-real.spec.mjs` › Screenshots: the capture bar as saved, and each change through capture_bar_settings_save (Playwright). |

## capture-bar-settings-parity.mjs

| test name | outcome | where |
|---|---|---|
| the fixture covers every scenario | PORTED | `tests/app-capture-bar-parity.test.mjs` runs one test per scenario in `tests/helpers/capture-bar-render.mjs` and reads its fixture entry; a missing entry fails that test. |
| the Capture bar card renders the same nodes as before the shared row builder: on, privacy saved, no pipelines | PORTED | Node-for-node markup of the old card is not applicable (the rows are the prototype's now). The choices, chosen values, switches and help lines are compared with the same fixture: `tests/app-capture-bar-parity.test.mjs` › the Screenshots pane shows the choices and values 1.0.190's card showed: on, privacy saved, no pipelines |
| …: off, older settings without privacy | PORTED | same file › …: off, older settings without privacy |
| …: on, pipelines listed, saved pipeline chosen | PORTED, with one GAP | same file › …: on, pipelines listed, saved pipeline chosen. The pipeline name's escaping is not asserted: see Gaps (pipeline name not escaped). |
| …: on, pipelines listed, deleted pipeline saved | PORTED | same file › …: on, pipelines listed, deleted pipeline saved |
| …: off, dropped convert format saved | PORTED | same file › …: off, dropped convert format saved |
| the comparison still catches a changed attribute value, a missing attribute and changed text | NOT APPLICABLE | A self-test of the old attribute-order comparison, which is not used any more. |
| the card builds its rows with the shared builder instead of its own copies | NOT APPLICABLE | Asserts the old script's structure. The new pane builds rows with `R.tg` / `R.sel` over the prototype's `srow` (`ui/wire/settings.js:22-33`). |
| the builder loads before the Capture bar card and both ship in the packaged UI | NOT APPLICABLE | `dist-ui/index.html` loads only `assets/officekit-app.js`; the pane is inside the bundle. |

Three more tests were added while porting, for behaviour of the old card that no parked test named: `the other controls send what 1.0.190 sent: sources, auto action, close delay, kept days and corner`, `turning the bar on with no source chosen also turns on macOS screenshots` and `a refused save puts the saved value back and says why`.

## main-window-glass.mjs

The new main window never asks for glass: nothing in `ui/` or the bundle calls `window_glass_place`, `dist-ui/index.html` does not load `officekit-window-glass.js` (it is still copied to `dist-ui/assets`), and no stylesheet the window loads has a `data-window-glass` rule. All eleven tests fall under one gap.

| test name | outcome | where |
|---|---|---|
| only clear, tinted and solid are levels; anything else keeps the opaque page | GAP | Main window glass, see Gaps. The module is not loaded by any page, so the test is not restored. |
| the native window follows the page theme, light unless the page is dark | GAP | same |
| placing asks window_glass_place with the page theme and styles for the answer | GAP | same |
| no shell, a failed call or an unknown answer keeps the opaque page | GAP | same |
| when the theme changes while a call is out, the newer answer wins | GAP | same |
| the main window loads the script and the build ships it | GAP | same |
| every ink on the window glass keeps 4.5:1 at both levels on the worst wallpaper | GAP | same (the glass tints and inks were in `assets/officekit.input.css`, which the main window no longer loads) |
| Tinted lets less of the wallpaper through than Clear | GAP | same |
| Tinted panes let less of the wallpaper through than Clear panes | GAP | same |
| panels and cards are glass panes; inputs, menus and editors stay solid | GAP | same |
| Solid and no glass are not styled at all, so they are today's page | GAP | same |

## Gaps

Every behaviour 1.0.190 had and the new UI does not, found while migrating. Nothing here was fixed and no failing test was written.

### Media, audio and meetings

- **Media Toolkit: clipboard monitoring (known).** `media-toolkit-ui.mjs` › "media workbench exposes manual automation controls…" asserted the Clipboard monitoring opt-in, "changed clipboard images are optimized locally", "Bypass next clipboard item", `media_clipboard_revision` and the `officekit.media.clipboardAutomation` preference. `ui/wire/media.js` has only the ⌃⇧C shortcut (lines 149-202, 440-441). Being restored in a separate change.
- **Media Toolkit: Finder Quick Action (known).** The same old test asserted the install and remove controls and `media_finder_action_status` / `_install` / `_remove`. `ui/wire/media.js` autoHTML (lines 428-444) has no Finder section. Being restored in a separate change.
- **Media Toolkit: preset zones are gone.** The old tests asserted `#media-toolkit-zone-list`, `#media-toolkit-zone-create`, `/api/media-preset-zones`, `renderPresetZones`, "Enable for session", "Use preset", `data-zone-id` and `selection.presetZoneId ? handlePresetZoneDrop`: named drop areas, each tied to a saved pipeline, where a drop runs that pipeline at once. `ui/wire/media.js` never calls `/api/media-preset-zones`, and line 106 always sends `targets:[]` to `media_toolkit_drop_set_enabled`, so the shell has no zone to report. A user who set zones up in 1.0.190 can no longer see, use or remove them. `docs/parity/README.md` lists preset zones as part of what Automations "still draws"; the Automatic tab is real now and does not have them.
- **Media Toolkit: saved pipelines cannot be seen, run on a batch or deleted, and a drop no longer runs the pinned one.** The old tests asserted "Save paused pipeline", `api/media-pipelines`, `pinnedPipelineForTrigger`, and for a window drop `readSelectionManifest → ensurePipelineMatchesSelection → selectPinnedPipeline` (a pipeline pinned to the `drop-zone` trigger ran on the dropped files, and "The pinned pipeline does not match every dropped file." refused a mismatch). In `ui/wire/media.js` a recipe is made silently for a watched folder or for ⌃⇧C (`autoRecipe`, lines 399-404) and is never listed; Prepare runs one operation per kind (`operationsFor`, lines 208-214); `dropped` (lines 84-88) always appends to the batch and never reads the `drop-zone` trigger; only the `clipboard` trigger is read (line 155). Multi-step runs on chosen files and the drop-to-run pipeline are lost, and pipelines saved in 1.0.190 stay in the store with no way to delete them.
- **Media Toolkit: the drop target is not scaled on Windows.** The old test asserted `devicePixelRatio` and the comment "macOS AppKit and GTK report logical points; Windows WebView2 uses physical client pixels" (1.0.190 multiplied the rectangle by the pixel ratio on Windows). `ui/wire/media.js` syncDrop (lines 101-107) sends `getBoundingClientRect()` as is. On a scaled Windows display the native drop target would be smaller than, and offset from, the page. macOS is not affected. Low confidence that Windows ships; `src-tauri/src/lib.rs` still has Windows branches.
- **Media Toolkit: "Latest outcome" is worked out but never shown.** The old test asserted "Latest outcome" on the Automations view. `ui/wire/media.js:254` sets `R.latest` after every run and nothing reads it (the prototype's line is in `ui/proto/parity-fix-img.js:501` only). Minor: the result is on Prepare and in the notification; the line is dead code.
- **Settings › Dictation: the saved-recordings line is not read again when a dictation finishes.** `dictation-native-settings-reapply.mjs` › "a dictation transcript refreshes the raw audio status line" asserted `handleNativeDictationTranscript` calls `refreshDictationRawAudioStatus()`. In the new window `readRaw` (`ui/wire/settings.js:153`) runs only when the pane opens (line 98) and when the raw-audio switch changes (line 211); `onTranscript` (`ui/wire/dictation.js:101-124`) does not ask for it, and the pane's redraw on a dictation change (`ui/wire/settings.js:61`) redraws the old text. With Settings › Dictation open and "keep raw audio" on, the count, size and expiry stay stale until the pane is opened again. Minor. Closed 2026-12-25 by 7d485be: `tests/app-gaps-dictation-settings.test.mjs` › "Settings reads the saved-recordings line again after each dictation, and redraws only the open Dictation pane"; `ui-tests/gaps-dictation-settings.spec.mjs` › "with Settings › Dictation open, the saved-recordings line counts the recording a dictation just left".
- **Clipboard panel: the Dictation tab's search field no longer says "Search dictation" (native, minor).** `clipboard-panel-dictation-tab.mjs` asserted `"Search dictation"` in `src-tauri/macos-global.swift` and the read-only footer text. After the Phase I redraw the placeholder comes from the panel content only (`src-tauri/src/global_clipboard.rs:789`, "Search clipboard history") on every tab; the footer became a hint row, which does leave Pin and Delete out on the read-only tab (asserted in the restored test). Still open (looked at 2026-12-25): the Rust side sends one placeholder for the whole panel and the tabs are switched in Swift, so this is not a text change there. 1.0.190 chose the text in Swift (`selectedChip == "dictation" ? "Search dictation" : content.placeholder`); the redrawn panel needs the same where it sets the placeholder and where the tab changes (`src-tauri/macos-global.swift`, `setPlaceholder`). Closed 2026-12-25 by 7b1cc81: `tests/clipboard-panel-dictation-tab.test.mjs` › "the search hint reads "Search dictation" while the Dictation tab is chosen"; run on the real panel in `tests/macos-launcher-tests.swift` ("On the Dictation tab the hint says what is searched") and as `globalPickerPlaceholder` in `tests/macos-global-logic-tests.swift`.

### Dictation

- **(1) Changing the speech model in Settings › Dictation forgets the spoken language.** Old test "a model chosen in Settings updates the language, the details and the downloaded models" (the dd70f94 fix: "keeps the chosen language between Whisper models") chose Tamil on Whisper Medium, switched to Whisper Small in Settings and expected Tamil to be sent to the new model and still shown. New UI: `setModel` in ui/wire/settings.js:286-289 sets the language to Auto-detect in the state and in local storage (`officekit.dictation.language`) and sends `dictation_set_spoken_language {language:'auto'}` on every model change. Its comment cites 1.0.190's `selectDictationModel`, but 1.0.190's Settings changed the model through `changeModel` (assets/officekit-general-settings.js:306), which left the language alone. The other two parts of the fix are kept: a launch uses the model saved in the app settings (ui/wire/dictation.js:78-81), and a model changed in setup or another window gets the saved language again (dictation.js:83-89). Why it matters: a person who dictates in Tamil and tries another Whisper model silently goes back to Auto-detect, and has to notice and choose the language again. Closed 2026-12-25 by 08d1a98: `tests/app-speech-models.test.mjs` › "changing the model in Settings keeps a spoken language the new model takes, and goes back to Auto-detect for one it does not".
- **(2) The outcome of a push-to-talk paste is never shown in the window.** Old test "native dictation delivery status preserves complete recovery and never claims confirmed insertion" read the message from the page (`#dictation-transcript-status`): the target app changed, paste permission is required, paste failed. New UI: ui/wire/dictation.js:114-118 composes the same four messages and passes them to `say()` (dictation.js:25), which stores them in `DX.status`; nothing reads `DX.status` (only errors become a toast). The messages still say "Your complete transcript is preserved here; use Copy text", but there is no "here". The native HUD says "Pasted" or "Copied · paste it where you want it" for two outcomes and closes silently for the others (src-tauri/macos-dictation.swift:994-999); History's "How it was made" shows the delivery afterwards. Why it matters: when the paste fails or Accessibility is missing, the person sees nothing and may think the dictation was lost. Closed 2026-12-25 by 3d4326f: `tests/app-gaps-dictation-settings.test.mjs` › "the outcome of a push-to-talk paste is given to the window: where the words went, and where the transcript is kept" and "a cancelled dictation is said in the window; a failure is the error popup only, never both"; `ui-tests/gaps-dictation-settings.spec.mjs` › "the Record card says what became of a push-to-talk paste and where the transcript is kept; a failure is the popup only". The line is on the Record card of Voice Transcription; the two messages that said "preserved here" now say the transcript is kept in History.
- **(3) The window no longer follows the live push-to-talk preview.** Old test "native push-to-talk preview updates the live transcript before final transcription" expected the `dictation-preview` event to fill the page's live transcript and status. New UI: no file under `ui/` listens for `dictation-preview` (ui/wire/dictation.js:144 connects transcript, error, attempt-failed and hotkey-state only). The Rust side still emits it and the native HUD still shows the words. Why it matters: low. The words are visible in the HUD; the Voice Transcription page stays still until the transcript is saved to History. Closed 2026-12-25 by bf0bf74: `tests/app-gaps-dictation-settings.test.mjs` › "the window follows the dictation-preview event: the words so far, then the outcome once the dictation ends" and "a dictation that ends without a transcript takes its live words away, and a very long preview is cut"; `ui-tests/gaps-dictation-settings.spec.mjs` › "the Record card follows the live words of a push-to-talk dictation, without redrawing the page, and gives way to the outcome".
- **(4) A shortcut that was waiting for a permission is not turned on when the permission is granted.** Old test "dictation permission status refreshes when OfficeKit returns from System Settings" expected, on window focus: microphone, accessibility, shortcut status, then `restoreDictationHotkeyIfRequested` (1.0.190 also restored after a granted request, legacy/index.html:9037). New UI: `restoreHotkey` is called only at start (ui/wire/dictation.js:162) and when the model status reads `ready` (dictation.js:95); a model that is on the Mac but not loaded reads `installed`, which is the usual state because weights are never loaded early. Nothing calls it after Allow in Settings › Permissions (`pgAsk`, ui/wire/settings.js:50), after the audio page's permission step (ui/wire/audio.js:356-361) or on window focus (audio.js:97 only re-reads the page). Settings meanwhile says "The shortcut will turn on as soon as the speech model is ready and access is allowed." (settings.js:104, 165). Why it matters: the promise is not kept until the next launch; the person grants access and the key still does nothing. Closed 2026-12-25 by ec3dc4e: `tests/app-gaps-dictation-settings.test.mjs` › "a shortcut that waits for a permission is turned on when the window comes back from System Settings", "a model that finishes downloading turns the waiting shortcut on, though it reads \"installed\" and not \"ready\"", "restoreIfWaiting asks the shell only for a shortcut that was switched on and is still off" and "Allow in Settings › Permissions and the audio pages both try the waiting shortcut once the permission was read again"; `ui-tests/gaps-dictation-settings.spec.mjs` › "a shortcut that waits for the microphone turns on when the window comes back from System Settings, as Settings promised" and "Allow on the Record page turns the waiting shortcut on as soon as the microphone is allowed, and the card names the key".
- **(5) The Parakeet credit line in Settings lost its licence link.** Old test "the Parakeet credit line names the creator, the conversion, the licence and its link (CC BY 4.0)" required the shown line to end "License: CC BY 4.0 (creativecommons.org/licenses/by/4.0)." New UI: Settings draws the line from the prototype's table, ui/proto/parity-settings.js:21-22, which ends "License: CC BY 4.0." The bundle's own model table (`OfficeKitDictationCode.MODELS`, cut from 1.0.190) still has the link, but Settings does not use its licence text (settings.js modelRows uses `SM`). Why it matters: CC BY 4.0 asks for the licence to be named with its link; this was added on purpose in 1.0.190. Closed 2026-12-25 by 08d1a98: `tests/app-speech-models.test.mjs` › "each new model is credited in Settings as THIRD-PARTY-NOTICES.md credits it, and Parakeet has its licence link again".
- **(6) Expired transcripts are no longer cleared on a timer.** Old test "transcript history keeps opt-in retention in Settings and a Clear all link that asks first" asserted `setInterval(() => renderDictationHistory(), 60 * 60 * 1000)`: the list was read every hour, and reading is what removes entries older than the chosen period. New UI: ui/wire/audio.js has no timer; History is read when an audio page is drawn, the window gains focus on one, or a transcript is saved. Why it matters: low to medium, privacy. With "Automatically clear old transcripts" on and the window left on another page, transcripts past their period stay in local storage until the next read. Closed 2026-12-25 by 0ce1c78: `tests/app-gaps-dictation-settings.test.mjs` › "expired transcripts leave this Mac within the hour, even while the window stays on another page" and "the hourly read keeps everything while automatic cleanup is off, and sends nothing on a Mac that is not activated"; `ui-tests/gaps-dictation-settings.spec.mjs` › "a transcript that passes its period while the window sits on Home is gone from this Mac within the hour".
- **(7) A speech model the shell runs and no list offers shows as Parakeet v3 (found 2026-12-25).** Whisper Tiny and Whisper Large v3 Turbo Quantized are in the shell's list and in no picker. 1.0.190 did not offer them either: its Settings menu and setup were both drawn from `officekitSetup.MODELS` (eight rows), and the select in `index.html` that named all ten was hidden. With one of them selected in the shell, the new Settings menu had no option for it and showed the first one (Parakeet v3) as chosen, and `pgModel()` (ui/proto/parity-pages.js) returned nothing for setup's model step. The two are still not offered (owner decision pending, `docs/APPROVED-DICTATION-MODEL-CATALOG.md`). Closed 2026-12-25 by 3614dda: `tests/app-gaps-dictation-settings.test.mjs` › "the row of the chosen model is never missing: an unlisted model gets a row with the shell's name, and setup's status line still reads", "Settings › Dictation shows an unlisted model as the selected one, by the shell's name, without offering it elsewhere" and "the shell's name for the model in use reaches setup and the audio pages"; `ui-tests/gaps-dictation-settings.spec.mjs` › "a Mac whose shell has whisper_tiny selected shows it by the shell's name in Settings and in setup, and nothing breaks" (and the same for whisper_large_v3_turbo_q5).

### Images and Markdown

- **Compare images no longer says where the change is (`image-tools-ui.mjs` › the changed region is written as inclusive pixel ranges under the stat tiles).** 1.0.190 wrote "Changes are in the region x 1180–1320, y 420–560." under the three counts, from the API's `changed_bbox` (`assets/officekit-slice-image.js:781-787`, still in the bundle). The new Compare page draws the three counts and nothing else: `ui/wire/images.js:419`; `changed_bbox` does not appear anywhere in `ui/`. The route still returns the box. Why it matters: on a large image with a small change, the region line was the only text telling the user where to look; a result field is dropped. **Closed 2026-12-25** by `fix(images): Compare images says where the change is again`: `tests/app-gaps-images.test.mjs` › Compare images says where the change is, under the three counts, from the box the route answers (and › … leaves the region line out when the route answers no box…); `ui-tests/gaps-images.spec.mjs` › Compare images: a small change in a larger picture is placed by the line under the counts. The page already had the redesign's sentence for it ("All the changes fit in an area of W × H, starting X from the left and Y from the top.", as in the approved prototype) but read a `bbox` object the route never sends; it now reads `changed_bbox`. The sentence is the prototype's, not 1.0.190's "x 1180–1320, y 420–560".

### Screenshot Editor

- **Screenshot editor: the reason Remove background is unavailable is no longer shown on hover.** The old test "screenshot editor controls expose hover tooltips…" accepted `title` or `data-tip` on every rail control, and 1.0.190 drew `data-tip` as a styled tooltip (`assets/officekit-tool-layout.css:130`). The shipped module still writes the reason only to `data-tip` and `aria-label` (`assets/officekit-screenshot-remove-bg.js:252`: "Remove background · Needs macOS 14", "… · Needs the OfficeKit app", or the reason `remove_background_status` returns). The new rail button has a fixed `title="Remove background · ⇧R"` (`ui/wire/screenshot.js:75`) and no rule in `ui/screenshot-editor.css` draws `[data-tip]`. So on a Mac where the tool is off, a sighted user sees a greyed button whose tooltip still offers ⇧R and never learns why; only a screen reader gets the reason. The ported tooltip test checks the static `title` and cannot see this. **Closed 2026-12-25** by `fix(screenshot): the Remove background tooltip says why it is off`: `tests/app-gaps-images.test.mjs` › Image editor: the Remove background button’s title follows the reason 1.0.190’s module gives, and goes back when it is available; `ui-tests/gaps-images.spec.mjs` › Image editor: where Remove background is off, hovering it says why, and neither tooltip still offers ⇧R (and › where Remove background is available its tooltip names the key…). Correction to the entry, measured in the built window: the window's own tooltip (`ui/look/charts.js`, any `[data-tip]`) did show the reason on hover, also on the disabled button; what was wrong was the button's `title`, which stayed "Remove background · ⇧R", so the Mac's tooltip contradicted it. `ui/wire/screenshot.js` now keeps `title` equal to the module's `data-tip`.
- **Screenshot editor: a failed Copy is a plain toast, without Report bug** (found while checking the wiring; no parked test in this slice asserted it). 1.0.190 called `showAppFeedbackToast(message, 'error')` (`legacy/index.html:7150`), an error toast that stayed and carried Report bug. The editor's shim is `showAppFeedbackToast:message=>toast(message)` (`ui/wire/screenshot.js:221`): the state is dropped, so the failure shows for 2.2 s like a success, with no Report bug, although the new UI has `window.OfficeKitToastError` for exactly this (`ui/wire/help.js:264`). The same message also goes to the editor's hint line, so the text itself is not lost. **Closed 2026-12-25** by `fix(screenshot): a failed Copy in the Image editor is an error toast with Report bug`: `tests/app-gaps-images.test.mjs` › Image editor: the editor’s error feedback is the toast that stays and carries Report bug; success stays a plain toast (and › before the error toast exists the message is still shown); `ui-tests/gaps-images.spec.mjs` › Image editor: a Copy the clipboard refuses says why in a toast that stays and offers Report bug; a Copy that works offers none. The shim passes the state on, so an `'error'` goes to `window.OfficeKitToastError` (9 s, Report bug).

### Capture bar settings and window glass

- **Main window glass is gone (11 tests, `main-window-glass.mjs`).** 1.0.190 put native glass behind the whole main window at Settings › General › Appearance › Glass = Clear or Tinted: the page called `window_glass_place` with its theme, set `data-window-glass` on the root, and `assets/officekit.input.css` styled the window, the panes and every ink on them (4.5:1 on the worst wallpaper, checked by the test). The old tests asserted the page script (levels, theme sent, a failed or unknown answer keeps the opaque page, the newer answer wins a theme race) and the CSS. In the new UI nothing calls `window_glass_place` (no match in `ui/` or in `dist-ui/assets/officekit-app.js`), `dist-ui/index.html:9-10` loads only `officekit-app.css` and `officekit-app.js`, and `ui/proto/*.css` has no `data-window-glass` rule. The Glass row is still in Settings (`ui/wire/settings.js:510`, `:685`) and still saves, but its help text now says it is for "the small windows that float over your apps" (`ui/proto/parity-settings.js:39`). The shell command, its allow-list entry and the Swift drawing are still there (`src-tauri/src/native_glass.rs:193`). `DESIGN_SYSTEM.md` → "Main window glass" still describes the feature as shipped and names `tests/main-window-glass.test.mjs`, and `docs/TESTING.md:275` names it too; the redesign plan (`docs/superpowers/plans/2026-12-19-redesign-port-prototype.md:43`) lists "Dark mode and window glass" as something to hold. No decision to drop it was found. Why it matters: a user who chose Clear or Tinted had a see-through main window and now has an opaque one, and two docs describe a feature and a test that do not exist. Needs an owner call: restore it for the new look (new tints and a contrast test on the new tokens) or record the removal and take the command, the copied file and the doc sections out. **Closed 2026-12-25** (owner decision: restore it): `fix(ui): the Glass setting works again in the new window` (`c4e3261`) adds `ui/wire/glass.js` and the glass rules in `ui/app-window.css`; the eleven tests are live again as `tests/app-window-glass.test.mjs`, with `ui-tests/window-glass-real.spec.mjs` for the computed backgrounds.
- **A saved pipeline's name is not escaped in Settings › Screenshots › Auto-compress (`capture-bar-settings-parity.mjs`, scenarios with pipelines).** The old card drew the option as `Run pipeline: Odd &lt;name&gt; &amp; &quot;quotes&quot;` (fixture `tests/fixtures/capture-bar-settings-parity.json`). The new pane builds the label as `` `Run pipeline: ${p.name}` `` (`ui/wire/settings.js:463`) and the prototype's row writes option labels as they are: `<option …>${o}</option>` (`ui/proto/parity-settings.js:176`); `R.sel` escapes only the value (`ui/wire/settings.js:26`). A pipeline named `</select><b>x` breaks the row's markup. The name is the user's own text from `/api/media-pipelines` (`officekit/media_routes.py:152`, a plain string), and an agent with media tools can set it. The CSP (`script-src 'self'`) stops inline script, so this is markup injection, not script. `tests/app-capture-bar-parity.test.mjs` compares that option by value only and says so in a comment. The same unescaped `<option>` is used by every `R.sel` row, so any other list built from stored text has the same hole.
- **An unknown mask style is sent to the shell (minor; `capture-bar-privacy-settings.mjs` › an unknown mask style is never sent).** The old card checked the value against its four styles before saving and sent nothing for `scribble`. The new handler sends the select's value as it is: `if(key==='cb.maskStyle'){ saveCb(sec,{privacy:{maskStyle:x.value}}); return; }` (`ui/wire/settings.js:717`); the same holds for `cb.closeAfterSeconds`, `cb.keepOriginalsDays` and `cb.autoAction` (`:715-716`). The shell still refuses an unknown style (`src-tauri/src/capture_bar/settings.rs:70`, a closed enum) and the pane then puts the old value back and shows the shell's message (`ui/wire/settings.js:348`; asserted by `tests/app-capture-bar-parity.test.mjs` › a refused save puts the saved value back and says why). So the user is protected; what is lost is the page-side check, and a tampered or stale select now costs a round trip and shows an error where 1.0.190 did nothing. **Closed 2026-12-25** for the mask style by `fix(settings): an unknown mask style is not sent from Settings`: `tests/app-gaps-images.test.mjs` › Settings › Screenshots: an unknown mask style is never sent, and each of the four styles is. The handler checks the value against the pane's own four styles first, as 1.0.190's card did. `cb.closeAfterSeconds`, `cb.keepOriginalsDays` and `cb.autoAction` still send the select's value as it is (1.0.190's test did not cover them; the shell validates them).
