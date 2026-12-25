# Parked Node tests, migrated: PDF, files, data, privacy, records

The 1.0.190 window's Node tests were parked in `legacy/tests/` when the new window shipped. This is what became of every test case in the PDF, privacy, statement, data, files, workspace, records and similar-images files: one outcome each. The parked files are deleted; gaps are listed in full at the end.

Outcomes:
- **RESTORED**: the code under test still ships, so the test is live again (`tests/<name>.test.mjs`), reading what the build ships.
- **COVERED**: a live test already asserts the same behaviour of the new window. `ui-tests/*.spec.mjs` are the browser tests (`npm run test:ui`).
- **PORTED**: a new test asserts it against the new window's code (`tests/app-*-parity.test.mjs`). Each was seen red with the behaviour broken in a scratch copy of the sources.
- **NOT APPLICABLE**: the test asserted the old page's markup or a design the new window replaced.
- **GAP**: the old window did something for the user that the new one does not. No product code was changed and no failing test was written. Where only part of a test is lost, the row says what the rest became.

## pdf-compress-readable-sizes, pdf-delete-pages-readable-sizes, pdf-merge-readable-sizes, pdf-metadata-readable-sizes, pdf-pages-to-images-readable-sizes, pdf-reorder-readable-sizes, pdf-split-readable-sizes, pdf-protector-output-size, pdf-unlock-output-size, pdf-workbench-file-size

Ten files with one test each, all asserting that the old page wrote a chosen PDF's size and the output's size with `OfficeKitFormatters.fileSize`.

| test name | outcome | where |
|---|---|---|
| Compress PDF formats its source, output and comparison sizes in source and packaged UI | PORTED | `tests/app-pdf-parity.test.mjs` › a chosen PDF and the copy made from it say their size in readable units, down to one byte |
| Delete PDF Pages formats tiny source and output sizes in source and packaged UI | PORTED | same test |
| Merge PDFs keeps tiny selected and output sizes readable in source and packaged UI | PORTED | same test |
| Remove PDF Metadata formats tiny input and output sizes in source and packaged UI | PORTED | same test |
| PDF Pages to PNG/JPEG formats small source and ZIP sizes in source and packaged UI | PORTED | same test |
| Reorder PDF Pages formats tiny source and output sizes in source and packaged UI | PORTED | same test |
| Split by Pages formats small source and ZIP sizes in source and packaged UI | PORTED | same test |
| PDF AES-256 Protector formats a small output in readable units | PORTED | same test |
| PDF Password Remover formats a small unlocked output in readable units | PORTED | same test |
| PDF workbench uses readable shared units for every selected file | PORTED | same test |

The units changed on purpose: the new pages write sizes with the done card's `size` (`ui/data/pdf.js:198`, "3.2 KB"), not `OfficeKitFormatters.fileSize` ("3.1 KiB"), and the build turns "64 MiB" in the old client's messages into "64 MB" (`scripts/build-app-ui.mjs`, "People read sizes as MB"). `assets/officekit-formatters.js` is no longer loaded by the main window; `tests/officekit-formatters.test.mjs` still tests the file.

## pdf-metadata-dock

| test name | outcome | where |
|---|---|---|
| PDF metadata result hides the create action so the shared dock can show result actions | PORTED | `tests/app-pdf-parity.test.mjs` › once a PDF is made the run button gives way to Download as the one filled button; before that the run button is there |

## pdf-result-done

| test name | outcome | where |
|---|---|---|
| source: a finished PDF task shows the done card and reveals it, for every tool | PORTED | `tests/app-pdf-parity.test.mjs` › every PDF tool ends on a done card with a headline of its own; › a made file offers Download and never Copy, and Show in Finder only once it is saved; text and reports can be copied |
| bundle: a finished PDF task shows the done card and reveals it, for every tool | PORTED | the same two tests. There is one source now (`ui/`), not a page and a packaged copy of it |
| source: a rejected unlock password is inline, saves nothing and files no bug report | COVERED | `ui-tests/pdf-real.spec.mjs` › Unlock: a wrong password is said under the field and nothing is saved; a PDF with no password has nothing to unlock (the line's exact text, so no Report bug link is in it). The help line "OfficeKit never guesses passwords." is asserted in `tests/app-pdf-parity.test.mjs` › every task of the 1.0.190 PDF workbench still has a tool with a page of its own |
| bundle: a rejected unlock password is inline, saves nothing and files no bug report | COVERED | same |
| slice tools hand their result to the same done card | PORTED | `tests/app-pdf-parity.test.mjs` › every PDF tool ends on a done card with a headline of its own (slice tools included) |
| the result reveal scrolls immediately and respects reduced motion | COVERED | `ui-tests/pdf-real.spec.mjs` › a result that needs the room lands on its own edge: nothing of the card above it shows; `ui-tests/pdf-backend.spec.mjs` › In a narrow window the result comes into view, not left under a long list of options. The new landing sets the scroll position directly (`ui/wire/pdf.js:415`), so there is no animated scroll to turn off |

## pdf-split-result-reveal

| test name | outcome | where |
|---|---|---|
| Extract PDF Pages starts with blank page ranges that fit any source length | PORTED | `tests/app-pdf-parity.test.mjs` › Extract pages cannot run until every new PDF has its pages, and says so. (Once the page count is read the new page fills the two parts with halves of the real pages: `ui-tests/pdf-real.spec.mjs` › Split: pressing pages on the board fills the chosen part…) |
| Extract PDF Pages ends on the shared done card with Download ZIP | PORTED | `tests/app-pdf-parity.test.mjs` › Extract pages ends as one ZIP of the named PDFs, and odd or even pages as one PDF |
| Extract PDF Pages keeps its completed result within the three-button limit | COVERED | `ui-tests/pdf-backend.spec.mjs` › Split every few pages: the parts follow from the page count, and too few parts is said (button count ≤ 3 on the result). "+ Add another PDF" is now an in-text link drawn only before a result (`ui/proto/parity-fix-pdfcalc.js:139`) |

## pdf-unlock-bundle

| test name | outcome | where |
|---|---|---|
| PDF Password Remover suppresses bug reporting for a rejected password in source and bundle | GAP | Gap 1. The wrong-password half is COVERED by `ui-tests/pdf-real.spec.mjs` › Unlock: a wrong password is said under the field and nothing is saved… The other half (an unexpected failure can be reported) is lost |

## pdf-tools-shell-wiring

| test name | outcome | where |
|---|---|---|
| ARCH-5 and QA-12: images rows take Alt+ArrowDown reorder through the live gate, and plain ArrowDown does not | PORTED | `tests/app-pdf-parity.test.mjs` › rows of a tool that takes several files move with ⌥↑ and ⌥↓; a plain arrow, and a one-file tool, move nothing |
| QA-12: merge rows take no Alt reorder, because the live gate is closed for every task but images | NOT APPLICABLE | Reversed on purpose: every tool that takes several files has ↑/↓ links and ⌥ arrows (`ui/wire/pdf.js:131`). The port above and `ui-tests/pdf-real.spec.mjs` › Merge opens empty… assert it for Merge |
| QA-12: the generic output preview is hidden for each slice task and shown for merge | NOT APPLICABLE | The old page's second preview pane is gone. Every PDF tool draws one result card (`ui/wire/pdf.js:395`) |
| QA-12: image batches are checked by the slice, and PDF tasks by the shell rules that remain | PORTED | `tests/app-pdf-parity.test.mjs` › images are checked by the slice (200 at most) and PDFs by the core rules, each in its own words |
| ARCH-5: the images limit line comes from the slice, and index.html keeps no copy of the cap | PORTED | `tests/app-pdf-parity.test.mjs` › the images limit the page shows is the slice's own limit. The tool spec keeps its own copy of the line (`ui/specs/specs-pdf.js`, `pdf_from_images`); the test fails when the two differ |
| QA-12: the three slice gates are called with these exact arguments in index.html | NOT APPLICABLE | It counted call sites in the old inline script. The new call sites (`accept`, `move`, the key handler in `ui/wire/pdf.js`) are run by the ports above |

## pdf-workbench-ui

| test name | outcome | where |
|---|---|---|
| PDF workbench exposes the reviewed table extractor beside bank statement export | GAP | Gap 3 for one line ("not secure redaction" on Delete pages). The rest is PORTED: `tests/app-pdf-parity.test.mjs` › every task of the 1.0.190 PDF workbench still has a tool with a page of its own. Its markup checks (`data-pdf-tool`, element ids) are of the old page |
| PDF text client sends bounded options and validates text bytes and metadata | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF text client rejects unsafe inputs, malformed metadata and non-text downloads | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF table preview client validates bounded DTOs and sends only the selected file | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF table export client validates CSV/XLS/XLSX bytes and selection before requesting | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF Password Remover treats a rejected known password as correction guidance, not an app bug | GAP | Gap 1 (same as pdf-unlock-bundle). The wrong-password half is COVERED by `ui-tests/pdf-real.spec.mjs` › Unlock: a wrong password is said under the field and nothing is saved… |
| PDF Password Protector marks password confirmation feedback as local validation and recovers | COVERED | `tests/app-pdf.test.mjs` › protect: modes, passwords and permissions from either spec, and 1.0.190's confirm checks; `ui-tests/pdf-real.spec.mjs` › Protect: the confirm checks block the run; the password goes in the form once and is cleared everywhere after |
| PDF password workbench reports the revision-six UTF-8 byte limit | GAP | Gap 2 (the byte counters and their wording). The limit itself is COVERED: `tests/app-pdf.test.mjs` › the cut client sends what 1.0.190 sent and keeps its bounds; `tests/pdf-workbench-ui.test.mjs` › PDF client rejects wrong task file counts, oversized inputs and invalid options before network calls |
| PDF workbench task output and imported filenames are rendered as text | PORTED | `tests/app-pdf-parity.test.mjs` › a file name is written on the page as text, whatever it holds; › a new file, or a new order, drops the result made from the old one. (Removing a row does the same in `ui/proto/main.js:137`, an inline handler no Node test runs) |
| PDF workbench re-checks Run on page-range edits and drops a cleared output's actions | PORTED | `tests/app-pdf-parity.test.mjs` › Extract pages cannot run until every new PDF has its pages, and says so; › a new file, or a new order, drops the result made from the old one |
| PDF split screen exposes named page groups with accessible limits and a ZIP preview | NOT APPLICABLE | Old markup (ids, grid classes, a × button per group). Parts are now filled by pressing pages on the page board (`ui/wire/pdf.js` `splitBoard`; DESIGN_SYSTEM.md 1.12.0 "PDF tools show the real new pages"). The limits it named are the client's, RESTORED below |
| PDF client maps all supported tasks to declared endpoints and multipart fields | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF grouped split sends one source and named page groups to the ZIP endpoint | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF grouped split rejects invalid group counts, fields and bounds before network calls | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF grouped split rejects malformed, repeated, overlapping, and oversized page selections locally | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF page-management client posts compact page selections and complete reorder permutations | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF page-management client rejects empty, duplicate, out-of-range and incomplete selections before network calls | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF thumbnail client validates ordered PNG page lists and request bounds | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF client rejects wrong task file counts, oversized inputs and invalid options before network calls | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF client reads the shared safe API error envelope and rejects non-binary success | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name. It now goes through the shipped error reader (`officekitReadApiResponse`), not a stand-in, and also asserts a typed refusal and a non-JSON failure |
| PDF client rejects lookalike MIME types and corrupt file signatures | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |
| PDF client rejects oversized declared and actual outputs before accepting a download | RESTORED | `tests/pdf-workbench-ui.test.mjs`, same name |

The restored tests run on `pdfClientSource(legacy/index.html)`, the cut the build puts in the bundle as `OfficeKitPdfCode`.

## pdf-tools-ui

Restored cases are in `tests/pdf-tools-ui.test.mjs` under the same name: they run `assets/officekit-slice-pdf-tools.js`, which the bundle holds whole (`OfficeKitEditorCode.pdf`) and `ui/wire/pdf.js` runs every slice tool through. Ports are in `tests/app-pdf-tools-parity.test.mjs` (the real `ui/wire/pdf.js` on a stand-in page) unless another file is named.

| test name | outcome | where |
|---|---|---|
| slice registers first, with one destination per new ID routed to its pdfTool | PORTED | every PDF tool that runs a slice operation names one the bundled slice has, and the catalogue lists it |
| every new catalogue ID is a PDF slice tool and has an operation, copy entry and nav button | PORTED | same test |
| each operation calls only the route it declares, and that route exists | RESTORED | same name |
| request building: rotate sends the angle and ranges, and names the output | RESTORED | same name |
| request building: images keep the ordered batch and send only the image options | RESTORED | same name |
| request building: metadata view sends the file only, with no options field | RESTORED | same name |
| request building: watermark sends text or the image part, never both | RESTORED | same name |
| request building: page numbers send the template only for custom format | RESTORED | same name |
| request building: resize sends custom size and anchor only where they apply | RESTORED | same name |
| request building: grayscale sends DPI only for rasterizing; flatten sends the acknowledgement | RESTORED | same name |
| validation: page ranges must be strict and ascending, never repaired | RESTORED | same name |
| validation: watermark text needs NFC, 1–200 characters and no control characters | RESTORED | same name |
| validation: page numbers accept only {n} and {total}, and roman numerals stop at 3,999 | RESTORED | same name |
| validation: custom page size must convert to 72–14,400 pt and carry a unit | RESTORED | same name |
| validation: images batch is 1–200 image files, and PDFs are one file | RESTORED | same name |
| validation: flatten needs the signature acknowledgement only when a signed field exists | RESTORED | same name |
| error states: typed refusals keep their code, and untyped bodies never echo parser text | RESTORED | same name |
| error states: a 409 signature refusal surfaces the acknowledgement code to the caller | RESTORED | same name |
| response validation: wrong media type, non-PDF bytes and oversized outputs are rejected | RESTORED | same name |
| response validation: inspection must be a complete report with the expected shape | RESTORED | same name |
| button limit: every operation shows at most 3 visible buttons, idle and after a result | COVERED | `ui-tests/sweep.spec.mjs` › sweep `<tool id>` (every tool, every state it reaches: "more than 3 buttons" is a finding); `ui-tests/pdf-backend.spec.mjs` and `pdf-before-after.spec.mjs` assert the count on results |
| button limit: the dock shows one primary action per phase | PORTED | `tests/app-pdf-parity.test.mjs` › once a PDF is made the run button gives way to Download as the one filled button; before that the run button is there |
| ARCH-5: image batches append up to the 200 cap and refuse the 201st with the operation copy | RESTORED | same name |
| ARCH-5: PDF tasks replace the selection, accept one file and refuse the 64 MiB total | RESTORED | same name |
| ARCH-5: Alt+ArrowDown on an image row reorders the batch through the slice, and only with Alt | PORTED | files in order: ⌥↑ and ⌥↓ move a row of a tool that takes several files, and only with ⌥ |
| ARCH-5: only the images operation reorders rows | NOT APPLICABLE | Reversed on purpose: Merge, Interleave, Compare and Bates rows move too (`ui/wire/pdf.js:131`); the port above asserts it |
| UX-8: the generic output preview is hidden for every slice operation | NOT APPLICABLE | The old page's second preview pane is gone; one result card for every tool |
| UX-8 and UX-19: the dock status names the PDF output, and the metadata status is the report status | PORTED | Add page numbers: the result says how many of the pages were numbered… (the card is titled with the output's name); the report status is RESTORED in "file facts and the report status are copy the workbench can show" |
| invalid metadata PDF clears stale report and suppresses bug reporting while retaining retry | PORTED | Inspect PDF: Document, Pages, Fonts, Attachments and Security each show the report's own values… (a report with the wrong shape is refused, not drawn) |
| QA-13: exactly 64 MiB in total is accepted for a PDF and for an image batch, and one byte more is refused | RESTORED | same name |
| UX-20: the dock status uses the approved "Done" frames, with the count from the route headers | RESTORED | same name |
| PM-9: page numbers reads "Done · N of M pages numbered", N from the selection and M from the page count | RESTORED | same name |
| PM-9: a page-numbers run shows the selection count in the dock status | PORTED | Add page numbers: the result says how many of the pages were numbered, from the pages chosen and the file's count |
| ARCH-13 and CR-11: the slice counts the same labelled pages as the engine for every row of the shared table | RESTORED | same name |
| ARCH-5: the images limit line is supplied by the slice from its cap, and only images has one | PORTED | `tests/app-pdf-parity.test.mjs` › the images limit the page shows is the slice's own limit |
| rotate turns through a select, and watermark image choice is an in-text link | NOT APPLICABLE | The slice's own options markup is not drawn; the fields are the tool specs' (`ui/specs/specs-pdf.js`), turned into slice options by `ui/data/pdf.js` (`tests/app-pdf.test.mjs` › slice options: the prototype labels become the values the slice validates) |
| watermark and page numbers keep secondary options under a Details disclosure | NOT APPLICABLE | Same: old options markup |
| preview sheets are described in the options: watermark page 1 and first landscape, numbers pages 1, 2 and first selected | NOT APPLICABLE | The new pages are made and shown while the options change (DESIGN_SYSTEM.md 1.12.0; `ui-tests/pdf-backend.spec.mjs` › The new pages show while the options change, and the button saves exactly those…) |
| file facts and the report status are copy the workbench can show | RESTORED | same name |
| metadata copy contains the complete document, XMP and page-structure report | RESTORED | same name |
| copy report writes plain text, and refuses when the clipboard is unavailable | PORTED | Inspect PDF: Copy puts the plain-text report on the clipboard, and says so when the clipboard refuses |
| syncSelection returns the reason only as an inline note and blocks Run, without touching a server message | PORTED | `tests/app-pdf-parity.test.mjs` › images are checked by the slice (200 at most) and PDFs by the core rules, each in its own words; › a new file, or a new order, drops the result made from the old one (a refused file leaves the rest alone) |
| grayscale resolution is always shown and enabled only for rasterizing | NOT APPLICABLE | Old options markup. What is sent is RESTORED in "request building: grayscale sends DPI only for rasterizing…" |
| metadata view has no option note, and flatten keeps its facts off the options | NOT APPLICABLE | Old options markup |
| response validation: success headers are read as bounded integers and summarized in copy | RESTORED | same name |
| request building refuses invalid input before any network call | RESTORED | same name |
| preview requests reuse the same options and ask for one page | NOT APPLICABLE | `buildPreviewRequest` is not called by the new window: it shows the real output, not a one-page preview |
| HTML escaping: the report renders hostile values as text and the module never writes markup | PORTED | Inspect PDF: a hostile title or XMP value is drawn as text, never as markup. The module half is RESTORED in `tests/pdf-tools-batch1-ui.test.mjs` › the new code writes no markup |
| absent metadata fields are listed as not set rather than hidden or invented | PORTED | Inspect PDF: Document, Pages, Fonts, Attachments and Security each show the report's own values; what is absent says so |
| renders options for every operation without touching the page until called | NOT APPLICABLE | Old options markup |
| flatten shows the signed-field acknowledgement only when the file has a signed field | PORTED | Flatten: a signed PDF is refused until the warning is accepted, and accepting it sends the acknowledgement. The warning now comes with the refusal, not before the run |
| slice stylesheet uses semantic tokens only: no literal colours, rem sizes or stray pixel values | NOT APPLICABLE | `assets/officekit-slice-pdf-tools.css` is not shipped |
| slice stylesheet keeps the grouped nav and compact menu responsive | NOT APPLICABLE | Same stylesheet; the grouped PDF nav is gone |
| PDF text success ends on the done card with Copy text and Download .txt | COVERED | `ui-tests/pdf-real.spec.mjs` › Extract text: Copy copies the whole text and Download saves the .txt |
| PDF inline validation host never turns correctable input guidance into a bug report | PORTED | Grayscale: a PDF that can only be rasterized offers "Rasterize instead"… (a refusal is a plain line, and Report bug is added beside alerts only). One input message is an alert all the same: Gap 2 |

## pdf-tools-batch1-ui

Restored cases are in `tests/pdf-tools-batch1-ui.test.mjs` under the same name (the slice, and the PDF client cut from `legacy/index.html`). Ports are in `tests/app-pdf-tools-parity.test.mjs`.

| test name | outcome | where |
|---|---|---|
| the PDF picker lists 28 entries in the six approved groups, in the approved order | NOT APPLICABLE | The PDF workbench's own picker is gone; PDF tools are catalogue tools like the rest (`tests/app-catalogue.test.mjs`) |
| every picker entry has a copy entry, and Inspect PDF keeps its ID with the new title | NOT APPLICABLE | Same picker. Inspect PDF as a second way into the same report is in the port "every PDF tool that runs a slice operation…" |
| search-only IDs are in the catalogue but not browsed; the eight new tools are browsed | RESTORED | same name |
| each new operation calls its declared route, and every PDF route but Documents lives in pdf_layout.py | RESTORED | same name |
| N-up, booklet and crop send the contract options | RESTORED | same name |
| interleave and compare send two named parts in the chosen order; compare also builds the report and page image | RESTORED | same name |
| Compare Visual: a newer page image request aborts the previous one, which never shows | PORTED | Compare PDFs › Visual: the answer for an earlier pair of pages never replaces the pair asked for last (the earlier request is dropped, not aborted) |
| two-file tasks keep the first file as Old/A, and a third file starts the pair over | RESTORED | same name |
| header & footer: tokens are checked, "skip page 1" uses the page count, and the date stamp preset fills the header | RESTORED | same name |
| Bates: each file shows its range in order, and the last number must fit the digits | RESTORED | same name; on the page: Bates numbering: each file's first and last number is listed in order, and a last number too long for the digits is said |
| Documents to PDF sends either the file or the pasted text with its format | RESTORED | same name |
| booklet accepts a PDF or a ZIP, Bates only a ZIP, and the names follow the media type | RESTORED | same name |
| typed refusals keep their code and fixed copy, and batch 1 input refusals file no bug report | PORTED | Grayscale: a PDF that can only be rasterized offers "Rasterize instead", which switches the method (the code picks the way out; the refusal is a plain line). The slice half is RESTORED in `tests/pdf-tools-ui.test.mjs` › error states: typed refusals keep their code… |
| compare: the comparison is validated, rendered with tabs and page links, and copied as plain text | PORTED | Compare PDFs: the comparison draws the changed lines, Copy takes the plain-text report and Download the highlighted PDF |
| compare run: the JSON drives the report view and the highlighted PDF becomes the download | PORTED | same test |
| interleave order, booklet padding and N-up cells follow the engine rules | NOT APPLICABLE | `interleaveOrder`, `bookletPlan` and `nupSheets` drew the old page's sheet diagrams. The new window calls none of them: it shows the pages the engine made (`ui/proto/parity-fix-pdfcalc.js:155`) |
| the booklet and interleave screens state the padding and the output order once the counts are known | NOT APPLICABLE | Same: the real new pages are shown before the button (`ui-tests/pdf-backend.spec.mjs` › The new pages show while the options change…), and a booklet's result says how many blank pages were added (the slice's done line) |
| crop margins says hidden content stays in the file and shows the detected area | PORTED | Crop margins says before the run that the hidden content stays in the file. The detected area is now seen on the new pages |
| button limit: every new screen shows at most 3 buttons, idle and after a result | COVERED | `ui-tests/sweep.spec.mjs` › sweep `<tool id>` |
| button limit: the folded Split, Delete, Reorder and Protect controls add no counted buttons | COVERED | `ui-tests/sweep.spec.mjs` › sweep `<tool id>`; `ui-tests/pdf-backend.spec.mjs` › Split every few pages… (count on the result) |
| delete blank pages: found pages start ticked, unticking keeps a page, and the run button names the count | RESTORED | same name; on the page: Delete blank pages: the blank pages found are marked to go, the button counts them… |
| a blank-page report that marks every page blank keeps the last one | PORTED | Delete blank pages: … a PDF of only blank pages keeps its pages (nothing can be deleted until a page is kept) |
| protect: each mode names its first problem without echoing passwords | PORTED | Protect: restricting asks for an owner password of its own, says that limits alone are weak, and Both confirms the password to open |
| launcher presets reach the slice through the tool-preset event and set only the keys it knows | PORTED | the search-only PDF tools open the shared page already set: odd, even, the date, restrict only |
| index.html redraws the open PDF screen when a preset lands, and reverses the first page load once | PORTED | Reverse pages opens a PDF with its pages already in reverse; Reorder pages leaves them as they are |
| Inspect PDF shows Document, Pages, Fonts, Attachments and Security tabs; attachments are never opened | PORTED | Inspect PDF: Document, Pages, Fonts, Attachments and Security each show the report's own values; what is absent says so |
| core client: split sends parity only when odd or even, and old split callers are unchanged | RESTORED | same name |
| core client: protect sends mode, owner password and permissions only for restrict and both | RESTORED | same name |
| the new code writes no markup | RESTORED | same name |
| protect copy follows the mode: the weak-protection warning is Restrict only and Both confirms the password to open | PORTED | Protect: restricting asks for an owner password of its own, says that limits alone are weak… |
| every radius token the PDF tools use is defined | NOT APPLICABLE | Old stylesheet (`assets/officekit-slice-pdf-tools.css`), not shipped |

## statement-column-mapping-ui

All in `tests/app-statement-parity.test.mjs`. The restored cases run the client that `statementClientSource` cuts into the bundle; the page ports read `ui/wire/statement.js` as text, because that page is one closure over the DOM.

| test name | outcome | where |
|---|---|---|
| column mapping mock compares the current guess with the local re-read flow | RESTORED | same name (the mock is still in `design/mocks/`) |
| statement column mapping stays inside Review & correct and has accessible controls | PORTED | column mapping sits inside Review & correct with named controls and says a re-read clears row edits |
| column mapping request helper serializes valid mapping and rejects unsafe combinations | RESTORED | same name |
| column mapping result validation refuses mismatched backend selections | RESTORED | same name |

## statement-corrections-ui

All in `tests/app-statement-parity.test.mjs`.

| test name | outcome | where |
|---|---|---|
| Bank Statement shared action title matches the catalog title | PORTED | the tool is named as the catalogue names it |
| statement replacement link sits beside the result count and leaves three shared actions | PORTED | a result shows three actions; choosing another statement is a link beside the count, and choosing a file is in the drop zone |
| statement correction replaces stale export actions and gives column re-read honest working feedback | PORTED | a re-read and a recheck say they are working, say when they are done, and keep a correctable error beside the control |
| unreadable statement files stay editable and clear stale result actions without a bug report | PORTED | unreadable statement files get their own message, and an unexpected failure gets none (the message function, restored); a refused statement leaves no result, stays on the page without a bug report, and offers another file |
| statement correction serializes bounded edited rows and escapes CSV cells | RESTORED | same name |
| statement correction keeps unresolved source rows and omits only explicitly reviewed exclusions | RESTORED | same name |
| statement correction rejects malformed rows, amounts, resolution indexes and oversized exports | RESTORED | same name |

## statement-locale-controls-ui

All in `tests/app-statement-parity.test.mjs`.

| test name | outcome | where |
|---|---|---|
| statement locale mock shows safe, explicit locale/date choices | RESTORED | same name |
| statement screen exposes all server-supported interpretation choices | PORTED | the page offers every number format and date order the service supports, and sends the value the service knows (runs the spec's options through `ui/data/statement.js` and the cut client) |
| statement screen promises only supported bank-statement extraction and qualified checks | PORTED | the page promises only supported statement layouts and asks for the rows to be checked |
| copy-scope mock records the old and proposed text without external dependencies | RESTORED | same name |
| upload request carries the exact locale/date choices and rejects unsupported values | RESTORED | same name |

## pii-redaction-ui

All in `tests/app-privacy-parity.test.mjs`. The ports read one-line constants and whole functions from `ui/look/hide.js` (`HIDE`, `HD_WHAT`, `hdTake`, `hdScan`, `hdSet`, `hdFlip`, `hdMake`) and the file half of `ui/wire/privacy.js`. None depends on the preview text (`hdLeft`/`hdSaid`), which stays with `tests/app-hide-preview.test.mjs`; the concurrent change to `hide.js` was already committed (bb422d6) when these were written.

| test name | outcome | where |
|---|---|---|
| PII tool has a dedicated file selection and review screen in the privacy category | PORTED | the tool is in Privacy & Security and takes the file kinds 1.0.190 took, and says why another kind is refused |
| Select all possible values control toggles all possible matches and updates selection counts | PORTED | hiding or showing a whole group changes every place in it and the count; one place can be changed alone. The row's tri-state checkbox drawing (`hdRowSync`) is not asserted in Node |
| PII scan contract validates response shape, safe identifiers, confidence and locations | GAP | Gap 6 for one check (the answer's file name). The rest is PORTED: the review answer is checked before anything is shown: its shape, safe ids, known kinds, and every find inside the file (the new page uses `/api/privacy/pii/review` and its own check, `reviewOf`) |
| high-confidence defaults are selected and possible items remain opt-in | PORTED | what the scan is sure of is hidden to begin with; what it is unsure of waits to be chosen. The engine now also suggests names, addresses and dates of birth it is less sure of |
| PDF review renders a local page image instead of relying on the WebView PDF iframe | PORTED | a PDF page is shown as a picture made on this Mac, and a picture file is shown as itself |
| PDF review explains when local page rendering is unavailable | PORTED | a PDF page that cannot be drawn is refused, so the page marks it instead of showing a wrong one |
| contextual possible matches carry a visible source hint without extra API fields | PORTED | what the scan is sure of… (unsure finds sit under "Have a look at these", which says they are not hidden yet) |
| redaction submission uses only checked IDs and downloads a separate copy | PORTED | the copy is asked for with only what is hidden, in the chosen way, and is a separate file named after the original; a copy that could not be made says why, and an empty one is never saved |
| PII output keeps its true extension when the response filename is missing or incomplete | RESTORED | the copy keeps its true extension when the answer names none or a wrong one (the cut `officekitPiiOutputFilename`, and through the page's copy request) |
| manual editor handoff opens the created image copy and explains non-image limits | PORTED | a picture copy opens in the Image editor as the copy, and only a picture offers it. The old "Image editor accepts images" sentence is gone because the link is not offered for other files |
| PII creation and status use the shared bottom action dock | NOT APPLICABLE | Old dock ids. The page's bar is `ownBar` in `hdBar` (`ui/look/hide.js`): status plus Copy and "Save the copy" |
| screenshot editor exposes the approved image annotation tools | PORTED | the Image editor offers the approved annotation tools: Text, Highlight, Circle and Rectangle |
| PII mode switching updates button text and radio styling and allows regenerating copy | PORTED | the copy is asked for with only what is hidden… (changing Keep a hint / Black out or the selection makes the copy again; unchanged reuses it). The Create/Update button wording is replaced by one "Save the copy" |

## data-workbench-ui

All in `tests/app-data-workbench-parity.test.mjs`. The restored cases run `assets/officekit-data-workbench.js`, which the bundle holds whole.

| test name | outcome | where |
|---|---|---|
| the converter panel adds a Convert \| Clean & explore toggle and keeps two bar buttons | PORTED | the converter has a Convert \| Clean & explore switch, two bar buttons, and the file choice in the work area |
| the workbench never builds HTML strings and the converter hands it the panel while exploring | PORTED | names and cells of a table are drawn as text, never as markup (the new page builds HTML through `esc`). The no-`console.log` check is kept in "saved rule sets…". The old slice hand-off has no counterpart |
| filters parse "column operator value" against known column names | RESTORED | same name |
| requests carry the ordered steps, filter, sort, highlight and rules | RESTORED | same name |
| rows are windowed in pages of 500 around the visible rows | RESTORED | same name |
| an expired table is uploaded again once, then the call is repeated once | RESTORED | same name |
| client-made CSVs keep the formula-injection guard | RESTORED | same name (guard loaded through `csvFormulaGuardSource`, as the bundle does) |
| a missing download helper never reports a started download | PORTED | an export that fails says why and saves or copies nothing. The helper cannot be missing in the bundle; a failed export is the case left |
| rules, steps, profile notes and chart geometry | RESTORED | same name |
| saved rule sets are per column set and survive a storage that throws | RESTORED | same name |
| Clean & explore uploads once, then every request replays the step list; removing a step sends a shorter list | PORTED | same name (also the 50-step limit) |
| every tab keeps the screen within 3 buttons, with Download and Copy in the bar | PORTED | every tab keeps the screen within 3 buttons, with Copy and Download in the bar; with duplicates found the bar offers to remove them as its third button, and removing adds a step |
| a table that expired is uploaded again silently and the view is retried once | PORTED | same name |
| a second expiry shows the error instead of uploading again | PORTED | same name |
| launcher presets open Clean & explore on the chosen view; other tools and unknown keys are ignored | PORTED | each data tool opens Clean & explore on its own view; the converter opens Convert |
| rules are checked with the steps and can be kept for next time | PORTED | rules are checked with the steps, can be shown as failing rows, and can be kept for next time |
| chart text is 12px on screen and in the export | PORTED | chart text is 12px on screen and in the saved file |
| the empty Steps row says only what to do next | NOT APPLICABLE | The Steps card is drawn only once there is a step (`ui/wire/editors.js`, `exDraw`), so there is no empty row |

## local-records

Moved to `tests/local-records.test.mjs`. The store went unchanged into `ui/data/records.js`; the test now loads it from there.

| test name | outcome | where |
|---|---|---|
| reorderFavorites saves a new order of exactly the starred tools and rejects anything else | RESTORED | same name |
| a failed write is reported for reorder, and clearRecents forgets history only | RESTORED | same name |
| favorites use stable tool IDs and toggle without duplicate records | RESTORED | same name |
| recents stay bounded at 50 without evicting saved result snapshots | RESTORED | same name |
| saved result snapshots are independent of later input/result mutation | RESTORED | same name |
| meeting-note bookmarks preserve edited Markdown but never require transcript or audio persistence | RESTORED | same name |
| a coached meeting saves with its coach note, and any other input is still refused | RESTORED | same name |
| notes saved before their coach note arrives are linked to it, not left as an unlinked copy | PORTED | same name, now against `saveMeetingNotes(r)` in `ui/wire/audio.js` |
| a meeting whose notes match another meeting never takes over or deletes that meeting | PORTED | same name, same function |
| linking a coach note in a nearly full store swaps the copy in one write, and a failed swap keeps the first | GAP | Gap 7 for the failure's reason. The rest is PORTED under the same name: the swap is one write and a failed swap keeps the first copy |
| meeting-note bookmark accepts the declared maximum and returns a clean error one character over | RESTORED | same name |
| meeting-note save reports unavailable storage without claiming success or discarding editor content | RESTORED | same name |
| saved result snapshots retain a valid calculation time while accepting older stored records | RESTORED | same name |
| invalid calculation times are rejected without changing the record store | RESTORED | same name |
| sensitive fields and oversized/non-JSON snapshots are rejected without persistence | RESTORED | same name |
| corrupt and unknown-version state fails closed instead of being overwritten | RESTORED | same name |
| storage quota failures preserve previous records and return a recoverable error | RESTORED | same name |
| aggregate storage cap refuses a new bookmark without evicting existing bookmarks | RESTORED | same name |
| an explicitly deleted bookmark is removed while other saved results survive | RESTORED | same name |
| duplicate recent IDs are rejected without corrupting the existing list | RESTORED | same name |

## similar-images-ui

The page these tests targeted was already retired in 1.0.190: `assets/officekit-files.js:59-61` says "The Fast Duplicate Finder and Find Similar Images pages are gone (UI/UX item 9)", and the tool opened the storage results. So the three NOT APPLICABLE rows are not regressions of the redesign.

| test name | outcome | where |
|---|---|---|
| similar-image search opens the selected-copy workspace tool | PORTED | `tests/app-similar-images-parity.test.mjs` › Find similar photos is found by "burst" and opens the storage results on Similar photos, where nothing moves by itself |
| client sends bounded workspace-relative names and the threshold then validates the full report | NOT APPLICABLE | `officekitSimilarImageReport` belonged to the retired page and is not in the bundle. The route stays for agents |
| client rejects invalid workspace, path list, threshold and inconsistent DTOs | NOT APPLICABLE | Same retired client |
| similar-image result rendering uses text nodes and explains incomplete/unsupported scans | NOT APPLICABLE | Retired report view. The storage check's own warnings are covered in `tests/storage-cleaner-ui.test.mjs` |
| similar-image report renders hostile workspace names as text | PORTED | `tests/app-similar-images-parity.test.mjs` › a set of similar photos draws hostile names as text and says what is suggested (runs `stoSimilar` from `ui/wire/storage.js`) |

## file-converter-matrix-ui

| test name | outcome | where |
|---|---|---|
| format-matrix mock explains valid targets and unsupported-file feedback | NOT APPLICABLE | Mock of the old "Convert a file" page (`design/mocks/file-converter-format-matrix.html`); that page is not in the new window |
| image transparency mock makes target-specific alpha loss clear | NOT APPLICABLE | Mock of the old page's notice (`design/mocks/image-transparency-conversion.html`) |
| data file targets mirror backend source and output support without unrelated fallbacks | PORTED | `tests/app-files-parity.test.mjs` › the data converter offers every output the engine writes, except the file's own format |
| image file targets cover supported inputs and exclude the same output format | GAP | Gap 4 |
| UI capability labels stay aligned with the actual converter engines | NOT APPLICABLE | Old page markup and inline functions. The engine half is in the ported data-target test; `sheet_name` is still sent (`ui/wire/editors.js:215`); the null marker and SVG parts are Gaps 5 and 4 |
| selection renders only valid targets and rejects unknown extensions before enabling conversion | NOT APPLICABLE | Old page's `handleGenericFileSelect`. The new converter is 1.0.190's own data converter (`ui/wire/editors.js`): the picker limits file types, the file's own format is disabled as a target (ported test), anything else is refused by the service |
| transparency guidance follows the selected target and hides for data sources | GAP | Gap 4 (same root: the page that carried the notice is gone) |
| execution refuses a stale or forged target before making an API request | NOT APPLICABLE | Old page's `executeGenericConversion`. In the new converter a target equal to the source is moved before sending (ported test) and stale answers are dropped by `DX.seq` |

## file-intake-search

| test name | outcome | where |
|---|---|---|
| searching "remove" on a PDF lists removing the password | PORTED | `tests/app-intake-parity.test.mjs` › same name |
| password and decrypt find Unlock PDF, case and spacing do not matter | PORTED | `tests/app-intake-parity.test.mjs` › same name |
| tools batch 1: selected PDFs and documents offer the new PDF tools in the launcher | PORTED | `tests/app-intake-parity.test.mjs` › selected PDFs and documents are offered the PDF tools that take them, and images are not |
| each group is listed once: the window starts a heading wherever the group changes | PORTED | `tests/app-intake-parity.test.mjs` › each group has one heading and each tool one tile, with or without the most-used row |
| an empty query lists every compatible tool and no files list none | PORTED | `tests/app-intake-parity.test.mjs` › an empty search lists every compatible tool; no ticked file or no match lists none |
| each upload tool names the file input it receives the files through | NOT APPLICABLE | The old page handed files to hidden `<input>` elements. New pages take the selection themselves (`intakeSelection` in each wire file; `ui/wire/intake.js` `dropHere`) |
| a tool chosen in the launcher for the Finder selection opens only while it still takes the files | PORTED | `tests/app-intake-parity.test.mjs` › same name, plus › a tool that cannot take the ticked files is shown switched off, and says why |
| the catalogue the window reads is the shared file the launcher reads too | RESTORED | `tests/file-intake-search.test.mjs` › the catalogue the launcher reads stays strict JSON with 40 unique tools. The old "page loads it" half is replaced by `tests/app-intake-parity.test.mjs` › the window offers the tools, file types and counts of the catalogue the launcher reads |

## file-tools

| test name | outcome | where |
|---|---|---|
| the catalogue has the six browsable file tools and every old name is a search-only entry | RESTORED | `tests/file-tools.test.mjs` › same name |
| every old name opens the merged tool in the right mode or chip | PORTED | `tests/app-files-parity.test.mjs` › every old file-tool name opens the tool it was merged into, on the right list or mode. JSON Compare and Text Diff now have their own page, so they are not in it |
| a file tool hides every system page while it shows, and leaves them hidden after (CodeRabbit, PR 71) | NOT APPLICABLE | The old page kept every tool in one DOM and hid sections; the new window draws one view at a time (`#v-tool`) |
| the Files slice registers a destination for each new and old name and routes them to the file tools | NOT APPLICABLE | `assets/officekit-slice-files.js` is not in the bundle; routing is the ported test above |
| saved favourites and recents follow a merged tool to its new ID, once | PORTED | `tests/app-files-parity.test.mjs` › saved favourites and recents follow a merged file tool to its new id, once |
| a pasted checksum is matched against SHA-256, SHA-512 and MD5, and bad input is explained | RESTORED | `tests/file-tools.test.mjs` › same name (now on the cut the bundle ships) |
| the compare CSV quotes cells and neutralises formulas | RESTORED | `tests/file-tools.test.mjs` › same name |
| rename modes build the engine options and number templates clamp their values | RESTORED | `tests/file-tools.test.mjs` › same name (clamp assertions added) |
| By content is the first rename mode and says in words what the scan left alone | RESTORED | `tests/file-tools.test.mjs` › same name |
| the page ships the new module, with one main button per tool and no old tool UI left behind | NOT APPLICABLE | Asserts old `index.html` script tags and the old module's page half; the new pages are `ui/wire/files.js` in the prototype's markup |

## folder-comparison-ui

| test name | outcome | where |
|---|---|---|
| folder comparison is searchable and routes into the shared safe workspace | NOT APPLICABLE | Old upload-workspace markup and ids. Routing is `tests/app-files-parity.test.mjs` › every old file-tool name opens… |
| folder choices derive from imported paths and default to non-overlapping trees | NOT APPLICABLE | The upload workspace picked two sub-folders of one import; the new page takes two folders from the native chooser (`ui/wire/files.js:285-288`) |
| comparison renderer uses text nodes for hostile filenames and displays reconciled classifications | PORTED | `tests/app-files-parity.test.mjs` › comparing two folders sends only the two chosen selections, and shows hostile names as text |
| comparison client sends only relative folder names and validates all report classifications | PORTED | Same test: the request is `{kind:'compare-folders', selectionIds, options:{}}`, ids only. The client-side report validation belonged to the upload workspace and has no counterpart |
| comparison client rejects invalid scopes, overlapping folders and malformed or inconsistent reports | NOT APPLICABLE | Upload-workspace client (`/api/workspaces/{id}/folder-comparisons`), not in the new window. A refusal from the file-job service is shown: `tests/app-files-parity.test.mjs` › a refused file job shows the reason the service gave… |
| CSV export uses the declared CSV route and rejects wrong attachments or size violations | NOT APPLICABLE | The CSV is now built on the page by `compareCsv`; covered by the folder-compare test above and `tests/file-tools.test.mjs` › the compare CSV quotes cells and neutralises formulas |

## workspace-file-inspector-ui

| test name | outcome | where |
|---|---|---|
| file inspector mock presents the selected-copy workflow and clear action | NOT APPLICABLE | Mock of the old upload-workspace inspector |
| file hash and type detection are discoverable and use the shared workspace | NOT APPLICABLE | Old destination table; routing is `tests/app-files-parity.test.mjs` › every old file-tool name opens… |
| hash client validates ordered records, digest algorithm, names and byte totals | NOT APPLICABLE | Upload-workspace client (`/api/workspaces/{id}/hash-reports`); the inspector now reads a `file-inspect` file job |
| checksum comparison accepts a matching digest and reports mismatches for every file | COVERED | `tests/file-tools.test.mjs` › a pasted checksum is matched against SHA-256, SHA-512 and MD5… (the desktop inspector's `checksumMatch`). A pasted `SHA-256: <hex>` label is not accepted there, as in 1.0.190's desktop inspector |
| checksum comparison rejects wrong algorithm, malformed digest and invalid report records | COVERED | Same test (malformed input is explained; a mismatch is `ok:false`) |
| file type client validates exact bounded detection records | NOT APPLICABLE | Upload-workspace client (`/file-type-reports`) |
| workspace inspector rejects unsafe names, unsupported algorithms and malformed HTTP responses | NOT APPLICABLE | Upload-workspace client; the new page sends selection ids, never names |

## workspace-shell

| test name | outcome | where |
|---|---|---|
| Recent shows the time since each tool was used, in plain words | NOT APPLICABLE | The Recent page is replaced by Home's "Pick up where you left off" (`ui/data/home.js`, "Today 10:40 / Yesterday / 2 Dec"), tested in `tests/app-home.test.mjs` |
| the Recent hint is the newest saved result of that tool plus when, and only the time without one | NOT APPLICABLE | Same replacement |
| the shell is one top bar and the work area: no sidebar, no footer | NOT APPLICABLE | Old shell markup; the new shell is asserted in `tests/app-shell.test.mjs` |
| the bar is 52 px tall and the window buttons sit in the sidebar head, centred on it | COVERED | `tests/app-shell.test.mjs` › the native traffic lights sit where the prototype draws them, and › the top bar holds Home, Files, Tools, Activity and Settings and drags the window… (position is now `{x:18,y:32}`; `hiddenTitle` is not asserted there) |
| the sidebar is in the page, filled by its script, and every item names itself in text | NOT APPLICABLE | `assets/officekit-sidebar.js` is not shipped; the new nav is in `index.html` |

## workspace-ui

Rows marked "upload workspace" are the old page's browser-only fallback (`/api/workspaces`, `legacy/index.html:3874-6649`). In the 1.0.190 desktop app `assets/officekit-files.js:48` already switched file tools to native selections and file jobs, which is what `ui/wire/files.js` runs.

| test name | outcome | where |
|---|---|---|
| ZIP selection has an accessible extraction, status, download and clear flow | NOT APPLICABLE | Old converter-page ZIP markup; replaced by ZIP & archives (`ui/wire/files.js`) |
| inline application scripts remain syntactically valid JavaScript | NOT APPLICABLE | The new page has no inline scripts (`tests/app-shell.test.mjs` › the window loads the redesigned app only…) |
| archive import uploads only the user-selected ZIP and returns its scoped workspace ID | NOT APPLICABLE | upload workspace |
| filesystem import copies selected files and preserves folder-relative names | NOT APPLICABLE | upload workspace |
| filesystem selection capture keeps the native file input intact until upload finishes | NOT APPLICABLE | upload workspace |
| directory selection capture includes empty nested folders from WebKit entries | NOT APPLICABLE | upload workspace |
| directory-only import uploads empty folder paths and returns the workspace inventory | NOT APPLICABLE | upload workspace |
| filesystem import rejects unsafe names, oversized selections and empty files before networking | NOT APPLICABLE | upload workspace |
| archive extraction sends typed names, downloads the scoped artifact and clears the workspace | NOT APPLICABLE | upload workspace |
| batch rename previews and creates artifacts only inside the selected workspace | NOT APPLICABLE | upload workspace; rename options are `tests/file-tools.test.mjs` › rename modes build the engine options… |
| batch rename client rejects empty selections and malformed server responses | NOT APPLICABLE | upload workspace |
| duplicate and storage reports request only the active workspace and bounded options | NOT APPLICABLE | upload workspace; duplicates and storage are now the Storage analyser |
| duplicate and storage report clients reject unbounded requests and malformed results | NOT APPLICABLE | upload workspace |
| duplicate report client rejects host paths, unsafe group names and incomplete complete-scans | NOT APPLICABLE | upload workspace |
| storage report validates bounded folder totals and reconciled size summaries | NOT APPLICABLE | upload workspace |
| storage result renders largest files and nested folder totals as safe text | NOT APPLICABLE | upload workspace renderer |
| file split and join clients send scoped requests and validate full artifact metadata | NOT APPLICABLE | upload workspace |
| file split and join clients reject unsafe requests and inconsistent success payloads | NOT APPLICABLE | upload workspace; part-size bounds are held by the build check in `tests/app-files.test.mjs` › the build stops by name when the file-tool code moves or answers differently |
| approved split/join workbench exposes accessible operations, bounded settings and output actions | NOT APPLICABLE | Old markup |
| invalid inputs and API errors surface as useful failures without extra requests | PORTED | `tests/app-files-parity.test.mjs` › a refused file job shows the reason the service gave, and a failure without one a plain line; `tests/app-workspace-parity.test.mjs` › a refused request shows the service's own safe message… |
| archive extraction rejects malformed workspace fields before making a request | NOT APPLICABLE | upload workspace |
| archive extraction rejects malformed success payloads instead of reporting false success | NOT APPLICABLE | upload workspace |
| generic server errors show the safe message from the standard error envelope | PORTED | `tests/app-workspace-parity.test.mjs` › a refused request shows the service's own safe message, whichever envelope carries it, and › a failure with no readable message says only the status, never the body. This is the shared reader the PDF and Privacy clients ship with; the file tools' own `api()` reads `detail` only, as 1.0.190's did |

## Gaps

Seven findings. All were found by reading the code and running it in Node; none was checked in a browser.

### Gap 1: a PDF tool that fails cannot be reported

- **Old tests:** pdf-unlock-bundle and pdf-workbench-ui asserted `pdfFailureShouldReport`: a rejected unlock password is not reportable, but "PDF processing failed." and every Protect failure are. The status line lost its Report bug only for the correctable error.
- **New window:** a failed run sets `ts.error` (`ui/wire/pdf.js:275`) and is drawn as `<div class="errline">` with no role (`ui/proto/render.js:127`). Report bug is added only beside `[role=alert]`, `.amsg.err` and `.pg-msg.err` (`ui/proto/parity-fix-app.js:330`), so the PDF error line never gets it. `ui/wire/pdf.js` calls neither `OfficeKitOpError` nor `OfficeKitToastError`, which the statement, audio and dictation pages use for the same purpose. The page tools (Delete, Reorder) put their failure in the bar's status, also without it.
- **Why it matters:** DESIGN_SYSTEM.md keeps Report bug for app failures. An engine failure on someone's PDF is that case, and the person has no one-press way to send it with its context.
- **Closed 2026-12-25 by cbed402:** `tests/app-gaps-pdf-files.test.mjs` › a failed PDF tool offers Report bug for a failure of the app, and not for a mistake the person fixes; `ui-tests/gaps-pdf-files.spec.mjs` › a PDF tool that fails: a failure of the app offers Report bug, a file the app refuses does not, and › Delete pages that fails: a failure of the app opens the popup with Report bug, a refused file stays a line. One difference from 1.0.190, which reported every failure but a wrong unlock password: a file the local API refuses as input (400, 403, 409, 413, 415, 422) and a mistake caught before any request carry no Report bug (DESIGN_SYSTEM.md, Input mistake, 2026-12-01).

### Gap 2: the 127-byte password limit is said late, in the wrong unit, and as an alert

- **Old test:** pdf-workbench-ui asserted the line "Maximum 127 NFKC-normalized UTF-8 bytes" and a live counter under the Protect and Unlock password fields (`pdf-protect-password-count`, `pdf-unlock-password-count`).
- **New window:** no field has a counter. Protect alone shows "This password is too long. Use up to 127 characters." once it is too long (`ui/proto/parity-fix-pdfcalc.js:145`). The limit is bytes after NFKC, so 64 × "é" is refused while well under 127 characters. The line does not stop the button (`protectCheck`, same file, has no length check); the run then fails with the client's correct message. Restrict permissions and Unlock get no early line at all.
- **Also:** that line is `role="alert"` outside a field, so by the rule at `ui/proto/parity-fix-app.js:330` it gets a Report bug link, on an input mistake (DESIGN_SYSTEM.md, Input mistake row, says it carries none).
- **Why it matters:** someone with a long or non-English passphrase is told a rule that is not the real one, then gets an error after pressing the button.
- **Still held:** the limit itself (the client refuses before any request; live tests in `tests/app-pdf.test.mjs` and `tests/pdf-workbench-ui.test.mjs`).
- **Closed 2026-12-25 by 6da2214:** `tests/app-gaps-pdf-files.test.mjs` › a PDF password over 127 bytes is refused in bytes, counted as the 1.0.190 client counts it; `ui-tests/gaps-pdf-files.spec.mjs` › a password too long for a PDF is said under its box in bytes while it is typed, the run waits, and it is no bug to report, and › Unlock says a password too long for a PDF only once it is, and waits. The line is said only once the password is too long ("That password is too long for a PDF (127 bytes at most; this one is N)."); the always-on counter and the words "NFKC-normalized" are not brought back.

### Gap 3: Delete pages no longer says it is not redaction

- **Old test:** pdf-workbench-ui asserted "not secure redaction" on the page ("Deleting pages creates a new PDF. It is not secure redaction; removed information may still exist in other copies or files.").
- **New window:** the real page (`ui/wire/pdf.js:626`, `BESPOKE['pdf-pages']`) says instead "Words on the pages you keep stay readable. To cover some of them, use Hide personal details." (`ui/wire/pdf.js:622`). The old sentence survives only in the prototype's page (`ui/proto/parity-fix-pdfcalc.js:277`), which the wire file replaces in the real app, and in a sample result note (`ui/specs/specs-pdf.js:244`).
- **Why it matters:** low. Someone deleting a page to remove something private is no longer told the original and other copies still hold it.
- **Closed 2026-12-25 by 5ef4216 and cc3da8b, which rewords it:** `tests/app-gaps-pdf-files.test.mjs` › Delete pages says again what 1.0.190 said, that the deleted pages are still in the original and its copies, in plain words; `ui-tests/gaps-pdf-files.spec.mjs` › Delete pages says that the deleted pages stay in the original and its copies, in both ways of choosing. The warning is back, not the old words: the page of 2026-12-23 says nothing of "redaction" on purpose (`ui-tests/pdf-before-after.spec.mjs` › Page tools keep their shortcuts folded away…), so it reads "Deleting pages makes a new PDF. The pages you delete stay in the original file and in any copy of it." The owner may prefer the 1.0.190 sentence word for word.

### Gap 4: an SVG can no longer be converted, and the tile that offers it is a dead end

- **Old tests:** file-converter-matrix-ui asserted that `logo.svg` gets all seven outputs (JPEG, PNG, WebP, BMP, ICO, TIFF, PDF), and that a JPEG or BMP target shows the white-background notice.
- **Old window:** for an SVG the intake opened the "Convert a file" page (`assets/file-intake-capabilities.js:212`), which drew the SVG on the Mac with an element allow-list.
- **New window:** the tool choice still offers "Convert SVG image" for `.svg` (`ui/proto/core.js:470`), and the launcher's drop list reads the same row from `assets/file-intake-catalogue.js`. The tile opens Image batch (`ui/wire/images.js:546`), whose `acceptPhotos` (`ui/data/images.js:36-38`, `PHOTO_NAME` at `:15`) has no `svg`. Run in Node, the answer is "No photos found in that selection. Choose JPEG, PNG, WebP, HEIC, GIF, TIFF or BMP files." There is no `officekitRasterizeSvg` in the bundle, so there is no other route.
- **Why it matters:** a file type the old app converted is advertised and then refused. BMP, ICO, TIFF and PDF outputs and the transparency notice went with it.
- **Still open 2026-12-25:** not fixed with the other gaps of this ledger. The local API has no SVG reader, so the old route has to come back whole: drawing the SVG in the web view with the element allow-list, then `/api/convert/image`, with seven outputs and the white-background notice. That is a new screen (a mock and an owner decision first), or the owner decides to stop offering the tile, which also means `assets/file-intake-catalogue.js`.
- **Closed 2026-12-25 by f55e800** (owner approval of the screen the same day, mock `images-convert-svg`; DESIGN_SYSTEM.md, Images › Convert a picture, for one SVG): `tests/app-convert-svg.test.mjs` › the 1.0.190 rasteriser is carried over whole, and the build stops by name when it changes, › scripts, handlers, embedded pages, pictures and styles never reach the drawing, › seven formats in the approved order, PNG first chosen, and the button and the saved file take the format, and › the white-fill note is for JPEG and BMP only; `ui-tests/convert-svg.spec.mjs` › the tile for an SVG opens Convert a picture laid out for that one SVG, › each of the seven formats converts and saves in one press, and the saved bytes are that format, › JPEG and BMP say see-through areas are filled with white, and are; PNG and WebP keep them, and › a hostile SVG is drawn safely: nothing runs, nothing is fetched, and only its drawing is converted. The old route is back whole (`officekitRasterizeSvg`, cut from `legacy/index.html` by `scripts/build-app-ui.mjs`, then `/api/convert/image`) inside the redesigned page: Convert a picture lays itself out for one SVG (`ui/wire/images.js`, `svgPage`). Not as 1.0.190: the formats are one segmented choice, one press converts and saves, and the white-background notice is one shorter note. The photo batch still refuses an SVG (`acceptPhotos` is unchanged); it is the SVG layout that takes it.

### Gap 5: the null marker for CSV/TSV output is gone (low confidence that desktop users could reach it)

- **Old test:** file-converter-matrix-ui › UI capability labels… asserted the null-marker panel and `formData.append('null_token', nullMarker)` (`legacy/index.html:2622-2629`). The row is NOT APPLICABLE for its markup; this is the one behaviour in it with no successor.
- **New window:** `convertBlob` sends `target_format`, `sheet_name` and the file only (`ui/wire/editors.js:213-217`). The API still accepts `null_token` (`app.py:1077`).
- **Uncertain:** in 1.0.190 the option was on the generic converter page, which the desktop app reached for SVG. It is not confirmed that it was visible for data files there, since `data_converter` opened 1.0.190's other data converter, which had no null marker either.
- **Closed 2026-12-25 by 25e1e8c:** `tests/app-gaps-pdf-files.test.mjs` › the CSV/TSV null marker is sent as 1.0.190 sent it: only when ticked, only for a CSV or TSV source or output, and never a marker a spreadsheet would run; `ui-tests/gaps-pdf-files.spec.mjs` › Convert: "Keep null values distinct from empty text" sends the null marker, and the real converter writes it.

### Gap 6: the personal-details review answer is not checked against the chosen file's name

- **Old test:** pii-redaction-ui › PII scan contract… asserted that `officekitPiiValidateScan(report, file)` throws when `report.filename` differs from the chosen file's name.
- **New window:** `reviewOf` (`ui/wire/privacy.js:54-68`) never reads `r.filename`, although `/api/privacy/pii/review` still returns it (`officekit/engines/engine_pii_redaction.py:144`). The old check is still cut into the bundle as `OfficeKitPrivacyCode.validateScan`, and nothing calls it.
- **Why it matters:** low. An answer for a different file would be drawn over the chosen one. The page's sequence guard (`HIDE.seq`) already drops late answers, so this needs the engine itself to answer for the wrong file.
- **Closed 2026-12-25 by 2b1fb5c:** `tests/app-gaps-pdf-files.test.mjs` › Hide personal details refuses a review answer that is for another file than the one chosen; `ui-tests/gaps-pdf-files.spec.mjs` › Hide personal details draws the real engine's answer for the chosen file, and refuses one that names another file.

### Gap 7: a meeting-notes save that fails no longer says why

- **Old test:** local-records › linking a coach note in a nearly full store… asserted the failure code `storage-full`. The old `saveMeetingNotes` passed it to `showRecordStoreError(code)`: "Could not save this preference on this device (storage-full). The tool is still available."
- **New window:** `saveMeetingNotes` (`ui/wire/audio.js:51-60`) says "Could not save these notes. Your edited notes are unchanged." for every failure and drops `saved.code`.
- **Why it matters:** after about seven long saved meetings the 2 MB store is full, and nothing tells the person that deleting a saved meeting would fix it.
- **Closed 2026-12-25 by 2985448:** `tests/app-gaps-pdf-files.test.mjs` › meeting notes that cannot be saved say why: the store's own reason, as 1.0.190 showed it; `ui-tests/gaps-pdf-files.spec.mjs` › meeting notes that do not fit in the store say why: the store is full. `tests/local-records.test.mjs` › linking a coach note in a nearly full store… now asserts the reason too.

### Seen in passing, not from a parked test

- The intake catalogue lets 2–30 PDFs go to Merge, while the PDF client refuses more than 20 ("Merge accepts no more than 20 PDF files."). Old and new windows both have the mismatch.
- `docs/TOOL-GUIDE.md`, `docs/FIRST-MAC-RELEASE.md`, `docs/TESTING.md`, `docs/lld/tools-batch-1.md`, `docs/ui-research/tool-unification-todo.md` and `docs/verification/tool-unification/bank-statement-invalid-input-20261102.md` still name some of the old test files.

## Counts

| parked file | cases | RESTORED | COVERED | PORTED | NOT APPLICABLE | GAP |
|---|---|---|---|---|---|---|
| ten PDF size files (one case each) | 10 | 0 | 0 | 10 | 0 | 0 |
| pdf-metadata-dock | 1 | 0 | 0 | 1 | 0 | 0 |
| pdf-result-done | 6 | 0 | 3 | 3 | 0 | 0 |
| pdf-split-result-reveal | 3 | 0 | 1 | 2 | 0 | 0 |
| pdf-unlock-bundle | 1 | 0 | 0 | 0 | 0 | 1 |
| pdf-tools-shell-wiring | 6 | 0 | 0 | 3 | 3 | 0 |
| pdf-workbench-ui | 22 | 15 | 1 | 2 | 1 | 3 |
| pdf-tools-ui | 55 | 28 | 2 | 14 | 11 | 0 |
| pdf-tools-batch1-ui | 31 | 13 | 2 | 11 | 5 | 0 |
| statement-column-mapping-ui | 4 | 3 | 0 | 1 | 0 | 0 |
| statement-corrections-ui | 7 | 3 | 0 | 4 | 0 | 0 |
| statement-locale-controls-ui | 5 | 3 | 0 | 2 | 0 | 0 |
| pii-redaction-ui | 13 | 1 | 0 | 10 | 1 | 1 |
| data-workbench-ui | 18 | 7 | 0 | 10 | 1 | 0 |
| local-records | 20 | 17 | 0 | 2 | 0 | 1 |
| similar-images-ui | 5 | 0 | 0 | 2 | 3 | 0 |
| file-converter-matrix-ui | 8 | 0 | 0 | 1 | 5 | 2 |
| file-intake-search | 8 | 1 | 0 | 6 | 1 | 0 |
| file-tools | 10 | 5 | 0 | 2 | 3 | 0 |
| folder-comparison-ui | 6 | 0 | 0 | 2 | 4 | 0 |
| workspace-file-inspector-ui | 7 | 0 | 2 | 0 | 5 | 0 |
| workspace-shell | 5 | 0 | 1 | 0 | 4 | 0 |
| workspace-ui | 23 | 0 | 0 | 2 | 21 | 0 |
| **all** | **274** | **96** | **12** | **90** | **68** | **8** |

The eight GAP rows are six of the seven findings: Gap 1 has two rows, Gap 4 two, Gaps 2, 3, 6 and 7 one each. Gap 5 comes from a NOT APPLICABLE row.
