# Parked browser specs, migrated: PDF, personal details, images, screenshots

The 1.0.190 window's Playwright specs were parked in `legacy/ui-tests/` when the new window shipped. This is what became of every test in the PDF, personal-details, image, remove-background and screenshot files: one outcome each. A parked file is deleted once every test in it has an outcome. Gaps new to this ledger are listed in full at the end; a gap an earlier ledger already holds is cited, not repeated.

Outcomes:
- **COVERED**: a live test already asserts the same behaviour of the new window. `ui-tests/*.spec.mjs` are browser tests, `tests/*.test.mjs` Node tests.
- **PORTED**: a new browser test asserts it against the shipped page (`ui-tests/*-parity.spec.mjs`). Each was seen red once with its key assertion turned round.
- **NOT APPLICABLE**: the test asserted the old page's markup or layout, or a design the new window replaced.
- **GAP**: the old window did something for the user that the new one does not. No product code was changed and no failing test was written.

New specs run the shipped page (`dist-ui`). `pdf-parity`, `pdf-editor-parity` and `images-parity` use the real local API, as `pdf-backend.spec.mjs` does; `screenshot-parity` and `screenshot-tools-parity` stub the native bridge and the editing service, as `screenshot-real.spec.mjs` does (the Finder-drop test uses a real file and a real file selection); `screenshot-settings-parity` runs Settings on the stubbed shell of `settings-stub.mjs`.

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

## image-text.spec.mjs

The editor tests are in `ui-tests/screenshot-tools-parity.spec.mjs` (reader stubbed, as the old spec did); the Images › Image to text tests are in `ui-tests/images-parity.spec.mjs`.

| test name | outcome | where |
|---|---|---|
| Copy text is the last rail tool; it reads the image, outlines the lines and copies all of them | PORTED, with one GAP | `screenshot-tools-parity` › Copy text is the last rail tool; it reads the picture once, outlines the lines, adds its own main button and copies every line. Save no longer steps down: Gap 4. |
| click, ⇧-click and ⌘C copy only the chosen lines, in reading order; Esc clears, then leaves | PORTED | `screenshot-tools-parity` › Copy text: a click, a ⇧-click and ⌘C copy only the chosen lines… |
| a drag box chooses the lines it touches, and choosing another tool leaves Copy text | PORTED | `screenshot-tools-parity` › Copy text: a dragged box chooses the lines it touches… |
| when no reader is available the editor says so and leaves the tool | PORTED | `screenshot-tools-parity` › Copy text: when no reader is available the editor says so and leaves the tool |
| Images › Image to text: Choose image, the text appears editable, Copy text and Download .txt | PORTED | `images-parity` › Image to text: a pasted picture with no name is read, the text can be mended… (Download .txt goes through the Mac's save panel) |
| Images › Image to text: a read that finishes after leaving the view says nothing in the next one | PORTED | `images-parity` › Image to text: a slow read of an earlier picture never replaces… |
| Images › Image to text: when no reader is available the bar says so and both buttons stay off | COVERED | `ui-tests/images-real.spec.mjs` › Image to text reads… (the 503 case) |
| at the 1100 x 760 minimum window every rail tool, Copy text last, fits above the dock without moving the page | PORTED | `screenshot-tools-parity` › at the 1100 × 760 minimum window every rail tool, Copy text last, fits above the bar… |
| Images › Image to text: a pasted image with no name is read, and Download .txt names the file after it | PORTED | `images-parity` › Image to text: a pasted picture with no name is read… |
| Images › Image to text: a dropped image is read once | PORTED | `images-parity` › Image to text: a dropped picture is read once… |
| Images › Image to text: a slow read of an earlier image never replaces the text of the one chosen after it | PORTED | `images-parity` › Image to text: a slow read of an earlier picture never replaces… |
| Images › Image to text: an image the reader cannot read is stated in the bar | PORTED | `images-parity` › Image to text: a dropped picture is read once… (the 422 part) |
| Images › Image to text: an image with no text says so in the bar, and Copy stays off | COVERED | `ui-tests/images-real.spec.mjs` › Image to text with nothing found…; also the "no text" part of the dropped-picture test above |

## remove-background.spec.mjs

All in `ui-tests/screenshot-tools-parity.spec.mjs`, with `remove_background_status`, `_analyze` and `_apply` stood in for, as the old spec did.

| test name | outcome | where |
|---|---|---|
| Remove background sits just before Frame and Copy text at the end of the rail, 40 px, and greyed out with the reason when it cannot run | PORTED | › Remove background sits before Frame and Copy text at the end of the rail, the size of the other tools, and is off when this Mac cannot run it. The rail is 36 px now, so the size is compared with Frame's. The reason is asserted on `aria-label`; that it no longer shows on hover is already recorded (`node-media-images-dictation.md` › Screenshot editor: the reason Remove background is unavailable…). |
| without the desktop app the tool says so instead of failing | PORTED | › Remove background without the desktop app is off and says it needs the app… (the test takes the shell away and has the tool ask again; the reason is read from `aria-label`) |
| choosing it finds subjects at once; click keeps or drops one; the bar keeps to three counted buttons | PORTED | › Remove background finds the subjects at once; a click keeps or drops one, the last one cannot be dropped, and the bar shows one button |
| Remove background replaces the image as one undoable step; None, White or a colour is sent to the native side | PORTED | › Remove background replaces the picture as one step that Undo and Redo cross… The editor's state is not on `window` any more, so the step is seen through Undo, Redo and the picture's size. |
| a custom colour and the transparent default are validated before they leave the page | PORTED | › Remove background: a color of your own is sent in capitals, with every subject kept |
| no subject says so in plain words and leaves the image and the tool as they were | PORTED | › Remove background: no subject is said in plain words… |
| a single subject needs no choosing; Shift+R starts it and Esc cancels | PORTED | same test (second half) |
| a subject that covers the whole image is a screenshot: nothing is cut, and Crop opens with Panel on | PORTED | › Remove background on a screenshot (one subject covering it all) cuts nothing and opens Crop with Panel on |

## screenshot-editor.spec.mjs

Ported tests are in `ui-tests/screenshot-parity.spec.mjs`. The service is stood in for (the old spec did the same); the real service is driven by `ui-tests/screenshot-real.spec.mjs` and `editors-backend.spec.mjs`. The editor's state object is no longer on `window`, so each test reads what the editor sends for its preview (`/api/screenshot/edit`) and what the page shows.

| test name | outcome | where |
|---|---|---|
| the editor saves with Copy and Save only; the Media Toolkit handoff waits for the Save format choice | COVERED | `tests/app-screenshot-parity.test.mjs` › the loaded editor shows Copy and Save in its bar… and › Save and its format caret are one button…; `ui-tests/screenshot-real.spec.mjs` › PNG · optimized hands the edited copy to the Media Toolkit… |
| rectangle and text annotations can be drawn and exported from the editor | PORTED | › a rectangle is drawn by dragging and a text note by clicking, and Save saves both |
| placing text returns to Select so another click moves it instead of duplicating it | PORTED | › placing text returns to Select… |
| a new text box starts empty, so extra clicks never save a copy of the last text | PORTED | › a new text box starts empty, and an empty one saves nothing |
| Freehand draws the pointer path live instead of showing a rectangular region | PORTED | › Pen draws the pointer's path while it moves, not a box |
| directional stamps, rotation, pixelation and annotation erasing compose through undoable edits | PORTED | › a stamp, a quarter turn, a pixelated area and the eraser are each one edit… |
| zoom scales a large fitted image by one step instead of its backing pixel size | PORTED | › ⌘= zooms in by a fifth, ⌘− back and ⌘0 fits; a large fitted picture grows by one step… |
| the Save menu offers four formats, and Save exports the chosen WebP with Copy still available | PORTED | › the Save menu offers four formats, Escape closes it, and Save writes the chosen WebP |
| ControlOrMeta+S saves in the chosen format | PORTED | › ⌘S saves in the chosen format without another click |
| Enter in the text editor adds a line, the overlay shows both lines, and Escape commits them as one text mark | PORTED | › Enter in the text box adds a line, and Escape keeps both lines as one note |
| Copy image shows a success toast and surfaces clipboard failures | PORTED | › Copy puts the edited picture on the clipboard and says so; a clipboard that refuses is said too. That the failure is a plain toast without Report bug is already recorded (`node-media-images-dictation.md` › Screenshot editor: a failed Copy is a plain toast). |
| screenshot editor pastes an image and clears it without calling the processor | PORTED | › a pasted picture opens without the service being asked, and Clear image empties the editor |
| screenshot editor reads a clipboard image from the native Tauri bridge on explicit paste | PORTED | › Paste from clipboard reads the picture the Mac's clipboard holds |
| at the 1100 x 800 minimum the canvas stays above the dock, the rail stays put and the image name truncates | PORTED | › at the 1100 × 800 window the picture stays above the bar, the rail keeps its width and the file name is set to end in an ellipsis |
| screenshot editor crops, blurs, masks, undoes, redoes and exports an opaque PNG | PORTED | › blur, undo and redo, a crop applied with Enter and a mask in a chosen color are saved as PNG, then as JPEG |
| PNG · optimized sends the edited PNG to Media Toolkit and keeps the editor image (QA-3) | COVERED | `ui-tests/screenshot-real.spec.mjs` › PNG · optimized hands the edited copy to the Media Toolkit as 1.0.190 did… |
| an image dragged over the empty editor highlights the drop zone, and dropping it opens the image (SE-1, QA-4) | PORTED | › a file dragged over the empty editor lights the drop zone and is accepted; dragged text is neither; a dropped picture opens |
| crop shows Apply crop and Cancel, hides Copy and Save, Esc restores them, and Apply makes a smaller image | PORTED | › a pending crop shows Apply crop and Cancel in place of Copy and Save… |
| while dragging a rectangle, the mark is drawn as an SVG shape over the canvas | PORTED | › while a rectangle is dragged it is drawn as a shape over the picture |
| holding Space pans, and releasing it restores the previous tool | PORTED | › holding Space pans, and letting go gives the tool back |
| ? opens the shortcut sheet and Escape closes it | PORTED | › ? opens the shortcut sheet and Escape closes it |
| the rail tooltips show their letters and the Pan tool is gone | PORTED | › the rail's tools are one size on one vertical line, and each says its key; Pan gone is also `tests/app-screenshot-parity.test.mjs` › the editor has no More menu, Pan tool… |
| tool rail buttons share one 40px square and one vertical axis | PORTED | same rail test. The square is 36 px in the new rail, so the test asserts one size and one axis, not 40. |
| options bar controls share uniform height and precise vertical center alignment | PORTED | › the options strip shows only the chosen tool's controls, on one line (the controls' centres are compared; the old 28 px height was a rule of the old stylesheet) |
| the options strip shows only the active tool controls when switching Rectangle, Mask and Blur | PORTED | same test |
| the shortcut picker is in Settings, not the empty state, and changing it sends screenshot_shortcut_configure | COVERED | `ui-tests/settings-mac-real.spec.mjs` › Screenshots: the capture bar as saved, and each change… (sends `{choice: 2}`); `tests/app-screenshot-parity.test.mjs` › the editor has no … shortcut picker |
| the counted buttons are exactly the ones each editor state shows (QA-2, AGENTS.md Button Limit) | PORTED | › the counted buttons are exactly the ones each editor state shows |
| Escape closes an open Save menu (QA-2) | PORTED | › the Save menu offers four formats, Escape closes it… |
| ⌘= zooms in, ⌘− zooms out by about a fifth, and ⌘0 fits the image (QA-5, SE-10) | PORTED | › ⌘= zooms in by a fifth, ⌘− back and ⌘0 fits… |
| the Shapes flyout items take the pointer, only its summary reads as pressed, and Rounded has an icon (PM-17, UX-2) | PORTED | › the Shapes list, the Outline and Border popovers and Position… take the pointer |
| the Outline and Border popovers take the pointer from the options strip (UX-17) | PORTED | same test |
| Position… opens its X, Y, W and H inputs by pointer (UX-3, SE-6) | PORTED | same test |
| at 1100 x 800 with a mark selected the strip fits: Position… and Delete are on screen and take the pointer (UX-18, SE-12) | PORTED | › at 1100 × 800 with a mark selected the strip fits: nothing overlaps… |
| at 900 px with a mark selected no strip items overlap (UX-18) | NOT APPLICABLE | The window cannot be narrower than 1100 px (`src-tauri/tauri.conf.json:18`); the overlap check runs at 1100 in the test above. |
| Enter on a focused "Cancel" cancels a pending crop instead of applying it (CR-17) | PORTED | › a pending crop shows Apply crop and Cancel… |
| a one-line text box stays one line tall and inside the image (UX-11) | PORTED | › a one-line text box stays one line tall and inside the picture |
| a text drag does not highlight the drop zone, and a file drag does (QA-10) | PORTED | › a file dragged over the empty editor lights the drop zone… |
| dragover over an empty editor is accepted for files and not for text (QA-10) | PORTED | same test |
| a drop onto a loaded editor does not replace the image (QA-10) | PORTED | › a picture dropped on a loaded editor, or while another is still opening, does not replace it… |
| a second image dropped while the first is still loading does not replace it | PORTED | same test |
| dropping a non-image file on the empty editor names the formats it takes (QA-10) | PORTED | same test |
| a click with Stamp places one stamp, a second click another, and the tool stays on Stamp (SF-1) | PORTED | › a click with Stamp places one stamp… |
| frame swatches are 18 px and all of them show at the window minimum | PORTED | › Frame: the swatches are 18 px and all show at the window minimum… |
| Frame previews the backdrop, reads "framed" in the file bar, and Save sends it as the last edit (SF-5 … SF-7) | PORTED | › Frame shows the backdrop, reads "framed" in the file bar, and Save and Copy send it as the last edit; No frame removes it |
| Shift+C finds the edges of a plain margin and proposes them as the pending crop (SF-10, SF-11) | PORTED | › ⇧C finds the edges of a plain margin and proposes them as the pending crop… |

Added while checking AGENTS.md's approved annotation list, with no parked test behind it: › Highlight and Circle are drawn by dragging, and a stamp that is dragged becomes a callout.

## screenshot-panel-crop.spec.mjs

| test name | outcome | where |
|---|---|---|
| Crop › Panel: a click on the tweet proposes the card, Enter keeps only the card | PORTED | `ui-tests/screenshot-parity.spec.mjs` › Crop › Panel sits beside Auto; a click on the card's text proposes the card, and Enter keeps only the card |
| Crop › Panel: a click on the page says there is no separate panel and proposes nothing; a drag still crops | PORTED | `ui-tests/screenshot-parity.spec.mjs` › Crop › Panel (⇧P): a click on the page itself says there is no separate panel… |
| the Frame strip's Shadow switch keeps its own proportions on the 28 px line | NOT APPLICABLE | The old rule kept a switch-shaped control from being stretched by the strip's 28 px rule. Shadow is a 12 px checkbox with `role="switch"` in the new strip and there is no 28 px rule. That it sits on the strip's line is in › Frame: the swatches are 18 px…; its size is in `tests/app-screenshot-parity.test.mjs` › the Crop strip has Panel beside Auto… |

## screenshot-native-drop.spec.mjs

| test name | outcome | where |
|---|---|---|
| a native drag of an image over the empty editor highlights the drop zone; a text drag does not; leaving clears it | PORTED | `ui-tests/screenshot-tools-parity.spec.mjs` › a native drag of a picture over the empty editor lights the drop zone, a text file does not, and leaving clears it |
| a native drop of one image on the empty editor opens it in the editor, not File intake (SE-1, PM-1) | PORTED | `ui-tests/screenshot-tools-parity.spec.mjs` › a real picture dropped from Finder on the empty editor opens in it, not in the tool choice… (a real file and a real file selection from the API) |
| a native drop of a non-image file still goes to File intake | PORTED | same test (the text file) |

## screenshot-capture-bar-routing.spec.mjs

| test name | outcome | where |
|---|---|---|
| a capture-bar edit opens the editor on the Screenshot tab with the image and Crop selected | COVERED | `ui-tests/screenshot-real.spec.mjs` › a capture from the capture bar or the screenshot shortcut opens in the editor with its tool, also while it is open |
| in a build without the Screenshot tool, a capture-bar edit leaves the page as it is | PORTED | `ui-tests/screenshot-tools-parity.spec.mjs` › a capture-bar edit in a build without the Image editor opens nothing and says the tool is not in this build |
| a capture-bar edit with a malformed image shows the error on the Screenshot tab | PORTED | `ui-tests/screenshot-tools-parity.spec.mjs` › a capture-bar edit whose picture cannot be decoded opens the editor, says why, and shows no picture (the sentence is now "The capture could not be opened.") |
| a capture-bar settings event opens Settings with the capture bar card in view | COVERED | `ui-tests/native-real.spec.mjs` › capture bar, launcher, notices, meeting card and media hand-offs open their page; `tests/app-native.test.mjs` (`capture-bar-settings` → Settings › Screenshots) |
| the media clipboard loop makes no clipboard read while the capture bar owns it, and says so | GAP (already recorded) | `node-media-images-dictation.md` › Media Toolkit: clipboard monitoring (known): the loop and its note are not in the new page |
| the media clipboard note is hidden when the capture bar does not own the clipboard | GAP (already recorded) | same |

## screenshot-capture-bar.spec.mjs

The capture bar's settings are rows of Settings › Screenshots now, not a card. Node: `tests/app-capture-bar-parity.test.mjs` (the pane's own code, against the old card's fixture). Browser: `ui-tests/settings-mac-real.spec.mjs` › Screenshots: the capture bar as saved, and each change through capture_bar_settings_save ("live Settings" below) and the new `ui-tests/screenshot-settings-parity.spec.mjs` ("settings-parity" below).

| test name | outcome | where |
|---|---|---|
| the Capture bar section renders its twelve rows with the saved values | COVERED | live Settings; Node per-scenario tests (rows and values against the old card's fixture) |
| the corner options sit in the shared segmented control | PORTED | settings-parity › each capture bar switch and choice saves only its own field, and the corner pressed is the corner shown |
| the shortcut help names the capture shortcut chosen in the Screenshot editor | PORTED | settings-parity › the capture shortcut's help names the shortcut chosen above it |
| auto-compress lists the image pipelines only and keeps the fixed choices without PNG | PORTED | settings-parity › Auto-compress lists the fixed choices without PNG and only the image pipelines… |
| a saved pipeline that is no longer listed still shows as the saved choice | PORTED | settings-parity › a saved pipeline that is no longer listed still shows as the saved choice… |
| the section is hidden when the native settings read fails, with no error text | PORTED | settings-parity › when the capture bar's settings cannot be read its rows are left out, with no error text |
| the macOS screenshot help names the folder the native side returns | COVERED | live Settings (`Watches ~/Pictures/Shots`) |
| the master switch saves only enabled | PORTED | settings-parity › each capture bar switch and choice saves only its own field… |
| the OfficeKit capture shortcut switch saves only sources.shortcut | PORTED | same test |
| toggling macOS screenshots saves only that field | PORTED | same test |
| the clipboard switch saves only sources.clipboard | PORTED | same test |
| the trim copied text switch in Clipboard & snippets saves only trimCopiedText | PORTED | settings-parity › Trim copied text, in Clipboard & snippets, saves only its own field, also while the capture bar is off |
| trimming copied text works with the capture bar off | PORTED | same test |
| auto-compress saves compress | PORTED | settings-parity › each capture bar switch and choice… |
| auto-compress saves convert to WebP | COVERED | `tests/app-capture-bar-parity.test.mjs` › the other controls send what 1.0.190 sent: sources, auto action, close delay, kept days and corner |
| auto-compress saves the pipeline by its UUID | PORTED | settings-parity › Auto-compress lists… and saves a pipeline by its id |
| auto-compress saves off | COVERED | Node › the other controls send what 1.0.190 sent… |
| choosing a close delay saves closeAfterSeconds | PORTED | settings-parity › each capture bar switch and choice… |
| choosing Never until dismissed saves closeAfterSeconds 0 | COVERED | Node › the other controls send what 1.0.190 sent… |
| choosing 30 days for originals saves keepOriginalsDays | COVERED | Node › the other controls send what 1.0.190 sent… |
| choosing a corner saves the corner and presses that option | PORTED | settings-parity › each capture bar switch and choice… |
| with the bar off only the master switch shows | PORTED | same test (after the master switch is turned off) |
| with the bar on every row shows, sources first, then behaviour | COVERED | Node per-scenario tests (row order against the fixture); live Settings |
| the Privacy group shows its defaults and each control saves only its field | COVERED | Node › the saved privacy values show… and › each Privacy control saves only its own field… |
| settings saved before Mask PII show the Privacy defaults | COVERED | Node › the saved privacy values show, and the defaults show for settings without a privacy block |
| turning the bar on with no source on also turns on macOS screenshots | COVERED | Node › turning the bar on with no source chosen also turns on macOS screenshots |
| turning the bar on keeps the sources already chosen | COVERED | Node › the other controls send what 1.0.190 sent… (the switch sends only `enabled` when a source is on) |
| the Screenshot editor holds no capture bar settings, only a link that opens them in Settings | PORTED, with one GAP | settings-parity › the Image editor holds no capture bar settings; its Image menu has a link that opens them in Settings › Screenshots. The link on the empty editor is hidden: Gap 5. |
| a failed save puts the control back and shows the error under the section | COVERED | Node › a refused save puts the saved value back and says why |
| the section adds no counted buttons | COVERED and PORTED | Node › the Capture bar card adds no counted buttons; settings-parity asserts `buttonCount` ≤ 3 on the pane |
| the section is hidden when there is no native app | PORTED | settings-parity › when the capture bar's settings are not there its rows are left out, with no error text |

## Approved Screenshot Editor behaviour (AGENTS.md) and where it is tested now

| behaviour | live test |
|---|---|
| Text, Rectangle | `screenshot-parity` › a rectangle is drawn by dragging and a text note by clicking… |
| Highlight, Circle | `screenshot-parity` › Highlight and Circle are drawn by dragging… |
| Crop, blur, opaque mask | `screenshot-parity` › blur, undo and redo, a crop applied with Enter and a mask in a chosen color… |
| A stamp places on a click; a drag draws a callout | `screenshot-parity` › a click with Stamp places one stamp… and › Highlight and Circle…, and a stamp that is dragged becomes a callout |
| Frame backdrop, included in Copy and Save | `screenshot-parity` › Frame shows the backdrop… Save and Copy send it as the last edit |
| Crop › Auto (⇧C) | `screenshot-parity` › ⇧C finds the edges of a plain margin… |
| Copy text through `POST /api/image-texts`: rail tool G | `screenshot-tools-parity` › Copy text… (4 tests); `screenshot-real` › Copy text (G) reads the text through /api/image-texts… |
| Copy text: Images › Image to text | `images-parity` › Image to text… (3 tests); `images-real` › Image to text reads… |
| Copy text: capture bar File › Copy text | Native panel, not this window: no browser test can reach it. Not checked in this batch. |
| Crop › Panel (⇧P) | `screenshot-parity` › Crop › Panel… (2 tests) |
| Remove background on a UI screenshot turns Panel on | `screenshot-tools-parity` › Remove background on a screenshot (one subject covering it all) cuts nothing and opens Crop with Panel on |

## Gaps

New in this batch. Product code was not changed.

**Gap 1. Protect PDF: the password boxes are never marked invalid.** `pdf-protect.spec.mjs` › "validation marks the fields and keeps the action disabled" asserted `aria-invalid="true"` on the password and the confirm box when they are too short or differ. The new page only writes a note under them (`fxNote`, `ui/proto/polish.js:315`; `protectCheck`, `ui/proto/parity-fix-pdfcalc.js:102-107`) and sets no `aria-invalid`. A screen reader user is not told which box is wrong. **Closed 2026-12-25 by 50077ed:** `tests/app-gaps-pdf-files.test.mjs` › Protect marks the boxes to fix as 1.0.190 did: the password when it is too long, the confirmation whenever the pair is not right; `ui-tests/gaps-pdf-files.spec.mjs` › Protect marks the password and confirmation boxes invalid while they need fixing, and no password leaves its box.

**Gap 2. Image ↔ data URI: text the server refuses still reads as fine.** `image-data-uri-recovery.spec.mjs` asserted that after a 422 the text box has `aria-invalid="true"` and the line under it shows the server's message. Now, after the refusal, the box has no `aria-invalid`, the line under it still says "Looks like an image data URI." in the ok tone, and the error line reads "The file contents do not match its image type. Report bug". `ui/wire/images.js:384,392` set the invalid state only for the page's own checks. The user sees a green hint beside an error, and is offered a bug report for a mistake in their own input. **Closed 2026-12-25** by `fix(images): text the service refuses marks the data URI box and says why under it`: `tests/app-gaps-images.test.mjs` › Image ↔ data URI: text the server refuses marks the box invalid and says why under it, with no Report bug (and › a refusal is written as text…, › a failure that is not about the text stays an alert…); `ui-tests/gaps-images.spec.mjs` › Image ↔ data URI: text the service refuses marks the box invalid…. A 422 is shown in the line under the box (bad tone, the box `aria-invalid`) and no alert line is drawn, so nothing offers Report bug; any other failure is still an alert. 1.0.190 also coloured its dock status as an error; the new window does not draw errors in the bar, so the bar keeps its resting line.

**Gap 3. Resize, convert & compress: a broken picture offers Report bug.** `image-conversion.spec.mjs` › "reports malformed image input…" (approved 2026-12-01) asserted that a rejected file carries no Report bug. The batch preview now shows "This image could not be processed. Report bug" (`ui/wire/images.js:159` draws it as `role="alert"`; `ui/proto/parity-fix-app.js:330` adds the link to every alert). A damaged file is not a defect of the app. **Closed 2026-12-25** by `fix(images): a picture the engine refuses offers no Report bug in the batch preview`: `tests/app-gaps-images.test.mjs` › a picture the engine refuses is said in the preview without an alert, so no Report bug is added; an app failure is an alert (and › a file job the engine fails is marked as its refusal…, › the preview keeps what kind of failure it was…); `ui-tests/gaps-images.spec.mjs` › Resize, convert & compress: a file that is no picture says so in the preview with no Report bug… and › … a preview the service cannot make at all is an alert with Report bug. The change is at the preview's own line (`role="status" aria-live="assertive"` for a job the engine failed, `role="alert"` otherwise); `ui/proto/parity-fix-app.js` is untouched.

**Gap 4. Image editor › Copy text: Save does not step down.** `image-text.spec.mjs` › "Copy text is the last rail tool…" asserted that while Copy text is on, Copy text is the bar's primary button and Save is not. The editor's code still swaps `btn-primary` for `btn-outline` on Save (`assets/officekit-screenshot-text.js:150-151`), but the new markup gives Save the class `primary` (`ui/wire/screenshot.js:162`) and no stylesheet has a `btn-outline` rule. Measured: both Copy text and Save are filled indigo (`rgb(79, 70, 229)`) at the same time. Two primary buttons sit side by side, against "one primary action" in the house rules. **Closed 2026-12-25** by `fix(screenshot): Save steps down while Copy text is on`: `tests/app-gaps-images.test.mjs` › Image editor › Copy text: the class the module takes off Save is the one that makes it the primary button here; `ui-tests/gaps-images.spec.mjs` › Image editor › Copy text: while it is on, Copy text is the one filled button and Save steps down; leaving it makes Save primary again. `assets/officekit-screenshot-text.js` now also switches the class `primary`, which is what fills a button in the new window.

**Gap 5. Image editor: the empty editor has no way to the capture bar's settings.** `screenshot-capture-bar.spec.mjs` › "the Screenshot editor holds no capture bar settings, only a link that opens them in Settings" clicked "Capture bar settings" on the empty editor. The link is in the new markup with `hidden` (`ui/wire/screenshot.js:24`) and nothing shows it; the click handler for it is still wired (`ui/wire/screenshot.js:277`). The same link in the Image menu works, but that menu only exists once a picture is loaded. If hiding it was a design decision, it is not written down in `docs/parity/` or `DESIGN_SYSTEM.md`. **Closed 2026-12-25** by `fix(screenshot): the empty Image editor shows its Capture bar settings link again`: `tests/app-gaps-images.test.mjs` › Image editor: the empty editor shows the Capture bar settings link in its drop zone, as a text link that opens Settings; `ui-tests/gaps-images.spec.mjs` › Image editor: the empty editor has a Capture bar settings link that opens Settings › Screenshots, by click and by key. Evidence that it was shown: 1.0.190 drew it in the drop zone at all times (`legacy/index.html:2102`, no `hidden`); the approved prototype's empty state has it (`ui/proto/parity-overlays.js:659`, `data-se="cbsettings"`) and its spec says "…and a Capture bar settings link" (`ui/specs/specs-img.js:950`). It was shown in the new window until `ea2f525` (2026-12-23, "the empty screenshot editor is a normal page"), which added `hidden` with no decision recorded. The page's head row also has "Screenshot settings", which opens the same pane; the prototype had both. It is a text link, so the empty editor still counts two buttons.

Found while porting, with no parked test behind it:

- **Images › Compare images: at the 1100 px window "Make the second fit the first" wrapped onto two lines.** The middle of the link's box was then on the sentence, not on the link, so a click there missed it: the cause of `images-real.spec.mjs` › "Compare images shows the size mismatch and its fix…" failing every time on compact-webkit (5 of 5), and why the parity spec presses the link by key. **Closed 2026-12-25** by `fix(images): the fit link in Compare images stays on one line`: `ui-tests/gaps-images.spec.mjs` › Compare images: “Make the second fit the first” stays on one line at every window width, so a click on it lands; the old failure now passes 5 of 5 on both projects.

- **Images › Image to text: a save that fails after one that worked still says "Saved".** The bar prefers the last saved name over the newer failure line (`ui/wire/images.js:458-459`: the catch sets only `RT.line`, and the bar shows `RT.saved` first). **Closed 2026-12-25 by ecb42c5:** `tests/app-gaps-pdf-files.test.mjs` › Image to text: a Download .txt that fails no longer leaves the earlier "Saved" in the bar; `ui-tests/gaps-pdf-files.spec.mjs` › Image to text: a Download .txt that fails after one that worked says so, not "Saved".
