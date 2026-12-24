# Parked browser specs: media, audio, meetings, dictation, clipboard

What became of each test in the seventeen 1.0.190 Playwright specs of this batch that were parked in `legacy/ui-tests/` (2026-12-24). A test with two outcomes is counted under the first one named. "Node ledger" is `node-media-images-dictation.md` in this folder; a gap it already lists is cited as "GAP (known)" and not repeated under Gaps. New tests ran green on `desktop-webkit` and `compact-webkit`, and each was seen red once with one expected value changed.

| parked file | tests | COVERED | PORTED | NOT APPLICABLE | GAP |
|---|---|---|---|---|---|
| `media-action-bar.spec.mjs` | 1 | 0 | 1 | 0 | 0 |
| `media-parity.spec.mjs` | 3 | 0 | 2 | 0 | 1 |
| `media-preview.spec.mjs` | 4 | 0 | 1 | 0 | 3 |
| `media-toolkit.spec.mjs` | 20 | 3 | 9 | 1 | 7 |

## media-action-bar.spec.mjs

| test name | outcome | where |
|---|---|---|
| the bottom action bar carries the media Run button instead of floating empty over the form | PORTED | `ui-tests/media-parity.spec.mjs` › "Prepare keeps to three buttons empty, with the link, Advanced settings and the file list open, and when done" (Choose files… in the drop zone and not in the bar, "Prepare" waiting, strip instead of drop zone, the task follows the file, one bar button, Add files… in the list, button count). The empty page and the bar label are also in `ui-tests/media-real.spec.mjs` › "the page opens empty, a mixed batch gets one task per kind…". The old ids, the "switch sits clear of its label" pixel check and the converter's hidden dock are old markup. |

## media-parity.spec.mjs

| test name | outcome | where |
|---|---|---|
| mixed batch retains per-type settings and retries only the failed file | PORTED | `ui-tests/media-parity.spec.mjs` › "each kind keeps its own settings, and after a failed file is tried again both results are on the card". Wording changed on purpose: a mixed batch is "ready", not "compressed". |
| logo is explicitly staged once and unchecked batch items are omitted | PORTED | `ui-tests/media-parity.spec.mjs` › "a logo is staged once for one job, a file that is not a logo is refused, and an unticked file is left out". The message is in the status line now, not an error dialog. |
| loudness results use LUFS and handoffs require a separate explicit action | GAP (known) | "Continue with another app" / `media_handoff_open` is the known missing "open result in app / Shortcut" (being restored separately; `docs/parity/README.md:64` lists "app handoffs"). The LUFS and dBTP line is COVERED: `tests/app-media.test.mjs` › "help, warnings, result lines and failure reasons say it plainly" and `ui-tests/media-backend.spec.mjs` › "a tone and a clip are normalized and muted in one batch…". |

## media-preview.spec.mjs

| test name | outcome | where |
|---|---|---|
| selected images show a thumbnail, pixel size and a larger preview; unsupported ones show a type tile | PORTED | `ui-tests/media-parity.spec.mjs` › "each file shows its own picture, frame or sound shape, read once; one without a preview keeps its type tile" (thumbnail, type tile, one request per file). The pixel size line and the larger preview are GAP 1. |
| video, audio and PDF rows get previews, locked and unknown files get a type tile | GAP | GAP 1. The video frame and the sound shape are in the ported test above; duration, page count, "password protected" and the PDF page stepper are gone. A file of an unknown type is now left out of the batch (`ui-tests/media-real.spec.mjs` › "a file it cannot work on is left out and said…"). |
| the expanded viewer zooms, steps through files, pages a PDF and closes with Escape | GAP | GAP 1. |
| double-clicking a thumbnail opens the viewer, and clicking outside closes it | GAP | GAP 1. |

## media-toolkit.spec.mjs

| test name | outcome | where |
|---|---|---|
| Media Toolkit discovers all operations and gates them by local adapter availability | PORTED | `ui-tests/media-parity.spec.mjs` › "real service: Automatic counts this Mac's operations and offers only the ones it can run" (real `/api/media-capabilities`). Tiles for what this Mac cannot do: `ui-tests/media-real.spec.mjs` › "the page opens empty…" ("Not in this version yet: Crop."). The PDF picture warning has new words: `tests/app-media.test.mjs` › "help, warnings, result lines and failure reasons say it plainly". |
| Media Toolkit keeps all expanded preparation disclosures within the visible button limit | PORTED | `ui-tests/media-parity.spec.mjs` › "Prepare keeps to three buttons empty, with the link, Advanced settings and the file list open, and when done". "← Other converter tools" is old markup (Node ledger, first row). |
| preset zones bind to saved pipelines and enable only for the current session | GAP (known) | Node ledger › "Media Toolkit: preset zones are gone". |
| pinned pipeline runs on explicit drop-zone drops through the ordinary safe job path | GAP (known) | Node ledger › "Media Toolkit: saved pipelines cannot be seen, run on a batch or deleted, and a drop no longer runs the pinned one". |
| a media-mismatched pinned drop preserves the existing batch and releases only the rejected grant | GAP (known) | Same pipelines gap. The part that still applies is ported: `ui-tests/media-parity.spec.mjs` › "a drop that cannot be added keeps the batch and releases only the dropped files". |
| a media-mismatched preset-zone drop preserves the existing batch and releases only the rejected grant | GAP (known) | Node ledger › preset zones. |
| operation defaults persist through the shared private API and can be cleared | PORTED | `ui-tests/media-parity.spec.mjs` › "settings saved for next time are kept by the local service, used again, listed under Automatic and forgotten on request". |
| dropping onto an enabled preset zone submits its allowlisted pipeline and preserves the source grant | GAP (known) | Node ledger › preset zones, and "Latest outcome is worked out but never shown". |
| opt-in Control+Shift+C prepares the current clipboard image and ignores non-image clipboard items | COVERED | `tests/app-media-parity.test.mjs` › "⌃⇧C prepares the clipboard picture without its hidden details, or with the pinned recipe, and only a finished copy reaches the clipboard" and "the ⌃⇧C message uses the shared readable size, and says plainly when there is no picture"; the switch is `ui-tests/media-real.spec.mjs` › "Automatic: a folder prepares what is put in it…". The `clipboardAutomation` line is the known clipboard-monitoring gap. |
| clipboard hotkey runs the pipeline pinned through shared local settings | COVERED | `tests/app-media-parity.test.mjs` › "⌃⇧C prepares the clipboard picture without its hidden details, or with the pinned recipe…". |
| Finder image Quick Action installs and removes through explicit native actions | GAP (known) | Node ledger › "Media Toolkit: Finder Quick Action". |
| Media Toolkit settings match validated operation choices and synchronize MiB values | PORTED | `ui-tests/media-parity.spec.mjs` › "each task shows its own typed settings and the formats this Mac offers, and the job gets what the fields say" (stubbed capabilities; the fields come from the bundle's rules). A size is typed in decimal MB now, on purpose (Node ledger). "Use settings" from a saved default: `tests/app-media-parity.test.mjs` › "opening a saved default applies it…". The JSON box that followed the fields is GAP 2. |
| capability-probed AV1 is available in the video result format bar | PORTED | Same test (the video part: "MP4 (.m4v)", "MOV", "AV1", and `targetFormat: 'av1'` in the job). |
| Automation view grants, pauses, resumes and removes a watched folder with an allowlisted pipeline | COVERED | `ui-tests/media-real.spec.mjs` › "Automatic: a folder prepares what is put in it, with steps, a pause and a remove…". Resume was not asserted and is ported: `ui-tests/media-parity.spec.mjs` › "a paused watched folder is switched back on". Clipboard monitoring, Bypass and the "Saved pipelines" heading are known gaps. |
| Media Toolkit result compares sizes and reports an unmet target honestly | PORTED | `ui-tests/media-parity.spec.mjs` › "a size target that was not met is said on the result, and Download saves every copy under its own name with its own bytes". |
| Media Toolkit Save all downloads every ready artifact with its own name and bytes | PORTED | Same test. |
| Media Toolkit Save all identifies an expired copy, retains completed saves and retries only the unavailable file | PORTED | `ui-tests/media-parity.spec.mjs` › "one expired copy keeps the copy already saved, and its Retry prepares and saves only that file". The fresh copy is saved from its row; the bar's Download after the retry is GAP 3. |
| a native audio selection opens in Media Toolkit without copying its path | NOT APPLICABLE | `officekitMediaToolkit.addAudioSelection` had no caller in 1.0.190 once "Optimize audio copy" was removed (2026-12-04); the test called it by hand. The new page takes files from the picker, a drop or the tool choice (`ui/wire/media.js:141` keeps only `addStagedImage`). |
| saved pipelines persist paused and run through the ordinary typed media job | GAP (known) | Node ledger › saved pipelines. |
| a YouTube or X link says it is a page, not a video file, and adds nothing to the batch | PORTED | `ui-tests/media-parity.spec.mjs` › "a YouTube link is refused in the service's words and adds nothing; a real file link is checked first and fetched only by the job". Found while porting: GAP 4. |

## Gaps

New gaps only. Nothing here was fixed and no failing test was committed.

### Media Toolkit

1. **File details and the preview viewer are gone** (`media-preview.spec.mjs`, all four tests). 1.0.190 wrote under each file its pixel size ("4032 × 3024 px"), a video's size and length ("1920 × 1080 · 1:24"), an audio file's length, a PDF's page count and "password protected" for a locked PDF; showed a larger preview of the chosen file with a PDF page stepper ("1 / 3", Next page); and opened an expanded viewer (Enter or a double-click) with zoom (100%, +, −, 0), arrow keys through the files, PageDown through PDF pages, a frame slider for a video, full screen, Escape, and focus returned to the opener. The new page asks `/api/media-previews/…?size=640` once per file and draws only the picture or the sound shape with the name and bytes (`ui/wire/media.js:299-315`); `width`, `height`, `durationSeconds`, `pageCount` and `locked` in the answer are not read, `page=` and `position=` are never asked for, and there is no viewer. Why it matters: a person can no longer check which page, frame or picture they are about to change, and a locked PDF is not said to be locked until the job fails. `docs/parity/README.md:64` mentions "file previews" as unfinished; no decision to drop them was found.
2. **Advanced settings: the JSON box and the fields do not follow each other** (`media-toolkit.spec.mjs` › "Media Toolkit settings match validated operation choices and synchronize MiB values" polled the JSON box after every field change). With Advanced settings open, typing Quality 71 leaves the box at `"quality": 82` (a number field calls `set` and `bar()` only; `ui/wire/media.js:478`, `:511`). The other way round, the box's own help says "Edits here update the fields above", but an edit sets `R.options` and redraws only the bar (`ui/wire/media.js:508`): the fields keep the old values while the job sends the new ones. A box that is not valid JSON says so in the status line but leaves the action enabled, and the run uses the last valid settings. Why it matters: what is on screen is not what is sent.
3. **After an expired copy is retried from the bar, the bar offers "Show in Finder" instead of the download** (`media-toolkit.spec.mjs` › "Media Toolkit Save all identifies an expired copy…" expected "Download image" and a second save). Download 2 images saves the first and finds the second gone; the bar shows "Retry second.png"; after the retry the bar's button should be "Download image" but reads "Show in Finder", and pressing it shows the first file in Finder (`result_reveal`) and saves nothing. Cause: the saved state in `ui/wire/results.js:42-64` ends on a press inside `#v-tool` only (`:64`); Retry is a bar button, so `SAVED.spec` survives and `savedBar` (`results.js:44-51`) relabels the new primary Download. The fresh copy can still be saved from its row's Save link. Why it matters: the recovery path ends on a button that does the wrong thing.
4. **A job that has only a link (or only the Screenshot Editor's edited copy) shows no progress and no result card** (found while porting the link test). `prepareHTML` returns the empty drop zone whenever there are no files, no link and no staged copy (`ui/wire/media.js:367-369`), and `run` clears the link and the staged copy as soon as the job is accepted (`:238-239`). So the page goes back to "Drop images, videos, PDFs or audio" while the job runs and after it ends; only the bar says "✓ 1 image compressed. Results are ready." and offers Download. The size comparison, "target not met", the failure reason ("Job failed. Review each file result below." has nothing below) and "Prepare more" are not shown. 1.0.190 showed the results whenever a job had finished (`assets/officekit-media.js:179`).
