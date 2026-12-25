# Parked Node tests, migrated: calculators, results, developer tools, password generator

The 1.0.190 window's Node tests were parked in `legacy/tests/` when the new window shipped. This is what became of every test case in the 24 calculator, result, developer, color and password files: one outcome each, 206 cases. The parked files are deleted; the three gaps are listed in full at the end.

Outcomes:
- **RESTORED**: the code under test still ships, so the test is live again (`tests/<name>.test.mjs`), reading what the build ships.
- **COVERED**: a live test already asserts the same behaviour of the new window.
- **PORTED**: a new test asserts it against the new window's code (`tests/app-*-parity.test.mjs`). Each was seen red with the behaviour broken in a scratch copy of the sources.
- **NOT APPLICABLE**: the test asserted the old page's markup, CSS or a design the new window replaced.
- **GAP**: the old window did something for the user that the new one does not. No product code was changed and no failing test was written. Where only part of a test is lost, the row says what the rest became.

Totals: RESTORED 55, COVERED 6, PORTED 56, NOT APPLICABLE 74, GAP 15 (three distinct gaps).

Short names used below:
- `calc-parity` is `tests/app-calculators-parity.test.mjs`, `results-parity` is `tests/app-results-parity.test.mjs`, `dev-parity` is `tests/app-developer-parity.test.mjs`, `password-parity` is `tests/app-password-parity.test.mjs`.
- `app-calculators`, `app-developer`, `app-activity` are the live `tests/app-<name>.test.mjs` files.

What still ships from 1.0.190, and so decides RESTORED: `scripts/build-app-ui.mjs` puts `assets/officekit-color.js`, `assets/officekit-slice-developer.js`, `assets/officekit-dev-views.js` and `assets/officekit-qr.js` in the bundle whole, and cuts the password client out of `legacy/index.html`. It does not ship `assets/officekit-slice-calculators.js`, `assets/officekit-compare-text.js`, `assets/officekit-date-picker.js`, `assets/officekit-tool-actions.js`, `assets/officekit.input.css` or the old page's markup and inline functions; the calculators and results were rewritten in `ui/data/calculators.js` and `ui/data/results.js`.

The design mocks some cases read (`design/mocks/*.html`) are still in the repository. Those cases are NOT APPLICABLE because a mock is a record of the 1.0.190 screen, not shipped code.

## calculator-api-tools-ui (10)

| Test | Outcome | Where |
| --- | --- | --- |
| calculator tools mock covers scientific and unit workflows on desktop and compact layout | NOT APPLICABLE | Reads the design mock of the old forms. |
| calculator workspace exposes searchable scientific and unit screens | NOT APPLICABLE | Old page element ids and routing table. The routes are in calc-parity "every calculator posts to its own route". |
| scientific calculator posts strict expression and angle mode and validates its result | PORTED | calc-parity "a scientific answer must repeat the expression and angle mode and be a finite number" |
| scientific calculator treats correctable 4xx input as field guidance and restores fresh actions | GAP | Gap 1. The message is COVERED: app-calculators "API errors read as the old page showed them". |
| scientific calculator rejects invalid requests and inconsistent responses | PORTED | calc-parity, same test (512 characters, mismatch, Infinity). The blank expression is in app-calculators "client checks show the 1.0.190 messages before anything is sent". An unknown angle mode cannot be chosen any more. |
| unit catalog is validated and unit conversion checks the response matches the request | NOT APPLICABLE | The two-field converter client (`officekitLoadUnitCatalog`, `officekitConvertUnit`) had no caller left at 1.0.190; only `/api/units/conversions` is used, then and now. |
| unit converter rejects malformed catalog, invalid values and inconsistent conversion responses | NOT APPLICABLE | Same unused client. |
| unit converter maps a client validation response to a correctable input error | NOT APPLICABLE | Same unused client. A 422 from the one-field route is in app-calculators "API errors read as the old page showed them". |
| unit converter reads one field, checks the typed response and explains bad input in place | PORTED | calc-parity "a unit answer is checked before it is listed, and a query over 64 characters is not sent". An empty field now reads "Type an amount to convert it." (`ui/proto/parity-fix-pdfcalc.js:193`). |
| unit converter lists every related unit with a Copy row action and keeps the last list on bad input | GAP | Gap 2 (the last list is no longer kept). The list, its ten-digit values and older saves are COVERED: app-calculators "percentages, VAT and units draw the API's numbers in the old formats", app-activity "Reuse inputs: 1.0.190's older unit saves, unknown tools and bad inputs". |

## calculator-card-title (3)

| Test | Outcome | Where |
| --- | --- | --- |
| calculator screens use the shared dock for Calculate and result actions | NOT APPLICABLE | `assets/officekit-tool-actions.js` is not shipped; the new window has one action bar (`ui/proto/bespoke.js` `ownBar`). |
| calculator card fills the work area on the calculators tab | NOT APPLICABLE | Old CSS. |
| calculator card heading follows the selected calculator instead of staying on Loan & EMI | NOT APPLICABLE | Old `switchCalc`; each calculator is its own page now (`ui/proto/render.js:52`). |

## calculator-error-renderer (1)

| Test | Outcome | Where |
| --- | --- | --- |
| a calculator error renders its message even when no action-disabling helper exists | PORTED | results-parity "a calculation that fails takes the earlier answer off the page, so nothing stale can be copied or saved" (the regression was a malformed answer leaving the earlier result on screen). |

## calculators-export-snapshot (3)

| Test | Outcome | Where |
| --- | --- | --- |
| a work-hours Download request carries the rows and weeks tables with their columns and values, in order | PORTED | results-parity "a work-hours Download carries the rows and weeks tables in order, the totals as results and the assumptions as notes" |
| the totals stay in results and the assumptions stay in assumptions, with no table for them | PORTED | Same test. |
| an invalid saved result is refused before any request body is built | PORTED | results-parity "a result that cannot be exported is refused before a request is built" |

## calculators-round1-ui (12)

| Test | Outcome | Where |
| --- | --- | --- |
| every calculator form keeps at most three buttons: before a result, after a result and after an input change | NOT APPLICABLE | Counts buttons in the 24 old forms. |
| result actions are built in the approved order, with no aria-label that hides the visible text | NOT APPLICABLE | Old result-action template. |
| calculators recalculate live after the last key, only once every required field has a value | PORTED | calc-parity "an edit is worked out 300 ms after the last key, with Copy and Download off meanwhile; an unusable input takes the old answer away at once" |
| warning text does not use a raw Tailwind colour | NOT APPLICABLE | Old slice source. |
| the unit converter has no Swap, Convert or body button: one field lists every unit | NOT APPLICABLE | Old markup; the converter is an amount and a unit picker now (`ui/look/choose.js`). |
| innerHTML and outerHTML writes are caught by the source guard, including compound assignment | NOT APPLICABLE | A source guard on the old slice, which is not shipped. The new window writes markup through `esc()`; escaping is asserted in results-parity "History never lets saved text, column names or assumptions become markup" and dev-parity "Compare never lets compared text or a JSON path become markup". |
| the error state is an assertive alert with the approved heading and body | GAP | Gap 1 (no alert role). The heading and body text are still shown (`ui/proto/parity-fix-pdfcalc.js:195`, `K.OPERATION`). |
| approved copy: screen titles for statistics and time zones, date difference description | NOT APPLICABLE | Old page titles. |
| date difference and business days wire their approved inclusive checkboxes | PORTED | calc-parity "Include both dates is off for a date difference and on for business days until it is changed" |
| statistics data set is a Sample / Whole population segmented control, not a select | NOT APPLICABLE | Old markup. The value sent is in app-calculators "the newer calculators post the slice's bodies". |
| the time zone repeated-hour choice stays hidden until the time is ambiguous; business-day holidays sit in Weekend and holidays | PORTED | calc-parity "the earlier-or-later choice appears only when the API says the time happens twice, and goes when the time changes". The holidays' place on the page is old markup. |
| the result label row carries the Copy result link on the same line as the label | NOT APPLICABLE | Old markup. |

## calculators-round2-ui (5)

| Test | Outcome | Where |
| --- | --- | --- |
| the Statistics Sample and Whole population pills keep the approved look and show keyboard focus on the pill | NOT APPLICABLE | Old markup and CSS. |
| the invalid-field border rule is in the stylesheet, skips focused fields and only reaches calculator forms | NOT APPLICABLE | `assets/officekit.input.css` is not shipped. See Gap 1: no calculator field is marked invalid now. |
| a nonexistent local time shows the approved sentence at the time field and never the engine code | GAP | Gap 1 (the time field is not marked or focused). The sentence, without the engine code, is COVERED: app-calculators "API errors read as the old page showed them". |
| a repeated local time still opens the earlier-or-later choice and does not use the field error | PORTED | calc-parity "the earlier-or-later choice appears only when the API says the time happens twice, and goes when the time changes" |
| the error function never shows a coded engine message as visible text | COVERED | app-calculators "API errors read as the old page showed them" (`SOME_CODE: x` reads "Check the inputs and try again.") |

## calculators-slice-ui (22)

| Test | Outcome | Where |
| --- | --- | --- |
| slice registers every new calculator destination once and keeps register() first | NOT APPLICABLE | The slice and its registration are not shipped. The 13 calculators are in calc-parity "every calculator posts to its own route". |
| number and list parsing rejects text, blanks and fractional whole numbers | PORTED | calc-parity "the newer calculators read numbers, lists and dates strictly". A list of only spaces now gets the fill-in hint. |
| work-hour lines accept an optional date and break and reject malformed times | PORTED | calc-parity "work-hour lines need a start and an end, whole break minutes and at least one shift" |
| responses must contain every documented key with the documented type | PORTED | calc-parity "an answer from a newer calculator needs every documented field with its type" |
| quadratic rows hide the discriminant when the kind has none (linear, degenerate) | PORTED | calc-parity "a quadratic shows its discriminant only when it has one, and writes complex roots as a ± bi" |
| statistics and quadratic presentation covers null variance and complex roots | PORTED | calc-parity "statistics say No mode and why the variance is missing; a fraction is written as a mixed number", and the quadratic test above |
| result text is built with DOM text nodes, never HTML strings | NOT APPLICABLE | Source guard on the old slice. |
| field units map the new result fields and stay out of the way for other tools | PORTED | results-parity "units in an export: money and rates for the dollar calculators, none invented for the others" |
| restore plans route saved results to their calculator and reject unknown tools | COVERED | app-activity "Reuse inputs: every calculator 1.0.190 saved gets back the inputs it saved" and "Reuse inputs: 1.0.190's older unit saves, unknown tools and bad inputs" |
| calculator markup opens one calculator per screen with the 13 new forms and the shared run whitelist | NOT APPLICABLE | Old markup. |
| result actions expose Download and Save with Copy as an inline link, and no Calculate again | NOT APPLICABLE | Old markup. |
| VAT result stays within the card and invalid rates clear stale result actions | PORTED | results-parity "a calculation that fails takes the earlier answer off the page, so nothing stale can be copied or saved". The two messages are in app-calculators "client checks show the 1.0.190 messages before anything is sent". The fields' `aria-describedby` is Gap 1; the card CSS is old. |
| Freelance Rate recovers zero hours locally and presents the latest result before editable inputs | COVERED | app-calculators "client checks show the 1.0.190 messages before anything is sent" ("Enter at least 1 billable hour per week."). The layout is old CSS. |
| Average & Weighted Average presents its latest result before the long input form | PORTED | calc-parity "the average result is headed Latest result and lists the total weight only when weights were given" |
| mismatched average weights get linked field guidance and recover without a generic error | GAP | Gap 1. The message is COVERED: app-calculators "client checks show the 1.0.190 messages before anything is sent". |
| Average & Weighted Average card grows around its complete multiline form | NOT APPLICABLE | Old CSS. |
| ROI requires a positive investment and links the correction to that field | GAP | Gap 1. The message is COVERED (same app-calculators test); the prompt is in `ui/proto/parity-fix-pdfcalc.js:176`. |
| CAGR requires a positive duration and links the correction to Years | GAP | Gap 1. The message is COVERED (same test). |
| Business Days holiday validation opens details, marks the list and restores normal results after correction | GAP | Gap 1. The message and the accepted leap day are in calc-parity "the newer calculators read numbers, lists and dates strictly". |
| Work Hours successful calculation brings the complete result above the fixed action dock | NOT APPLICABLE | Old layout and scroll. |
| Work Hours local row errors stay editable and link guidance to the shift list | GAP | Gap 1. Both messages are COVERED: app-calculators "client checks show…" and "API errors read as the old page showed them". |
| Time Zone Converter card contains daylight-saving field guidance above the fixed dock | NOT APPLICABLE | Old CSS and markup. |

## currency-display-ui (2)

| Test | Outcome | Where |
| --- | --- | --- |
| USD display preserves cents and uses explicit locale grouping | PORTED | results-parity "money keeps its cents and a value that is not a number is never drawn". The locale is the Mac's and the currency is the chosen one now, so the test checks the cents and the sign, not one locale's grouping. |
| monetary display rejects malformed values rather than rendering NaN or undefined | PORTED | Same test. |

## date-picker (3)

| Test | Outcome | Where |
| --- | --- | --- |
| date parsing accepts only real ISO calendar dates | NOT APPLICABLE | `assets/officekit-date-picker.js` is not shipped; date fields are the system's own (`ui/proto/render.js:96`). |
| locale calendar grid always covers six complete weeks from the requested week start | NOT APPLICABLE | Same. |
| one reusable themed picker serves calculator and dynamically created file date fields | NOT APPLICABLE | Same. |

## developer-utilities-ui (12)

| Test | Outcome | Where |
| --- | --- | --- |
| developer utilities mock covers local processing and secret handling | NOT APPLICABLE | Reads the design mock. |
| developer tool IDs search into the dedicated workbench | NOT APPLICABLE | Old routing table and element ids. |
| specialized converter tools hide the generic converter title and unrelated Media Toolkit link | NOT APPLICABLE | Old converter tab. |
| converter intro and cross-link visibility follows the selected mode | NOT APPLICABLE | Old `setConverterMode`. |
| developer utilities place run, clear, status and shared result actions in the bottom dock | NOT APPLICABLE | Old dock markup. |
| Timestamp Converter DST gaps stay linked to the field and suppress generic bug reporting | NOT APPLICABLE | The old workbench's timestamp flow could not be reached at 1.0.190: its operation list offered only JSON, YAML, Base64, JWT and hashes (`legacy/index.html:2768-2773`). The live Timestamp view replaced it, then and now (`ui/wire/developer.js`). |
| Text Metrics keeps the result visible above editable input and recovers from blank input locally | NOT APPLICABLE | Same unreachable flow; text counts are live in the Text view. |
| Change Case keeps blank input editable, disables stale result actions and recovers locally | NOT APPLICABLE | Same. |
| strict bounded operations use only the typed local endpoints | PORTED | dev-parity "Format JSON sends the text as typed and gives back the formatted text; hashes go to their own route". The JWT body is in app-developer "devtools/process: the 1.0.190 operation names, bodies and answers". |
| developer client rejects secret-size errors and malformed response DTOs | PORTED | dev-parity "the devtools client refuses an unknown operation, broken Unicode and an answer with extra fields, and never repeats the API's own words" |
| developer utilities stay transient and clear clipboard output safely | NOT APPLICABLE | Asserts sentences and function names of the old page. |
| JWT screen operation maps to the declared jwt_decode API operation | COVERED | app-developer "devtools/process: the 1.0.190 operation names, bodies and answers" |

## everyday-percentages-ui (4)

| Test | Outcome | Where |
| --- | --- | --- |
| everyday percentages mock and registered calculator expose all three common operations | NOT APPLICABLE | Design mock and old markup. |
| strict client posts exact local DTOs and validates all three independent result vectors | PORTED | calc-parity "everyday percentages: the three answers are checked against what was asked, key by key" and "every calculator posts to its own route" |
| client rejects invalid inputs before requests and refuses inconsistent, extra-key or wrong-assumption responses | PORTED | Same test. Zero as the original value is in app-calculators "client checks show the 1.0.190 messages before anything is sent". |
| calculator screen wires mode changes, stale-result clearing, save, export, and input reuse | NOT APPLICABLE | Old markup and listeners. Reuse is in app-activity "Reuse inputs: every calculator 1.0.190 saved…". |

## financial-utility-calculators-ui (14)

| Test | Outcome | Where |
| --- | --- | --- |
| financial utilities mock shows all four API-only tools as simple calculator tasks | NOT APPLICABLE | Design mock. |
| all four calculators have searchable routes, forms and explicit assumptions | NOT APPLICABLE | Old routing table, forms and sentences. |
| typed calculator requests return reconciled results for margin, break-even, simple interest and depreciation | PORTED | calc-parity "margin, break-even, simple interest and depreciation: the body sent and an answer that adds up" |
| financial calculator client rejects invalid inputs and inconsistent or malformed responses | PORTED | calc-parity "margin, break-even, simple interest and depreciation: a bad input is not sent and an answer that does not add up is refused" |
| margin and markup keeps zero-denominator percentages explicitly undefined | PORTED | calc-parity "margin and markup: a zero denominator reads Undefined, and a negative half-cent tie is accepted" |
| margin and markup client validates half-up currency results for negative half-cent ties | PORTED | Same test. |
| freelance-rate calculator exposes and preserves every rate assumption | NOT APPLICABLE | Design mock and old markup. The expenses field is sent: app-calculators "each 1.0.190 calculator posts the body its old form sent". |
| freelance-rate response is reconciled to the requested inputs and exact assumptions | PORTED | calc-parity "freelance rate: the answer is checked against the inputs and the three fixed assumptions" |
| editing financial calculator fields clears the previous on-screen result | PORTED | calc-parity "an edit is worked out 300 ms after the last key, with Copy and Download off meanwhile; an unusable input takes the old answer away at once". Results are live now: a usable edit keeps the answer on screen with Copy and Download off until the new one arrives. |
| shared financial field error component associates guidance and clears field state | GAP | Gap 1. |
| break-even correction stays on the price field, suppresses bug reporting, and restores the dock action | GAP | Gap 1. The messages are COVERED (app-calculators "client checks show…") and PORTED (calc-parity "…a bad input is not sent…"). |
| simple interest invalid principal stays a local field error and recovers cleanly | GAP | Gap 1. The message is in calc-parity "…a bad input is not sent…". |
| depreciation salvage above cost gets linked guidance and clears on either correction | GAP | Gap 1. The message is COVERED (app-calculators "client checks show…"). |
| percentage change zero origin stays a local field error and clears on correction or mode switch | GAP | Gap 1. The message is COVERED (same test). |

## json-formatter-recovery (2)

| Test | Outcome | Where |
| --- | --- | --- |
| Format JSON preserves values and returns correctly indented output | PORTED | dev-parity "Format JSON sends the text as typed and gives back the formatted text; hashes go to their own route" |
| malformed JSON stays editable and gets linked local guidance without result actions | COVERED | app-developer "devtools/process: client checks send nothing; a refusal reads as 1.0.190 wrote it". The old workbench markup it also read is gone. |

## loan-emi-ui (4)

| Test | Outcome | Where |
| --- | --- | --- |
| loan EMI mock preserves the summary and adds paged schedule and explicit assumptions | NOT APPLICABLE | Design mock. |
| loan EMI client accepts a complete cent-reconciled schedule | PORTED | calc-parity "loan: a schedule with rounded interest and an adjusted last payment is accepted" |
| loan EMI client reconciles rounded interest and the adjusted final payment | PORTED | Same test. |
| loan EMI client rejects malformed, incomplete, and financially inconsistent schedules | PORTED | calc-parity "loan: a schedule that is short, out of order, has extra fields or does not reconcile is refused" |

## result-field-units (3)

| Test | Outcome | Where |
| --- | --- | --- |
| unit conversion export preserves actual source and destination units | PORTED | results-parity "units in an export: money and rates for the dollar calculators, none invented for the others" |
| currency-neutral financial tools do not invent USD or money units for duration | PORTED | Same test. |
| USD calculators retain explicit monetary, rate and time units | PORTED | Same test. |

## result-snapshot-ui (7)

| Test | Outcome | Where |
| --- | --- | --- |
| calculator result screen exposes bookmark and export actions, and History exposes saved snapshots | NOT APPLICABLE | Old markup. |
| completed calculations make Export primary and Save result secondary | NOT APPLICABLE | Old result-action template. |
| result export request preserves immutable scalar inputs, result fields and complete schedule rows | PORTED | results-parity "a loan Download keeps every input, result, assumption and schedule row, with units, and skips the preview" and "the export posts the saved result to the export route and saves the file under the tool's name" |
| result export rejects unsupported formats, corrupt snapshots, oversized schedules and API failures | PORTED | results-parity "a result that cannot be exported is refused before a request is built" and "the export saves nothing when the answer is the wrong kind of file, is empty, or the API refuses" |
| download names use standard Markdown and image extensions | PORTED | results-parity "a download is named after the tool, with md and jpg for Markdown and JPEG" |
| result export rejects wrong MIME and empty files and caps serialized request bytes before fetch | PORTED | results-parity "the export saves nothing…" and "an export request over 2 MB, or one the result cannot fill, is stopped before anything is sent" (the message says 2 MB, not 2 MiB, now) |
| calculator render and History wiring keep reopen read-only and expose save/export actions | NOT APPLICABLE | Asserts old function names and sentences. History's actions are in `ui/wire/history.js`. |

## saved-result-presentation (4)

| Test | Outcome | Where |
| --- | --- | --- |
| saved summary uses meaningful labels and explicit units without changing numbers | PORTED | results-parity "a saved value reads meaningfully when it is zero, negative, tiny, huge, yes or no, or missing" (labels, Loan amount) and "a loan Download keeps…" (the saved result is unchanged) |
| saved tables show a bounded preview, explicit counts and no duplicate schedule preview | PORTED | results-parity "History shows a saved table once, its first 50 rows, and says how many there are" |
| saved strings, column names and assumptions cannot inject markup | PORTED | results-parity "History never lets saved text, column names or assumptions become markup" |
| zero, negative, tiny, large, boolean and undefined results remain meaningful | PORTED | results-parity "a saved value reads meaningfully…" |

## color-converter-ui (8)

Moved to `tests/color-converter-ui.test.mjs`.

| Test | Outcome | Where |
| --- | --- | --- |
| every format parses, with and without alpha, and the format is detected | RESTORED | Same name. |
| every format is shown at once, matching the approved mock for #1f6feb80 | RESTORED | Same name. |
| formats round-trip: HEX and RGB exactly, HSL and HSV within one step per channel | RESTORED | Same name. |
| invalid input is explained in place | RESTORED | Same name. The messages say "color" since commit 52ddae2. |
| contrast matches known WCAG values and uses the solid colour | RESTORED | Now "contrast matches known WCAG values and scores a see-through color as it looks on white". The model changed on purpose in commit 5eb6393 (2026-12-23): a see-through color is blended over white before it is scored. The solid-color values are unchanged and still asserted. |
| recent colours keep the last 12, newest first, without duplicates | RESTORED | Same name. |
| the page has one counted button, no Convert or Clear, and results update as you type | NOT APPLICABLE | Old page markup and its script tag. The new page is `ui/specs/specs-calc.js` (`color-picker`) with `colorCompute` in `ui/wire/calculators.js`. |
| color conversion is searchable and routed to its screen | RESTORED | Now "color conversion is searchable, and the app runs on this model": the registry terms, and that the build bundles the model and the wiring calls it. |

## developer-data-ui (18)

Moved to `tests/developer-data-ui.test.mjs`.

| Test | Outcome | Where |
| --- | --- | --- |
| compare detects JSON only when both sides are non-empty and parse | PORTED | dev-parity "Compare reads two texts as JSON only when both are there and both parse" |
| compare limits each side to 1 MiB of UTF-8 text | PORTED | dev-parity "Compare takes up to 1 MB of UTF-8 on each side and sends nothing over that" |
| compare describes each structural change and exports a patch or Markdown | PORTED | dev-parity "Compare describes each structural change and copies them as a patch or as Markdown" |
| compare falls back to the line patch for plain text and for the line views of JSON | PORTED | dev-parity "Compare copies the line patch for plain text, fenced for Markdown with a fence longer than any backticks in it" and the test above (Side by side) |
| a Markdown patch fence is longer than any backtick run inside it | PORTED | Same test. |
| timestamp input is detected as seconds, milliseconds, microseconds, an ISO date or a local time | RESTORED | Same name. |
| timestamp input that is not a time is refused | RESTORED | Same name. |
| time zones are remembered as names only, at most eight, and bad stored values are dropped | RESTORED | Same name. |
| zones are converted in requests of at most eight | RESTORED | Same name. |
| relative time reads naturally in both directions | RESTORED | Same name. |
| a zone row shows the weekday, local time and abbreviation | NOT APPLICABLE | `zoneRowText` is not called by the new window, which draws its own zone rows (`ui/proto/parity-fix-dev.js`). |
| UUID options keep v5 at one and count text, case and the nine case styles in order | RESTORED | Same name. |
| the strip lists the workbench views in order | NOT APPLICABLE | The old `VIEWS` list is not used; the new strip is `dvStrip` in `ui/proto/parity-fix-dev.js:33`. |
| QR kinds encode what a phone expects | RESTORED | Same name. |
| QR size, colour and error correction follow the choices | RESTORED | Same name. |
| an SVG code takes the chosen colour and a logo goes in the middle | RESTORED | Same name. |
| the catalogue lists four Developer & network tools; Compare is also there; QR code is under Images | RESTORED | Same name. |
| old IDs migrate to the merged tool in favourites and recents | PORTED | dev-parity "favourites and recents kept under the old developer tool ids open the tool that replaced them" (against `ui/data/records.js`) |

## developer-live-ui (18)

Moved to `tests/developer-live-ui.test.mjs`. One test was added there: "the helpers reach the app: the build bundles the slice whole and the new wiring calls it".

| Test | Outcome | Where |
| --- | --- | --- |
| each live view and the Network page show at most 3 counted buttons, with Copy as the main action | NOT APPLICABLE | Old panels' markup. |
| live views have no Run button and choose files from the work area, never the action bar | NOT APPLICABLE | Old panels' markup. |
| live views sit in the converter tab as converter modes, so private beta and the licence guard still apply | NOT APPLICABLE | Old converter tab and build script. |
| the slice keeps markup out: every value reaches the page as text | RESTORED | Same name. |
| valid JSON is formatted keeping key order and the exact number text | RESTORED | Same name. |
| JSON errors name the line, column and a plain-language reason | RESTORED | Same name. |
| JSON nesting and size are bounded without overflowing the stack | RESTORED | Same name. |
| one-click fixes repair trailing commas, single quotes and unquoted keys without touching strings | RESTORED | Same name. |
| JSON or YAML is detected from the first character, and output is coloured by token | RESTORED | Same name. |
| a token is decoded locally, with or without "Bearer ", and malformed parts are named | RESTORED | Same name. The size message says 1 MB, not 1 MiB, since commit 52ddae2; the limit is the same. |
| the headline says whether a token is valid, expired, not yet valid or has no expiry | RESTORED | Same name. |
| claim rows show the algorithm and readable dates for time claims only | RESTORED | Same name. |
| signature checking is opt-in and works for HMAC and ECDSA with a key used once | RESTORED | Same name. |
| pasted data formats are detected, and delimited previews respect quoting and the row limit | RESTORED | Same name. |
| a typed host is normalised, and URLs, spaces and paths are handled or rejected | RESTORED | Same name. |
| DNS answers that mean the host cannot be reached stop the ping, with a reason | RESTORED | Same name. |
| ping results read in plain words, and the report carries jitter and DNS records | RESTORED | Same name. |
| This Mac shows the active connection first and folds the rest | RESTORED | Same name. |

## developer-slice-ui (37)

Moved to `tests/developer-slice-ui.test.mjs`. The request builders, response checks and the POST helper are called by `ui/wire/developer.js`, `ui/wire/editors.js` and `ui/wire/images.js`; one test was added that says so ("the new wiring sends through these builders and this POST helper"). The file's page half (the old developer workbench: `syncOperation`, `run`, `clear` and its nodes) is never called by the new window. At 1.0.190 it could not be reached either for text counts, change case and timestamps: the workbench's operation list offered only JSON, YAML, Base64, JWT and hashes (`legacy/index.html:2768-2773`), and the live views had replaced them.

| Test | Outcome | Where |
| --- | --- | --- |
| every new catalogue ID routes to a registered developer destination with the catalogue tab | NOT APPLICABLE | Old slice registration and routing. |
| developer select operations are routed to the slice only for its three operations | NOT APPLICABLE | Old workbench. |
| JSON and text diff requests send only the documented fields and reject bad options | RESTORED | Same name. |
| text case and text analysis requests validate style, locale and empty input | RESTORED | Same name. |
| timestamp requests dedupe zones, require a source zone for local times and cap zones at eight | RESTORED | Same name. |
| UUID requests bound the batch, pin v5 to one name and forbid names outside v5 | RESTORED | Same name. |
| QR requests enforce payload, ECC capacity by UTF-8 bytes and size bounds | RESTORED | Same name. |
| responses are validated before they reach the DOM | RESTORED | Same name. |
| UUID export produces plain text and CSV with one identifier per line | RESTORED | Same name. |
| text metrics runs through the analysis route and renders the stat lines | RESTORED | Now "text counts ask the analysis route, and the copied counts are the stat lines": the same request and lines through `textAnalysisRequest`, `postJson` and `analysisLines`, which the Text view calls. |
| server 422 and 413 responses map to the fixed client messages without echoing the body | RESTORED | Same name, through `postJson`. |
| a failed network call reports the local-service message | RESTORED | Same name, through `postJson`. |
| empty metrics input is rejected before any request is sent | COVERED | `tests/developer-slice-ui.test.mjs` "text case and text analysis requests validate style, locale and empty input" |
| timestamp conversion sends the chosen input form and formats the zone lines | NOT APPLICABLE | Old workbench flow. The request is in "timestamp requests dedupe zones…". |
| text metrics shows the approved stat grid with a How these are counted Details, and hides the text result | NOT APPLICABLE | Old workbench nodes. |
| Convert timestamp hides the shared Input, uses a single-line Value and chips for zones, and draws a table | NOT APPLICABLE | Old workbench nodes. |
| a seconds value that looks like milliseconds offers Read as milliseconds and converts that way | NOT APPLICABLE | Old workbench flow, already replaced at 1.0.190 by the live Timestamp view, which reads the unit from the number itself (`detectTimestamp`, restored in `tests/developer-data-ui.test.mjs`). |
| the DST fold is a segmented Earlier and Later choice with an inline warning when a time is ambiguous | NOT APPLICABLE | Old workbench flow. The live Timestamp view always asked for the earlier time (`assets/officekit-dev-views.js:310`), as the new one does (`ui/wire/developer.js:119`). |
| a local time in a DST gap keeps the value editable with field guidance and nothing is shifted | NOT APPLICABLE | Old workbench flow. |
| Clear on Text metrics empties the stat grid and hides the result (UX-18) | NOT APPLICABLE | Old workbench flow. |
| Clear on Convert timestamp resets the value, the fold and the zones, and makes no request (UX-18) | NOT APPLICABLE | Old workbench flow. |
| a failed run after a successful one leaves no stale result, and Run and Clear reset it in the page (UX-18) | NOT APPLICABLE | Old workbench flow. |
| after a Convert timestamp result the dock shows exactly Run locally and Copy result, with Download hidden (UX-20) | NOT APPLICABLE | Old dock. |
| change case shows the length hint and keeps the text result | NOT APPLICABLE | Old workbench nodes. |
| the client text limit counts UTF-8 bytes, so a paste the server would refuse is refused before any request (PM-6) | RESTORED | Same name, on the request builders. |
| case conversion sends the selected style and locale | RESTORED | Same name, through `textCaseRequest` and `postJson`. |
| hostile markup in diff rows, highlights and JSON paths is rendered as text only | PORTED | dev-parity "Compare never lets compared text or a JSON path become markup" |
| span highlights split on code points and never create markup from the text | GAP | Gap 3: Compare no longer marks the changed characters inside a changed line. |
| the slice module never builds markup from strings | RESTORED | Same name. |
| developer utilities dock stays within three buttons in every operation and result state | NOT APPLICABLE | Old dock. |
| timestamp DST fold states (ambiguous warning and gap error) stay within three buttons | NOT APPLICABLE | Old dock. |
| developer panels use the --ok-* tokens and no raw Tailwind palette classes | NOT APPLICABLE | Old CSS (`assets/officekit-slice-developer.css`). |
| stat values and badges use the type scale tokens, not a pixel size outside it (UX-17) | NOT APPLICABLE | Old CSS. |
| panel titles sit on the 28px --ok-title token | NOT APPLICABLE | Old CSS. |
| compact width (600px and below) shows unified results only, and the layout toggle is not offered | NOT APPLICABLE | Old CSS and layout helper. |
| buttons, toggles and in-text links reach 44px at 900px and below | NOT APPLICABLE | Old CSS. |
| disabled shared-dock actions have a visible disabled treatment | NOT APPLICABLE | Old CSS. |

## url-codec-ui (6)

Moved to `tests/url-codec-ui.test.mjs`.

| Test | Outcome | Where |
| --- | --- | --- |
| URL codec mock documents the local, direct encode/decode flow | NOT APPLICABLE | Design mock. |
| URL codec is searchable and opens two linked fields with Copy as the only button | RESTORED | Now "URL codec is searchable, and the URL view encodes, decodes and lists parts with these helpers": the registry terms, and the calls in `ui/wire/developer.js`. The old panel's markup is gone. |
| component encoding matches the API: every reserved character, including !'()*, is escaped | RESTORED | Same name. |
| whole-URL mode keeps the structure and escapes the rest | RESTORED | Same name. |
| malformed escapes, invalid UTF-8, invalid Unicode and oversized text are explained, not thrown raw | RESTORED | Same name. The size message says 1 MB since commit 52ddae2. |
| the Parts table lists URL pieces and each query parameter, and stays hidden for plain text | RESTORED | Same name. |

## password-generator-ui (7)

Moved to `tests/password-generator-ui.test.mjs` (the client, read from `legacy/index.html` as the build cuts it).

| Test | Outcome | Where |
| --- | --- | --- |
| password screen is searchable and has a stable screen destination | RESTORED | Now "the generator is searchable, and the new page generates through this client": the registry terms, the build's cut and the calls in `ui/wire/privacy.js`. |
| password generator calls the bounded local API without retaining the result | RESTORED | Same name. |
| passphrase generation sends only validated options and accepts configured separator | RESTORED | Same name. |
| invalid bounds and malformed API success payloads fail closed | RESTORED | Same name. |
| screen exposes explicit copy and clear actions, and never invokes persistence or telemetry | PORTED | password-parity "opening the generator makes a password with the default settings and offers Copy and New, nothing else", "Copy copies only when pressed, and a refused clipboard is explained without showing the secret anywhere else" and "leaving the generator, for another tool or another page, forgets the secret". There is no Clear button now: leaving the page clears. |
| changing password settings clears a stale or in-flight secret and its copy action | PORTED | password-parity "a changed setting dims the old password and switches Copy off until the new one is there", "an answer for settings that have since changed is dropped, never shown" and "switching to Passphrase forgets the password first…". A changed setting now makes a new password by itself. |
| clipboard denial is presented without logging the generated secret | PORTED | password-parity "Copy copies only when pressed, and a refused clipboard is explained without showing the secret anywhere else" |

## global-launcher-password-options (1)

Moved to `tests/global-launcher-password-options.test.mjs`.

| Test | Outcome | Where |
| --- | --- | --- |
| Global Launcher exposes and saves password length and symbol options | RESTORED | Now "Global Launcher keeps the password length and symbols and hands them to the generator": the Rust and Swift half, which ships unchanged. The two fields are Settings rows now; what they accept and save is in password-parity "the launcher's password length is saved only from 8 to 128, and its symbols only as unique ASCII punctuation". |

## Gaps

### Gap 1: a calculator's error is not tied to the field that caused it, and is not announced

15 parked cases touch this (calculator-api-tools-ui 1, calculators-round1-ui 1, calculators-round2-ui 1, calculators-slice-ui 5, financial-utility-calculators-ui 5, plus the CSS rule and VAT rows noted above).

What the old tests asserted. When an input could not be used, the 1.0.190 page:
- set `aria-invalid="true"` on the input at fault and `aria-describedby` to the message beside it (VAT amount and rate, freelance hours, break-even fixed costs, price and cost, simple-interest principal, depreciation salvage, percentage original value, average weights, ROI investment, CAGR years, business-day holidays, work-hours rows, the time-zone time, the scientific expression, the unit query);
- moved focus to that input for the newer calculators (average weights, holidays, the time-zone time), opening the Weekend and holidays section when the holiday list was at fault;
- drew a red border on it (`[data-calc-form] :is(input, select, textarea)[aria-invalid="true"]:not(:focus)`);
- gave the message `role="alert"` (the result container, and `calc-time-zones-time-error`), or `role="status"` for a correctable scientific expression, so a screen reader spoke it;
- cleared all of that when the field was corrected.

Where the new window falls short. The messages themselves are all there and tested. But every calculator error is one line written into the answer area: `ui/proto/parity-fix-pdfcalc.js:195` (`<div class="errline pcx-err">`) and `ui/proto/render.js:127` (`<div class="errline">`), with no `role` and no `aria-live`; the answer area is a plain `<div class="nl-sum" id="tresult">` (`ui/proto/render.js:52`). `ui/wire/calculators.js:14` and `:23` only store the message. No calculator code sets `aria-invalid`, `aria-describedby` or focus on a field (`aria-invalid` appears in `ui/wire` only for PDF unlock, rename, licence email and the image data URI).

Why it matters. Results are live, so the error appears while the person is typing in a field somewhere else on the page. A sighted person has to read the sentence to learn which of several fields is wrong (the prompt names it for some, `ui/proto/parity-fix-pdfcalc.js:176`). A screen-reader user hears nothing at all: the answer silently becomes an error. This is an accessibility regression against behaviour 1.0.190 tested field by field.

Closed 2026-12-25 by "fix(calculators): tie a calculator's message to the field it is about and speak it": tests/app-gaps-calculators.test.mjs › "a calculator message names the field it is about, as 1.0.190 marked it", "the caret went to the weights, the holidays and the time, and to no other field", "a shift message names its row, and a refused expression is said politely", "a message about no one field marks none"; ui-tests/gaps-calculators.spec.mjs › "ROI: a zero investment marks that field, ties it to the message, speaks the message, and clears when corrected", "ROI: a request that fails is spoken too, marks no field, and can be reported as a bug", "Average: weights that do not match the values are marked and get the caret once; correcting them clears it", "Average: the caret is not taken from the finder when the weights go wrong behind it", "Business days: a holiday outside the calendar marks the date box and puts the caret in it", "Work hours: the shift a message names is the one marked", "Time zones: a time the clocks skip is marked at the time field, which gets the caret, and never shows the engine code", "Scientific: an expression that cannot be read is marked and said politely, not as an alert", "VAT: the amount and the rate are each marked for their own message". How it is done now: the message line is `#calc-err` with `role="alert"` (`role="status"` for a correctable expression); `OfficeKitCalculators.fault` (`ui/data/calculators.js`) names the field, and `calcMark` (`ui/wire/calculators.js`) sets `aria-invalid` and `aria-describedby="calc-err"` on it (for a list field, on its visible controls; for a shift message, on that shift's row), draws the red edge until the field has the caret, and clears all of it when the field is corrected. The caret moves only for the three fields the old page moved it to, once per message, and never from under a sheet, the ⌘K finder, setup or the tour. There is no Weekend and holidays section to open in the new window (the fields are always shown). An input to correct carries no "Report bug"; a failed request does. The unit field is Gap 2 below and browser Gap 6.

### Gap 2: the unit converter drops its list while the typed amount cannot be read

What the old test asserted ("unit converter lists every related unit with a Copy row action and keeps the last list on bad input"): on a query the API refused, `runUnitCalculator` kept the last good list on screen, dimmed (`list.dataset.stale = 'true'`, `legacy/index.html:13597`), marked the field invalid and put the reason in the hint under it.

Where the new window falls short. `ui/wire/calculators.js:14` and `:23` set `ts.result = null` on any error, and `ui/proto/parity-fix-pdfcalc.js:193` replaces the list with the error line, or with "Type an amount to convert it." The list comes back when the input is usable again.

Why it matters. Small. While someone is half-way through typing an amount or a unit the list vanishes and returns, where the old page held it steady. The converter is now an amount field and a unit picker (`ui/look/choose.js`), so a refused query is rarer than with the old single text field. Listed because the old behaviour was deliberate and tested.

Closed 2026-12-25 by "fix(units): keep the last unit list, dimmed, while the amount cannot be read": ui-tests/gaps-calculators.spec.mjs › "Units: an amount that cannot be converted keeps the last list on screen, dimmed, with the reason; a good amount replaces it", "Units: an emptied amount keeps the last list too, and a page opened on a refused amount shows no old list"; ui-tests/calculators-real.spec.mjs › "units: every row copies, and an unknown unit is said while the last list stays, dimmed" (it used to assert the list was gone). How it is done now: `unLast` (`ui/proto/parity-fix-pdfcalc.js`) takes the list off the page before the result is redrawn, and `calcPaint` puts it back under the reason with `data-stale="true"` on `#tresult`; the style dims it to 55% as 1.0.190 did. The field is marked by the fix for browser ledger Gap 6. No Node test: the behaviour is the page's redraw order, which only a browser shows.

### Gap 3: Compare › Text no longer marks the changed characters inside a changed line

What the old tests asserted ("span highlights split on code points and never create markup from the text", and the row rendering in "hostile markup in diff rows, highlights and JSON paths is rendered as text only"): for a changed line, the 1.0.190 Compare page wrapped the changed characters in `<mark>` using the `left_spans` and `right_spans` the API returns for each row (`assets/officekit-slice-developer.js:396` `spanNodes`, used by `textRowNodes` at `:440` and `:443`, called from `assets/officekit-compare-text.js:173`), splitting on code points so an emoji was never cut in half.

Where the new window falls short. `ui/wire/developer.js:330-334` (`ctRender`) draws each row's `left` and `right` text whole, in Changes and in Side by side, and never reads `left_spans` or `right_spans`. The API still sends them (`officekit/engines/engine_developer.py:326-342`).

Why it matters. On a long line with one changed word, the old page showed the word; the new one shows two near-identical lines and leaves the person to find the difference. That is the main job of a text compare. The escaping the same old tests asserted is kept and tested (dev-parity "Compare never lets compared text or a JSON path become markup").

Closed 2026-12-25 by "fix(compare): mark the changed characters of a changed line in Side by side": tests/app-gaps-calculators.test.mjs › "a changed line is cut into its unchanged and changed pieces on code points", "spans that overlap, run backwards, pass the end or are not whole numbers never lose or repeat a character", "Compare › Side by side marks the changed characters on each side, and Changes stays whole lines as in 1.0.190", "a mark never lets compared text become markup, whichever piece it falls in"; ui-tests/gaps-calculators.spec.mjs › "Compare › Side by side: the changed words of a changed line are marked on each side, an emoji stays whole, and nothing becomes markup". How it is done now: `OfficeKitDeveloper.diffPieces` (`ui/data/developer.js`, 1.0.190's `spanNodes` as text pieces) cuts the line on code points, and `ctRender` (`ui/wire/developer.js`) wraps the changed pieces in `<mark class="ct-md">` / `<mark class="ct-mi">`, each piece escaped. As in 1.0.190 the marks are in Side by side only: its unified list (now Changes) showed whole lines, and still does.
