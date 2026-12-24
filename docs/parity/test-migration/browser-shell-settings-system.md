# Parked browser spec migration: shell, settings, licence, support and system

Every test of the parked Playwright specs in this batch (`legacy/ui-tests/`) gets one outcome: COVERED (a live test already holds it), PORTED (a new browser test in `ui-tests/*-parity.spec.mjs`), NOT APPLICABLE (what replaced it is named) or GAP (the new window does not do it; nothing was changed). A parked file is deleted once every test in it has an outcome. Gaps already listed in `node-shell-settings-security.md` are cited as "Node gap N", not repeated.

Short names: **CSP** ui-tests/csp-parity.spec.mjs · **LIC** ui-tests/licence-parity.spec.mjs · **L** tests/app-licence-parity.test.mjs · **S** tests/app-support-parity.test.mjs · **U** tests/app-updates-parity.test.mjs · **SHELL** ui-tests/shell-parity.spec.mjs · **FOCUS** ui-tests/focus-parity.spec.mjs · **BAR** ui-tests/actionbar-parity.spec.mjs · **SUP** ui-tests/support-parity.spec.mjs · **SETUP** ui-tests/setup-parity.spec.mjs · **SH** tests/app-shell-parity.test.mjs · **SET** tests/app-settings-parity.test.mjs · **SYS** tests/app-system-parity.test.mjs.

Status: in progress. Files still parked are listed at the end.

## csp-navigation.spec.mjs

| test | outcome | where |
|---|---|---|
| application scripts and left navigation work under the packaged Tauri CSP | PORTED | CSP, all 12 tests. The policy is read from src-tauri/tauri.conf.json and sent as a header with every page and frame. "Home, Tools, tools of each kind, search, Settings, Help and License details work under the packaged policy" walks the window; "without a key: the checkout press and the Activate page…", "in a browser with no shell, a result is downloaded through a blob link…", "the first-open intro plays in its frame…" and four tests for the side windows cover the rest. Three tests tighten the policy (no inline styles, no local API, no frames) and expect the refusal to be collected, so the collector is known to see one. The old test's update dialog and dictation settings steps are held without CSP by ui-tests/help-real.spec.mjs "Check for updates… says up to date, or that the server could not be reached" and ui-tests/settings-dictation-real.spec.mjs |
| title-bar Quick Search remains interactive and reports when the local catalogue API is unreachable | COVERED | ui-tests/search-real.spec.mjs "tool search down: the unavailable line with Retry, settings still listed; Retry finds the tools" |
| title-bar Quick Search retries the current catalogue request after the local API starts | COVERED | same test (Retry asks again and lists the tools) |

Limit of the CSP port: Tauri adds its own script hashes to the header at build time; the test sends the policy as written in the file. `'self'` is the test origin here and `tauri://localhost` in the app.

## locked-app.spec.mjs

| test | outcome | where |
|---|---|---|
| locked app: banner, badge, hidden update controls, chips and the guarded entry points | PORTED | LIC "a Mac without a key: a paid tool opens to look at, and running it goes to Activate, by button and by ⌘↩" (group line, lock line, Return on the tile, the run asks to activate and names the tool, focus in the email field, no paid command, no API write, a free tool runs). No update entry: ui-tests/help-real.spec.mjs "a locked Mac checks for no updates and the ? menu offers none". The redesign has no notice for a never-activated Mac (ui-tests/locked-app.spec.mjs "locked Home offers the key once…"); its live region is Node gap 6. Settings is no longer locked as a whole: the settings specs' "a locked Mac…" tests hold each pane |
| locked app: search, deep links and the launcher all end at the activation modal | PORTED | LIC "search on a Mac without a key marks paid tools Needs a key and free ones not; a paid result opens only to look", "a deep link from the launcher on a Mac without a key opens the tool to look at, never to run", "the image editor and the PDF editor without a key: choosing a file asks to activate and nothing is read". Changed on purpose: a paid tool opens to look at; the action is what is held |
| expired app: expired copy, badge word, chips stay and free tools stay usable | PORTED | LIC "expired: paid tools stay held, free tools stay usable, and the ? menu offers no update"; the words: ui-tests/locked-app.spec.mjs "the window follows the native licence state: expired" and L "each licence state says its approved words…" |
| revoked app: … | PORTED | LIC "revoked: …", same live tests |
| removed app: … | PORTED | LIC "removed: …", same live tests |
| locked app: Clipboard & Snippets Studio is a locked studio like the others | PORTED | LIC "Clipboard and snippets without a key is held like the other paid tools: New snippet asks to activate" |
| locked app: Open Media Toolkit in the free converter opens the activation modal, not the paid panel | PORTED, one GAP | LIC "Shrink or convert media without a key: choosing files asks to activate"; also ui-tests/media-real.spec.mjs "a locked Mac asks to activate before choosing". Gap 1: Check link is not held |
| locked app: the App Tour keeps every step and never opens the activation modal over itself | COVERED | S "the tour on a Mac without a licence shows every step and never opens the Activate page" |
| checking: neutral banner and badge, no Locked chips yet, then the result replaces them | PORTED, one GAP | LIC "while the licence is being checked a held action waits; the answer then asks to activate, or lets it through" (the Checking notice, no Get a key, then the locked result). Gap 2: paid tools are already marked as needing a key while checking |
| checking: a tap on a locked tool waits for the result, then proceeds or opens the modal | PORTED | same LIC test; also ui-tests/locked-app.spec.mjs "checking at launch: Home never offers the price, and an action asked for meanwhile waits instead of opening Activate". A check that never answers: Node gap 4 |
| active app: the chip says Activated and opens the license details, not the activation form | PORTED | LIC "an activated Mac: nothing is held, nothing is marked, and no Buy is offered anywhere" (the approved sentence, at most three buttons); counts and the id: ui-tests/licence-real.spec.mjs "License details show the counts and record…" |
| active app in its last week: the amber strip has both dates and no button, and details show Works offline (QA-4, QA-1) | COVERED | ui-tests/licence-real.spec.mjs "in its last week an active licence shows the amber strip with the record's dates, and the offline row"; the exact sentence with both dates: L "the amber strip shows for an activated licence in its last week only, with both dates and no button" |
| active app: the strip clears once a check succeeds again, with no reload (QA-1) | PORTED | LIC "the last-week strip goes once a check succeeds again, with no reload" |
| active app: Deactivate this Mac asks for the email and key, tells the service, then locks | PORTED | LIC "removing this Mac sends nothing until the email and the key are both typed, and Cancel drops what was typed"; the send and the lock: ui-tests/licence-real.spec.mjs "removing this Mac asks the shell with the typed email and key, then locks; offline changes nothing". Changed: Cancel closes the sheet instead of going back to the details |
| active app: a deactivation that fails changes nothing and offers Try again | COVERED | ui-tests/licence-real.spec.mjs, same test (both messages, Try again, then Deactivate) |
| active app: no banner, update check and Activated badge are unchanged and nothing is locked | PORTED | LIC "an activated Mac: nothing is held…" (the same press posts to the PDF route) |
| locking and unlocking move the update controls and the banner both ways | PORTED | LIC "locking and unlocking while open move the notice, the pill and the held action both ways" |
| a rejected native command and a license_required 403 are handled quietly and re-read the state | COVERED in part | quiet: ui-tests/locked-app.spec.mjs "license_required 403 are handled quietly: a … app opens on Start with no error" (six states). The re-read is Node gap 2 |
| a license_required rejection never reaches the feedback toast, but other errors still do | COVERED | L "a licence refusal is never shown as an error with Report bug"; S "an error toast carries Report bug for nine seconds; a licence refusal is never a toast" |
| phone width: the locked banner and Locked chips fit without horizontal scroll and keep 44px targets | NOT APPLICABLE | the window cannot be narrower than 1100 px; ui-tests/locked-app.spec.mjs "at W×H nothing overflows sideways" holds the Mac sizes |

## licensing-screen.spec.mjs

| test | outcome | where |
|---|---|---|
| license screen offers checkout and opens the existing activation dialog | PORTED | LIC "the License page offers checkout and a key, within three buttons; Buy asks the shell and the window does not move". Nothing on screen leads to this page today; the test opens it by its own action |
| Buy now asks the native shell to open the checkout page | PORTED | same test; Home's Buy: ui-tests/licence-real.spec.mjs "Buy opens the checkout page through the shell" |
| the Activate dialog and the locked notice link to checkout without navigating | PORTED | same test (the Activate page's link, one button). A never-activated Mac has no notice in the redesign |
| an activated app shows no Buy entries | PORTED, one GAP | LIC "an activated Mac: nothing is held, nothing is marked, and no Buy is offered anywhere" (Home, License details). Gap 3: the License page still offers Buy now to an activated Mac |

## private-beta.spec.mjs

| test | outcome | where |
|---|---|---|
| beta exposes supported bank-statement and PDF password tools while blocking held tools | COVERED | ran only with a private-beta API (`OFFICEKIT_RELEASE_PROFILE`), which the UI test run never starts. Which tools a beta lists is the API's answer: tests/test_release_profile_unittest.py. The window's side: ui-tests/help-real.spec.mjs "a private beta checks for no updates, runs no licence lock and sells nothing", ui-tests/licence-real.spec.mjs "a private beta never runs the licence lock…", L "a private beta has no licence gate and sells nothing; it lists only the tools the API lists". The old badge with tool counts is gone; the ? menu says "Private beta" |
| unavailable release scope cannot expose legacy tools or execute shortcuts | PORTED | LIC "with the local API down nothing is listed and nothing can be opened, by a press or by the launcher". Changed on purpose: when only `/api/release` cannot be read the window follows the licence and the catalogue the API sends (ui-tests/licence-real.spec.mjs "an unreadable release profile still follows the licence…") |

## app-chrome.spec.mjs

| test | outcome | where |
|---|---|---|
| the bar holds the title, a centred search and ?, beside the sidebar, and is 52 px tall | NOT APPLICABLE | the redesign's top bar: SH "the top bar holds the five tabs, Get a key, search and ?, with Back on the line below, and nothing that was removed" |
| there is no sidebar and no footer, and the work area runs from the bar to the bottom of the window | NOT APPLICABLE | same; the frame is ui-tests/window-frame.spec.mjs |
| Start, Activity and Settings switch pages and mark the current one; the keyboard shortcuts do the same | PORTED | SHELL "the top bar opens each page and marks the one that is open; ⌘1, ⌘2 and ⌘, do the same". Changed: ⌘1 is All tools |
| the ? menu lists the tour, shortcuts, report a problem, appearance, version and the privacy line, and closes on Escape or outside click | PORTED, one GAP | SHELL "the ? menu: its rows in order, the version and licence, the privacy line; Escape and a press outside close it". Gap 5: the ? button does not say the menu is open |
| Appearance in the ? menu switches Light, Dark and Auto and is remembered | PORTED | SHELL "Appearance in the ? menu switches Light, Dark and Auto, and the choice is kept after a reload" |
| the tour starts from the ? menu | PORTED | SHELL "Take the tour, Keyboard shortcuts and Report a problem open from the ? menu, and the menu closes" |
| Keyboard shortcuts opens a dialog listing the bar shortcuts, and ⌘/ opens it from anywhere | PORTED, one GAP | SHELL "Keyboard shortcuts lists the window's keys, ⌘/ opens and closes it from anywhere, and every key it lists for moving about works". Gap 9: after Esc closes ⌘K the keys can stop answering until a click |
| Report a problem opens the support dialog from the ? menu | PORTED | SHELL, the "Take the tour…" test |
| an available update puts a dot on ? and adds Update to … at the top of the menu | COVERED | ui-tests/help-real.spec.mjs "an update found at launch lights the ? dot and the notice; Update… downloads, verifies and installs it" |
| Check for updates… in the ? menu runs a check and shows the result in the update dialog | COVERED | ui-tests/help-real.spec.mjs "Check for updates… says up to date, or that the server could not be reached" |
| Check for updates… finds a new release and the menu then offers Update to … | COVERED | U "asking with an update on offer shows both versions, the notes in groups and two buttons"; the menu row: U "at launch an update on offer only lights the notice and the ? menu; no dialog opens" |
| Check for updates… is hidden while the licence is not active | COVERED | ui-tests/help-real.spec.mjs "a locked Mac checks for no updates and the ? menu offers none"; LIC "expired: …" |
| a private beta build has no manual update check, even with an active licence | COVERED | ui-tests/help-real.spec.mjs "a private beta checks for no updates, runs no licence lock and sells nothing" |
| while an update downloads, Check for updates… reopens its progress and names the new entry | COVERED | U "asking again during a download shows its progress instead of checking again" |
| with no update there is no dot on ? | COVERED | U "at launch nothing shows when OfficeKit is up to date or the update server cannot be reached" |
| the licence pill shows only when the licence needs attention | COVERED | LIC "locking and unlocking while open move the notice, the pill and the held action both ways"; ui-tests/licence-real.spec.mjs "Check now runs one licence check…" and "revoked while open…"; L "each licence state says its approved words, in its tone, with no button in the notice; the bar offers the one way forward" (hidden while checking and when active) |
| a locked app shows the Activate pill, and the ? menu says the licence is not activated | COVERED | SH "the ? menu holds the tour, shortcuts, … the version with the licence state…" ("Version N · Not activated"); the pill as above |
| under 720 px the search collapses to an icon that still opens search | NOT APPLICABLE | the window cannot be narrower than 1100 px |
| the Windows & desktops settings pane carries the window layout, with at most three counted buttons | COVERED | ui-tests/settings-mac-real.spec.mjs "Windows: gap, ignored apps, one list of shortcuts, snap areas and a refused save"; SET "every Settings pane shows at most three buttons before this Mac's values are read" |

## sidebar-nav.spec.mjs

| test | outcome | where |
|---|---|---|
| the sidebar lists Start, All tools, Activity, Favorites, the catalogue categories, then Settings | NOT APPLICABLE | the pages moved to the top bar (SH, first test); the groups are the Tools list: ui-tests/catalogue-real.spec.mjs "Tools lists the catalogue the API sends, in its groups, not the prototype's" |
| the title bar has no navigation; the brand sits in the sidebar head | NOT APPLICABLE | same |
| at W×H the shell fills the window around a full-height sidebar (each size) | NOT APPLICABLE | no full-height sidebar; sizes: ui-tests/reach.spec.mjs, ui-tests/new-look.spec.mjs "a very wide window is used…" |
| the sidebar widens a little on large displays and never past its cap | NOT APPLICABLE | same |
| at 900 and 390 px the sidebar is a labelled row and nothing overflows sideways | NOT APPLICABLE | the window cannot be narrower than 1100 px |
| each item opens its screen, becomes the one current item and names the screen in the title bar | PORTED | SHELL "the top bar opens each page and marks the one that is open…" (five pages, one current, nothing overflows) |
| a tool page leaves the title bar to its own header, however it was opened | PORTED | SHELL "a tool page: the crumb and Esc go back to its group; Esc is left alone while typing" (the crumb names the tool; pages that are not tools show no tool line) |
| ⌘2, ⌘, and ⌘1 move the current item | PORTED | SHELL, first test |
| ⌘1 and the OfficeKit mark go back to Start from All tools | NOT APPLICABLE | ⌘1 is All tools in the redesign and Home is its own tab (the shortcuts sheet says so; SHELL, the shortcuts test) |
| the Favorites count follows the starred tools | PORTED | SHELL "the star is in the Tab order and names what it does; a press adds and removes the favourite, and the count follows" |
| the footer reads … when the licence is active, checking, expired, none, locked (five tests) | NOT APPLICABLE | no footer; the state is in the ? menu's version row and the notice: SH ? menu test, L "each licence state says its approved words…" |
| with the catalogue failing, the fixed items still work and no category shows | PORTED | SHELL "with the catalogue failing the pages of the top bar still open and no group shows" |
| every sidebar item is a focusable control with a visible focus ring, in both themes | PORTED | FOCUS "buttons, tabs, a checkbox and a slider reached by the keyboard draw a focus ring, in both themes" (the five tabs, search, ?, Back) |
| starter favorites are added once and a removed favorite stays removed | NOT APPLICABLE | nothing is starred for a new user; Home suggests tools to star: ui-tests/home-real.spec.mjs "a new user: … with nothing added for them" |
| existing favorites are kept and the starters are added after them | NOT APPLICABLE | same; old favourites are kept: ui-tests/favourites-real.spec.mjs "favourites and recents from the old app show after the upgrade" |

## tools-page.spec.mjs

| test | outcome | where |
|---|---|---|
| the app opens on Tools with its heading, chips and every tool in rows by category | NOT APPLICABLE | the app opens on Home; Tools is a group list with one group open: ui-tests/catalogue-real.spec.mjs "Tools lists the catalogue the API sends, in its groups…" |
| the page shows no counted buttons | PORTED | SHELL "Tools: Grid and List switch the layout of the open group and add no counted button"; SH "the ? menu and the group list show no counted button" |
| old routes (home, tools, favorites, recents) open Tools at the matching section | NOT APPLICABLE | the old tab names are gone; ⌥F and ⌥R open Favorites and Recent (SHELL, the shortcuts test) |
| a category chip filters to that category, All and Favorites chips work, and the choice is remembered | COVERED, one GAP | ui-tests/search-real.spec.mjs "the filter on Tools narrows the open group only…", ui-tests/favourites-real.spec.mjs. Gap 8: the open group is not kept after a reload |
| Grid and List switch the layout, List adds the description line, and the choice is remembered | PORTED, one GAP | SHELL "Tools: Grid and List switch the layout…". Gap 8: the choice is not kept after a reload |
| hover shows the star and clicking it toggles the favourite; the keyboard does the same | PORTED, one GAP | SHELL "the star is in the Tab order…"; ui-tests/favourites-real.spec.mjs "starring, unstarring and reordering persist across a reload". Gap 4: Return and Space on the star do nothing |
| Favorites reorder by keyboard (Alt+Arrow) and the new order is saved | COVERED | ui-tests/favourites-real.spec.mjs "starring, unstarring and reordering persist across a reload" |
| an empty Favorites section says how to add one | COVERED | ui-tests/favourites-real.spec.mjs "no favourites: the Favorites page says how to add one" |
| Recent is hidden with no history and shows the last four tools with their time once there is some | PORTED | SHELL "Recent lists the tools opened, newest first, and is empty until one is"; ui-tests/favourites-real.spec.mjs "opening a tool makes it the first recent tool…". Changed: Recent is a list page, with no times and no limit of four |
| search keeps working: settings matches come first and Mac features say they open in Settings | COVERED | ui-tests/settings-search-real.spec.mjs "⌘K ranks settings by 1.0.190's list and opens Settings at the row"; SET "⌘K lists Mac features apart from settings…" |
| typing on the Tools page opens search with what was typed | PORTED | SHELL "typing on Tools starts a search with what was typed" |

## tool-layout.spec.mjs

| test | outcome | where |
|---|---|---|
| a tool shows one 42 px header row: All tools, the name and an info mark that holds the description | NOT APPLICABLE | the crumb line replaced it: ui-tests/catalogue-real.spec.mjs "… a tool's crumb goes back to its group" |
| All tools and Esc go back to Tools; Esc is left alone while typing | PORTED | SHELL "a tool page: the crumb and Esc go back to its group; Esc is left alone while typing" |
| pages that are not tools show no header row | PORTED | same test |
| the Screenshot editor puts its file, Undo, Redo and zoom in the header row and fills the window | NOT APPLICABLE | the redesigned editor: ui-tests/screenshot-real.spec.mjs, ui-tests/reach.spec.mjs "on a short window every tool of the image editor is in view" |
| Screenshot editor: 34 px Undo and Redo …, a 40 px tool rail … | NOT APPLICABLE | same |
| PDF editor: Undo and Redo are 34 px with 20 px curved arrows | NOT APPLICABLE | the redesigned editor: ui-tests/pdf-editor-real.spec.mjs |
| EMI: inputs and the answer in a 300 px left column, the whole schedule in one scroll area with fixed headings | NOT APPLICABLE | the redesigned calculators: ui-tests/calculators-real.spec.mjs |
| (each calculator): one big answer, no boxed cards, Copy only, nothing overflows at 900 px | NOT APPLICABLE | same; three buttons and no overflow per tool: ui-tests/new-look.spec.mjs "every tool opens with at most three buttons and nothing running off the side" |
| Simple interest: the unit menu sits beside Duration and the answer repeats no input | NOT APPLICABLE | same |
| invalid input still shows the error where the answer would be | COVERED | ui-tests/calculators-parity.spec.mjs "Compound interest: a rate of −100% is refused on this Mac, and the answer offers Copy alone" |
| under 900 px the calculator columns stack | NOT APPLICABLE | the window cannot be narrower than 1100 px |
| form tools keep a centred column of at most 760 px | NOT APPLICABLE | the redesign's widths: ui-tests/reach.spec.mjs "the rows of a group are full from edge to edge", ui-tests/new-look.spec.mjs "a wide window puts the file and its pages beside the choices…" |

## startup-navigation.spec.mjs

| test | outcome | where |
|---|---|---|
| navigation requested right after load opens its tool without waiting on any startup scope check | PORTED | SHELL "a tool asked for while the release profile is still unread opens once it is read, with nothing in the way"; ui-tests/startup-real.spec.mjs, both tests |
| the merged Activity destination opens from the top bar | PORTED | SHELL, first test; the page itself: ui-tests/activity-real.spec.mjs |
| startup reads the release profile and shows no private-beta marker outside a private-beta build | COVERED | ui-tests/licence-real.spec.mjs "the development profile runs the licence lock once /api/release answers; until then the state is checking" |

## startup-stability.spec.mjs

| test | outcome | where |
|---|---|---|
| the at-a-glance row does not move the tools when its numbers arrive | PORTED | SHELL "Home's tools do not move when this Mac's readings arrive" |
| a tool opened while the app is starting opens once it is ready | PORTED | SHELL "a tool asked for while the release profile is still unread…"; ui-tests/startup-real.spec.mjs "a tool asked for before the catalogue answers opens when it does" |
| a tool opened while the app is starting opens after the first-run tour closes | PORTED | SHELL "a tool asked for while the app is starting is the page the first-run tour closes back to". See the note under Gaps for a tool asked for after the tour began |
| a tool opened while the app is starting waits for first-run setup and then the tour | COVERED | ui-tests/setup-real.spec.mjs "setup opened from ?setup=auto leads into the tour when it is due, once" and "setup after activating from a tool page closes back to that tool, not Home" |

## focus-consistency.spec.mjs

| test | outcome | where |
|---|---|---|
| search fields focus their single outer border without an inner ring or layout shift | PORTED, one GAP | FOCUS "⌘K puts the caret in the search field, which keeps its size and draws no second ring, in both themes". Gap 10: the field shows no focus cue of its own |
| buttons, checkboxes and ranges retain visible keyboard focus | PORTED | FOCUS "buttons, tabs, a checkbox and a slider reached by the keyboard draw a focus ring, in both themes" |
| every allowed registry tool and shell screen uses a visible border-only text-field focus cue | PORTED, one GAP | FOCUS "every text field on Home, Settings and every tool shows its focus without changing size, in both themes" (every tool of the real catalogue, every Settings pane). Changed: the cue may be a ring, not only a border. Gap 7: date and time fields show none |

## action-dock-placement.spec.mjs

| test | outcome | where |
|---|---|---|
| PDF task controls use the shared bottom action dock at desktop and compact widths | PORTED, one GAP | BAR "no tool puts Choose or Select in the bottom bar; every bar label is whole, inside the window, and within three buttons" (every tool, both sizes); where the bar sits: ui-tests/reach.spec.mjs "the action has one place, over the right edge of the work, and never scrolls away". Gap 6: the bar's status line is not a live region. The 390 px half is not applicable |

## action-icons.spec.mjs

| test | outcome | where |
|---|---|---|
| dynamic action icons preserve labels, updates and quiet actions | NOT APPLICABLE | the old `officekitActionIcon` helper is gone; the bar's buttons are text with a key hint |
| registered tool actions share icon geometry in both themes | NOT APPLICABLE | same; drawings per tool: ui-tests/new-look.spec.mjs "every tool has a drawing or an icon…" |

## persistent-tool-actions.spec.mjs

| test | outcome | where |
|---|---|---|
| Activity monitors background work and combines recent results with saved history | COVERED | ui-tests/activity-real.spec.mjs "running and finished runs: progress, badge, strip, Cancel, Continue in background and Return to tool"; saved results: ui-tests/history-real.spec.mjs |
| all allowed tool routes have persistent actions and browsing screens have no empty bar | PORTED | BAR, both tests ("the pages that are not tools show no action in the bar") |
| no tool puts Choose or Select in the bottom bar, and no bar label is cut off | PORTED | BAR, first test |

## shared-result-placement.spec.mjs

| test | outcome | where |
|---|---|---|
| shared computed, text and binary result actions follow their complete output | NOT APPLICABLE | the old `officekitPublish…Result` helpers put Copy and Download under each result; results now act from the bar (BAR; ui-tests/reach.spec.mjs) |

## design-consistency.spec.mjs

| test | outcome | where |
|---|---|---|
| every available screen shares control sizing and primary action color | NOT APPLICABLE | measured the old stylesheet's classes; the redesign's look is ui-tests/new-look.spec.mjs |
| stt floating hud dismisses via Esc button, Done button, and Escape key | NOT APPLICABLE | the new window has no floating dictation panel (nothing in ui/ draws one); dictation is ui-tests/dictation-real.spec.mjs |
| typing 'pd' in tool gallery search displays pdf tools even if another category was active | COVERED | ui-tests/search-real.spec.mjs "the filter on Tools narrows the open group only; ⌘K is the search that looks everywhere" |
| studio pages keep All Tools selected in the six-row sidebar and workspace initializes storage | NOT APPLICABLE | no sidebar; Storage: ui-tests/storage-real.spec.mjs |
| gallery tool rows open target tool views when clicked | COVERED | ui-tests/catalogue-real.spec.mjs "every tool of the real catalogue is on a group page, or opens the page it folded into" |

## theme-dark-mode.spec.mjs

| test | outcome | where |
|---|---|---|
| the ? menu switches Light, Dark and Auto, marks the choice, and Auto follows the system | PORTED | SHELL "Appearance in the ? menu switches Light, Dark and Auto, and the choice is kept after a reload" |
| every registered tool destination opens with the dark app palette | COVERED | ui-tests/new-look.spec.mjs "every tool opens with at most three buttons and nothing running off the side (…, dark)"; readable ink: ui-tests/window-glass-real.spec.mjs |

## theme-dark-washes.spec.mjs

| test | outcome | where |
|---|---|---|
| in dark mode every light wash with an opacity suffix is dark | NOT APPLICABLE | checked the old stylesheet's utility classes, which the new window does not load |
| the English translation card is dark with readable text in dark mode | NOT APPLICABLE | old dictation markup; ink against its surface in both themes: ui-tests/window-glass-real.spec.mjs "… every ink reads" |

## update-banner.spec.mjs

| test | outcome | where |
|---|---|---|
| a found update shows the banner with one counted button, and Update… opens the dialog | COVERED | ui-tests/help-real.spec.mjs "an update found at launch lights the ? dot and the notice; Update… downloads, verifies and installs it"; no button in the notice: SUP "the update notice has one way forward…" |
| × hides the banner for that version only; a newer version brings it back | PORTED | SUP "the update notice has one way forward, and × hides it for that version only: a newer version brings it back" (help-real held only the first half) |
| no banner while the app is not activated, or when it is up to date | COVERED | ui-tests/help-real.spec.mjs "a locked Mac checks for no updates and the ? menu offers none"; U "at launch nothing shows when OfficeKit is up to date or the update server cannot be reached" |
| a banner already showing hides when the app locks | PORTED | SUP "an update notice already showing goes when the Mac locks, and a locked Mac asks for none on return" |
| the app checks again on focus only when the last check is over an hour old | PORTED | SUP "coming back to the window checks for an update only when the last check is over an hour old" |

## support-send-report.spec.mjs

| test | outcome | where |
|---|---|---|
| the dialog explains what is sent and shows no more than three buttons | COVERED | S "the dialog sends reports, says what is sent, and offers no local drafts"; ui-tests/help-real.spec.mjs "Help & feedback lists this Mac's reports and sends a new one through the shell" (three buttons) |
| testimonial permission is explicit and unchecked by default | COVERED | ui-tests/help-real.spec.mjs "a testimonial needs a display name before publication is allowed"; S "a testimonial carries its display name and its own permission…" |
| a report is sent and answered with a reference | COVERED | ui-tests/help-real.spec.mjs "Help & feedback lists this Mac's reports and sends a new one through the shell" (the exact draft sent); S "a report is sent through the shell with only what was typed" |
| a failed send keeps the text and offers Try again | COVERED | same help-real test; S "a send that fails keeps the text and turns the button into Try again" |
| My reports lists sent reports newest first with their status, loaded on open | PORTED | SUP "My reports with nothing sent says so and leads back to a new report; reports show newest first, a hostile title as text"; S "My reports is a tab of the dialog, loads on open, and writes a hostile title as text" |
| My reports with nothing sent offers to write a report | PORTED | same SUP test |
| a sent report appears in My reports straight away | PORTED | SUP "a report that was just sent is in My reports straight away, with its reference" |

## crash-notice.spec.mjs

| test | outcome | where |
|---|---|---|
| nothing appears when the last run ended normally | COVERED | S "no notice when the last run ended normally, when the shell cannot say, or with no desktop shell" |
| a crash shows the notice with two buttons and the restart switch | COVERED | ui-tests/help-real.spec.mjs "the crash notice shows what the shell recorded and sends only that, through Help & feedback"; S "a crash opens the notice with the facts, what is sent, and the restart switch when it is off" |
| with restart already on the switch is left out | COVERED | S "with the restart switch already on the checkbox is left out and the text says it reopened" |
| Send report files a bug and ends on a single Done button | COVERED | S "Send report files one bug with only the version, macOS and time, then offers Done"; the same help-real test |
| a failed send offers Try again, and Not now sends nothing | COVERED | ui-tests/help-real.spec.mjs "Not now dismisses the crash notice; a failed send says so and offers Try again" |

## crash-report-action.spec.mjs

| test | outcome | where |
|---|---|---|
| crash report copy succeeds without sending anything and keeps details collapsed by default | COVERED | S "the failure sheet offers one copy path, keeps the technical details folded, and writes both as text" and "Copy diagnostic details copies the summary and the trace and says nothing was sent" |
| crash report clipboard denial gives manual-copy recovery without a false success | COVERED | S "a refused clipboard is said in words and the details stay for copying by hand" |
| crash dialog actions remain inside a narrow window | NOT APPLICABLE | 390 px; the window cannot be narrower than 1100 px. Three buttons: S "no support screen shows more than three buttons" |

## app-tour.spec.mjs

| test | outcome | where |
|---|---|---|
| Top bar: no microphone shortcut, no tour button, Activity beside Tools, the tour is in the ? menu | COVERED | SH "the top bar holds the five tabs, Get a key, search and ?, … and nothing that was removed"; SHELL "Take the tour, Keyboard shortcuts and Report a problem open from the ? menu…" |
| Activity tab renders simplified clean empty state | COVERED | ui-tests/activity-real.spec.mjs "nothing has run yet: no sample tasks, no badge, the empty card" |
| App Tour end-to-end walkthrough covering Privacy, STT, System Rights, Window HUD, Storage, and Activity | COVERED | S "the tour has seven steps, each written as text, and ends on Get Started"; ui-tests/setup-real.spec.mjs "every tour step outlines what it speaks of and keeps its card on top, also when the window changes size" (all seven steps in a browser) |
| every tour step keeps its card on top, its outline on the target and the app visible behind it | COVERED | the same setup-real test |
| Auto-start flow: triggers on fresh install, re-triggers on version update, respects user preference | COVERED | ui-tests/setup-real.spec.mjs "the tour starts by itself on 1.0.190's rule and remembers it was seen and Don't show on start"; the rule itself (a new minor version shows it again, a patch does not) is 1.0.190's own code, held by tests/app-help.test.mjs "the tour code is asked its auto-start rule, and a change stops the build by name" |

## first-run-setup.spec.mjs

| test | outcome | where |
|---|---|---|
| setup asks for access first and the model download comes last | COVERED | ui-tests/setup-real.spec.mjs "setup reads access, starts from what is on, applies the tools on leaving that step, downloads the chosen model and marks itself done"; eight models, the recommended one chosen: SETUP "the model step offers the eight models…" |
| setup lets the user pick a model and downloads it on the last step | COVERED | the same setup-real test |
| a slow download carries on in the background after setup is finished | PORTED | SETUP "a download left running shows its progress, survives Finish, and setup opened again offers Finish, not a second download" |
| skipping the model finishes setup without a download | PORTED | SETUP "the model step offers the eight models with the recommended one chosen; Skip for now downloads nothing and marks setup done" |
| coming back to the model step while it downloads offers Finish, not a second download | PORTED | SETUP "a download left running…" |
| the model list keeps its scroll position and focus while the download is polled | GAP | Gap 11 |
| in a short window the setup buttons stay in view and the list is not cut at its edges | NOT APPLICABLE | 520×460; the window cannot be smaller than 1100 px wide |
| the access step lists what each permission is needed for and allows one by one | PORTED | SETUP "the access step says what each access is for, asks macOS one at a time, and shows Allowed with nothing to press" |
| a permission macOS already allowed shows Allowed with nothing to click | PORTED | the same SETUP test |
| finishing turns on only the tools whose access was granted, then the tour waits for setup | PORTED | SETUP "the tools follow the access: one whose access is missing cannot be switched on, and leaving the step applies the rest"; the tour after setup: ui-tests/setup-real.spec.mjs "setup opened from ?setup=auto leads into the tour when it is due, once" |
| a speech shortcut chosen in setup before the model is ready shows as on in Settings, waiting for the model | PORTED | SETUP "Speech to text switched on in setup before a model is on this Mac shows as on in Settings, waiting for the model, and in setup run again" |
| setup run again starts from what is on now, with the real shortcut keys | PORTED | SETUP "setup run again starts from what is on now, with the keys this Mac has" |
| an audio tool whose microphone access is missing lists it in the setup checklist with one row action | COVERED | ui-tests/audio-real.spec.mjs "missing setup shows the steps; Download and Allow call the native commands" |
| after a refusal the setup row opens System Settings instead of asking again | PORTED | SETUP "an audio tool whose microphone was refused: the setup row opens System Settings instead of asking again" |
| the speech model Download button stays inside its card | NOT APPLICABLE | an attribute of the old markup |

## Gaps

Licence first. None lets a paid action run: the sidecar and the native gate still refuse.

1. **Check link in Shrink or convert media is not held on a Mac without a key (licence).** Old assertion (locked-app.spec.mjs, "Open Media Toolkit … opens the activation modal, not the paid panel"): nothing of the paid panel could be used. New: ui/wire/media.js:489 runs `checkLink()` with no `gate`, so the window posts the typed address to `/api/media-import-previews` (ui/wire/media.js:114). The sidecar refuses, and the page then says "The link could not be previewed." instead of asking to activate. Choose files on the same page is held (ui/wire/media.js:485). It matters because the user is told the link is bad when the real reason is the licence, and the window sends a paid request it knows will be refused.
2. **While the licence is still being checked, paid tools already say they need a key (licence).** Old assertion (locked-app.spec.mjs, "checking: neutral banner and badge, no Locked chips yet…"): no Locked chip until the answer came. New: `unlocked()` (ui/proto/core.js:142) is false while `checking`, so `canRun` (core.js:144) marks every paid tool: the group line "These need a key. Open any to look.", "Needs a key" on search rows (ui/look/look.js:251), the lock line on the tool page (ui/proto/render.js:46) and "Activate to …" in the status. A paying user sees this at every launch until the check answers. Same root as Node gap 3 (Buy now shown while checking).
3. **The License page offers Buy now to an activated Mac (licence).** Old assertion (licensing-screen.spec.mjs, "an activated app shows no Buy entries"). New: `renderUnlock` (ui/proto/parity-pages.js:274-281) hides Buy now only for a private beta (`PG.lic.noBuy`), not when `st.lic==='active'`. Low today: no control on screen opens this page (`unlockpage`, ui/proto/main.js:82, has no caller), so it shows only if something links to it later.

Keyboard and screen reader:

4. **Return and Space on a tool's star do nothing.** Old assertion (tools-page.spec.mjs, "hover shows the star and clicking it toggles the favourite; the keyboard does the same"). New: the star is `role="button" tabindex="0"` (ui/look/look.js:38, ui/proto/core.js:400) and only a click toggles it (core.js:404). ui/data/keys.js gives Return and Space to controls without a tabindex and leaves this one alone (keys.js:12, 27). A keyboard or VoiceOver user reaches the star, is told it is a button, and cannot press it.
5. **The ? button does not say its menu is open.** Old assertion (app-chrome.spec.mjs, the ? menu test): `aria-expanded="true"` while open. New: `helpMenu()` (ui/proto/parity-fix-app.js:13) only switches the menu's class; `#helpbtn` has no `aria-expanded` or `aria-haspopup`. VoiceOver reads "Help, button" with no state.
6. **The action bar's status line is not announced.** Old assertion (action-dock-placement.spec.mjs): the dock's status was `aria-live="polite"`. New: `<span class="status" id="status">` (dist-ui/index.html) has no live region or status role, so "Merged 2 files", "Checking…" and errors written there are not read out.
7. **Date and time fields show no keyboard focus.** Old assertion (focus-consistency.spec.mjs, "every allowed registry tool … uses a visible … focus cue"). New: `.pl-in:focus-visible` (ui/look/look.css:493) is the only cue, and WebKit does not match `:focus-visible` on a date or time input (measured after Tab and after a click: no outline, no ring, on the field or its box). Seen on Working days (the holiday date) and Work hours (each shift's date and times). WebKit still highlights the day or hour being edited inside the field.

Behaviour:

8. **Tools forgets Grid or List and the open group after a reload.** Old assertions (tools-page.spec.mjs, "… and the choice is remembered", twice). New: both live only in memory (`st.tview`, ui/proto/core.js:405; `st.cat`, ui/look/look.js:115); after a restart Tools opens in Grid on the first group.
9. **After Esc closes ⌘K the window's keys can stop answering.** Seen while porting the shortcuts test (1 run in 3): `closePal()` (ui/proto/core.js:631) hides the search without moving focus, focus stays in the hidden field, and the key handler then treats every key as typing (ui/proto/parity-fix-app.js:165, 171), so ⌥F, ⌥R and type-to-search do nothing until the page is clicked. The ported test clicks the page first.
10. **The ⌘K field has no focus cue (low).** Old assertion (focus-consistency.spec.mjs, "search fields focus their single outer border…"): the box took the focus colour. New: `.pal input{outline:0}` (ui/proto/base.css:595) and its box does not change. The field is the only one in the panel and always has the caret.
11. **Setup loses the keyboard focus and the scroll position while a model downloads.** Old assertion (first-run-setup.spec.mjs, "the model list keeps its scroll position and focus while the download is polled"). New: each status poll redraws the whole dialog (`pgRefresh()` → `setup(setupStep)`, ui/proto/parity-pages.js:41-42). Measured: Finish, focused, is replaced by a new button and focus falls to the page; the dialog body scrolled to 48 px is back at 0. A keyboard user has to Tab back to Finish every second or so, and on a short window the list jumps to the top.

Seen while porting, not asserted by an old test: a tool asked for (launcher, deep link) while the tour is already showing is dropped when the tour closes, because `tourEnd()` returns to the page the tour started on (ui/proto/parity-fix-app.js:213).

## Still parked

agent-settings, general-settings, global-desktop-settings, main-window-glass, network-diagnostics, new-system-tools, settings-layout-audit, storage-cleaner, system-metrics, system-overview, window-layout.
