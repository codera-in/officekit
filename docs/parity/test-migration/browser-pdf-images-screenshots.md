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
