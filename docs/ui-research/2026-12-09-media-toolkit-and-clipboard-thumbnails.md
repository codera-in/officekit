# Media Toolkit redesign and clipboard image thumbnails

**Version:** 1.1.0

Raised by the owner on 2026-12-09 with screenshots of the Media Toolkit ("media kit layout and format issues") and of the clipboard history panel. Workflow: mock and approve each item, then build them all and raise one PR.

| # | Item | Status | Mock | Decision |
|---|------|--------|------|----------|
| 1 | Clipboard history: thumbnail on image rows, preview pane for the selected image, Space for a larger view | implemented 2026-12-09 | mock removed after approval | Approved as mocked. No new buttons. Space opens the larger view only when the list has focus, or when search is empty and an image row is selected. |
| 2 | Media Toolkit: 13 layout and format issues (window scrolls, duplicate "2 · Operation", narrow file column, "Select files" in the bar, "· 1 file" with no files, and others) | superseded by 3 | mock removed | The owner asked for redesign options instead of patching the current layout. |
| 3 | Media Toolkit redesign direction | option A chosen 2026-12-09 | mock removed | A (drop first, then pick a task) chosen over B (a launcher of single-task screens) and C (a tidied three-pane workbench). |
| 4 | Media Toolkit option A in detail: empty, link, mixed-batch tabs, video tab, logo watermark, file list, working, results with retry, compact window | implemented 2026-12-09 | mock removed | Approved as mocked ("approved, go ahead and build"). |
| 5 | Link import: a YouTube or X page link gets a clear message instead of a generic unsupported-type error | implemented 2026-12-09 | mock removed | OfficeKit does not download from YouTube or X (terms of service, fragile downloaders, size limits). The message points to YouTube Studio or the X archive. |
| 6 | "Fit for X" and "YouTube-ready" video presets | follow-up, not in this PR | — | Raised 2026-12-09 as the upload-direction alternative to downloading. |

## Notes

- Option A keeps the approved 2026-10-19 scope: mixed batches, per-type settings, retry of failed items, one-use logo, explicit native save. The API and engines do not change.
- No size estimate is shown before a run because the engines can't predict output size reliably. Results show the real before → after size.
- Video results default to M4V because the native Mac encoder produces it; the format is shown as "MP4 (.m4v)".

## As built (2026-12-09)

- Clipboard history: image rows show a 34 × 24 thumbnail and pixel size. The selected image fills a preview pane (about 42% of the width) captioned "W × H · PNG · size · copied in <app>, <age>". Space opens a larger view and Space or Esc closes it. Images load one row at a time by id (panel action 5), so history requests still carry no image bytes. At most 120 thumbnails and 3 full images stay in memory.
- Media Toolkit: one drop zone with "Choose files…" and "Or use a link"; after files a strip, one tab per media type in a mixed batch, task tiles (unavailable ones dimmed with a reason), a settings card and one main button that names the task ("Compress 2 images", "Prepare 3 files"). Results replace the tasks and offer "Prepare more files" and "Change the tasks and run again". Automations is a link at the top right and the operation coverage list lives in that view.
- Link import rejects YouTube and X page links on the server (HTTP 422, so the app, CLI and MCP share the message). Direct media hosts such as video.twimg.com are not blocked.
- Differences from the mock: results reuse the shared done card with a collapsible "Save each file separately" list; Watermark position stays a dropdown (not a 3 × 3 grid); the Smaller / Balanced / Higher control appears only where the setting is a named level (video).
- Opening the Media Toolkit no longer scrolls the app shell: it resets the scroll of the tool body only.
