# Parked test migration: shell, settings, licence, updates, support, system and security

Every test of the 41 parked files in this batch (`legacy/tests/`, 468 tests) has one outcome below; the parked files are deleted or moved. A row that says "one GAP" or "in part" is counted by its first word, and its gap is in the list at the end.

Totals: RESTORED 113 · COVERED 43 · PORTED 177 · NOT APPLICABLE 133 · GAP 2.

Short names for the new test files: **H** tests/app-hostile-input-parity.test.mjs · **C** tests/app-csp-parity.test.mjs · **L** tests/app-licence-parity.test.mjs · **U** tests/app-updates-parity.test.mjs · **S** tests/app-support-parity.test.mjs · **SYS** tests/app-system-parity.test.mjs · **SET** tests/app-settings-parity.test.mjs · **Q** tests/app-search-parity.test.mjs · **SH** tests/app-shell-parity.test.mjs.

Outcomes: RESTORED (the code still ships; the test moved to `tests/`), COVERED (a live test already holds it), PORTED (a new test runs the new window's own code), NOT APPLICABLE (what replaced it is named), GAP (the new window does not do it; nothing was changed).

## Python tests that read the old page

| test | outcome | where |
|---|---|---|
| tests/test_tool_search_unittest.py, 14 tests that looked up a tool in `OFFICEKIT_TOOL_DESTINATIONS` in legacy/index.html | PORTED | each now asks `assertOpens`, which reads ui/look/catalog.mjs (LIST: a page of its own; FOLD: the page it opens). `id="tab-password"`, `id="tab-color"`, `id="tab-network"` were the old page's sections: NOT APPLICABLE. `/similar-image-reports`: NOT APPLICABLE, see the notes under Gaps |
| test_registry_records_and_available_frontend_destinations_stay_in_sync | PORTED | pages and folds together are exactly the registry's ids (plus the two design-only pages), no id twice, every fold opens a real page. The old checks of tab sections, `WORKSPACE_TOOL_COPY`, calculator form ids and focus ids were the old page's markup: NOT APPLICABLE |
| tests/test_screenshot_frames_stamps_unittest.py, the client frame validator | RESTORED | now read from dist-ui/assets/officekit-app.js, where the editor's validator ships |

## Parked files

### ui-xss.mjs

| test | outcome | where |
|---|---|---|
| statement renderer displays hostile imported values as text | PORTED | H "the statement page draws a hostile file name, hostile rows and a refused upload as text" |
| statement renderer explains all four reconciliation states and row statuses | PORTED | same H test (four reconciliation states, four row labels); also tests/app-statement.test.mjs "the reconciliation banner and done headline follow renderStatementResults" and "row states, amounts and excluded rows" |
| statement renderer bounds long date and narration previews without losing raw text | PORTED | same H test ("Show full description", "Show full date", the full text kept). The old Tailwind classes `max-h-[500px]` and `overflow-x-auto` are the old stylesheet |
| statement amounts do not imply a currency the parser never identified | PORTED | same H test (amounts `250.50` and `12500.00`, no currency sign or code) |
| tool search treats API catalogue values as text and avoids inline handlers | PORTED | H "⌘K draws the API’s answer as text, and a search nothing matches carries the typed words as a value", H "a tool whose id is not a plain id never reaches the page", H "tool names, descriptions and groups from the catalogue are drawn as text on cards, rows and the group list". No inline handlers: C "no shipped page has an inline script, an inline handler or a javascript: address, so script-src self is enough" |
| calculator result renderers escape or reject untrusted API values | PORTED | H "a calculator answer that is not what the calculator returns is refused, and an API error is drawn as text" (all 24 calculators) |
| shared HTML escaping covers markup delimiters and preserves Unicode text | PORTED, one GAP | H "the shared escaper turns & < > \" into entities and leaves other text, accents included, alone" and H "the escaper leaves ' alone, so no page code puts a value in a single-quoted or unquoted attribute". The new escaper does not escape `'`: Gap 1 |
| tested UI source and packaged UI stay byte-identical | PORTED | C "the pages under test are the pages that ship" |

### ui-csp.mjs

| test | outcome | where |
|---|---|---|
| desktop CSP keeps remote content blocked and whitelists only the exact bundled inline scripts | PORTED | C "the desktop CSP takes scripts from the app alone, connects to this Mac alone and embeds nothing". The hashes of inline scripts and `officekitDispatchDelegatedEvent` went with the inline scripts |
| desktop HTML loads its fonts, styles and scripts from bundled assets only | PORTED | C "every script, stylesheet and image a shipped page names is a packaged local file, and every script parses" and C "no packaged stylesheet or script reaches for a remote font, style or script". Font Awesome and officekit.css left the build: tests/app-shell.test.mjs "Font Awesome has left the build: no shipped page links it (Phase H moved Quick controls to stroke icons)" |
| desktop HTML contains only local inline scripts with exact hashes in the production CSP | PORTED | C "no shipped page has an inline script, an inline handler or a javascript: address, so script-src self is enough"; also tests/app-shell.test.mjs "a page with no inline scripts gets a CSP of script-src self alone" |
| UI asset build bundles icon/font files and their licenses beside generated CSS | PORTED | C "each font file in the package has its licence beside it" (read-only: the test does not run the asset build, which rewrites dist-ui). The Font Awesome part left the build |

### index-inline-scripts.mjs

| test | outcome | where |
|---|---|---|
| every inline script in index.html parses, so one bad edit cannot disable every button | PORTED | no page has an inline script now; every script a page loads must parse: C "every script, stylesheet and image a shipped page names is a packaged local file, and every script parses". That it also starts: tests/app-wiring.test.mjs "the shipped bundle starts with every step done and the window open" |
| every local script and stylesheet index.html loads is published to dist-ui | PORTED | same C test |

### ui-test-static-server.mjs

| test | outcome | where |
|---|---|---|
| the root and a folder serve index.html; a missing file, a traversal and a bad escape are 404 | RESTORED | tests/ui-test-static-server.test.mjs (same name); `scripts/ui-test-static-server.mjs` is what `npm run test:ui` serves from |
| types, HEAD and methods: scripts are JavaScript, HEAD has no body, POST is refused | RESTORED | tests/ui-test-static-server.test.mjs |
| 120 files requested at once all load: no connection is reset | RESTORED | tests/ui-test-static-server.test.mjs |

### release-feed-app.mjs

| test | outcome | where |
|---|---|---|
| a feed built by the publisher passes the app check, and a malformed one does not | RESTORED | tests/release-feed-app.test.mjs; `assets/officekit-release-feed.js` is in the bundle (build-app-ui.mjs:783) and loaded by quick-controls.html:190 |
| versions compare by number, so 1.0.10 is newer than 1.0.9 | RESTORED | tests/release-feed-app.test.mjs |
| only the versions newer than the installed one are shown, newest first | RESTORED | tests/release-feed-app.test.mjs |
| feed text is written with text nodes only, so nothing from a release can become markup | RESTORED | tests/release-feed-app.test.mjs (the module's own renderer). The main window writes the feed with its own code: PORTED as U "release notes, versions and feed lines are drawn as text, never as markup" |
| What's new reads as a list: a readable date, a labelled group per kind, lines that start with a capital | RESTORED | tests/release-feed-app.test.mjs |
| the What's new list is styled: date at the right, coloured group labels in both themes, bullets | NOT APPLICABLE | asserted `assets/officekit.input.css` (`.ok-whatsnew`), the old page's stylesheet; the redesign draws the list in a sheet with `.ok-relbox` (ui/proto/parity-fix-app.css:68) |
| the main window has a What's new list that loads the feed through Rust and checks it first | PORTED | U "What’s new loads the feed through the shell, checks it, and shows only the versions newer than this one" and U "after an update What’s new leads with the version just installed, and says when its notes are missing" |
| the Quick controls update row shows only when a newer release exists, and opens the main window's list | RESTORED | tests/release-feed-app.test.mjs (quick-controls.html and assets/quick-controls.js still ship) |
| the native commands are registered and gated, and the feed host is the approved one | RESTORED | tests/release-feed-app.test.mjs |
| the update dialog lists every version since the installed one, up to the one on offer | RESTORED | tests/release-feed-app.test.mjs |
| the manifest notes are read into New, Improved and Fixed, never shown as Markdown | RESTORED | tests/release-feed-app.test.mjs |
| an entry with no date shows the version alone | RESTORED | tests/release-feed-app.test.mjs |
| the update dialog notes box is styled and scrolls | NOT APPLICABLE | old stylesheet and old dialog markup; the new notes box is `.ok-relbox` (max-height 220px, overflow auto) |

### update-install-app.mjs

| test | outcome | where |
|---|---|---|
| the ready dialog says what will happen and offers Install and restart, with Later | PORTED | U "a downloaded update says what installing does and offers Install and restart, with Later" |
| installing waits while dictation is recording, and never starts the swap in that case | PORTED | U "installing waits while dictation is recording and never starts the swap" |
| when this folder cannot be replaced, the dialog offers Open installer and quit instead | PORTED + RESTORED | window half: U "when OfficeKit cannot replace itself, the dialog offers Open installer and quit, which installs nothing in place"; native half kept as tests/update-install-app.test.mjs "the fallback install opens the installer and quits without swapping the app" |
| failures show a sentence and nothing is changed | PORTED | U "an install that fails shows the shell’s sentence, or says nothing was changed" |
| the install action is delegated, and the command is registered, gated, and not reachable from the page without the verified image | RESTORED | tests/update-install-app.test.mjs "the install command is registered, gated, and not reachable from the page without the verified image" (the old delegated-action allowlist line is gone with the old page) |
| the native module never runs a path through a shell and refuses unsafe names | RESTORED | tests/update-install-app.test.mjs |

### locked-app-ui.mjs

| test | outcome | where |
|---|---|---|
| Buy entries show only while the app knows it is unlicensed (AC9) | PORTED, one GAP | L "Buy is offered only to a Mac the app knows has no licence" (locked, expired, revoked, removed: yes; active, no shell: no). Gap 3: while `checking` the licence sheet still offers Buy now |
| a release profile that hid the Buy entries keeps them hidden across license state changes | PORTED | L "a private beta has no licence gate and sells nothing; it lists only the tools the API lists" |
| a release profile that hides purchases drops the Buy now link from the locked notice | PORTED | same test (the Activate page, the License page); a never-activated Mac has no notice in the redesign |
| Buy now opens the fixed checkout page natively, never navigates, and toasts if the browser cannot open | PORTED | L "the removed notice opens the reset page through the shell, and Buy opens the checkout page; neither navigates the window" |
| every lock state maps to its approved banner copy, tone and header badge word | PORTED | L "each licence state says its approved words, in its tone, with no button in the notice; the bar offers the one way forward". Changed on purpose: `locked` has no notice (the bar's Get a key link and Home's panel replace it), and the free-tools sentence is the redesign's |
| active hides the notice slot again and restores the update button and the Paid badge | PORTED | L "an activated Mac shows no notice, no pill and no Get a key link; the ? menu says Activated and offers the update check" |
| the activated chip never shows device counts; the details dialog does, read fresh on open | PORTED | L "the details read the licence record afresh each time they open, and show the counts, the check time and a short id" |
| the header chip opens the activation form in every state except active | PORTED | L "each licence state says its approved words…" (pill action per state) and L "without a licence a paid action asks to activate…" |
| an earlier verification shows its date, and a stale or missing value never throws | COVERED | tests/app-help.test.mjs "license details: counts, short id, overdue row only when overdue, full id in the copy text" (`Not yet` for a zero time); the date form is checked in L "the details read the licence record afresh…" |
| details that cannot be read say so, show dashes and copy nothing | PORTED | L "details that cannot be read say so, show dashes and offer nothing to copy" |
| Copy details copies every row with the full activation id, never an email or key; a blocked clipboard is reported | PORTED | L "Copy details copies every row with the full activation id and never an email or key; a clipboard that refuses is reported" |
| closing the details hides them, clears the message and returns focus to the chip | GAP | Gap 5 (focus is not returned to the opener when a sheet closes) |
| the details dialog stays within the three-button limit and the chip is wired to the state-aware opener | PORTED | L "the details read the licence record afresh…" (2 buttons, Deactivate is a link) and L "removing this Mac asks for the email and key again, tells the shell first, and a failure changes nothing" (2 buttons, `license_deactivate` with `{email, licenseKey}`) |
| free versus locked follows the catalog category names, for every tool id in the catalog | PORTED | L "free and paid follow the catalogue category for every tool in the registry, with the tools that are paid or free by id" |
| no free tool lives on a tab the guard treats as paid, except the mixed converter tab | NOT APPLICABLE | the old guard locked whole tabs; the redesign has no paid tabs. Every tool opens, and each action is held by tool (`canRun`, `gate`) |
| the guard allows when unlocked, opens the modal with the exact status line when locked, and names tabs and tools | PORTED | L "without a licence a paid action asks to activate and names what it was for; a free tool runs; an activated Mac is never asked" |
| opening the modal with a message fills the existing status line and closing returns focus once | NOT APPLICABLE / GAP | the modal is now the Activate page ("… opens as soon as you're done", ported above); focus return is Gap 5 |
| a tap while checking waits for the native result, then proceeds when active | PORTED | L "a press while the licence is still being checked waits: it goes on when the answer is active, and asks to activate when it is not" |
| a tap while checking opens the modal when the result is locked, and when the check never finishes | PORTED, one GAP | same test for the locked answer. Gap 4: a check that never answers leaves the press waiting for good |
| while checking, free tools and shell tabs open at once and only locked tools wait | PORTED | same test (`canRun` of a calculator while checking) |
| a locked tool whose catalog is not loaded yet loads the catalog, then decides | PORTED | L "before the catalogue answers the window lists no tool at all, so none can be opened that the build does not have" (the window now has no tool to press before the list arrives) |
| an unreadable or unrecognised native answer never locks the interface and keeps a known state | COVERED | tests/app-licence.test.mjs "an unreadable first read means no gate; an unreadable later read keeps what was known" and "without a native shell there is no gate: the state is none and nothing is read" |
| chips and labels: sidebar studios, Settings and Home buttons lock and unlock, and the free ones never lock | PORTED | L "a tool row and a search row say Needs a key only for a tool this Mac cannot run" and L "inside a paid surface a control asks to activate, while closing and moving around stay free". The sidebar no longer locks: paid Settings pages open read-only |
| updates: the silent launch check is skipped while locked and runs once on activation | PORTED | L "no update is looked for while the Mac has no licence; the check runs once when it becomes active" |
| updates: an active launch checks straight away, and a web build with no bridge still checks | PORTED | L "an activated launch checks for an update straight away, and so does a page with no native shell" |
| checkAppUpdates does nothing while the app is not active and fetches once it is | PORTED | L "no update is looked for while the Mac has no licence…" (asked by hand in locked, expired, revoked, checking) |
| the lock state is re-read on a named timer constant under the native tick, on focus and after activation | COVERED + PORTED | tests/app-licence.test.mjs "the poll re-reads every 60 s only while the window is visible, and a focus re-reads"; after activation: L "activation sends the trimmed email and key to the shell, says what it is doing, then clears both and reads the state again" |
| license_required rejections and 403 responses are recognised and re-read the state quietly | PORTED in part, GAP | L "a licence refusal is never shown as an error with Report bug". Gap 2: nothing re-reads the licence state when the API or a command answers `license_required` |
| real entry points call the guard: switchTab, selectSearchTool and openPdfTool hold locked destinations | NOT APPLICABLE | the redesign opens every tool to look at and holds the action instead (owner-approved prototype: "Look around freely; running it asks you to activate", ui/proto/render.js:46). The hold is L "without a licence a paid action asks to activate…" |
| cards and search results show the chip and the locked label only for locked tools, and a busy flag while checking | PORTED | L "a tool row and a search row say Needs a key only for a tool this Mac cannot run" (no busy flag while checking in the redesign) |
| Open Media Toolkit and the other paid converter modes are guarded; the free modes are not | NOT APPLICABLE | the converter tab and its modes are gone; each is its own tool, held by `canRun`/`gate` like any other |
| window snap, screenshot shortcut and media drop are re-applied once on the move to active | PORTED | L "the paid start-up settings are sent to the shell only once the Mac is activated, and again after a later activation" |
| license-state-changed moves the state; a shell without the event is tolerated | COVERED | tests/app-licence.test.mjs "license-state-changed applies a known state directly and re-reads on anything else" and "a shell without the event still polls" |
| the amber strip shows only for an active licence in its last week, with no button | PORTED | L "the amber strip shows for an activated licence in its last week only, with both dates and no button" and L "the details read the licence record afresh…" (Works offline row) |
| the overdue strip puts the last check date and the pause date in their own sentences (QA-1) | PORTED | same strip test (exact sentence with both dates) |
| a current status with an offline window end but check_overdue false shows no strip (QA-1) | PORTED | same strip test |
| an active app that stays open into its last week shows the strip on the next read, with no state change (QA-2) | PORTED | L "an activated app left open into its last week shows the strip on the next read, with no change of state" |
| a strip with no recorded check time drops the "since" sentence and never prints 1970 (UX-7) | COVERED | tests/app-help.test.mjs "the overdue strip shows only in the last week, and drops \"since\" when no check is recorded" |
| a poll that finds the same overdue strip does not rewrite the live region (UX-1) | GAP | Gap 6 (the notice slot is not a live region at all, and is rewritten on every read) |
| Check now runs one licence check at once and shows the resulting state; a failed check says so | PORTED | L "Check now runs one check at a time…" and L "a Check now that fails says why, changes nothing and frees the pill; a removed answer shows the removed notice" |
| Check now holds the badge disabled and busy while the native check runs, then clears both (QA-9, UX-2) | PORTED | L "Check now runs one check at a time, holds the pill busy meanwhile, and shows the state the shell then reports" |
| Check now that fails clears the busy state too, and a removed answer moves the state to removed (QA-9, UX-3) | PORTED | L "a Check now that fails says why, changes nothing and frees the pill; a removed answer shows the removed notice" |
| the removed notice links to the reset page natively and its badge opens the activation form | PORTED | L "the removed notice opens the reset page through the shell, and Buy opens the checkout page…" |
| button count: the activated details dialog has the header close, Close and Copy details, within the three-button limit | PORTED | L "the details read the licence record afresh…" (2 buttons) |
| a licence rejection never reaches the window-snap or screenshot status text | NOT APPLICABLE | asserted two old-page functions; in the redesign a locked Mac never sends those commands (L "the paid start-up settings are sent to the shell only once the Mac is activated…") and the paid Settings pages are read-only |
| App Tour while locked keeps all seven steps and never switches to a paid tab (no modal over the tour) | PORTED | S "the tour on a Mac without a licence shows every step and never opens the Activate page" |
| the markup carries the live region, the update button id and no new controls in the banner slot | NOT APPLICABLE / GAP | old markup ids and stylesheet. Still true and live: no update button in the bar (the ? menu has the entry), no launch check before the licence is known (L). Lost: the live region, Gap 6 |

### license-activation-ui.mjs

| test | outcome | where |
|---|---|---|
| desktop activation sends the trimmed email and key through the native command and clears both on success | PORTED | L "activation sends the trimmed email and key to the shell, says what it is doing, then clears both and reads the state again" |
| activation errors remain visible and neither the email nor the key is cleared | PORTED | L "an activation the shell refuses keeps its words on screen and keeps what was typed" |
| an Error object from the native command is shown and other failures use the fallback text | PORTED | same test |
| an empty or malformed email blocks submit, focuses the email field and never calls the native command | PORTED | L "an empty or malformed email stops the submit at the email field and never reaches the shell" |
| an empty key blocks submit and focuses the key field once the email is valid | PORTED | L "an empty key stops the submit at the key field once the email is valid" |
| outside the desktop app activation explains that it needs the OfficeKit app | NOT APPLICABLE | with no native shell the redesigned window has no gate (`none`), so the Activate page is never asked for; the sentence is still in ui/wire/licence.js:65 but cannot be reached in a build that ships |
| activation form asks for the purchase email above the key and does not claim a local HTTP activation endpoint | PORTED | L "the Activate page asks for the purchase email above the key, offers Buy in its text, and shows one button" and the no-HTTP check in L "activation sends the trimmed email and key to the shell…" |
| the email length limit is exactly 254: 254 is sent, 255 is blocked | PORTED | L "an email of 254 characters is sent and one of 255 is not; the next good submit clears the invalid mark" |
| an invalid email sets aria-invalid, and typing or the next submit clears it | PORTED in part, GAP | set, and cleared by the next submit: same test. Gap 7: typing does not clear it |
| the email field is wired to the status line and clears its invalid flag on input | PORTED in part, GAP | `aria-describedby="amsg"`: L "the Activate page asks for the purchase email above the key…". Gap 7 for the input handler |
| closing the modal resets both fields, the status line and the invalid flag | PORTED | L "leaving the Activate page drops the email and key that were typed there" (the page is redrawn empty when next opened) |
| progress copy names both the email and the key | PORTED | L "activation sends the trimmed email and key to the shell, says what it is doing…" |

### licensing-screen-claims.mjs

| test | outcome | where |
|---|---|---|
| licensing screen offers checkout and activation without inventing product claims | PORTED | L "the License page offers checkout and activation, within three buttons, and invents no price or plan" ("Early adopter pricing, limited slots." is gone from the page, and the test now refuses it) |
| the locked notice links to checkout through the delegated click handler | NOT APPLICABLE | a never-activated Mac has no notice in the redesign; Buy is on Home, the License page, the Activate page and the licence sheet, and opens the shell's fixed page (L "the removed notice opens the reset page through the shell, and Buy opens the checkout page; neither navigates the window") |
| the Activate dialog offers an in-text Buy now link under its actions, keeping three buttons (owner-approved) | PORTED | L "the Activate page asks for the purchase email above the key, offers Buy in its text, and shows one button" |
| the native shell exposes the checkout page command and the lib.rs URL is the approved one | RESTORED | L "the removed notice opens the reset page through the shell, and Buy opens the checkout page…" (the lib.rs assertions, unchanged) |

### private-beta-ui.mjs

| test | outcome | where |
|---|---|---|
| release UI fails closed until startup profile is loaded and rejects malformed profiles | PORTED | L "until the build says which release it is, the licence reads as checking and nothing paid starts", L "a release answer that is not a known profile is not trusted: the Mac still follows its licence", L "before the catalogue answers the window lists no tool at all…" |
| updates are offered only once the profile is known, and never in private beta | PORTED | L "until the build says which release it is…" (no update check), L "a private beta has no licence gate and sells nothing…" (no update entry), U "a private beta is never told about an update" |
| licence chrome may read the update gate before the profile client runs, without an error | NOT APPLICABLE | script-order check of the old inline page; the bundle is one script and its profile starts as `loading` (ui/wire/help.js:15) |
| setting the profile re-renders the update controls exactly once | NOT APPLICABLE | the old page had a standing update control to redraw; the ? menu is drawn when opened |
| beta allows exactly its returned IDs and safe shared screens; development remains full | PORTED in part | L "a private beta has no licence gate and sells nothing; it lists only the tools the API lists" (the window knows only what `/api/tools/search` sent, which applies the profile: tests/test_release_profile_unittest.py). The per-tab allow-list has no counterpart: there are no beta-hidden tabs, and Buy is hidden by `noBuy` |
| allowed statement tool navigation records history and opens its screen | PORTED | L "opening a listed tool records it as recent" |
| beta packaging contains scope manifest and native profile is not webview-controlled | RESTORED | L "a private beta build carries its scope manifest, and the release profile is compiled in, not chosen by the window" |

### update-dialog-ui.mjs

| test | outcome | where |
|---|---|---|
| the update code never calls alert(), which the desktop window does not display | PORTED | U "no update screen shows more than three buttons, and none calls alert()" |
| at launch an available update only lights the green dot | PORTED | U "at launch an update on offer only lights the notice and the ? menu; no dialog opens" |
| at launch nothing shows when up to date, unavailable or locked | PORTED | U "at launch nothing shows when OfficeKit is up to date or the update server cannot be reached"; locked: L "no update is looked for while the Mac has no licence; the check runs once when it becomes active" |
| clicking the refresh button with an update shows the versions, notes and two buttons, and the ? dot stays while an update is waiting | PORTED | U "asking with an update on offer shows both versions, the notes in groups and two buttons" |
| release notes are rendered as text, never as markup | PORTED | U "release notes, versions and feed lines are drawn as text, never as markup" |
| a manifest without a checksum offers no in-app download | PORTED | U "a release without a checksum or a size offers no in-app download" |
| up to date and cannot-check each show one Close button | PORTED | U "up to date and cannot-check each say so with one Close button" |
| Download update sends exactly the verified fields to the shell and starts polling | PORTED | U "Download update sends exactly the checked fields to the shell and then follows the download" |
| a download that cannot start shows the reason and Try again | PORTED | U "a download that cannot start shows the shell’s reason and Try again" |
| a finished download offers Install and restart and a Show in Finder link, never a path | PORTED | U "a downloaded update says what installing does and offers Install and restart, with Later" |
| a refresh click during a download shows its progress instead of checking again | PORTED | U "asking again during a download shows its progress instead of checking again" |
| cancelling returns to the update-found view once the shell reports idle | PORTED | U "cancelling returns to the release on offer once the shell reports idle" |
| a failed download reported by the shell shows its plain message | PORTED | U "a download the shell reports as failed shows its message" |
| outside the desktop shell the refresh button still checks and reports | PORTED | U "without the desktop shell Check for updates still checks and reports, and a download is refused in words" |
| only a click on the backdrop closes the dialog, and Close stops the polling | PORTED in part | U "closing the dialog stops the questions to the shell". The backdrop click belongs to the shared sheet (ui/proto/core.js closeSheet), not to update code, and is not re-tested here |
| no update screen shows more than three buttons | PORTED | U "no update screen shows more than three buttons, and none calls alert()" |
| the markup, the delegated actions and the Escape key are wired | NOT APPLICABLE | the old dialog markup, the delegated-action list and its Escape handler; the dialog is now the shared sheet, drawn by ui/wire/help.js |
| the manifest notes show as grouped bullets, never as raw Markdown | PORTED | U "asking with an update on offer shows both versions, the notes in groups and two buttons" |
| the feed fills in every version since the installed one, once per offered version | PORTED | U "the feed fills in every version since the installed one, asked for once per release on offer" |
| a feed that fails, is unreadable or has nothing for this range leaves the manifest notes | PORTED | U "a feed that fails, cannot be read or has nothing for this range leaves the release’s own notes" |
| a feed that arrives after the dialog moved on does not redraw it | PORTED | U "a feed that arrives after the dialog moved on does not redraw it" |
| Install and restart returns at once and then shows each step as the shell reports it | PORTED | U "Install and restart returns at once and then shows each step as the shell reports it" |
| a failed install names the step and its reason, keeps the old version and offers Try again | PORTED | U "a failed install names the step and its reason, says the old version stays and offers Try again" |
| the open-installer fallback quits instead of showing install steps | PORTED | U "when OfficeKit cannot replace itself, the dialog offers Open installer and quit, which installs nothing in place" |
| after an install the reopened app says once that it updated, with What's new and no Update button | PORTED | U "after an install the reopened app says once that it updated, with What’s new and no Update link" |
| What's new on the Updated to banner lists the version just installed | PORTED | U "after an update What’s new leads with the version just installed, and says when its notes are missing" |
| What's new on the Updated to banner says when that version has no notes | PORTED | same U test (the version has no notes) |
| What's new from Quick controls lists only newer versions, even while the Updated to banner shows | PORTED | U "What’s new loads the feed through the shell, checks it, and shows only the versions newer than this one" |
| after a failed install neither way in lists the version that stayed installed | PORTED | U "when the swap failed and the old version reopened, the notice says nothing was changed" (the failed notice has no What’s new link) |
| missing notes for the version just installed are named even when a newer version has some | PORTED | U "after an update What’s new leads with the version just installed, and says when its notes are missing" (a newer version’s notes do not stand in) |
| when the swap failed and the old version reopened, the banner says nothing was changed | PORTED | U "when the swap failed and the old version reopened, the notice says nothing was changed" |
| no outcome, or no desktop shell, leaves the banner alone | PORTED | U "no outcome, an outcome without a version, or no desktop shell leaves the notice alone" |
| plain-prose notes show as wrapped text | PORTED | U "release notes, versions and feed lines are drawn as text, never as markup" (plain prose is one wrapped paragraph) |

### crash-notice-ui.mjs

| test | outcome | where |
|---|---|---|
| the notice dialog shows no more than three buttons and states what is sent | PORTED | S "a crash opens the notice with the facts, what is sent, and the restart switch when it is off" and S "no support screen shows more than three buttons" |
| nothing is shown when the last run ended normally, offline or in the browser build | PORTED | S "no notice when the last run ended normally, when the shell cannot say, or with no desktop shell" |
| a crash opens the notice with the facts and the restart switch when it is off | PORTED | S "a crash opens the notice with the facts, what is sent, and the restart switch when it is off" |
| with the restart switch already on the checkbox is left out and the text says so | PORTED | S "with the restart switch already on the checkbox is left out and the text says it reopened" |
| a notice without a time still reads cleanly | PORTED | S "a notice without a time, or with hostile facts, still reads cleanly" |
| Send report files one bug with only the version, macOS and time, then offers Done | PORTED | S "Send report files one bug with only the version, macOS and time, then offers Done" |
| a failed send keeps the notice open and offers Try again; nothing is marked sent | PORTED | S "a send that fails keeps the notice open with the reason and Try again; nothing is marked sent" |
| while sending, the progress bar shows and Send reads Sending… and is disabled; both reset after | PORTED | S "while sending, the bar shows and Send reads Sending… and cannot be pressed twice" |
| an offline send is retried once without the user pressing again, and succeeds | PORTED | S "an offline send is tried once more by itself after three seconds, and succeeds" |
| an offline send that fails twice keeps the notice open with the message and Try again | PORTED | S "an offline send that fails twice keeps the notice open with the reason and Try again" |
| Not now closes the notice and tells the shell not to ask again | PORTED | S "Not now closes the notice and tells the shell not to ask again" |
| the restart checkbox turns the existing setting on and undoes itself on failure | PORTED | S "the restart checkbox turns the setting on, and undoes itself when the shell refuses" |
| the notice is asked for once the profile is ready, after the fixed-ticket check | PORTED | S "the notice waits for the first-open intro and then shows over Home" (the new launch order: fixed reports, then the notice, which waits for the intro) |

### crash-report-ui.mjs

| test | outcome | where |
|---|---|---|
| crash screen offers one honest copy path and keeps technical details collapsed | PORTED | S "the failure sheet offers one copy path, keeps the technical details folded, and writes both as text" |
| copy action includes the summary and trace and reports successful clipboard copy | PORTED | S "Copy diagnostic details copies the summary and the trace and says nothing was sent" |
| copy action reports clipboard denial and leaves details available for manual copy | PORTED | S "a refused clipboard is said in words and the details stay for copying by hand" |

### error-bug-report-cta-ui.mjs

| test | outcome | where |
|---|---|---|
| markup contains Report bug CTA in toast popup and failure crash dialog | PORTED | S "an error toast carries Report bug for nine seconds; a licence refusal is never a toast" and S "the failure sheet offers one copy path, keeps the technical details folded, and writes both as text" |
| toast popup toggles Report bug CTA visibility based on error state and reportToastBug opens pre-filled dialog | PORTED | S "an error toast carries Report bug for nine seconds; a licence refusal is never a toast"; the filled-in dialog: S "Report bug on the failure sheet opens Help & feedback filled in with the summary and the trace; nothing is sent" |
| failure dialog (crash modal) Report bug action opens pre-filled support modal with diagnostic stack trace | PORTED | S "Report bug on the failure sheet opens Help & feedback filled in with the summary and the trace; nothing is sent" |
| status helpers attach Report bug CTA when reporting an error and clicking it opens pre-filled dialog | COVERED | ui-tests/statement-real.spec.mjs (a failure line on a tool page carries `.ok-rb` "Report bug"; ui/proto/parity-fix-app.js:330 adds it). Not run by `node --test` |
| Report bug is for failures only: ready and preparing model messages are not errors, and red buttons are skipped | PORTED | S "an ordinary toast (ready, preparing, copied) carries no Report bug" |
| Report bug is not offered for input mistakes: a reserved hotkey or a rejected file | COVERED | ui-tests/statement-real.spec.mjs (an input error shows no `.ok-rb`); the rule is ui/proto/parity-fix-app.js:330 (errors inside a field are skipped) |

### support-send-report-ui.mjs

| test | outcome | where |
|---|---|---|
| the dialog sends reports, says what is sent and no longer offers local drafts | PORTED | S "the dialog sends reports, says what is sent, and offers no local drafts" |
| the dialog stays within the three-button limit | PORTED | same S test, and S "no support screen shows more than three buttons" |
| a report is sent through the native command with only the typed text | PORTED | S "a report is sent through the shell with only what was typed" |
| a testimonial carries its display name and explicit permission | PORTED | S "a testimonial carries its display name and its own permission, and needs a name before it may be published" |
| a failed send keeps the text and turns the button into Try again | PORTED | S "a send that fails keeps the text and turns the button into Try again" |
| missing text and the browser build are refused before anything is sent | PORTED | S "missing text and a page with no desktop shell are refused before anything is sent" |
| a fix is announced in the app with its version | PORTED | S "a fix is announced at launch with its version" |
| My reports is a tab of the dialog, loads on open and never renders a title as HTML | PORTED | S "My reports is a tab of the dialog, loads on open, and writes a hostile title as text" |
| My reports shows the saved list, a status message while checking, and the reason when it cannot load | PORTED | S "My reports says it is checking, says why it cannot load, and says when there are none" |

### app-tour-ui.mjs

| test | outcome | where |
|---|---|---|
| the tour starts from the ? menu, not from a button in the bar | COVERED | SH "the ? menu holds the tour, shortcuts, report a problem, appearance, the version with the licence state, and the privacy line" and SH "the top bar holds the five tabs, Get a key, search and ?, with Back on the line below, and nothing that was removed" |
| dist-ui/index.html stays in sync with the top bar and the tour script | NOT APPLICABLE | dist-ui/index.html no longer loads officekit-tour.js or officekit-chrome.js; the tour is in the app bundle. That the page under test is the page that ships: C "the pages under test are the pages that ship" |
| no tour step points at an element the slim bar removed | PORTED | S "the tour has seven steps, each written as text, and ends on Get Started" (the steps are ui/proto/parity-fix-app.js TOUR; the old selectors are gone with the old bar) |
| the tour card stays above its target and the full-window layer is not a dialog | NOT APPLICABLE | the old tour card stylesheet and its dialog layer; the card is `#tourtip`, drawn by ui/proto/parity-fix-app.js tourPaint |
| assets/officekit-tour.js parses and defines window.OfficeKitTour with 7 steps | COVERED + PORTED | tests/app-help.test.mjs "the tour code is asked its auto-start rule, and a change stops the build by name" (assets/officekit-tour.js still feeds the bundle); the seven steps: S "the tour has seven steps, each written as text, and ends on Get Started"; without a licence: S "the tour on a Mac without a licence shows every step and never opens the Activate page" |

### network-diagnostics-ui.mjs

| test | outcome | where |
|---|---|---|
| network mock contrasts API-only state and a responsive user-triggered workbench | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| DNS, ping and interface tools are catalogued and route to the one Network diagnostics page | RESTORED + PORTED | tests/network-diagnostics-ui.test.mjs "DNS, ping and interface tools are catalogued with their search words"; the route: SYS "the three network tools open the one Network diagnostics page: a host field, two tabs and one action" |
| network client uses only declared POST routes and validates responses before returning | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| DNS validates status/record combinations, MX shape, resolver and bounds | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| DNS accepts CNAME and NS target names as plain strings | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| DKIM needs a valid selector and SPF does not take one | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| SPF and DKIM results are explained in plain language | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| TXT records are parsed one by one and MX priorities are explained | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| the DNS server presets are Cloudflare, Google and OpenDNS and only fill the IP box | PORTED | SYS "the record types and the three resolver presets are offered in Options, and a preset only fills the IP box" |
| All DNS type option issues six validated requests and preserves partial failures | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| ping validates every terminal status and reconciles packet counts, loss and latency | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| interface response keeps addresses hidden unless opted in and rejects malformed data | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| ping latency accepts the standard deviation from ping as jitter, and nothing else | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| the active connection is validated: exact keys, real IPs, and nothing extra without the opt-in | RESTORED | tests/network-diagnostics-ui.test.mjs (same name); the network model it runs is in the app bundle |
| network page renders untrusted host and record text as text, never markup | PORTED | SYS "shown as text, never as markup — …" (one test per hostile network and system answer) and SYS "the markup reader sees what a browser would: quoted values are text, unquoted payloads are live" |

### network-health-ui.mjs

| test | outcome | where |
|---|---|---|
| native menu check is opt-in and publishes wired LAN results | RESTORED | tests/network-health-ui.test.mjs (same name) |
| slow router and ISP diagnoses use distinct tones and retain measurement details | RESTORED | tests/network-health-ui.test.mjs (same name) |
| incomplete router readings stay neutral instead of claiming a fast router | RESTORED | tests/network-health-ui.test.mjs (same name) |
| failed checks clear previous readings and show a bounded unavailable state | RESTORED | tests/network-health-ui.test.mjs (same name) |
| malformed successful responses are rejected | RESTORED | tests/network-health-ui.test.mjs (same name) |
| opening the Network drawer starts the check unless one finished in the last minute | RESTORED | tests/network-health-ui.test.mjs (same name) |
| Run again and Network settings are footer links: Check again, Settings, then Activity Monitor on the right | RESTORED | tests/network-health-ui.test.mjs (same name) |
| diagnostics live in the native Mac popover, not the app header | RESTORED | tests/network-health-ui.test.mjs (same name) |

### system-overview-ui.mjs

| test | outcome | where |
|---|---|---|
| the four tiles read like the mock: CPU, "N of M GB" memory, free disk and battery | RESTORED | tests/system-overview-ui.test.mjs (same name); tests/system-overview-ui.test.mjs "the model the tests above run is the one in the shipped bundle" |
| the battery tile is hidden without a battery | RESTORED | tests/system-overview-ui.test.mjs (same name); tests/system-overview-ui.test.mjs "the model the tests above run is the one in the shipped bundle" |
| suggestion rules: disk over 90% links to Storage, an app over a quarter of memory is named, ticks come last | RESTORED | tests/system-overview-ui.test.mjs (same name); tests/system-overview-ui.test.mjs "the model the tests above run is the one in the shipped bundle" |
| This Mac lists model, chip, memory, storage, macOS and uptime, and nothing that identifies the owner | RESTORED | tests/system-overview-ui.test.mjs (same name); tests/system-overview-ui.test.mjs "the model the tests above run is the one in the shipped bundle" |
| Copy summary holds This Mac and the four tile values only | RESTORED | tests/system-overview-ui.test.mjs (same name); tests/system-overview-ui.test.mjs "the model the tests above run is the one in the shipped bundle" |
| suggested concurrent jobs moves into the info tip | RESTORED | tests/system-overview-ui.test.mjs (same name); tests/system-overview-ui.test.mjs "the model the tests above run is the one in the shipped bundle" |
| the page loads on open with one counted button and no Show, Load or Refresh controls | PORTED | SYS "System overview loads on open with one counted button and no Show, Load or Refresh control" |
| System Information and CPU & Memory Overview stay in the catalogue and both open the System overview | PORTED | SYS "System Information and CPU & Memory Overview both open the one System overview page" |

### new-system-tools-ui.mjs

| test | outcome | where |
|---|---|---|
| Applications accepts the scan status and rejects extra or missing keys, wrong types and inconsistent sizes | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| the removal plan and its outcome must match the selection exactly | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| Startup items accepts the list and rejects extra keys, bad ids, wrong types and duplicates | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| Security check accepts six readings in order and rejects extra keys, wrong order and counts that do not add up | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| API errors show the route’s fixed message, or fixed copy when it has none | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| apps that are Apple’s, running, not writable or have their own uninstaller cannot be selected | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| the primary label is “Move N apps to Trash” and the plan body carries opaque ids only | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| Size, Last used and Name order the list | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| Applications: check on open, tick two apps, confirm, move — one counted button throughout | RESTORED | tests/new-system-tools-ui.test.mjs "Applications: a check, two apps ticked, one plan of opaque ids, one apply, and only what moved leaves the list" (renamed; the old page’s button count is the old markup) |
| Applications shows the API’s message when the check fails and needs the desktop app to start | RESTORED | tests/new-system-tools-ui.test.mjs "Applications says why when the check cannot start, and needs the desktop app" |
| Startup items loads on open, groups by scope and has no counted buttons | PORTED | SYS "Startup items reads the list on open, groups it by who it starts for, and has no button of its own" |
| Startup items links to the Login Items pane in the app (approved frame 6), as an uncounted text link | PORTED | SYS "without the desktop shell Startup items says where Login Items are instead of offering a link that cannot work" and the first Startup items SYS test |
| a startup switch moves at once, keeps the answer on success and goes back on failure | PORTED | SYS "a startup switch moves at once, keeps the answer on success and goes back on failure" |
| a startup item that is not switchable, or an answer for another item, never sticks | PORTED | SYS "a startup item that cannot be switched is never sent, and an answer for another item never sticks" and SYS "a list the API should not have sent is refused whole, and the page says nothing was changed" |
| the security summary reads “5 of 6 protections are on. 1 needs attention.” | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| Security check loads on open, offers Open Settings only where something needs attention and has no counted buttons | PORTED | SYS "Security check reads on open, offers Open Settings only where a pane exists, and has no button of its own" and SYS "a security answer whose counts do not add up is not shown as a result" |
| every item that can need attention maps to its documented Settings pane | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| the Files shell opens each page and hides the others and Storage | NOT APPLICABLE | the old Files shell with its hidden sections; each tool is its own page now (ui/wire/system-tools.js) |
| the pages ship: script tags, build list, catalogue ids and destinations | RESTORED | tests/new-system-tools-ui.test.mjs "the four files run whole in the shipped bundle and write no HTML, ask no browser dialog and log nothing" |
| UX-9: leftovers of removed apps are named like apps, not bundle-id fragments | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| opening a file tool from the Files shell hides Applications, Startup items and Security check | NOT APPLICABLE | the old Files shell; one page is on screen at a time in the new window |
| a removal counts as a busy file operation for the quit guard, and clears on success and failure | RESTORED | tests/new-system-tools-ui.test.mjs (same name) |
| the Done row shows what really moved for each app, and items without a restore record are named | RESTORED | tests/new-system-tools-ui.test.mjs "the Done row shows what really moved for each app, and items without a restore record are counted", with "an answer that does not match the plan moves nothing off the list and is said as a failure" added |
| a full success keeps the existing Done row and adds no restore-record warning | RESTORED | tests/new-system-tools-ui.test.mjs "a full success says the leftovers went too and counts no missing restore record" |

### storage-cleaner-ui.mjs

| test | outcome | where |
|---|---|---|
| storage DTO accepts the grouped report, partial coverage and capacity-reconciling estimates | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| storage rejects corrupt capacity, duplicate IDs, unknown groups and unsafe response additions | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| safe groups are pre-selected; your files, recent items and permanent tool caches never are | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| groups are listed SAFE first, then YOUR FILES, and kept copies never count as freeable | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| the Keep rule picks the oldest, the newest, or the copy in a chosen folder | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| selecting a duplicate set never selects the copy that is kept | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| similar photos keep BEST unless a person chooses another | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| cleanup plan pins exact eligible individual selection and estimate | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| selections larger than a plan run as consecutive plans of at most 200 | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| partial cleanup results account for every selected item and allow negative measured change | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| time labels read as the mock does | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| byte labels distinguish missing data from zero | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| storage HTTP errors provide recovery and keep the server detail when it is text | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| the page ships with the settings module, opens on the last result and sends opaque IDs only | RESTORED | tests/storage-cleaner-ui.test.mjs "the code ships whole in the bundle, opens on the last result and sends opaque IDs only" |
| cache folders validate only in delete groups and carry their file counts | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| the scan carries the fast pass and early cache folders only while it runs | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| the Space map tree is bounded and the cleanable part never exceeds the size | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| the button names what happens: Free, Clean up, or Move to Trash | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| one confirmation whenever something is deleted, none for your files only | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| while the check runs only cache folders can be cleaned, and only after the fast pass | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| done-state copy: freed, in the Trash, and in-use files kept | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| group lines name what each new group holds | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| a running check always gives the activity strip a percent, so its bar never restarts on each poll | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| UX-8: while the early view is up, the activity strip shows the headline figure, less what was freed early | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| a long cleanup counts item by item instead of sitting at "0 of N" until the batch ends | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| CR 4924437441: the Delete dialog runs exactly what it named, even when the finished check changes the selection | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| CR review: files a cache cleanup could not delete are shown during the check and on the done screen | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| CR review: free space counts what was already freed on this check, whose disk figures predate it | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| CR review: a cleanup that finishes after the check failed still shows its result | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| CR review: a status read before a cleanup finished never brings back what it deleted | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| developer devices, Claude session history, leftovers and System Data validate; nothing new is safe | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| System Data rows are exact, bounded and unique; a missing list is rejected | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| the unavailable-simulators line names the count the engine sent; the page accepts as many candidates as the engine sends | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| the DEVELOPER DEVICES and System Data tags use the theme text ink, never the category swatch, for their text | NOT APPLICABLE | the old stylesheet’s tag colours; the new page draws its tags with the new look’s chips |
| new groups are never pre-selected, sit in their own sections, and stay out of the headline figures | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| section headings say what cleaning does and follow the ticks, never a stale "not selected" | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| ticking Claude history or an iOS runtime warns at once; other groups never do | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| removing a simulator runtime is confirmed, named, and said to be for good; Docker’s copy is unchanged | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |
| review lines for the new groups say what each row holds | RESTORED | tests/storage-cleaner-ui.test.mjs (same name) |

### process-manager-ui.mjs

| test | outcome | where |
|---|---|---|
| quick-stats markup includes active processes table and controls | NOT APPLICABLE | the old quick-stats markup (table, sort, filter and refresh ids). System overview lists the top apps and reads on open: SYS "System overview loads on open with one counted button and no Show, Load or Refresh control" |
| officekit-workspace.js contains process management functions | PORTED | SYS "Quit is offered only for an app macOS lets OfficeKit quit, asks first, and sends that one pid without force" and SYS "a pid that is not a real app never reaches the API" |
| process killer formats process rows safely with protection badges | PORTED | same SYS tests; names as text: SYS "shown as text, never as markup — …" |

### ui-search-routing.mjs

| test | outcome | where |
|---|---|---|
| slice extensions reject unknown slices, duplicate registrations and core ID overrides | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| slice destinations open their registered view after switching tab | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| a destination preset reaches the host tool after it opens, named by its owning slice | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| every registered preset names its slice and the screen it opens, so listeners need no id lists | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| destinations whose preset holds a nested object still parse as one destination line | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| calculator search opens the matching calculator instead of the default tab | COVERED | tests/test_tool_search_unittest.py (each calculator id has its own page: assertOpens) and tests/app-home.test.mjs "every calculator id from 1.0.190 maps to its tool" |
| scientific and unit converter searches open their exact calculator panels | COVERED | tests/test_tool_search_unittest.py test_scientific_math_and_unit_queries_find_exact_calculator_tools |
| URL encode and decode searches open the live two-field URL view | COVERED | tests/test_tool_search_unittest.py test_url_encode_decode_queries_find_the_local_codec_screen |
| each developer catalogue destination opens its live view or its actual operation | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| voice transcription and meeting notes searches open their separate audio views | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| business calculator searches open their exact calculator forms | COVERED | tests/test_tool_search_unittest.py test_financial_utility_queries_find_their_calculator_forms |
| spreadsheet and data search opens the live data converter, not the generic file picker | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| CSV workbench search entries open the data converter in Clean & explore with their preset (TB-7, TB-11) | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| image metadata search opens Resize, convert & compress with only its step (UI item 20) | COVERED | tests/test_tool_search_unittest.py test_image_resize_queries_find_the_dimension_and_batch_workbench (image_resize opens image_batch) |
| image resize search opens Resize, convert & compress with only its step (UI item 20) | COVERED | same Python test |
| private beta keeps existing image and PDF destinations on their currently released routes | COVERED | L "a private beta has no licence gate and sells nothing; it lists only the tools the API lists" |
| browser sessions keep existing upload-based tools while the native Media Toolkit requires Tauri authority | COVERED | ui-tests/locked-app.spec.mjs "outside the app (no native shell) nothing is gated and nothing claims to be activated". Not run by `node --test` |
| unsupported search results do not open an unrelated tool tab | COVERED | tests/app-wiring.test.mjs "in the real app the prototype's own run, Copy and Download are refused, and an unwired tool does not open" |
| search destinations are stable IDs, not registry-provided tab values | COVERED | H "a tool whose id is not a plain id never reaches the page" (ids are checked, never taken as a place to go) |
| every tool in the searchable registry opens its mapped screen and operation | COVERED | tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| PDF workbench operations keep their existing destinations, including compression | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| PDF to CSV and XLSX search results offer statement extraction and general table preview | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| global search renders every PDF-to destination returned by the shared catalogue | NOT APPLICABLE | the old page’s slice registry and `OFFICEKIT_TOOL_DESTINATIONS` map. Where a tool opens is now ui/look/catalog.mjs (LIST and FOLD): tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync, and tests/app-wiring.test.mjs "every tool the app can open is wired: none falls through to the prototype's made-up run" |
| search requests use the shared backend index and discard stale responses | PORTED | Q "⌘K asks the local API for what is typed and drops an answer that arrives late" |
| empty search clears palette results without loading the full catalogue | PORTED | Q "an empty ⌘K shows recent tools and asks the API nothing" |
| opening an empty palette does not load the catalogue and typing searches the shared index | PORTED | same two Q tests |
| reopening title-bar search reapplies the query already in its input | NOT APPLICABLE | ⌘K opens empty on purpose (ui/proto/core.js:630 clears the field) and shows recent tools: Q "an empty ⌘K shows recent tools and asks the API nothing" |
| global search exposes retry after catalog failures and recovers with normal result styling | PORTED | Q "when tool search fails ⌘K says so and offers Retry, and Retry asks again and shows the tools" |
| network diagnostic searches open the one Network diagnostics page and focus the exact task | COVERED | SYS "the three network tools open the one Network diagnostics page: a host field, two tabs and one action" |
| System Information and CPU & Memory Overview searches both open the System overview | COVERED | SYS "System Information and CPU & Memory Overview both open the one System overview page" |
| title-bar Quick Search and query input have direct listeners independent of delegated CSP actions | NOT APPLICABLE | no delegated CSP actions exist; listeners are added by the bundle: C "no shipped page has an inline script, an inline handler or a javascript: address, so script-src self is enough" |
| zero-result Quick Search opens a prefilled local feature request draft | PORTED | Q "a search with no tool offers one link to request it, with what was typed as text" and Q "Request this tool opens a feature request named after the search, cut to 160 characters" |

### tool-gallery-ui.mjs

| test | outcome | where |
|---|---|---|
| the app opens on one Tools page: heading, chips, Recent, Favorites and every tool by category | NOT APPLICABLE | the old single Tools page. The new top bar and its group list: tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| the empty Favorites line and the remembered grid and chip are in the page code | NOT APPLICABLE | the old one-page gallery (chips, grid/list memory, Open Tool links). The new window has Home, a Tools page by group, and ⌘K |
| category navigation selects the matching chip; there is no category menu and no sidebar list | COVERED | SH "the Tools group list is built from the catalogue’s categories as text, and no categories is an empty list" |
| developer and network tools share the Developer & network category in search and gallery results | PORTED | Q "two catalogue names for one page are one search result" |
| navigation merges history into Activity and opens the old Home, Favorites and Recent routes on Tools | NOT APPLICABLE | the old one-page gallery (chips, grid/list memory, Open Tool links). The new window has Home, a Tools page by group, and ⌘K |
| gallery records only available tool opens and exposes store failures without blocking navigation | PORTED | Q "opening a tool records it as recent; a tool this build does not list is not recorded; a store that cannot save says so and the tool still opens" |
| gallery tiles open directly from their content, with no Open Tool link, and show the star on hover | NOT APPLICABLE | the old one-page gallery (chips, grid/list memory, Open Tool links). The new window has Home, a Tools page by group, and ⌘K |
| attachToolCardActions connects Open Tool button and card clicks to selectSearchTool while preserving favorite toggling | NOT APPLICABLE | the old one-page gallery (chips, grid/list memory, Open Tool links). The new window has Home, a Tools page by group, and ⌘K |
| gallery search results never replace the full catalogue used by Favorites and History | PORTED | Q "browsing leaves out the search-only tools by their catalogue flag; search still finds every tool" (the Tools list is never replaced by a search answer) |
| gallery status uses singular grammar for one search result | NOT APPLICABLE | the old one-page gallery (chips, grid/list memory, Open Tool links). The new window has Home, a Tools page by group, and ⌘K |
| gallery replaces its permanent loading state with the existing recovery message after an API timeout | PORTED | Q "the Tools page says Loading until the catalogue comes, says when it cannot be read, and asks again after 2 s" |
| local-record storage failures remain visible on Favorites and Activity screens | PORTED | Q "opening a tool records it as recent; a tool this build does not list is not recorded; a store that cannot save says so and the tool still opens" |
| file utility search destinations open their selected local workspace task | COVERED | tests/test_tool_search_unittest.py test_workspace_checksum_and_file_type_search_open_the_shared_local_workspace (both open Inspect a file) |
| approved workspace flow provides local-copy, preview/report, download and clear controls | NOT APPLICABLE | the old one-page gallery (chips, grid/list memory, Open Tool links). The new window has Home, a Tools page by group, and ⌘K |
| switching file tools keeps a generated rename output available until the workspace is cleared | NOT APPLICABLE | the old one-page gallery (chips, grid/list memory, Open Tool links). The new window has Home, a Tools page by group, and ⌘K |

### search-only-catalogue.mjs

| test | outcome | where |
|---|---|---|
| the catalogue marks exactly the pinned search-only entries, with a boolean flag | RESTORED | tests/search-only-catalogue.test.mjs (same name; the flag is in officekit/engines/engine_comms.py) |
| browsing hides search-only entries by their catalogue flag, not an id list | PORTED | Q "browsing leaves out the search-only tools by their catalogue flag; search still finds every tool" |

### tools-landing-basics.mjs

| test | outcome | where |
|---|---|---|
| no tool count is shown anywhere on the Tools page or in the search bar | PORTED | SH "the Tools group list is built from the catalogue’s categories as text, and no categories is an empty list" (no tool count beside a group) |
| the visible "Tools" title is removed, the heading stays for screen readers, and the subtitle sits under it | NOT APPLICABLE | the old Tools landing page markup and stylesheet. The new Home and Tools pages: ui-tests/home-real.spec.mjs and ui-tests/catalogue-real.spec.mjs |
| Favorites loses the "drag to reorder" note; each favourite shows a grip instead | NOT APPLICABLE | the old Tools landing page markup and stylesheet. The new Home and Tools pages: ui-tests/home-real.spec.mjs and ui-tests/catalogue-real.spec.mjs |
| the first-run welcome names three starting tools, each one in the real catalogue | NOT APPLICABLE | the old Tools landing page markup and stylesheet. The new Home and Tools pages: ui-tests/home-real.spec.mjs and ui-tests/catalogue-real.spec.mjs |
| the welcome shows only on a first run and gives way to Recent and Favorites | NOT APPLICABLE | the old Tools landing page markup and stylesheet. The new Home and Tools pages: ui-tests/home-real.spec.mjs and ui-tests/catalogue-real.spec.mjs |
| the end of the list says so and sends people to the global search, and only when a full list is showing | NOT APPLICABLE | the old Tools landing page markup and stylesheet. The new Home and Tools pages: ui-tests/home-real.spec.mjs and ui-tests/catalogue-real.spec.mjs |
| chips stay on one row and scroll sideways instead of wrapping | NOT APPLICABLE | the old Tools landing page markup and stylesheet. The new Home and Tools pages: ui-tests/home-real.spec.mjs and ui-tests/catalogue-real.spec.mjs |
| tool sections are panels and tiles are four across on a wide window | NOT APPLICABLE | the old Tools landing page markup and stylesheet. The new Home and Tools pages: ui-tests/home-real.spec.mjs and ui-tests/catalogue-real.spec.mjs |
| the Tools page background is plain, without the large gradient shape behind the header | NOT APPLICABLE | the old Tools landing page markup and stylesheet. The new Home and Tools pages: ui-tests/home-real.spec.mjs and ui-tests/catalogue-real.spec.mjs |
| the Tools page itself has no counted buttons (the mock check: 0 of 3) | COVERED | SH "the ? menu and the group list show no counted button"; every page: ui-tests/new-look.spec.mjs |
| the layout toggle (Grid/List) is a segmented control, not a button | NOT APPLICABLE | the old Tools landing page markup and stylesheet. The new Home and Tools pages: ui-tests/home-real.spec.mjs and ui-tests/catalogue-real.spec.mjs |

### tools-glance.mjs

| test | outcome | where |
|---|---|---|
| storage shows the percentage used and the volume name, clamped to 0–100 | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| storage is unknown (null) when the metric is missing or not a number | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| memory is the headline and CPU the sub line; both must be present | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| relative times step through minutes, hours and days, and never go negative | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| clipboard counts clips copied since local midnight and shows when the last one was copied | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| clipboard reads the epoch-second created_at the history returns, as well as date strings | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| clipboard uses singular wording for one clip, and an empty history reads as nothing copied yet | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| clipboard tiles never carry the copied text, only counts and times | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| dictation reads Ready with the key named, or Off when the shortcut is disabled | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| a tile names its tool and escapes anything it prints | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| every tile opens a tool that exists in the engine catalogue | COVERED | tests/test_tool_search_unittest.py test_registry_records_and_available_frontend_destinations_stay_in_sync (every page the window lists is a catalogue tool) |
| a tile with no data reads as a dash, and an unavailable page shows dashes instead of failing | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| render fills all four tiles from the live data it is given | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| without a fetchJson option the row asks the local API through officekitApiUrl, as the desktop webview needs | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| without officekitApiUrl (the browser build) the row keeps the same-origin path | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| render with no container does nothing | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| the page loads the row when the Tools page opens, shows it only on the plain All view, and opens tiles through the tool route | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| the four tiles are a single row on a wide window and two across on a narrow one | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |
| glance tiles are not counted buttons on the mock check | NOT APPLICABLE | assets/officekit-tools-glance.js (the four tiles on the old Tools page) is not loaded by the new window. Home has the This Mac strip instead, fed by ui/wire/system.js: ui-tests/start-real.spec.mjs |

### settings-index.mjs

| test | outcome | where |
|---|---|---|
| the list file assigns one plain-JSON object that Rust can parse | RESTORED | tests/settings-index.test.mjs (same name) |
| every entry has a unique id, a known category, a label, help, keywords and a selector | RESTORED | tests/settings-index.test.mjs (same name). Its comparison with the old Settings module’s category list is now SET "every setting in the list belongs to a pane the new Settings has, so search drops none" |
| settings found by id point at an element the page or its scripts define | PORTED | SET "opening a setting by id goes to its pane and to its row; an id the list does not know opens nothing" (four panes in Node); every entry in a browser: ui-tests/settings-search-real.spec.mjs |
| the list and the search load on the page and ship in the build | COVERED | tests/app-settings.test.mjs "the settings list is parsed whole, and a broken list stops the build by name" |
| search finds a setting by its label, its extra words and its help text | PORTED | SET "settings search finds a setting by its label, its extra words and its help; every typed word must match" |
| Mac features match their own names and are listed apart from settings | PORTED | SET "⌘K lists Mac features apart from settings: features first, then at most four settings and \"Show all N settings\"" |
| the groups show Mac features, then at most four settings and "Show all N" | PORTED | same SET test |
| rows escape their text and name the category a setting is in | PORTED | SET "a setting row in ⌘K shows its label as text and names the pane it is in" |
| a missing or broken list leaves search on tools only | COVERED | tests/app-settings.test.mjs "the settings list is parsed whole, and a broken list stops the build by name" (a broken list can no longer reach a user: the build stops) |
| opening a setting goes to its category and row through officekitOpenSettings | PORTED | SET "opening a setting by id goes to its pane and to its row; an id the list does not know opens nothing" |
| the launcher opens a setting only for an id the list knows | PORTED | same SET test; the native side: tests/quick-controls-window-shortcuts.test.mjs "the native command validates the id, is registered once per handler list, and is on the license gate" |
| Mac feature cards say they open in Settings | PORTED | SET "⌘K lists Mac features apart from settings: features first, then at most four settings and \"Show all N settings\"" |

### agent-settings-ui.mjs

| test | outcome | where |
|---|---|---|
| Settings is the sidebar's bottom item with its ⌘, key, and the sidebar shows no disk footprint | NOT APPLICABLE | the old sidebar. Settings is a top-bar tab: tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| switchTab and the release profile know the settings tab | NOT APPLICABLE | the old `switchTab` and its tab lists |
| Settings is a browsing destination: no action bar, and no sidebar to collapse | NOT APPLICABLE | the old action bar and collapsing sidebar |
| the skill panel comes before MCP and the privacy note names what is never shared | PORTED | SET "AI agents: the skill comes before MCP, six tool groups, four apps, and the privacy note names what is never shared"; also SET "AI agents: a name or path the shell reports is shown as text" and SET "AI agents without a licence: nothing about this Mac is read or shown, and the way to activate is offered" |
| client configs launch the bundled helper with --agent-mcp | RESTORED | tests/agent-settings-ui.test.mjs (same name; assets/officekit-agents.js is in the bundle) |
| shell quoting survives apostrophes and spaces | RESTORED | tests/agent-settings-ui.test.mjs |
| settings helpers keep unrelated saved values and cap folders | RESTORED | tests/agent-settings-ui.test.mjs |
| the skill template keeps the placeholder the native installer replaces | RESTORED | tests/agent-settings-ui.test.mjs |

### global-tools-settings.mjs

| test | outcome | where |
|---|---|---|
| the clipboard and snippets block shows at most three buttons (Resume, clipboard shortcut, snippets shortcut) | PORTED | SET "every Settings pane shows at most three buttons before this Mac's values are read" |
| Settings › Launcher shows at most three buttons (launcher shortcut, change key, reset) | PORTED | same SET test |
| every pause and panel choice has a radio button with the value the store accepts | PORTED | SET "clipboard pause and panel choices are the values the clipboard store accepts, in 1.0.190's order" |
| the desktop script only reads element ids that the markup defines | NOT APPLICABLE | the old page’s element ids; the new panes are drawn from data (ui/proto/parity-settings.js) and filled by ui/wire/settings.js |
| the launcher and clipboard are Settings categories; old routes open them | PORTED | SET "Global Launcher in the catalogue opens Settings › Launcher, as 1.0.190 did" |
| the API contract documents the pause and panel settings and their choices | RESTORED | tests/global-tools-settings.test.mjs (same name) |
| the desktop script keeps the approved Clipboard history wording for the pause banner | RESTORED | tests/global-tools-settings.test.mjs (same name; Settings › Clipboard shows this wording through GD.pauseBannerText, ui/wire/settings.js:370) |

### settings-layout-contract.mjs

| test | outcome | where |
|---|---|---|
| Transcript history is a plain settings card: no stale grid class on it | NOT APPLICABLE | the old Settings markup (`.ok-gs-card`, `.ok-gs-row`) and its stylesheet. The new panes are drawn from data by ui/proto/parity-settings.js and ui/wire/settings.js; their layout is checked in a browser by ui-tests/window-frame.spec.mjs and ui-tests/new-look.spec.mjs |
| the stale .dictation-history-retention grid is gone from the stylesheet; the rules still in use stay | NOT APPLICABLE | the old Settings markup (`.ok-gs-card`, `.ok-gs-row`) and its stylesheet. The new panes are drawn from data by ui/proto/parity-settings.js and ui/wire/settings.js; their layout is checked in a browser by ui-tests/window-frame.spec.mjs and ui-tests/new-look.spec.mjs |
| Transcript history: heading block first, then the two rows, each a direct child of the card | NOT APPLICABLE | the old Settings markup (`.ok-gs-card`, `.ok-gs-row`) and its stylesheet. The new panes are drawn from data by ui/proto/parity-settings.js and ui/wire/settings.js; their layout is checked in a browser by ui-tests/window-frame.spec.mjs and ui-tests/new-look.spec.mjs |
| row contract: the copy grows and may shrink, controls never shrink, and buttons and selects never wrap their label | NOT APPLICABLE | the old Settings markup (`.ok-gs-card`, `.ok-gs-row`) and its stylesheet. The new panes are drawn from data by ui/proto/parity-settings.js and ui/wire/settings.js; their layout is checked in a browser by ui-tests/window-frame.spec.mjs and ui-tests/new-look.spec.mjs |
| a row with the Tailwind hidden class is hidden (the row display must not beat the utility layer) | NOT APPLICABLE | the old Settings markup (`.ok-gs-card`, `.ok-gs-row`) and its stylesheet. The new panes are drawn from data by ui/proto/parity-settings.js and ui/wire/settings.js; their layout is checked in a browser by ui-tests/window-frame.spec.mjs and ui-tests/new-look.spec.mjs |
| Custom key combination: Record shortcut is a row action and a direct control of the row | NOT APPLICABLE | the old Settings markup (`.ok-gs-card`, `.ok-gs-row`) and its stylesheet. The new panes are drawn from data by ui/proto/parity-settings.js and ui/wire/settings.js; their layout is checked in a browser by ui-tests/window-frame.spec.mjs and ui-tests/new-look.spec.mjs |
| settings layout lint: no findings on the tree | NOT APPLICABLE | scripts/lint-settings-layout.mjs lints the old markup; index.html has none of it now, so the lint has nothing to find |
| settings layout lint catches a card with its own layout class (known, from CSS, or a Tailwind utility) | NOT APPLICABLE | same: the lint’s own rules, for markup that no longer ships |
| settings layout lint catches a hand-written row that breaks the anatomy | NOT APPLICABLE | same |

### settings-row-parity.mjs

| test | outcome | where |
|---|---|---|
| General settings panes render exactly as before the shared row builder: ${name} | NOT APPLICABLE | assets/officekit-settings-row.js (the old shared row builder) is not loaded by the new window; rows are built by `R.*` in ui/wire/settings.js. Each pane’s rows against this Mac’s values: ui-tests/settings-general-real.spec.mjs and ui-tests/settings-mac-real.spec.mjs |
| Storage settings render the same nodes as before the shared row builder: ${name} | NOT APPLICABLE | assets/officekit-settings-row.js (the old shared row builder) is not loaded by the new window; rows are built by `R.*` in ui/wire/settings.js. Each pane’s rows against this Mac’s values: ui-tests/settings-general-real.spec.mjs and ui-tests/settings-mac-real.spec.mjs |
| the screens build their rows with the shared builder instead of their own copies | NOT APPLICABLE | assets/officekit-settings-row.js (the old shared row builder) is not loaded by the new window; rows are built by `R.*` in ui/wire/settings.js. Each pane’s rows against this Mac’s values: ui-tests/settings-general-real.spec.mjs and ui-tests/settings-mac-real.spec.mjs |
| the builder loads before every screen that uses it and ships in the packaged UI | NOT APPLICABLE | assets/officekit-settings-row.js (the old shared row builder) is not loaded by the new window; rows are built by `R.*` in ui/wire/settings.js. Each pane’s rows against this Mac’s values: ui-tests/settings-general-real.spec.mjs and ui-tests/settings-mac-real.spec.mjs |

### window-layout-shortcuts-ui.mjs

| test | outcome | where |
|---|---|---|
| layouts are grouped Halves, Corners, Thirds, Size, Move, Displays in the approved order | PORTED | SH "every window layout is listed once, in one group, in the approved group order" (Fourths and Sixths joined the list since) |
| every window layout appears exactly once, in exactly one group | PORTED | same SH test |
| a shortcut splits into one key per modifier glyph plus the key, joined it is the label | PORTED | SH "a shortcut splits into one key per modifier glyph plus the key; joined it is the label" |
| every layout has a hidden 44 by 30 diagram | NOT APPLICABLE | the old grid’s hidden SVG diagrams; Settings › Windows is drawn by ui/look/settings.js |
| the grid shows keys as separate keycaps, Not set, errors, and accessible names | COVERED | ui-tests/settings-mac-real.spec.mjs (Windows: one list of shortcuts, a refused save). Not run by `node --test` |
| the shortcuts panel is not scroll-capped and its reset link names no third-party product | NOT APPLICABLE | the old panel’s stylesheet and reset link |
| recording restyles the window record control and leaves capture behaviour alone | COVERED | ui-tests/settings-mac-real.spec.mjs (recording a shortcut in Settings › Windows). Not run by `node --test` |

### header-no-decorative-dots.mjs

| test | outcome | where |
|---|---|---|
| the sidebar head and the header draw no fake window buttons; the real ones are in the macOS title bar | COVERED | tests/app-shell.test.mjs "the native traffic lights sit where the prototype draws them" (the window’s own lights are the macOS ones) |
| the brand button is the first control in the sidebar and opens Tools | NOT APPLICABLE | there is no sidebar brand button; Home is the first tab: tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| the bar holds exactly Back, search, the licence pill and ? (and nothing that was removed) | PORTED | SH "the top bar holds the five tabs, Get a key, search and ?, with Back on the line below, and nothing that was removed" |
| the ? menu holds the tour, shortcuts, report a problem, appearance, the version with licence state, and the privacy line | PORTED | SH "the ? menu holds the tour, shortcuts, report a problem, appearance, the version with the licence state, and the privacy line"; the licence word: L "the ? menu of a Mac without a licence has no update entry and leads to Activate; an expired one leads to Check now" |

### officekit-sidebar.mjs

| test | outcome | where |
|---|---|---|
| Start is current on the Tools page opened from Start | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| All tools is current on the Tools page opened from All tools | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| Activity and Settings are current on their own tabs | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| Favorites is current when its chip is chosen, and no other item is | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| a category is current when its chip is chosen; no item is | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| another tab clears the Tools page items | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| the Favorites count shows 1 to 99, then 99+, and nothing at 0 | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| the footer says what the licence means for this Mac | COVERED | L "an activated Mac shows no notice, no pill and no Get a key link; the ? menu says Activated and offers the update check" and L "the ? menu of a Mac without a licence has no update entry and leads to Activate; an expired one leads to Check now" (the licence state is said in the ? menu and the notice, not a sidebar footer) |
| no categories yields an empty list, not a crash | PORTED | SH "the Tools group list is built from the catalogue’s categories as text, and no categories is an empty list" |
| mount builds the items in order, Settings at the bottom, with the old tab names kept for routing | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| mount builds the Tools group from the categories, as text | PORTED | same SH test; hostile names: H "tool names, descriptions and groups from the catalogue are drawn as text on cards, rows and the group list" |
| no categories, no Tools group | PORTED | same SH test |
| the footer is a keyboard button that names the licence state | COVERED | L "an activated Mac shows no notice, no pill and no Get a key link; the ? menu says Activated and offers the update check" |
| update patches the same buttons in place, so focus and lock chips survive | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| a category chosen on the Tools page is marked current | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| clicks and Enter or Space on the footer call the matching action once | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| a missing action is ignored, not thrown | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| Activity carries the running-tasks badge that officekit-activity.js fills | COVERED | ui-tests/activity-real.spec.mjs (the Activity tab’s running count, `#actbadge`). Not run by `node --test` |
| the Favorites chip is the one the Tools page uses | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| the title names the screen: Start, All tools, Favorites, a category, Activity or Settings; tool pages name themselves | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| in the app it mounts, titles the screen and reads the licence state it starts with | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| it follows licence and favourites changes | COVERED | ui-tests/locked-app.spec.mjs "the shell's license-state-changed event and a return to the window both re-read the state". Not run by `node --test` |
| a screen change from the page moves the current item and the title | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |
| the sidebar styles use tokens only, so dark mode and glass follow them | NOT APPLICABLE | assets/officekit-sidebar.js is not loaded by the new window. Its jobs moved to the top bar tabs and the Tools group list (ui/proto/core.js navTo, navHTML): tests/app-shell.test.mjs "the top bar holds Home, Files, Tools, Activity and Settings and drags the window; Tools has the group list" |

### officekit-select.mjs

| test | outcome | where |
|---|---|---|
| readItems flattens options and optgroup headings and keeps each option index, disabled and selected state | NOT APPLICABLE | assets/officekit-select.js (the custom pop-up select) is not loaded by the new window; it uses the Mac’s own `<select>` menus, styled in ui/proto and ui/look CSS |
| filterItems matches every word case-insensitively and keeps only the headings of groups with a match | NOT APPLICABLE | assets/officekit-select.js (the custom pop-up select) is not loaded by the new window; it uses the Mac’s own `<select>` menus, styled in ui/proto and ui/look CSS |
| moveActive and edgeActive skip headings and disabled options and clamp at the ends | NOT APPLICABLE | assets/officekit-select.js (the custom pop-up select) is not loaded by the new window; it uses the Mac’s own `<select>` menus, styled in ui/proto and ui/look CSS |
| typeahead finds the next match after the active row, wraps, cycles on a repeated letter and skips disabled options | NOT APPLICABLE | assets/officekit-select.js (the custom pop-up select) is not loaded by the new window; it uses the Mac’s own `<select>` menus, styled in ui/proto and ui/look CSS |
| placeMenu opens below at least the field width, flips above near the bottom and is never clipped | NOT APPLICABLE | assets/officekit-select.js (the custom pop-up select) is not loaded by the new window; it uses the Mac’s own `<select>` menus, styled in ui/proto and ui/look CSS |
| isEnhanceable covers popup selects only and leaves hidden backing selects and list boxes alone | NOT APPLICABLE | assets/officekit-select.js (the custom pop-up select) is not loaded by the new window; it uses the Mac’s own `<select>` menus, styled in ui/proto and ui/look CSS |
| commit writes the real select and fires input then change only when the value changes | NOT APPLICABLE | assets/officekit-select.js (the custom pop-up select) is not loaded by the new window; it uses the Mac’s own `<select>` menus, styled in ui/proto and ui/look CSS |
| the MutationObserver enhances selects added after load, including a select that is itself the added node | NOT APPLICABLE | assets/officekit-select.js (the custom pop-up select) is not loaded by the new window; it uses the Mac’s own `<select>` menus, styled in ui/proto and ui/look CSS |
| the component ships in the app shell and the build, and its menu is opaque in both themes | NOT APPLICABLE | assets/officekit-select.js (the custom pop-up select) is not loaded by the new window; it uses the Mac’s own `<select>` menus, styled in ui/proto and ui/look CSS |

### action-icons.mjs

| test | outcome | where |
|---|---|---|
| action icons express the action and preserve quiet exceptions | NOT APPLICABLE | assets/officekit-action-icons.js and Font Awesome are not loaded by the new window. Its icons are the stroke set: tests/app-shell.test.mjs "every named icon exists in the prototype icon set" and "Font Awesome has left the build: no shipped page links it (Phase H moved Quick controls to stroke icons)" |
| text-link buttons such as the screenshot Delete link are never decorated as icon pills (UX-4) | NOT APPLICABLE | assets/officekit-action-icons.js and Font Awesome are not loaded by the new window. Its icons are the stroke set: tests/app-shell.test.mjs "every named icon exists in the prototype icon set" and "Font Awesome has left the build: no shipped page links it (Phase H moved Quick controls to stroke icons)" |
| decorate leaves text links and segmented options alone | NOT APPLICABLE | assets/officekit-action-icons.js and Font Awesome are not loaded by the new window. Its icons are the stroke set: tests/app-shell.test.mjs "every named icon exists in the prototype icon set" and "Font Awesome has left the build: no shipped page links it (Phase H moved Quick controls to stroke icons)" |
| window layout rows are not decorated: "Previous screen" stays a plain row, not an arrow pill | NOT APPLICABLE | assets/officekit-action-icons.js and Font Awesome are not loaded by the new window. Its icons are the stroke set: tests/app-shell.test.mjs "every named icon exists in the prototype icon set" and "Font Awesome has left the build: no shipped page links it (Phase H moved Quick controls to stroke icons)" |
| every action icon exists in the bundled Font Awesome version | NOT APPLICABLE | assets/officekit-action-icons.js and Font Awesome are not loaded by the new window. Its icons are the stroke set: tests/app-shell.test.mjs "every named icon exists in the prototype icon set" and "Font Awesome has left the build: no shipped page links it (Phase H moved Quick controls to stroke icons)" |
| desktop UI packaging includes the action icon module | NOT APPLICABLE | assets/officekit-action-icons.js and Font Awesome are not loaded by the new window. Its icons are the stroke set: tests/app-shell.test.mjs "every named icon exists in the prototype icon set" and "Font Awesome has left the build: no shipped page links it (Phase H moved Quick controls to stroke icons)" |

### section-nav.mjs

| test | outcome | where |
|---|---|---|
| the audio tools page uses tabs instead of a section list | NOT APPLICABLE | assets/officekit-section-nav.js is not loaded by the new window; a tool page is one page with tabs drawn from its spec |
| every in-page link on the audio tools page points at an element that exists | NOT APPLICABLE | assets/officekit-section-nav.js is not loaded by the new window; a tool page is one page with tabs drawn from its spec |
| the section list is a left column on wide screens and a row on phones | NOT APPLICABLE | assets/officekit-section-nav.js is not loaded by the new window; a tool page is one page with tabs drawn from its spec |
| the section list script moves focus to the target heading and marks the current section | NOT APPLICABLE | assets/officekit-section-nav.js is not loaded by the new window; a tool page is one page with tabs drawn from its spec |
| the outcome helper is loaded before the Ergonomics module that uses it | COVERED | tests/app-wiring.test.mjs "the shipped bundle starts with every step done and the window open" (one bundle in a fixed order; a module that ran before its helper would fail its step) |

### shared-action-titles-ui.mjs

| test | outcome | where |
|---|---|---|
| shared action titles match the catalog names for mapped tool results | NOT APPLICABLE | assets/officekit-tool-actions.js (the old shared action dock and its titles) is not loaded by the new window. A tool page takes its title from the catalogue name and its one action from its spec; the bar holds at most three buttons: ui-tests/new-look.spec.mjs |
| tool selection refreshes the shared action title after updating the active tool | NOT APPLICABLE | assets/officekit-tool-actions.js (the old shared action dock and its titles) is not loaded by the new window. A tool page takes its title from the catalogue name and its one action from its spec; the bar holds at most three buttons: ui-tests/new-look.spec.mjs |
| PDF task selection refreshes the shared dock with the selected task title | NOT APPLICABLE | assets/officekit-tool-actions.js (the old shared action dock and its titles) is not loaded by the new window. A tool page takes its title from the catalogue name and its one action from its spec; the bar holds at most three buttons: ui-tests/new-look.spec.mjs |
| developer operation changes update the active tool identity and shared dock title | NOT APPLICABLE | assets/officekit-tool-actions.js (the old shared action dock and its titles) is not loaded by the new window. A tool page takes its title from the catalogue name and its one action from its spec; the bar holds at most three buttons: ui-tests/new-look.spec.mjs |
| catalog completion repairs the shared action title for a tool opened before search finishes | COVERED | Q "the Tools page says Loading until the catalogue comes, says when it cannot be read, and asks again after 2 s" (names come from the catalogue once it arrives) |
| shared dock action discovery inherits the publishing tool scope | NOT APPLICABLE | assets/officekit-tool-actions.js (the old shared action dock and its titles) is not loaded by the new window. A tool page takes its title from the catalogue name and its one action from its spec; the bar holds at most three buttons: ui-tests/new-look.spec.mjs |
| invoice screens dock one action bar with its status, and keep secondary actions as links | NOT APPLICABLE | assets/officekit-tool-actions.js (the old shared action dock and its titles) is not loaded by the new window. A tool page takes its title from the catalogue name and its one action from its spec; the bar holds at most three buttons: ui-tests/new-look.spec.mjs |
| approved Image ↔ Data URI malformed-image recovery stays editable and reports in the shared action area | NOT APPLICABLE | assets/officekit-tool-actions.js (the old shared action dock and its titles) is not loaded by the new window. A tool page takes its title from the catalogue name and its one action from its spec; the bar holds at most three buttons: ui-tests/new-look.spec.mjs |

### ui-api-routing.mjs

| test | outcome | where |
|---|---|---|
| Tauri custom protocol sends API calls to the loopback sidecar | COVERED | tests/app-data.test.mjs "Tauri sends API calls to the loopback sidecar; browser development keeps same-origin paths" |
| Windows Tauri origin sends API calls to the loopback sidecar | COVERED | same test (tauri.localhost) |
| browser development keeps same-origin API paths | COVERED | same test |
| every current API fetch is explicitly routed through the helper | PORTED | SH "no page source asks the local API by a bare path: every request goes through the API client" |
| delegated action arguments accept booleans but still reject arbitrary identifiers | NOT APPLICABLE | delegated action strings are gone with the inline handlers: C "no shipped page has an inline script, an inline handler or a javascript: address, so script-src self is enough" |
| Tauri API fetches attach a cached bearer token and non-API requests stay untouched | COVERED | tests/app-data.test.mjs "API fetches carry the cached bearer token and go to the sidecar origin; other requests are untouched" |
| Tauri API client fails closed when IPC cannot provide a valid token | COVERED | tests/app-data.test.mjs "the client fails closed on a bad token or a non-loopback origin" |
| catalogue startup requests time out when the local API or Tauri bridge hangs | COVERED | tests/app-data.test.mjs "a hung request times out and is aborted"; the catalogue at launch: Q "the Tools page says Loading until the catalogue comes, says when it cannot be read, and asks again after 2 s" |

### ui-build.mjs

| test | outcome | where |
|---|---|---|
| source and packaged inline scripts parse before a desktop build | NOT APPLICABLE | no page has inline scripts. Every script a page loads parses: C "every script, stylesheet and image a shipped page names is a packaged local file, and every script parses" |
| generated font assets preserve the upstream font files and Quick Controls script | RESTORED | tests/ui-build.test.mjs (same name; the Font Awesome pair is dropped, it left the build) |
| Tauri dev and release builds refresh packaged UI from the authoritative source | RESTORED | tests/ui-build.test.mjs |
| the full test command rebuilds the packaged UI before checking source parity | RESTORED | tests/ui-build.test.mjs |
| UI build fails closed when the source is missing and retains the last packaged page | RESTORED | tests/ui-build.test.mjs |
| UI build rejects a missing Tauri security policy instead of packaging unsynchronized scripts | RESTORED | tests/ui-build.test.mjs |

## Gaps

Security first. No unescaped sink was found: every hostile-input case of the old suite was run against the new renderer with real payloads and came out as text.

1. **The escaper no longer escapes `'` (security, low today).** Old assertion (ui-xss.mjs, "shared HTML escaping covers markup delimiters…"): `officekitEscapeHtml` turned `'` into `&#39;`. New: `esc()` in ui/proto/core.js:14 escapes `& < > "` only. Nothing is exploitable now, because no source under ui/ puts a value into a single-quoted or unquoted attribute; tests/app-hostile-input-parity.test.mjs ("the escaper leaves ' alone, so no page code puts a value in a single-quoted or unquoted attribute") scans for that and fails if one appears. It matters because the safety now rests on a habit, not on the escaper: payload `x' onmouseover='alert(1)` would run in any future `attr='${esc(v)}'`.
2. **A licence refusal does not re-read the licence state (licence).** Old assertion (locked-app-ui.mjs, "license_required rejections and 403 responses are recognised and re-read the state quietly"). New: ui/wire/licence.js re-reads only on the shell's `license-state-changed` event and when the window gets focus; ui/data/api.js does nothing on a 403, and the wire files only keep the refusal quiet (for example ui/wire/help.js:265). The sidecar and the native commands still refuse, so nothing paid runs; what is lost is the window noticing at once that it is locked, so it can keep offering paid actions that then fail quietly. Closed 2026-12-25 by "fix(licence): read the licence state again when the API or the shell refuses for want of one": tests/app-gaps-licence.test.mjs › "a 403 from the local API that says license_required re-reads the licence state at once; the answer is passed on untouched" and "a native command rejected with license_required re-reads the state and is kept out of the console; other rejections are left alone"; ui-tests/gaps-licence.spec.mjs › "a licence that went while the window was open: the API’s refusal makes the window read the state and lock at once".
3. **While the licence is still being checked, the licence sheet offers Buy now (licence).** Old assertion (locked-app-ui.mjs, "Buy entries show only while the app knows it is unlicensed (AC9)"). New: ui/proto/parity-pages.js:250 hides Buy now only for a private beta (`PG.lic.noBuy`), not while `st.lic==='checking'`. A paying user can be shown a price at launch. Closed 2026-12-25 by "fix(licence): offer Buy now only once the app knows this Mac has no licence": tests/app-gaps-licence.test.mjs › "while the licence is still being checked nothing offers Buy now; it comes when the answer is that this Mac has no licence" and "Buy now follows the state: offered when locked, expired, revoked or removed; never while checking, activated, or with no shell"; ui-tests/gaps-licence.spec.mjs › "while the licence is being checked the licence details offer no Buy now; it appears when the answer is that this Mac has no licence".
4. **A licence check that never answers leaves a press waiting for good (licence).** Old assertion (locked-app-ui.mjs, "a tap while checking opens the modal when the result is locked, and when the check never finishes"). New: ui/proto/core.js:685 sets `st.awaitLic` and returns; ui/wire/licence.js:6 carries on only when the state leaves `checking`, and nothing times out. It fails closed (nothing paid starts) but the user gets no answer and no way to activate. Closed 2026-12-25 by "fix(licence): a licence check that never answers ends at the Activate page after 5 s": tests/app-gaps-licence.test.mjs › "a licence check that never answers does not leave a press waiting for ever: after 5 s the Activate page opens and names what was asked for" and "an answer that comes during the wait is followed at once, and the wait ends with it"; ui-tests/gaps-licence.spec.mjs › "a licence check that never finishes (…): a press waits about 5 s, then the Activate page opens and nothing paid ran" (two cases).
5. **Focus was not returned to the control that opened a sheet (accessibility). Closed while this ledger was written.** Old assertions (locked-app-ui.mjs, "closing the details hides them, clears the message and returns focus to the chip"; "opening the modal with a message fills the existing status line and closing returns focus once"). `closeSheet` (ui/proto/core.js:681, wrapped in ui/proto/polish.js:63) moves no focus itself; commit 447386c added ui/data/keys.js, which gives focus back to what opened the sheet. Its test is ui-tests/keyboard-real.spec.mjs "the dialog takes focus, keeps Tab inside, leaves the window behind it inert, and gives focus back when it closes" (a browser test, not run by `node --test`). The two rows above that name Gap 5 are held by that test.
6. **The notice slot is not a live region, and it is rewritten on every read (accessibility).** Old assertions (locked-app-ui.mjs, "a poll that finds the same overdue strip does not rewrite the live region (UX-1)"; "the markup carries the live region…"). New: index.html has `<div class="notice" id="notice" hidden>` with no `role` or `aria-live`, and `updateBanner` (ui/wire/help.js:143) sets its `innerHTML` each time. A screen reader is not told when the licence, update or communications notice appears. Closed 2026-12-25 by "fix(a11y): the notice is a polite live region, written only when it changes": tests/app-gaps-licence.test.mjs › "the notice slot is a polite live region in the window’s markup, and starts hidden and empty", "a re-read that finds the same notice writes nothing to the live region; a changed notice is written, and a hidden one is emptied" and "the update and the service notices use the same rule: redrawing them without a change writes nothing"; ui-tests/gaps-licence.spec.mjs › "the notice is a polite live region: a screen reader is told when it appears, and not again on every re-read".
7. **Typing does not clear the invalid mark on the purchase email (accessibility).** Old assertions (license-activation-ui.mjs, "an invalid email sets aria-invalid, and typing or the next submit clears it"; "the email field is wired to the status line and clears its invalid flag on input"). New: ui/wire/licence.js:61-62 removes `aria-invalid` only at the next submit; there is no input handler. The field stays announced as invalid while it is being corrected. Closed 2026-12-25 by "fix(a11y): typing in the purchase email clears its invalid mark": tests/app-gaps-licence.test.mjs › "an invalid purchase email is marked invalid, and typing in the field clears the mark at once; typing elsewhere does not"; ui-tests/gaps-licence.spec.mjs › "the purchase email loses its invalid mark as soon as it is typed in again".

Not gaps, but worth knowing:

- Tests cited from `ui-tests/` run in a browser (`npm run test:ui`), not under `node --test`.
- scripts/lint-settings-layout.mjs still exists but lints markup the page no longer has.
- The window no longer calls `/api/workspaces/{id}/similar-image-reports`; Find similar photos opens in the storage results (tests/app-similar-images-parity.test.mjs). tests/test_tool_search_unittest.py no longer asserts that route.
- Two pages of the design, `color_reader` and `window_layouts`, are in ui/look/catalog.mjs but not in the tool registry. The window keeps them closed (tests/app-wiring.test.mjs); the Python test names them as the only two allowed.
