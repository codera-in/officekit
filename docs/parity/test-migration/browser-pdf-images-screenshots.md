# Parked browser specs, migrated: PDF, personal details, images, screenshots

The 1.0.190 window's Playwright specs were parked in `legacy/ui-tests/` when the new window shipped. This is what became of every test in the PDF, personal-details, image, remove-background and screenshot files: one outcome each. A parked file is deleted once every test in it has an outcome. Gaps new to this ledger are listed in full at the end; a gap an earlier ledger already holds is cited, not repeated.

Outcomes:
- **COVERED**: a live test already asserts the same behaviour of the new window. `ui-tests/*.spec.mjs` are browser tests, `tests/*.test.mjs` Node tests.
- **PORTED**: a new browser test asserts it against the shipped page (`ui-tests/*-parity.spec.mjs`). Each was seen red once with its key assertion turned round.
- **NOT APPLICABLE**: the test asserted the old page's markup or layout, or a design the new window replaced.
- **GAP**: the old window did something for the user that the new one does not. No product code was changed and no failing test was written.

New specs run the shipped page (`dist-ui`). `pdf-parity`, `pdf-editor-parity` and `images-parity` use the real local API, as `pdf-backend.spec.mjs` does; `screenshot-parity` stubs the native bridge and the API, as `screenshot-real.spec.mjs` does.

## pdf-compress.spec.mjs

| test name | outcome | where |
|---|---|---|
| exposes lossless PDF compression and creates a measurable local output | PORTED | `ui-tests/pdf-parity.spec.mjs` › Compress says the size change it measured, and the saved copy is that size. The old "% of source" line is now "1.1 KB → 966 bytes, 13% smaller"; a copy that is not smaller is no longer offered (`ui-tests/pdf-before-after.spec.mjs` › Compress offers no copy that is not smaller) |

## pdf-merge-split.spec.mjs

| test name | outcome | where |
|---|---|---|
| search opens PDF merge and downloads a new PDF from selected files | COVERED | `ui-tests/pdf-backend.spec.mjs` › Merge: two PDFs (2 and 3 pages) become one 5-page PDF (same name, `first_merged.pdf`). Search opening a tool: `ui-tests/search-real.spec.mjs` |
| search opens grouped PDF split and downloads validated named copies in a ZIP | COVERED | `ui-tests/pdf-backend.spec.mjs` › Extract pages: split groups make a ZIP of the chosen pages, and Delete pages keeps the rest |

## pdf-metadata-strip.spec.mjs

| test name | outcome | where |
|---|---|---|
| removes standard PDF metadata while retaining readable pages and the untouched source | PORTED | `ui-tests/pdf-parity.spec.mjs` › Remove details saves a copy without the title that still opens, and says what may remain. "some embedded identifiers may remain" is now "Pictures or fonts inside may still carry their own", said on the result |

## pdf-page-management.spec.mjs

| test name | outcome | where |
|---|---|---|
| delete pages selects thumbnails, keeps one page, exports a new PDF and preserves the source | COVERED | `ui-tests/pdf-backend.spec.mjs` › Extract pages: split groups make a ZIP…, and Delete pages keeps the rest (`deck_pages-removed.pdf`, one page fewer); `ui-tests/pdf-real.spec.mjs` › Delete pages: pressing marks real pages, ⇧ marks a run, the new numbers show, and ⌘Z brings them back. The "not secure redaction" line is Gap 3 of `node-pdf-files-data.md` |
| reorder controls submit a complete keyboard-operable order and download a readable copy | COVERED | `ui-tests/pdf-real.spec.mjs` › Reorder pages by keyboard: arrows walk, ⌥ arrows move, R turns, ⌫ takes out, and focus stays on the page; › Reorder pages: drag one or several… the request is the board; `ui-tests/pdf-backend.spec.mjs` (same Extract pages test, reorder part). The per-page "Move page up" buttons are replaced by dragging and ⌥ arrows |

## pdf-to-images.spec.mjs

| test name | outcome | where |
|---|---|---|
| converts selected PDF pages to JPEG and recovers safely from invalid PDFs | PORTED | `ui-tests/pdf-parity.spec.mjs` › PDF to images: JPEG at the chosen DPI and quality comes back as .jpg pages; a file that is no PDF says so and offers nothing |

## pdf-text-extraction.spec.mjs

| test name | outcome | where |
|---|---|---|
| PDF text extraction previews selected pages in order and downloads Markdown | PORTED | `ui-tests/pdf-parity.spec.mjs` › Text from a PDF: the chosen pages in the order typed, saved as Markdown; a scan with no text says so and offers no copy or download |
| PDF text extraction reports scanned-only PDFs without enabling a download | PORTED | same test, second half |

## pdf-table-extractor.spec.mjs

| test name | outcome | where |
|---|---|---|
| selectable PDF tables preview and export to safe CSV, XLS and XLSX without changing the source | PORTED | `ui-tests/pdf-parity.spec.mjs` › Find tables reads a ruled table and saves it as CSV, XLS and XLSX; a cell that starts with = is made safe in the CSV. The format is now a CSV / XLS / XLSX switch on the page, not a dialog |
| supplied bank statement renders four separate transaction rows in the PDF table preview | NOT APPLICABLE | A manual acceptance check on a private statement that is not in the repository (skipped unless `OFFICEKIT_STATEMENT_REVIEW_PDF` is set), so it cannot run or be seen red here. The page parts it used (the preview's rows and cells, the CSV) are in the Find tables port; the row splitting is the engine's, tested in `tests/test_statement_pdf_parser_unittest.py` and `tests/test_external_statement_acceptance.py` |
| PDF table extraction reports no-table PDFs without enabling exports | COVERED | `ui-tests/pdf-before-after.spec.mjs` › No tables: the pages stay, the button is off and Text from a PDF is one press away, with the same file |

## pdf-editor-api.spec.mjs

| test name | outcome | where |
|---|---|---|
| real PDF API opens original, edits annotation, exports native PDF and preserves source | PORTED | `ui-tests/pdf-editor-parity.spec.mjs` › a note on the page is edited through the selection list, Apply edit stands in for Download until applied, and the original is not written (real API; the certificate inspector is checked for fit in light and dark at both window widths). Opening and placing a note are also in `ui-tests/pdf-editor-backend.spec.mjs`. The old dock-over-bar geometry does not apply: the editor's one filled button is in the bar over the page |

## pdf-protect.spec.mjs

| test name | outcome | where |
|---|---|---|
| PDF password flow uses the real API, produces an encrypted copy, and verifies unlock output | PORTED, with one GAP | `ui-tests/pdf-parity.spec.mjs` › Protect: a missing confirmation, then one that differs, each keeps the button off and says why; nothing is sent until they match; › Unlock: a wrong password marks the field until it is typed over… The real protect-then-unlock round trip is COVERED by `ui-tests/pdf-backend.spec.mjs` › Protect then unlock…. The byte counter and the too-long line are Gap 2 of `node-pdf-files-data.md`. New: Gap 1 below (the Protect fields are never marked invalid) |
| PDF merge creates a real combined download from the selected files and preserves both inputs | COVERED | `ui-tests/pdf-backend.spec.mjs` › Merge…; `ui-tests/pdf-real.spec.mjs` › Merge opens empty… ("2 PDFs merged into 1"); Download as the only button: `tests/app-pdf-parity.test.mjs` › a made file offers Download and never Copy… |
| PDF compression downloads a readable copy and reports the measured size change | PORTED | `ui-tests/pdf-parity.spec.mjs` › Compress says the size change it measured… |
| PDF metadata removal downloads a readable copy without the source title | PORTED | `ui-tests/pdf-parity.spec.mjs` › Remove details saves a copy without the title… |
| PDF pages-to-images reads the real page-count header and downloads ordered images | COVERED | `ui-tests/pdf-backend.spec.mjs` › PDF to images: one PNG per page in a ZIP |
| PDF pages-to-JPEG passes selected DPI and quality into a readable ZIP download | PORTED | `ui-tests/pdf-parity.spec.mjs` › PDF to images: JPEG at the chosen DPI and quality… |
| PDF grouped split downloads a ZIP with the named page groups and valid PDFs | PORTED | `ui-tests/pdf-parity.spec.mjs` › Split: a page typed into two parts is refused before anything is sent; the finished card drops “Add another PDF” and “Split another PDF” starts over. The refusal is a line on the page, not the old error dialog. The parts no longer start blank: they start as halves of the real pages (`ui-tests/pdf-backend.spec.mjs` › Extract pages…) |

## pdf-result-states.spec.mjs

| test name | outcome | where |
|---|---|---|
| Unlock PDF: ready, working, wrong password and done, each within the button limit | PORTED | `ui-tests/pdf-parity.spec.mjs` › Unlock: a wrong password marks the field until it is typed over, the button cannot be pressed twice while it works, the card says it is unlocked, and “Unlock another PDF” starts over. While it works the bar's button is Cancel and the card says "Unlocking…", not a spinner inside the button |
| Unlock PDF on a PDF that opens without a password says there is nothing to unlock, with 0 buttons | PORTED | `ui-tests/pdf-parity.spec.mjs` › Unlock on a PDF with no password shows no button, and “Protect it instead” opens Protect PDF |
| Extract text shows the text in the done card with Copy text and Download .txt | COVERED | `ui-tests/pdf-real.spec.mjs` › Extract text: Copy copies the whole text and Download saves the .txt; headline: `tests/app-pdf-parity.test.mjs` › every PDF tool ends on a done card with a headline of its own |
| a slice tool (Delete pages) ends on the same done card with Download PDF only | COVERED | `ui-tests/pdf-backend.spec.mjs` › Extract pages… ("Page deleted", the one button downloads); `tests/app-pdf-parity.test.mjs` › a made file offers Download and never Copy… |
| Media Toolkit batch: the headline counts successes and saving, a failed file keeps its reason, Download saves only what worked | COVERED | `ui-tests/media-real.spec.mjs` › the page opens empty, a mixed batch gets one task per kind, and the job, results and saves are 1.0.190’s ("2 of 3 files ready", the saving, the failed file's reason, "Download 2 files", Try this file again) |

## pii-action-dock.spec.mjs

| test name | outcome | where |
|---|---|---|
| PII status, create and result actions share the bottom dock | NOT APPLICABLE | Old dock ids at a 390 px width the app window cannot have. The page's bar is the shared `#abar`; its button count is asserted in `ui-tests/privacy-real.spec.mjs` › Hide personal details reads the file at once and shows in it what the copy will say |
| PII review shows a rendered PDF page in WebKit | COVERED | `ui-tests/privacy-backend.spec.mjs` › a PDF is blacked out where its details sit, and a drag hides what was missed (the page picture is drawn and its pixels read); `tests/app-privacy-parity.test.mjs` › a PDF page is shown as a picture made on this Mac… |
| PII review allows selecting all possible values in addition to detected items | COVERED | `tests/app-privacy-parity.test.mjs` › hiding or showing a whole group changes every place in it and the count; one place can be changed alone; › what the scan is sure of is hidden to begin with; what it is unsure of waits to be chosen |
| user can change mind between Mask and Redact after copy is created | COVERED | `ui-tests/privacy-backend.spec.mjs` › Hide personal details masks a table by default, blacks out on request and leaves the original as it was; `ui-tests/privacy-real.spec.mjs` › Hide personal details reads the file at once… (back, Black out, the copy is asked for again with `mode=redact`). The Create / Update wording is one "Save the copy" |

## image-compare-recovery.spec.mjs

| test name | outcome | where |
|---|---|---|
| Compare Images explains size mismatch, recovers by scaling, and saves the full difference PNG | PORTED | `ui-tests/images-parity.spec.mjs` › Compare images: two sizes are not compared until the second is fitted; then no change is found, Overlay fades the second picture, and the difference is saved at the first one’s size (real API; the saved PNG is 2 × 2). "A is 2 × 2 and B is 4 × 4" is now "The first is 2 × 2 and the second is 4 × 4"; "No pixel differed by more than 8" is now "No change found with this setting" |

## image-data-uri-recovery.spec.mjs

| test name | outcome | where |
|---|---|---|
| Image ↔ Data URI copies and saves an encoded URI, then recovers a malformed image URI | PORTED, with one GAP | `ui-tests/images-parity.spec.mjs` › Image ↔ data URI: the real route encodes a PNG, Copy and Save .txt hold that text; pasted text that is no image is refused and stays to be mended, then saves the same PNG (real API, the real 422). The field's invalid mark after the refusal: Gap 2 |

## image-icon-pack-platforms.spec.mjs

| test name | outcome | where |
|---|---|---|
| Icon Pack Generator validates platform choice and exports the complete three-platform ZIP | PORTED | `ui-tests/images-parity.spec.mjs` › App & web icons: no platform is refused before any request; all three make one ZIP with every size, each a real picture of that size (real API; the 18 entries, each PNG's size, the two `.ico` headers and the `.icns` header are read from the saved ZIP) |

## image-tools.spec.mjs

| test name | outcome | where |
|---|---|---|
| Images lists four tools, and the old image names open the merged tool with only their step | COVERED | `ui-tests/images-real.spec.mjs` › an old tool name opens on its one step, and Strip EXIF opens on Remove location & camera info; `tests/app-images-parity.test.mjs` › every image catalogue entry opens the page that replaced its 1.0.190 view. The four-card Images list is the old gallery; the new catalogue is `tests/app-catalogue.test.mjs` |
| a preset previews the photo, estimates the total, and saves one copy per photo in a new folder | COVERED | `ui-tests/images-backend.spec.mjs` › the batch resizes two PNGs, converts them to JPEG and compresses them into a new folder next to the originals (real files); the preview captions and the estimate line: `ui-tests/images-real.spec.mjs` › Resize, convert & compress opens empty, reads photos from the native selection and saves them with 1.0.190’s steps |
| steps can be added once, removed and remembered as My settings; Change… saves where it was chosen | COVERED | `ui-tests/images-real.spec.mjs` › a changed step becomes My settings, steps can be added and removed, and Instagram is 1.0.190’s; Change…: › Resize, convert & compress opens empty… (the save carries the chosen folder's grant; stubbed, so the file landing in that folder is the engine's test, `tests/test_image_batch_unittest.py`) |
| a selection with no photos says so and an unreadable photo is reported, not hidden | COVERED and PORTED | No photos: `ui-tests/images-real.spec.mjs` › a selection with no photos is refused with 1.0.190’s message. The unreadable photo: `ui-tests/images-parity.spec.mjs` › Convert images: a JPEG is saved as WebP in a new folder, a file that is no picture is named with the reason, and the originals are as they were |
| Collage & contact sheet is one tool with two outputs and one button | PORTED | `ui-tests/images-parity.spec.mjs` › Collage & contact sheet: the last picture dragged to the front leads the list, and the one page saves a collage, a PDF or a ZIP of PNG pages (real API; the saved collage has the size the page said) |
| the File inspector shows a Photo section and keeps the location hidden until Show | PORTED | `ui-tests/images-parity.spec.mjs` › File inspector: a photo gets a Photo card that keeps the place hidden until Show and hides it again; a text file beside it gets no card and no photo read (real API, a JPEG with a camera, a time and a position written into it). The Photo card page of its own is `ui-tests/images-real.spec.mjs` › the Photo card reads photo details… |
| a file that is not a photo has no Photo section | PORTED | same test (the text file in the same selection: no card, and no photo-details job is sent for it) |

## image-conversion.spec.mjs

These tests drove three pages 1.0.190 had already folded into Resize, convert & compress (the generic converter with an image chosen, Resize images, Remove image metadata). What a person could do there is judged against the batch page.

| test name | outcome | where |
|---|---|---|
| image converter creates a real WebP download from a selected local image | PORTED | `ui-tests/images-parity.spec.mjs` › Convert images: a JPEG is saved as WebP in a new folder… (real API; the file is a RIFF/WEBP, the original's bytes are unchanged). The copy is saved in a folder, not downloaded |
| image converter rasterizes a local SVG and converts it to the selected PNG target | GAP (already recorded) | Gap 4 of `node-pdf-files-data.md`: an SVG can no longer be converted |
| image converter explains alpha loss for JPEG and BMP and hides the note for WebP | GAP (already recorded) | Gap 4 of `node-pdf-files-data.md` (the page that carried the notice is gone). The sentence is still in `ui/proto/parity-fix-img.js:450`, the prototype's Media Toolkit, which the shipped toolkit (`ui/wire/media.js`) does not draw |
| image converter reports malformed image input and restores the conversion control | PORTED, with one GAP | Same Convert images test: the broken file is named in the result with "The image file is invalid or cannot be decoded." and the good photo is still saved. The Report bug link beside the broken file's preview: Gap 3 |
| image converter opens the shared converter screen, which accepts tabular files too | NOT APPLICABLE | The shared converter page is gone. Convert images opens the batch on its Format step (`ui-tests/images-real.spec.mjs` › an old tool name opens on its one step…); tables have their own converter (`ui-tests/editors-backend.spec.mjs`) |
| image resize sends a selected batch and downloads its ZIP while retaining the input | NOT APPLICABLE | Replaced: resized copies go into a new folder next to the originals, not a ZIP. `ui-tests/images-backend.spec.mjs` › the batch resizes two PNGs… (real files, originals kept) |
| image resize explains a server batch-work limit and lets the user retry | NOT APPLICABLE | The upload route `/api/images/resize` is not called by the new page; the batch is a file job. A job that fails: `ui-tests/images-real.spec.mjs` › a save that fails says nothing was saved and keeps the photos |
| single image resize reads output dimensions from the real API and downloads the image | COVERED | `ui-tests/images-backend.spec.mjs` › the batch resizes two PNGs… (the saved files' real sizes are read); the After caption with its size: `ui-tests/images-real.spec.mjs` › Resize, convert & compress opens empty… |
| EXIF cleanup returns a verified image copy and clears transient state | PORTED | `ui-tests/images-parity.spec.mjs` › Remove location: a photo that holds a camera and a place is saved without them, and the original still has them (real API; the saved JPEG has no Exif segment). What the page says before and after: `ui-tests/images-real.spec.mjs` › Remove location says what is in the photo, then that it is gone… |
