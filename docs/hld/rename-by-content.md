# Rename files: By content — high-level design

**Version:** 1.0.4 · Group name, 2026-12-23. Earlier: 1.0.3 · Settled names are not suggested again; old Office files skipped, 2026-12-22. Earlier: 1.0.2 · Second scan of the same folder measured; picture decisions, 2026-12-22. Earlier: 1.0.1 · Review round 1: decisions quoted, limits for hostile files, 2026-12-22. Earlier: 1.0.0 · First version, 2026-12-22.

## Problem and scope

Downloads fill up with names such as `a8f3e2c1.pdf` and `document (3).pdf`. Rename files gains a first mode, By content, that reads the start of each file on this Mac, leaves names that already fit, and suggests names for the rest. The person ticks, edits and renames in bulk.

In scope: PDF, Word, PowerPoint, Excel, OpenDocument, RTF, text, Markdown, CSV, HTML, email (`.eml`), EPUB, Pages/Numbers/Keynote (through their preview picture), images, and ZIP files (named from their file list). Out of scope: audio, video, apps, code, installers, older Office formats (`.doc`, `.xls`, `.ppt`), moving files into folders, and automatic renaming.

Owner decisions, 2026-12-22: quick checks first and AI only when needed ("ok"); the mock ("Approve, build it"); the tool opens in "By content (Recommended)"; names are written "Name, then date (Recommended)".

## Contract surface

Two new kinds on the existing `POST /api/file-jobs` (see `API-CONTRACT.md`): `rename-suggest` (read only) and `rename-choices` (checks the ticked names and returns a `previewId`). `rename-apply` also tags settled files (see the settled-name rule below); `rename-undo` reports files that are gone. No new route; nothing is stored outside that tag. File jobs stay out of the agent registry with the other folder tools (`NOT_FOR_AGENTS`).

## Flow

1. **Walk.** The selection is listed with app packages, hidden folders, `node_modules` and code projects left out.
2. **Skip by name.** Audio, video, unfinished downloads and other types are never opened. Files whose contents are only in iCloud are never opened, so nothing is downloaded.
3. **Short read.** Title, first two PDF pages or first paragraphs: at most 1,500 characters of text, 64 KiB of a text file, 512 KiB of one ZIP member. Images are the exception: they are read whole, within the existing 64 MiB (128 MiB HEIC) limit.
4. **Compare.** A name that shares one meaningful word with the contents is left alone. So is one with too little text to judge, and an image that already has a readable name.
5. **Own title.** A usable title or heading that agrees with the text becomes the name without AI.
6. **Text recognition** for scans and pictures with random names, in its own lane so documents never wait for it.
7. **On-device model** for what is left, one file at a time in its own lane, in one helper process per scan.
8. **Choose.** “Names that say nothing” start ticked. Readable names that do not fit, and photos named by date, start unticked. Every edit is checked for clashes. Rename applies only ticked rows; one Undo restores the batch.

Suggestions show while the scan runs. Stop keeps what was found.

## Naming rules

- The model labels (`kind`, `organisation`, `person`, `topic`); code builds the name. Organisation, person and topic words that are not in the file are dropped, and `person` counts only for a resume or cover letter.
- Dates come from the text by pattern, never from the model. Due dates, expiry dates and birth dates are passed over, `03/04/2026` is ambiguous and ignored, and a period within one month becomes `2026-10`.
- Names are at most 80 characters, without path separators, control or bidirectional characters. The extension is always kept.
- Two files with the same suggestion are numbered.

## Performance (M1 Max, macOS 27.3, invented files)

416 files, 15 needing a name (3 of them by text recognition): 17 to 19 s, first suggestion after about 1.5 s with the model warm. The model takes 1.0 to 1.5 s a file and about 3 s more on its first call. Asking it about every file would take about 8 minutes.

## Without the model

Apple Intelligence can be off, still preparing, or not supported (Intel Macs, macOS 15 and earlier, Windows). The scan then uses titles, first lines and dates, and the page says so. Three timeouts or crashes in a row have the same effect. A reply that declines one file does not count, because it says nothing about the next file; that file gets its first line instead.

## Pitfalls check

- P-002 (native behaviour tested only through helpers): `scripts/run-macos-file-namer-tests.mjs` drives the built helper through stdin and stdout, not only its functions.
- Local-first: text goes only to the helper's stdin. Nothing is logged; a test checks logs, stdout and stderr.
- Untrusted files: size limits before decompression, only stored and deflated ZIP members (others cannot be bounded), no entity expansion, ZIP file list capped at 8 MiB, no text search in a PDF page with more than 512 KiB of drawing commands, model answers parsed strictly. Text in a file that tries to give instructions can only affect that file's suggested name, using words in the file.
- Button limit: 0 before a choice, 1 while reading (Stop), 1 with suggestions (Rename).

## Known limits

- A photo without text or a capture date gets no suggestion. Apple's picture labels were tried and left out: an abstract wallpaper was labelled "drink" with 0.72 confidence.
- A name in one language over contents in another can look like a mismatch. It starts unticked.
- A password-protected ZIP archive, PDF or Office file is skipped, and so is a ZIP over 4 GB (ZIP64).
- A settled name is not suggested again (owner decision, 2026-12-22). When names are applied, the renamed files and the suggestions left unticked get a small extended attribute, `com.officekit.name-settled`. It holds a fingerprint of the file's name, never the name or contents, and counts only while the file keeps that name, so a later rename or an undo opens the question again. Contents and modification date do not change. It is written only by By content, only on a Mac, and a disk that refuses it costs only a repeated suggestion. Most renamed files would be left alone without it, because their names now match (416 files: 22 s, then 2.8 s).
- Old Office files (.doc, .xls, .ppt) are skipped and counted (owner decision, 2026-12-22).
- A picture with a readable name is not opened, and a photo is never named from picture labels (owner decisions, 2026-12-22).
- At most 2,000 suggestions a scan; the page says how many more there are.
