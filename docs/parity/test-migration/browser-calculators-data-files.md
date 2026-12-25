# Parked browser spec migration: calculators, converters, developer tools, data, files, invoices and statements

Every test of the 19 parked Playwright specs in this batch (`legacy/ui-tests/`) has one outcome: COVERED (a live test already asserts it), PORTED (a new browser test in `ui-tests/*-parity.spec.mjs`), NOT APPLICABLE (what replaced it is named) or GAP (the new window does not do it; no product code was changed). All 19 parked files are deleted. Gaps already written up in `node-*.md` are cited, not repeated; the new ones are at the end.

Short names: **CALC** ui-tests/calculators-parity.spec.mjs · **DEV** ui-tests/developer-parity.spec.mjs · **CONV** ui-tests/converters-parity.spec.mjs · **DATA** ui-tests/data-parity.spec.mjs · **FILES** ui-tests/files-parity.spec.mjs · **INV** ui-tests/invoices-parity.spec.mjs · **STMT** ui-tests/statement-parity.spec.mjs. All seven run on the real local API unless a test's name says "stubbed". `ui-tests/developer-parity.mjs` is their shared start-up helper.

## calculator-flow.spec.mjs

| test | outcome | where |
|---|---|---|
| find, calculate, save, export and reopen an immutable result | PORTED | CALC "a saved result opens after a restart exactly as saved, without asking the API again". Finding the tool: ui-tests/search-real.spec.mjs |
| freelance rate calculation shows the answer first and keeps its assumptions in the header info | PORTED | CALC "Freelance rate: the hourly, daily and yearly figures, the assumptions in words, and Copy alone" |
| everyday percentage modes use local APIs and show one answer | PORTED | CALC "Percentages: a change and a discount each ask their own route and show one answer"; percent-of: ui-tests/calculators-backend.spec.mjs |
| loan EMI schedule lists every month on compact screens and saved JSON retains every month | COVERED | ui-tests/calculators-real.spec.mjs "Loan EMI posts…"; ui-tests/history-real.spec.mjs "the list, a result opened exactly as saved, Copy and Export". The 390 px width is below the window's minimum (1100) |
| gallery remains readable at supported desktop widths | NOT APPLICABLE | the old gallery and brand mark; Tools is ui-tests/catalogue-real.spec.mjs |
| saved loan_emi inputs restore without recalculation | COVERED | ui-tests/history-real.spec.mjs "Reuse inputs fills the calculator…"; tests/app-activity.test.mjs "Reuse inputs: every calculator 1.0.190 saved gets back the inputs it saved" |
| saved math_eval inputs restore without recalculation | COVERED | same two tests |
| saved roi, cagr, weighted_average, fractions_ratios, gcd_lcm, descriptive_statistics, date_difference, age_calculator, business_days, work_hours, time_zone_converter, quadratic_solver, geometry inputs restore without recalculation (13 tests) | GAP | Gap 1: these calculators no longer offer Save result. Restoring a record 1.0.190 saved is covered by tests/app-activity.test.mjs (same test as above) |
| margin and markup displays negative half-cent money with half-up rounding | PORTED | CALC "Margin and markup: a loss of half a cent rounds half-up and keeps its minus sign" |
| VAT results disclose user-supplied rate and rounding assumptions and reject malformed responses | PORTED | CALC "VAT: tax added, tax taken out, 0% and 1,000%, and an answer missing its assumptions is refused" |
| all nine share formats download real files with optional attribution | PORTED | CALC "Download… gives a real file in each of the nine formats, with the attribution only when asked" |
| favorite tools and recent destinations survive reload | COVERED | ui-tests/favourites-real.spec.mjs "starring, unstarring and reordering persist across a reload"; tests/app-records.test.mjs "recents keep one entry per tool, newest first, at most 50" |
| saved results show original labeled metrics, inputs and one complete schedule | COVERED | ui-tests/history-real.spec.mjs "the list, a result opened exactly as saved, Copy and Export"; CALC "a saved result opens after a restart…" |
| list, favorite and recent controls have separate targets and live favorite state | NOT APPLICABLE | the old list view with its three controls per row. A tile now has one star; ui-tests/favourites-real.spec.mjs |
| release candidate JSON/YAML formatter downloads exact data and recovers from duplicate keys | PORTED | DEV "JSON & YAML: an error names its line and is fixed in one press; Minify, To YAML, ⌘↩ and Download hold the result" |
| release candidate JWT opens inspection mode and never retains token content | PORTED | DEV "JWT: when it expires, a key that does not match, and nothing of the token kept or left behind" |
| release candidate hashes opens hash mode and matches independent SHA-256 | PORTED | DEV "Hash: the SHA-256 is the one Node works out for the same Unicode text, and Clear empties both" |
| release candidate URL codec preserves Unicode and rejects malformed escapes | PORTED | DEV "URL: either side fills the other, a whole URL keeps its structure, the parts are listed, and a bad escape is named" |
| release candidate password and passphrase generation keeps secrets transient | PORTED | DEV "Password generator: the real API's password and passphrase follow the settings and are never stored" |
| clicking a star favorites the tool at once, in gallery and list view | COVERED | ui-tests/favourites-real.spec.mjs "starring, unstarring and reordering persist across a reload" |
| starring a recent tool on Home updates the Favorites list at once | COVERED | ui-tests/home-real.spec.mjs "starring a suggestion turns the list into Favorites; the next launch is the everyday Home" |
| an on switch is filled in both themes | PORTED | CONV "a switch that is on is filled, in the light theme and in the dark one" |
| every tool count on screen matches the catalogue this build offers | NOT APPLICABLE | the new Tools page shows no tool counts |
| the category chips show tool counts that add up to the catalogue | NOT APPLICABLE | category chips are replaced by the groups in the side list, which carry no counts |

## compound-interest-audit.spec.mjs

| test | outcome | where |
|---|---|---|
| compound growth exposes the selected frequency, assumptions and fractional history | PORTED | CALC "Compound interest: the chosen frequency is sent and named, and a part year gets its own last row" |
| compound growth enforces visible API bounds and offers Copy only | PORTED | CALC "Compound interest: a rate of −100% is refused on this Mac, and the answer offers Copy alone". Focus moving to the field at fault: node-calculators-developer.md Gap 1 |

## converters.spec.mjs

| test | outcome | where |
|---|---|---|
| shows every format at once for the default colour, with one button and no Convert or Clear | PORTED | CONV "Color converter: every format at once for the color it opens on, one button, and no Convert or Clear" |
| detects rgb(), hsl() and hsv() as you type and Copy uses the format clicked last | PORTED | CONV "Color converter: rgb(), hsl() and hsv() are noticed as they are typed, Copy uses the format pressed last, and the copy is kept in Recent". Changed: a row's own Copy copies that row but does not change the bar's format. The opacity kept in Recent: Gap 2 |
| invalid input is explained in place and the last valid colour stays shown | PORTED | CONV "Color converter: a value that is not a color is explained in place and the last color stays, ready to copy". `aria-invalid`: Gap 6. The contrast figures are a deliberately changed model (commit 5eb6393) |
| the opacity slider rewrites the value, and Clear recent in the info tip empties Recent | GAP | Gap 2. The slider half is ported: CONV "Color converter: the opacity slider rewrites the value, and a copy of that color goes first in Recent" |
| Pick from screen asks the native colour sampler and uses the colour it returns | PORTED | CONV "Color converter: Pick from screen asks the Mac for a color and uses the one it returns" |
| one field lists every related unit with Copy on each row and no Convert button | PORTED | CONV "Unit converter: 72°F and 3.5 GB are read as a temperature and a data size, with the API's ten-digit values to copy" (its first half); also ui-tests/calculators-real.spec.mjs |
| temperature is detected from 72°F, and an unknown unit is explained while the last list stays | PORTED | same CONV test. "The last list stays": node-calculators-developer.md Gap 2 |

## data-conversion.spec.mjs

| test | outcome | where |
|---|---|---|
| data converter downloads JSON from a real selected CSV and preserves identifier text | PORTED | DATA "Convert: a chosen CSV becomes JSON named after it, and an account number keeps its leading zeros" |
| data converter preserves null and empty values with an explicit CSV marker | GAP (known) | node-pdf-files-data.md Gap 5. The parked test reached the marker field only through the page's internal `setConverterMode` |
| data converter blocks spreadsheet-formula-shaped null markers before processing | GAP (known) | same |
| data converter reports malformed CSV and restores the conversion control | PORTED | DATA "Convert: a chosen file takes the place of the paste box, its own format is switched off, and Paste text instead brings the box back" (its second half) |
| XLSX exposes worksheet names as text and converts only the selected worksheet | PORTED | DATA "Convert (stubbed API): worksheet names are listed as text, never as markup, and only the chosen worksheet is asked for" |
| XLSX conversion stays disabled when worksheet lookup fails and retry recovers | GAP | Gap 3 |

## developer-data.spec.mjs

| test | outcome | where |
|---|---|---|
| both sides JSON: compared by structure, key order ignored, changes listed by path | PORTED | DEV "Compare › Text: two JSON texts are compared by structure, listed by path and copied as a patch or as Markdown" |
| Markdown export is chosen in the info note and views switch | PORTED | same test; the choice is now the Copy as menu |
| plain text is a line diff with a patch and a plain-text view | PORTED | DEV "Compare › Text: plain text is a line diff with a patch; one side not JSON falls back; equal texts say so; Clear empties a side" |
| one side that is not JSON falls back to a line diff, equal texts say so, and invalid input is bounded | PORTED | same test; the 1 MB bound: tests/app-developer-parity.test.mjs "Compare takes up to 1 MB…" |
| has Text, Files & folders and Images tabs; Files & folders keeps the folder and file choosers | PORTED | DEV "Compare has Text, Files & folders and Images; Files & folders keeps a chooser for each side" |
| Timestamp: any format in, every format out, time zones added and remembered | PORTED | DEV "Timestamp: seconds, milliseconds, microseconds or a date in; a time zone added is remembered and can be removed" |
| Timestamp: rows that update during a click do not swallow it, and Copy copies the new value | COVERED | ui-tests/developer-real.spec.mjs "Timestamp rows that update during a click…" |
| Timestamp: bad input is explained, zone names are checked and at most eight zones are kept | PORTED | DEV "Timestamp: words that are not a time are explained, an unknown place is refused, and eight zones is the limit" |
| UUID: v4, v7 and v5, count, case, downloads over 20 and a fresh batch on Cmd+R | PORTED | DEV "UUID: five v4 on open, ⌘R makes new ones, v7, uppercase, 100 with downloads, and a v5 from a name" |
| Text: counts and every case style at once, with a language setting | PORTED | DEV "Text: the real API's counts, a case style, and Turkish casing". Changed: one style at a time, picked in Change to |
| the strip moves between views and the old operations page keeps Base64 and Hash | COVERED | ui-tests/plain-tools.spec.mjs "Text tools and developer tools have their own tabs" |
| five kinds, live code, two buttons, Copy image and Save PNG or SVG | COVERED | ui-tests/images-real.spec.mjs "QR code opens empty, draws the engine's code as you type, saves qr-code.png, and forgets what was typed"; ui-tests/images-backend.spec.mjs "QR code draws a real code…". Copy image: DEV "QR code: Copy image puts a PNG on the clipboard; a logo raises the error correction to H and removing it puts M back" |
| Wi-Fi, Text, Contact and Email show only their fields and encode correctly | COVERED | tests/developer-data-ui.test.mjs "QR kinds encode what a phone expects" and "QR size, colour and error correction follow the choices" |
| "Use this Mac's network" appears only when the Wi-Fi name can be read, and a logo raises error correction | PORTED | DEV, the QR test above (the logo half). The network link: ui-tests/images-real.spec.mjs, QR test |
| lists the developer tools; Compare is also under Files; QR code is under Images | COVERED | tests/developer-data-ui.test.mjs "the catalogue lists four Developer & network tools; Compare is also there; QR code is under Images" |
| every old ID still opens the right tool, tab or view | COVERED | ui-tests/catalogue-real.spec.mjs "every tool of the real catalogue…"; tests/app-records.test.mjs "merged tools read as the tool that replaced them" |
| favourites and recents that use an old ID read as the merged tool | COVERED | tests/app-developer-parity.test.mjs "favourites and recents kept under the old developer tool ids…" |

## developer-live.spec.mjs

| test | outcome | where |
|---|---|---|
| formats as you type side by side, explains an error and fixes it in one click | PORTED | DEV "JSON & YAML: an error names its line and is fixed in one press…". The input focused on open: Gap 5 |
| YAML input is detected, invalid YAML is reported, and an empty field resets the view | PORTED | same test |
| two linked fields update each other and list query parameters | PORTED | DEV "URL: either side fills the other…" |
| decodes on paste, says when the token expires and copies the payload | PORTED | DEV "JWT: when it expires…" |
| pasted CSV converts as you type, previews as a table and downloads | PORTED | DATA "Convert: pasted CSV is noticed, shown as a table for TSV, copied and downloaded as converted.tsv". The input focused on open: Gap 5 |
| a chosen file replaces the paste box, malformed input is reported, and Clear restores pasting | PORTED | DATA "Convert: a chosen file takes the place of the paste box…". Clear is now the link "Paste text instead" |
| dark theme keeps the live views readable | PORTED | DEV "JSON & YAML in the dark theme: a key is not drawn in the color of its background" |

## developer-tools-action-dock.spec.mjs

| test | outcome | where |
|---|---|---|
| developer utility actions and result controls share the bottom dock | NOT APPLICABLE | the old dock. Every page now uses the one action bar (`#abar`); its button counts are asserted in DEV |

## live-results.spec.mjs

| test | outcome | where |
|---|---|---|
| a calculator recalculates as keys are pressed, with no Calculate or Calculate again button | PORTED | CONV "a calculator works its answer out again as keys are pressed, with no Calculate button, and takes it away while a field is empty" |
| the System overview keeps CPU and memory live without pressing Refresh | PORTED | CONV "System overview keeps reading the Mac while it is open, with no Refresh, Load or Show button"; stopping when the page is left: ui-tests/system-tools-real.spec.mjs |
| a very large network rate is shown in a short unit | NOT APPLICABLE | `officekitFormatRate` is not in the bundle and System overview shows no network rate. The menu bar reading is the shell's own text ("↓ 1.2M/s"): tests/app-menubar.test.mjs |

## custom-select.spec.mjs

| test | outcome | where |
|---|---|---|
| native select controls use daisyUI styles and retain normal selection behavior | NOT APPLICABLE | daisyUI is not in the new window; selects are styled by `.input.sel` |
| native select styling follows the active dark theme | NOT APPLICABLE | same |

## officekit-select.spec.mjs

| test | outcome | where |
|---|---|---|
| no select in the app opens the native menu: every one is enhanced and its mousedown is taken over | NOT APPLICABLE | the custom opaque menu (`assets/officekit-select.js`) is not loaded; the new window uses the system menu. See node-shell-settings-security.md › officekit-select.mjs. The reason it existed (a see-through native menu in the glass window) cannot be checked in a browser |
| the Close after menu is solid in light, picks with the mouse and saves through the real select | NOT APPLICABLE | same. Saving Close after: ui-tests/settings-mac-real.spec.mjs |
| the menu is solid in dark too, with an opaque surface | NOT APPLICABLE | same |
| keyboard path: open, move, type-ahead, pick with Return, Esc restores focus without a change | NOT APPLICABLE | same |
| closes on outside click and on scroll; selectOption on the real select keeps working | NOT APPLICABLE | same |
| selects added later, long grouped lists, disabled options and disabled selects | NOT APPLICABLE | same |

## all-tools-scenarios.spec.mjs

| test | outcome | where |
|---|---|---|
| 01. Loan & EMI Calculator | COVERED | ui-tests/calculators-real.spec.mjs "Loan EMI posts…" and "Fill in every field…" |
| 02. Compound Growth Calculator | COVERED | CALC, the two Compound interest tests |
| 03. VAT & Sales Tax Calculator | COVERED | CALC "VAT: tax added…" |
| 04. Freelance Hourly Rate Calculator | COVERED | CALC "Freelance rate…" |
| 05. Scientific Math Expression Evaluator | COVERED | tests/app-calculators-parity.test.mjs (the request, the answer and the 512-character limit) |
| 06. Margin & Markup Calculator | COVERED | CALC "Margin and markup…" |
| 07. Break-Even Point Calculator | COVERED | tests/app-calculators-parity.test.mjs (each calculator's request, answer and refusal messages) |
| 08. Simple Interest Calculator | COVERED | same |
| 09. Straight-Line Depreciation Calculator | COVERED | same |
| 10. Everyday Percentages | COVERED | CALC "Percentages…" |
| 11. Developer Tools - JSON Formatter | PORTED | DEV "JSON & YAML: an error names its line…". `aria-invalid` on the input: Gap 6 |
| 12. JWT Inspector | PORTED | DEV "JWT: when it expires…". `aria-invalid`: Gap 6 |
| 13. Cryptographic Hashes | PORTED | DEV "Hash…"; the 4,096-byte HMAC key message: tests/app-developer.test.mjs. `aria-invalid` on the key: Gap 6 |
| 14. URL Encoder & Decoder | PORTED | DEV "URL…" |
| 15. Color Space Converter | PORTED | CONV "Color converter: a value that is not a color…". `aria-invalid`: Gap 6 |
| 16. Password & Passphrase Generator | PORTED | DEV "Password generator…" |
| 17. Network DNS Lookup | COVERED | ui-tests/developer-real.spec.mjs (Network tests); tests/app-system-parity.test.mjs (host and count messages) |
| 18. Network Ping Diagnostic | COVERED | same |
| 19. System Metrics & Hardware Summary | COVERED | ui-tests/system-tools-real.spec.mjs |
| 20. Screenshot Editor Studio | NOT APPLICABLE | the test only wrote text into the old page's elements; the editor is ui-tests/screenshot-real.spec.mjs |
| 21. Speech-to-Text & Siri Dictation HUD | NOT APPLICABLE | same kind of test; ui-tests/audio-real.spec.mjs and the dictation specs |
| 22. PII File Preparation & Masking | NOT APPLICABLE | same; ui-tests/privacy-real.spec.mjs |
| 23. Direct File Workspace & Hash | NOT APPLICABLE | same; FILES, the File inspector tests |
| 24. PDF Workbench Studio | NOT APPLICABLE | same; the pdf specs |
| 25. Storage Reclaim Analyzer | NOT APPLICABLE | same; ui-tests/storage-real.spec.mjs |

## compress-entries.spec.mjs

| test | outcome | where |
|---|---|---|
| searching zip or compress finds the archive tools and image compression | PORTED | FILES "⌘K finds Zip and unzip for "zip" and the photo tool for "compress image", and each opens its own page" |
| Compress & Extract ZIP opens ZIP & archives and Compress Images opens image optimisation | PORTED | same test; old ids: tests/app-files-parity.test.mjs "every old file-tool name opens the tool it was merged into, on the right list or mode" |

## file-intake.spec.mjs

| test | outcome | where |
|---|---|---|
| file intake matches PDF tools, updates for an explicit subset, and opens the existing destination | PORTED, two GAPs | FILES "the tool choice offers what fits the ticked files, opens the tool on them, and Esc, Backspace and ⌘Z come back to it". Releasing the files when another page opens: Gap 4. The search focused on open: Gap 5 |
| Backspace and undo on the opened tool also return to the tool choice | PORTED | same test |
| a file with no recognised format still offers the tools that work on any file | PORTED | FILES "a file with no recognised format is still offered the tools that work on any file" |
| file intake search filters the tools | PORTED | FILES "the search on the tool choice narrows the tools, and Backspace in it edits the words instead of leaving the page" |
| opening a second file asks before replacing the one on screen | COVERED | ui-tests/intake-real.spec.mjs "a second batch asks before replacing; Replace releases the first selection" and "batches queued together ask in turn; Keep current and Escape release each new one" |

## file-tools.spec.mjs

| test | outcome | where |
|---|---|---|
| the Files category lists six tools and the old names are search entries that open the right tool | COVERED | tests/file-tools.test.mjs "the catalogue has the six browsable file tools…"; tests/app-files-parity.test.mjs "every old file-tool name opens the tool it was merged into…" |
| opening an old name lands in the matching mode or chip | COVERED | same Node test; ui-tests/files-real.spec.mjs "Find files opens on the chip its entry name asks for…" and "ZIP & archives lists an archive's entries…" |
| file inspector shows the real type against the name, the checksums, and compares a pasted one | PORTED | FILES "File inspector: a JPEG named .pdf is called out, its three checksums are the file's own, and Rename to .jpg… renames it" |
| rename to the real extension refuses a different file and a taken name | PORTED | FILES "File inspector: Rename to the real extension refuses another file and a name that is taken, and several files are a list" |
| several files become a list on the left, one row each | PORTED | same test |
| browser-only use explains that direct access needs the desktop app | PORTED | FILES "outside the desktop app, choosing a file says direct access needs the app and that nothing was copied" |
| find files counts every chip in one pass and lists what matches | PORTED | FILES "Find files counts every kind for the chosen folder and lists what matches, changing nothing" |
| compare folders by content and download the CSV with spreadsheet formulas neutralised | PORTED | FILES "Compare: two folders are compared by content and the CSV keeps a formula-like name as text; two files differ from a byte" |
| compare two files reports the first byte that differs | PORTED | same test |
| rename shows the live preview, flags a clash, applies, and undoes | COVERED | ui-tests/files-backend.spec.mjs "Rename files previews, renames the originals in their temp folder, and Undo puts the names back"; ui-tests/files-real.spec.mjs "Rename files previews, flags clashes…" |
| by content suggests names, renames only what is ticked, and undoes | COVERED | ui-tests/files-backend.spec.mjs "Rename by content suggests names from what is inside, marks a clash, renames only what is ticked, and one Undo puts it back" |
| by content: a group ticks together, and leaving out subfolders reads again | COVERED | ui-tests/files-backend.spec.mjs "Rename by content: a group ticks together…" |
| by content shows suggestions while reading and Stop keeps them | COVERED | ui-tests/files-real.spec.mjs "By content shows real progress and suggestions while it reads, holds other presses back, and Stop keeps what it found" |
| by content explains a missing model: off, preparing, unsupported, available, unused (5 tests) | COVERED | ui-tests/files-real.spec.mjs "By content says why there is no local AI: …" (the same five) |
| by content: typing ticks a row, and a clash found on the click stops the rename | COVERED | ui-tests/files-real.spec.mjs "By content: typing ticks the row, and a clash found on the click stops the rename" |
| by content: while renaming the names are fixed, and Cancel during the last check renames nothing | COVERED | ui-tests/files-real.spec.mjs "By content: Cancel during the last check renames nothing and gives the names back" |
| by content: a name check that is still waiting never writes into the next tool | COVERED | ui-tests/files-real.spec.mjs "By content: a click meant for Stop never renames, and a waiting check never writes into the next tool" |
| by content: a click meant for Stop never renames | COVERED | same test |
| by content says when there is nothing to rename and shows a failed read | COVERED | ui-tests/files-real.spec.mjs "By content says when every name is fine, says why files were left alone, and shows a failed read" |
| make a ZIP, then open it and extract a chosen entry | COVERED | ui-tests/files-backend.spec.mjs "ZIP & archives makes a ZIP of two temp files, then extracts it into a new temp folder"; choosing entries: ui-tests/files-real.spec.mjs "ZIP & archives lists an archive's entries…" |
| split offers part sizes by purpose, then joins the parts back verified | PORTED | FILES "Split & join: part sizes are named by what they are for, and the parts join back into the same bytes". The parked test's 0.001 MB part is now refused: the smallest part is 1,024 bytes and MB is decimal (`assets/officekit-file-tools.js:41`, commit 3d28008) |

## invoices.spec.mjs

| test | outcome | where |
|---|---|---|
| first run to an issued, part-paid, repeating invoice with live totals and preview | PORTED | INV "a first run through to an issued, part-paid, repeating invoice, with totals and a preview that follow the typing" |
| a conflicting change keeps the local draft and offers Reload | PORTED | INV "a change made in another window keeps what was typed here and offers Reload" |
| the last workspace reopens, a missing one offers Locate…, and a backup restores from the first screen | PORTED | INV "the last workspace reopens, one whose folder is gone offers Locate…, and a backup restores from the first screen" |

The parked tests asserted an exact button count on each invoices screen (0 to 3). The ported ones assert the house limit (at most 3) and no sideways overflow on every screen.

## statement-copy-scope.spec.mjs

| test | outcome | where |
|---|---|---|
| statement screen makes supported-layout and review limits clear at desktop and phone widths | COVERED | tests/app-statement-parity.test.mjs "the page promises only supported statement layouts and asks for the rows to be checked" and "the tool is named as the catalogue names it". The 390 px width is below the window's minimum |

## statement-real-api.spec.mjs

| test | outcome | where |
|---|---|---|
| statement PDF extraction reviews ambiguous rows and exports only recovered transactions | PORTED | STMT "a statement PDF is read by the real extractor and only the recovered transactions are exported, as CSV and both Excel formats". The CSV writes a missing amount as an empty cell ("25.0,,975.0"), as the parked statement-results-table test already expected; this parked test's "Unavailable" was out of date |
| provided local statement keeps transaction dates separate and exports four extracted rows | NOT APPLICABLE | it ran only with a private statement named in `OFFICEKIT_STATEMENT_REVIEW_PDF`, which is not in the repository, so it was always skipped. Its XLSX and XLS downloads are in the STMT test above |
| ambiguous multi-date row keeps real extraction and CSV reconciliation partial | PORTED | STMT "a row with several dates in one cell stays out of the transactions and the export, and can be read under Review excluded rows" |
| statement correction rechecks edited rows and resolved source rows before export | PORTED | STMT "Review & correct: an added transaction and an edited row are rechecked by the API before export" |
| unresolved excluded source rows stay excluded after correction recheck | PORTED | STMT "Review & correct: a source row left unresolved stays excluded after the recheck" |
| statement column mapping rereads the original file and exports recalculated columns | PORTED | STMT "Map source columns: choosing another Date column re-reads the original file and the export follows the new columns" |
| visible locale controls govern one real extraction and automatic mode preserves ambiguity | PORTED | STMT "Number format and Date order decide how one file is read; on Automatic an amount that could be read two ways is left unread" |

WebKit leaves file parts out of a routed request's body, so "the source file is sent unchanged" is asserted only for the PDF on disk. The corrections CSV the page sends is asserted in ui-tests/statement-real.spec.mjs "Review & correct: corrections are rechecked as 1.0.190's CSV…".

## statement-results-table.spec.mjs

| test | outcome | where |
|---|---|---|
| statement results keep long extracted text readable and expandable at desktop and compact widths | PORTED | STMT "(stubbed API) a long date and description are cut short with a way to read them whole, and the export gets the complete values as numbers". Changed on purpose: when no row has a balance to check, the Status column is dropped and the page says so once above the table (`ui/wire/statement.js:67`) |
| multi-date rows stay out of transactions and exports while remaining reviewable | COVERED | ui-tests/statement-real.spec.mjs "opens empty, extracts a chosen statement with 1.0.190's form, and shows the banner, excluded rows and table"; with the real API: STMT "a row with several dates in one cell…" |

## workspace-refresh.spec.mjs

| test | outcome | where |
|---|---|---|
| Tools shows at most four deduplicated recents | NOT APPLICABLE | Tools has no recents row; recent tools are under Activity. One entry per tool: tests/app-records.test.mjs "recents keep one entry per tool, newest first, at most 50" |
| every allowed registry tool opens its exact workspace and reordered unlock phrases match | COVERED | ui-tests/catalogue-real.spec.mjs "every tool of the real catalogue…"; the search phrases: tests/test_tool_search_unittest.py |
| search clears a previously selected category chip before searching all tools | NOT APPLICABLE | ui-tests/search-real.spec.mjs "the filter on Tools narrows the open group only; ⌘K is the search that looks everywhere" |
| scalar results share Copy and Download while preserving computed inputs | COVERED | ui-tests/calculators-real.spec.mjs "Loan EMI posts…"; CALC "Download… gives a real file in each of the nine formats…" |
| screenshot objects retain independent colors and can move, delete and undo | COVERED | ui-tests/screenshot-real.spec.mjs "a chosen image opens in the prototype editor; a drawn rectangle is 1.0.190 operation, ⌘Z undoes it, Save saves"; moving, deleting and the outline colour of an object: tests/screenshot-objects.test.mjs |
| filesystem selection never falls back to copying inputs in a browser | PORTED | FILES "outside the desktop app, choosing a file says direct access needs the app and that nothing was copied" |

## Gaps

New in this batch. Nothing was changed in the product.

1. **Thirteen calculators can no longer save or download a result.** Old assertions (calculator-flow.spec.mjs, "saved <tool> inputs restore without recalculation" for roi, cagr, weighted_average, fractions_ratios, gcd_lcm, descriptive_statistics, date_difference, age_calculator, business_days, work_hours, time_zone_converter, quadratic_solver and geometry): each result had Save result, the saved record opened from Activity, and Reuse inputs filled the form again. Now Save result is drawn only when the calculator's view sets `download` (`ui/proto/parity-fix-pdfcalc.js:201`), and in `ui/data/calculators.js` only Loan (`:248`) and the scientific calculator (`:402`) do. The other thirteen show Copy alone: no Save result and no Download…. Why it matters: a person can no longer keep a ROI, growth-rate, date or statistics answer in Activity or export it, which 1.0.190 allowed; records saved by 1.0.190 still open and refill the form.
   Closed 2026-12-25 by "fix(calculators): thirteen calculators save and download their result again": tests/app-gaps-calculators.test.mjs › "the thirteen newer calculators offer Save result and Download…, as 1.0.190 did; the one-answer calculators still offer Copy alone", "what they save is the record 1.0.190 saved: the tool, its title, the request as sent and the answer as received"; ui-tests/gaps-calculators.spec.mjs › "<tool>: Save result keeps the 1.0.190 record in Activity, and Download… exports it" (13 tests, one per calculator), "a saved ROI result opens from Activity and Reuse inputs fills the form again", "a one-answer calculator still offers Copy alone: no Save result, no Download…". How it is done now: every view of the thirteen sets `download` (`ui/data/calculators.js`, the `SLICE` loop), so the answer card shows the Save result link and the bar shows Copy and Download… (2 buttons). Time zones draws its own stage, so its Save result link is added under it (`ui/wire/calculators.js`). The record is unchanged: tool id, title, the request body and the API answer, as 1.0.190 saved it.

2. **Color converter: Clear recent and the format help cannot be reached, and Recent forgets the opacity.** Old assertions (converters.spec.mjs, "the opacity slider rewrites the value, and Clear recent in the info tip empties Recent"; "detects rgb(), hsl() and hsv()…"): the ⓘ beside the title opened a tip with the accepted formats and Clear recent, which emptied the Recent row; a copied see-through color was kept in Recent with its opacity (`#8B50C740`). Now the ⓘ link is written inside the page's lede (`ui/proto/parity-fix-pdfcalc.js:413`) and the lede is hidden on every tool page (`ui/look/look.css:318`), so the tip and Clear recent (`parity-fix-pdfcalc.js:434`) have no visible way in. Recent keeps six digits only (`parity-fix-pdfcalc.js:409` `h.slice(0,7)`, `ui/wire/calculators.js:102` `a:1`), so pressing a recent swatch gives the opaque color. Why it matters: the Recent row can only grow (to 12) and a see-through color cannot be picked again from it.
   Closed 2026-12-25 by "fix(color): reach the format note and Clear recent again, and keep the opacity in Recent": ui-tests/gaps-calculators.spec.mjs › "Color converter: the ⓘ beside Color value opens the accepted formats, and Clear recent there empties Recent", "Color converter: a see-through color in Recent comes back see-through when its swatch is pressed", "Color converter: a color chosen in Colors… keeps the opacity in the field and in Recent"; ui-tests/converters-parity.spec.mjs › "Color converter: rgb(), hsl() and hsv() are noticed as they are typed, Copy uses the format pressed last, and the copy is kept in Recent" and "Color converter: the opacity slider rewrites the value, and a copy of that color goes first in Recent" now assert the eight-digit value (`#8B50C740`, `#E5484D40`). How it is done now: the ⓘ is beside the "Color value" label (the page lede stays hidden), works from the keyboard and opens the note with the formats and Clear recent under it; Recent keeps `#RRGGBBAA` from a copy, from leaving the field and from Colors… (`ui/proto/parity-fix-pdfcalc.js`, `ui/wire/calculators.js` `colorPanel`). Leaving the field now remembers the color that is in it, not the one drawn before the last key.

3. **A workbook whose worksheet names cannot be read is converted anyway, without a word.** Old assertions (data-conversion.spec.mjs, "XLSX conversion stays disabled when worksheet lookup fails and retry recovers"): when `/api/convert/data/sheets` failed, the page said "Could not read worksheet names. Retry or select the workbook again.", kept Convert disabled and offered Retry. Now the failure is swallowed (`ui/wire/editors.js:225-226`, "one sheet is used"): no worksheet menu, no message, and the file is converted with an empty `sheet_name`, so the first worksheet is used. Seen in the browser with the lookup answering 503. Why it matters: a person with a several-sheet workbook gets the first sheet's data and nothing tells them other sheets exist or that the list failed. **Closed 2026-12-25 by 8e0360d:** `tests/app-gaps-pdf-files.test.mjs` › a worksheet list is used only when it is one 1.0.190 would have used; anything else is a failed lookup; `ui-tests/gaps-pdf-files.spec.mjs` › Convert: a workbook whose worksheet names cannot be read is not converted; the page says so and Retry recovers, and › Convert: a workbook the app cannot read says the same without Report bug, and another file clears it. Retry is a link in the message, so the page keeps its three buttons.

4. **The files on the tool choice are not let go when another page is opened.** Old assertion (file-intake.spec.mjs, "file intake matches PDF tools…"): after leaving the tool choice for Home, `GET /api/file-selections/<id>` answered 404. Now the selection still answers 200. `ui/wire/intake.js:6` releases a selection only when it is replaced, refused or a folder prompt is closed (`:15`, `:38`, `:54`, `:79`, `:88-89`); leaving the page releases nothing, and Home shows no way back to those files. Why it matters: the API keeps read access to the chosen files until the selection expires, after the person has moved on. FILES "the tool choice offers…" notes the present behaviour in one line so that a fix shows up there. **Closed 2026-12-25 by 73c85ed:** `tests/app-gaps-pdf-files.test.mjs` › the files on the tool choice are let go when another page opens, and kept while the choice or its tool is on screen; `ui-tests/gaps-pdf-files.spec.mjs` › files handed to a tool from the tool choice are let go when another page opens, not before; FILES "the tool choice offers…" now asserts the 404. A tool that works on the selection itself (images, files, media, dictation) keeps it.

5. **Pages no longer put the caret in their main field when they open.** Old assertions: the JSON input (developer-live.spec.mjs, "formats as you type…"), the data converter input ("pasted CSV converts as you type…") and the tool-choice search (file-intake.spec.mjs, "…focused on open") were focused on open. Now `document.activeElement` is the body on all three (seen in the browser a second after each opens); `ui/wire/developer.js` and `ui/wire/intake.js` never focus `#dvj-in`, `#dc-in` or `#ok-iq`. Why it matters: a person who opens the tool to paste must click first; with the keyboard alone they must tab through the page.
   Closed 2026-12-25 by "fix(focus): put the caret in the main field when the JSON page, the data converter and the tool choice open": ui-tests/gaps-calculators.spec.mjs › "JSON & YAML and Convert data open with the caret in their input, each time they are opened", "JSON & YAML opened from the finder gets the caret once the finder has closed", "a page opened from under a sheet gets the caret once the sheet has closed", "a page that opens while the tour is pointing at the window does not take the caret", "arrow keys along the developer tabs keep the caret on the tabs when they reach JSON & YAML", "the tool choice opens with the caret in its search, so typing narrows the tools at once", "files that replace the ones on the tool choice leave the caret in its search, and the question before that keeps the keyboard". How it is done now: `dvOpenFocus` (`ui/proto/parity-fix-dev.js`) is called where each page opens (`dvJsonView`, `BESPOKE.dataconv` in `ui/wire/editors.js`, `showSet` in `ui/wire/intake.js`). It looks at the field for about a second, because the page settles after it opens, and gives it the caret only while nothing else has it: not under a sheet, the finder, setup or the tour, not from another control that has the keyboard, and not after a key or a press. What was found for the tool choice: the shared page code already asked for the caret 250 ms after the page opened, but the file list is drawn again after that and the caret was sometimes lost (seen 1 run in 3), and files that replaced the ones on screen never asked for it. No Node test: where the caret is can only be seen in a browser.

6. **Developer, color and unit fields are not marked invalid (accessibility).** Old assertions (all-tools-scenarios.spec.mjs 11, 12, 13 and 15; converters.spec.mjs): the JSON input, the JWT input, the HMAC key, the color field and the unit field carried `aria-invalid="true"` while their value was refused. Now none does (read in the browser for `#dvj-in`, `#dvw-in`, `#dvu-enc`, `#dvb-key`, `#cpin`, `#un-amt`; there is no `aria-invalid` in `ui/wire/developer.js`, `ui/proto/parity-fix-dev.js` or `ui/wire/calculators.js`), and the messages beside them (`#dvj-err`, `#dvu-err`) have no `role` or `aria-live`. The messages themselves are shown and tested. This is the same shortfall as node-calculators-developer.md Gap 1, on the pages that gap does not name. Why it matters: a screen reader user is not told the field was refused.
   Closed 2026-12-25 by "fix(developer): mark the developer, color and unit fields while their value is refused": tests/app-gaps-calculators.test.mjs › "a refused developer field is marked and tied to its message, and only its own marking is taken off again"; ui-tests/gaps-calculators.spec.mjs › "JSON & YAML: the input is marked while it does not parse, its message is spoken, and an input mistake offers no bug report", "JWT: a token that cannot be decoded marks the token field and speaks why", "URL: an escape that cannot be decoded marks the encoded side, and typing on the plain side clears it", "Hash: an HMAC key over 4,096 bytes marks the key field, not the text", "Color converter: a value that is not a color marks the field and speaks the reason beside it", "Units: an amount that cannot be converted marks the amount field". How it is done now: `dvBad` (`ui/proto/parity-fix-dev.js`) sets `aria-invalid` and `aria-describedby` on `#dvj-in`, `#dvw-in`, the URL side that was typed in and `#dvb-key`, and takes them off when the value is accepted; `#dvj-err`, `#dvu-err` and the JWT message (`#dvw-err`) have `role="alert"`; `#cpin` and `#un-amt` are marked in `ui/proto/parity-fix-pdfcalc.js`, the color message is `#cp-hint`.

Seen in passing, not from a parked test: the tool choice writes "1 KB" for a 3-byte file, where 1.0.190 wrote "3 bytes". **Closed 2026-12-25 by 9e53323:** `tests/app-gaps-pdf-files.test.mjs` › a file under 1 KB is given its size in bytes, not rounded up to "1 KB"; `ui-tests/gaps-pdf-files.spec.mjs` › the tool choice gives a 3-byte file its size in bytes. From 1 KB up the size is still rounded ("482 KB"), where 1.0.190 wrote every size in bytes.

## Counts

| parked file | tests | COVERED | PORTED | NOT APPLICABLE | GAP |
|---|---|---|---|---|---|
| calculator-flow | 36 | 7 | 12 | 4 | 13 |
| compound-interest-audit | 2 | 0 | 2 | 0 | 0 |
| converters | 7 | 0 | 6 | 0 | 1 |
| data-conversion | 6 | 0 | 3 | 0 | 3 (2 known) |
| developer-data | 17 | 7 | 10 | 0 | 0 |
| developer-live | 7 | 0 | 7 | 0 | 0 |
| developer-tools-action-dock | 1 | 0 | 0 | 1 | 0 |
| live-results | 3 | 0 | 2 | 1 | 0 |
| custom-select | 2 | 0 | 0 | 2 | 0 |
| officekit-select | 6 | 0 | 0 | 6 | 0 |
| all-tools-scenarios | 25 | 13 | 6 | 6 | 0 |
| compress-entries | 2 | 0 | 2 | 0 | 0 |
| file-intake | 5 | 1 | 4 | 0 | 0 |
| file-tools | 25 | 17 | 8 | 0 | 0 |
| invoices | 3 | 0 | 3 | 0 | 0 |
| statement-copy-scope | 1 | 1 | 0 | 0 | 0 |
| statement-real-api | 7 | 0 | 6 | 1 | 0 |
| statement-results-table | 2 | 1 | 1 | 0 | 0 |
| workspace-refresh | 6 | 3 | 1 | 2 | 0 |
| **total** | **163** | **50** | **73** | **23** | **17** |

A test with a ported part and a gap is counted once, under the outcome in its row.
