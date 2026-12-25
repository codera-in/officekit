# Parked browser spec migration: shell, settings, licence, support and system

Every test of the parked Playwright specs in this batch (`legacy/ui-tests/`) gets one outcome: COVERED (a live test already holds it), PORTED (a new browser test in `ui-tests/*-parity.spec.mjs`), NOT APPLICABLE (what replaced it is named) or GAP (the new window does not do it; nothing was changed). A parked file is deleted once every test in it has an outcome. Gaps already listed in `node-shell-settings-security.md` are cited as "Node gap N", not repeated.

Short names: **CSP** ui-tests/csp-parity.spec.mjs · **LIC** ui-tests/licence-parity.spec.mjs · **L** tests/app-licence-parity.test.mjs · **S** tests/app-support-parity.test.mjs · **U** tests/app-updates-parity.test.mjs · **SHELL** ui-tests/shell-parity.spec.mjs · **FOCUS** ui-tests/focus-parity.spec.mjs · **BAR** ui-tests/actionbar-parity.spec.mjs · **SUP** ui-tests/support-parity.spec.mjs · **SETUP** ui-tests/setup-parity.spec.mjs · **SETTINGS** ui-tests/settings-parity.spec.mjs · **SYSP** ui-tests/system-parity.spec.mjs · **SH** tests/app-shell-parity.test.mjs · **SET** tests/app-settings-parity.test.mjs · **SYS** tests/app-system-parity.test.mjs.

Status: complete. Every parked file in this batch has been classified and removed.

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
| skipping the model finishes setup without a download | PORTED | SETUP "the model step offers the eleven models with the recommended one chosen; Skip for now downloads nothing and marks setup done" |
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

## general-settings.spec.mjs

| test | outcome | where |
|---|---|---|
| each category shows its own settings: setup in General, model in Dictation, permissions in Permissions | COVERED | ui-tests/settings-general-real.spec.mjs "General shows this Mac's startup, appearance, Finder and setup, and saves each change"; ui-tests/settings-dictation-real.spec.mjs "opens on this Mac's dictation settings, never the sample" and "Permissions are read from macOS; Allow asks macOS and reads again" |
| General › Appearance sets the theme, the same preference as the ? menu | COVERED | ui-tests/settings-general-real.spec.mjs "Theme is remembered as 1.0.190 kept it, and the ? menu shows the choice"; SHELL "Appearance in the ? menu…" |
| Finder: Open in OfficeKit is a General switch that installs and removes the Quick Action | COVERED | settings-general-real "General shows this Mac's startup, appearance, Finder and setup, and saves each change" |
| Restart after a crash is an off-by-default switch under Open at login and adds no button | COVERED | same test; the count: SET "every Settings pane shows at most three buttons before this Mac's values are read" |
| a failed Restart after a crash change stays off and says why on its own row | COVERED | same settings-general-real test (the refused change) |
| Allow asks macOS and the row turns into Allowed | COVERED | settings-dictation-real "Permissions are read from macOS; Allow asks macOS and reads again" |
| Calendar reads its real status and Allow asks macOS | COVERED | same test |
| a Calendar permission already allowed shows Allowed with no button | PORTED | SETTINGS "Permissions: a refused microphone opens System Settings instead of asking; an access already allowed has nothing to press" |
| a denied microphone offers Open System Settings instead of Allow | PORTED | same SETTINGS test (`dictation_open_permission_settings {kind:'microphone'}`) |
| switches are saved at once in their own categories and blocked until their access is allowed | COVERED | ui-tests/settings-mac-real.spec.mjs "a switch that needs a missing permission saves nothing when clicked" and its Clipboard, Launcher and Windows tests; the dictation switch: same SETTINGS test |
| the shortcut keys shown are the saved ones | COVERED | settings-mac-real "Clipboard & snippets shows this Mac's settings…", "Launcher: switches, checks, password rules and filter keys" |
| a Mac with Window layouts already on shows the switch on | COVERED | settings-mac-real "Windows: gap, ignored apps, one list of shortcuts, snap areas and a refused save" |
| Window layouts links to the Window layout card in the same pane, where its shortcuts are set | NOT APPLICABLE | the Windows pane is one list of layouts with their shortcuts; there is no second card to link to |
| a switch whose access is missing is disabled and says where to allow it | COVERED | settings-mac-real "a switch that needs a missing permission saves nothing when clicked"; SETTINGS Permissions test ("Needs Microphone · allow it in Permissions") |
| changing the model downloads it in the background and keeps the choice | PORTED | SETTINGS "Dictation: a model that is not on this Mac is chosen, downloaded in the background and shown with its progress; the choice is kept" |
| after a switch to Whisper the spoken language can be chosen and the details follow | PORTED | SETTINGS "Dictation: a model already on this Mac is switched to with no download, and Whisper lets the spoken language be chosen" |
| a model already on this Mac switches with no download | PORTED | same test |
| switching the model turns the shortcut off for the change and back on after | PORTED | SETTINGS "Dictation: with the shortcut on, changing the model turns it off for the change and back on after" |
| a slow download shows its progress in the model row and can be left running | PORTED | SETTINGS "…downloaded in the background and shown with its progress…" (40%); left running: SETUP "a download left running shows its progress, survives Finish…" |
| a model that is not on this Mac offers Download | PORTED | same SETTINGS test. Changed: choosing the model starts the download; there is no separate Download press |
| a Mac that has not run setup says so and offers to run it | PORTED | SETTINGS "a Mac that has not run setup says so in General and Run setup opens it" |
| every category stays within the three-button limit, and the list groups OfficeKit and Mac features | COVERED | SET "every Settings pane shows at most three buttons before this Mac's values are read"; with values read: each settings-*-real test and SETTINGS assert `buttonCount` ≤ 3 |
| every settings control on screen is covered by an entry in the shared settings list | COVERED | SET "every setting in the list belongs to a pane the new Settings has, so search drops none"; ui-tests/settings-search-real.spec.mjs "every entry in the list opens its pane from the launcher, and the row is found" |
| ⌘K finds a setting by its extra words and Enter opens Settings at that row | COVERED | settings-search-real "⌘K ranks settings by 1.0.190's list and opens Settings at the row"; SET "settings search finds a setting by its label, its extra words and its help…" |
| ⌘K lists Mac features, then four settings and "Show all", then tools | COVERED | SET "⌘K lists Mac features apart from settings: features first, then at most four settings and "Show all N settings"" |
| the tool catalogue labels Mac features and its search lists matching settings first | COVERED in part, one GAP | search: typing on Tools opens ⌘K (SHELL "typing on Tools opens search"), which lists features and settings first (SET test above). Gap 15: a tile that opens Settings does not say so |
| the last category opened is remembered, and a removed page opens its category | PORTED | SETTINGS "the pane last opened is the one Settings opens on after a restart"; a removed page: SET "Global Launcher in the catalogue opens Settings › Launcher, as 1.0.190 did" |
| opening Settings at a row scrolls to it, highlights it and focuses its control | PORTED, one GAP | SETTINGS "a setting opened from search is brought into view and picked out, then the mark goes". Gap 12: the control does not take the focus |
| Settings › Ergonomics has a status line, one row per reminder and no counted buttons | COVERED | ui-tests/settings-ergonomics-real.spec.mjs "Ergonomics shows the live reminder line and this Mac's reminders, and saves each change" |
| each ergonomics catalogue entry opens Settings at its own row, and browsing the catalogue leaves them out | COVERED | ui-tests/ergonomics-real.spec.mjs "opens on this Mac's reminder settings, never the sample, with the entry's row picked out". The focus on the row's control: gap 12 |
| first time is decided from the saved file, and an earlier install carries over once | PORTED | SETUP "first time is decided from the saved file, and an earlier install's setup carries over once" |

## global-desktop-settings.spec.mjs

| test | outcome | where |
|---|---|---|
| browser mode explains the card is desktop only and disables its controls | NOT APPLICABLE | the new window ships only inside the desktop shell; a browser with no shell is a developer view (see the note under Gaps) |
| desktop card shows defaults, saves toggles and guides Accessibility | COVERED | settings-mac-real "Clipboard & snippets shows this Mac's settings and recent clips; changes save to the store or the shell" and "a switch that needs a missing permission saves nothing when clicked" |
| the clipboard and snippets block shows at most three buttons, also while paused and with the skip list open | PORTED | SETTINGS "Clipboard: pausing shows until when…" and "Clipboard: the panel opens on Text…" (`buttonCount` ≤ 3 paused and with the list open) |
| the pause banner shows the end time, resumes early and keeps the saved clips | PORTED | SETTINGS "Clipboard: pausing shows until when, Resume ends it early, and the saved clips stay; Until I resume has no end time" |
| until I resume pauses without an end time and says so | PORTED | same test |
| the panel opens on a chosen filter and defaults to Text | PORTED | SETTINGS "Clipboard: the panel opens on Text until another filter is chosen, and the apps to skip are saved as they are chosen" |
| snippets panel switch releases its shortcut through the native command | COVERED | settings-mac-real Clipboard test (the snippets switch through `global_desktop_configure`) |
| recording a shortcut saves it and a duplicate is rejected with a message | COVERED | settings-mac-real Clipboard test (record) and Windows test ("⌃⌥X is used by Center.") |
| the global launcher is its own page with a launcher switch and a shortcut that can be recorded | COVERED | settings-mac-real "Launcher: switches, checks, password rules and filter keys" |
| show in results and the quick-result switches save separately | PORTED | SETTINGS "Launcher: a result kind and a quick answer save separately; a filter key is recorded, and one already taken is refused" |
| Settings › Launcher shows at most three buttons (shortcut, change key, reset) | PORTED | same test (`buttonCount` ≤ 3) |
| launcher filter keys: pick a filter, record a key, refuse a clash and reset | PORTED | same test (record, the shell's refusal shown, the old key kept); reset: settings-mac-real Launcher test |
| skipped apps save as they are chosen and the bundle-id box stays in step | PORTED, one GAP | SETTINGS "Clipboard: the panel opens on Text…" (add by bundle id, remove, saved each time). Gap 13: no list of installed apps to choose from |
| skipped apps and retention validate before saving and autosave when valid | PORTED | same test ("not a valid app id", nothing sent); retention: settings-mac-real Clipboard test |
| window manager section is disabled in the browser | NOT APPLICABLE | as the first row |
| window manager toggles, gap and skipped apps save through the native command | COVERED | settings-mac-real "Windows: gap, ignored apps, one list of shortcuts, snap areas and a refused save" |
| window shortcuts can be recorded, cleared, conflict-checked and reset | COVERED and PORTED | same test (record, "is used by", clear); reset: SETTINGS "Windows: Reset to default shortcuts puts the layout keys back and leaves the clipboard and launcher keys alone" |
| the clipboard page and the launcher page have no horizontal overflow at phone width | NOT APPLICABLE | the window has a minimum size and no phone layout; at 1100 px: SETTINGS "every Settings pane lays out cleanly…" |

## agent-settings.spec.mjs

| test | outcome | where |
|---|---|---|
| Settings opens from the top bar and keeps its item selected | COVERED | SHELL "the top bar opens each page and marks it; ⌘1, ⌘2 and ⌘, do the same" |
| the skill installs for every ticked agent and then reports installed | COVERED | ui-tests/settings-agents-real.spec.mjs "AI agents shows this Mac's skill, helper, groups and folders, and saves each change" |
| only the ticked agent gets the skill | PORTED | SETTINGS "AI agents: only the ticked agent gets the skill" |
| an agent that is not on this Mac is skipped, and a foreign skill is never overwritten | PORTED | not on this Mac: settings-agents-real, same test; foreign: SETTINGS "AI agents: a skill with another author under the same name is said, cannot be ticked and is never a target" |
| MCP tabs show a copy-ready config for the bundled helper and copy it | PORTED, one GAP | SETTINGS "AI agents: Copy copies the setting of the app that is shown". Gap 14: the arrow keys do not move between the app tabs |
| tool groups save immediately and every group off is a valid choice | PORTED | SETTINGS "AI agents: every group off is a choice that saves; a failed save puts the switch back and says why; folders keep the groups" |
| a failed save reverts the switch and explains why | PORTED | same test; also settings-agents-real "a refused group change says why and keeps the saved groups" |
| changing folders saves them and keeps the chosen tool groups | PORTED | same SETTINGS test (the whole saved object, then Show output folder) |
| outside the desktop app Settings explains instead of failing silently | NOT APPLICABLE | the new window ships only inside the desktop shell (see the note under Gaps) |

## settings-layout-audit.spec.mjs

| test | outcome | where |
|---|---|---|
| the layout audit reports a row button whose label overflows | PORTED | SETTINGS "every Settings pane lays out cleanly: no row, heading or label wider than its box, no control over its row's text" (its last step squeezes a link and expects the report) |
| every Settings category lays out cleanly · light and dark · three widths (6 tests) | PORTED | same test, all eleven panes, at 1440 and 1100 px. Not ported: the theme and the 900 px width; neither changes a size in the new sheet, and the window's minimum is above 900 |
| Dictation › Transcript history: heading on top, then two full-width rows (6 tests) | NOT APPLICABLE | that card was the old markup's; the new Dictation pane is rows in cards, checked by the test above |
| Dictation › Custom key combination: the button is as wide as its label (6 tests) | NOT APPLICABLE | the custom shortcut is a key field, not a button; recording it: settings-dictation-real "a custom shortcut is recorded with 1.0.190's rules…" |

## window-layout.spec.mjs

| test | outcome | where |
|---|---|---|
| window layout menu drives fullscreen, monitor movement, and drag snap preferences | COVERED in part | the layouts and their shortcuts applied to this window (`window_snap`), snap while dragging saved in the shell: settings-mac-real "Windows: gap, ignored apps, one list of shortcuts, snap areas and a refused save". NOT APPLICABLE: the top-bar layout menu and its local-storage switch were replaced by Settings › Windows, saved through `global_desktop_configure` |
| edge preview reports the layout while the window is dragged near a screen edge | COVERED | same test ("Pause to snap left half", then hidden) |
| shortcut pills record a new key in place, refuse a used key, and reset to Rectangle defaults | COVERED and PORTED | same test (record, "⌃⌥X is used by Center.", clear); reset: SETTINGS "Windows: Reset to default shortcuts…" |

## network-diagnostics.spec.mjs

| test | outcome | where |
|---|---|---|
| Enter on one host runs DNS and then ping, with one Copy report button | COVERED | ui-tests/developer-real.spec.mjs "Network: Check runs DNS and a ping, then offers Copy report (the 1.0.190 report) and Check again" |
| a host that does not exist skips ping and says why; an invalid host asks again without a request | COVERED and PORTED | developer-real "Network: a host that does not exist skips the ping; an IP skips DNS; bad options stay on this Mac"; the invalid host: SYSP "Network: a DNS record is shown as text, and a host that is not a host name is refused with nothing sent" |
| an IP address is pinged without a DNS lookup, and record text stays text | PORTED | the IP: developer-real, same test; the record: SYSP, same test (`<img …>` shown as text, no image made) |
| This Mac loads on open with the active connection first and one Copy all button | PORTED | SYSP "Network › This Mac: the connection in use first with its address and router, the others closed until asked, and only this Mac is read" |
| the real local API answers This Mac without sending anything off the machine | COVERED | ui-tests/developer-backend.spec.mjs "Network diagnostics › This Mac: the interfaces this Mac reports, read on the open" |

## system-overview.spec.mjs

| test | outcome | where |
|---|---|---|
| opens fully loaded from the real local API with one button and no Load, Show or Refresh | COVERED | SYS "System overview loads on open with one counted button and no Show, Load or Refresh control"; ui-tests/system-tools-real.spec.mjs "System overview reads this Mac with 1.0.190's tiles, apps, suggestions and summary, and no sample data" |
| tiles, table, suggestions and This Mac match the approved mock | PORTED | SYSP "System overview on a laptop with a nearly full disk: the battery tile, two suggestions with the way to Storage, Energy order, and a summary with the four readings". Changed on purpose: no "load", "swap" or "pressure" shorthand (system-tools-real asserts their absence), and the battery line has no cycle count |
| the battery tile is hidden on a Mac without a battery, and passing checks show ticks | PORTED | SYSP "System overview on a Mac with room on its disk: the disk check passes with a tick and is not counted as a suggestion"; the hidden tile also in system-tools-real |
| sorting by Memory and Energy asks the API for that order; Quit shows on hover and asks first | PORTED | Energy: SYSP laptop test; Memory and Quit: system-tools-real, same test. Changed: Quit is always shown on an app macOS lets OfficeKit quit (ui-tests/start-real.spec.mjs "Quit shows only on apps macOS lets OfficeKit quit") |
| Copy summary copies This Mac and the four tile values, never app names | PORTED | SYSP laptop test |
| System Information and CPU & Memory Overview both open the System overview | COVERED | SYS "System Information and CPU & Memory Overview both open the one System overview page"; system-tools-real "About this Mac is one tool: both old names find it once…" |

## system-metrics.spec.mjs

| test | outcome | where |
|---|---|---|
| network rates appear in System Stats and are sent to the persistent menu-bar adapter | PORTED | SYSP "menu-bar meters with every stat on: one drawer each, in order, with this Mac's readings and nothing dictated". The System Stats cards became Home's This Mac strip: ui-tests/start-real.spec.mjs "Start shows this Mac's readings, not the prototype's". The parked spec expected "SSD 3.4%"; the shipped 1.0.190 code already rounds to a whole per cent |
| only the menu bar stats that are switched on get a drawer | COVERED | ui-tests/native-real.spec.mjs "menu-bar meters: only the switched-on drawers get real readings, every 5 s, every 2 s on Start" |

## new-system-tools.spec.mjs

| test | outcome | where |
|---|---|---|
| Applications checks on open and lists apps with size, last use and leftovers; one counted button | PORTED | SYSP "Applications: sizes, last use and leftovers on open; an app with its own uninstaller opens it; two apps are named once and moved by id" |
| ticking two apps names them in the confirmation and moves them with opaque ids only | PORTED | same test (the plan body, `application_removal_apply {planId}`, the link to Restore from Trash) |
| Startup items loads on open by scope and a switch applies at once; no counted buttons | COVERED | system-tools-real "Startup items load on open, switch through startup_item_set and go back when macOS refuses"; SYS "Startup items reads the list on open, groups it by who it starts for, and has no button of its own" |
| a refused startup switch goes back and says why | COVERED | same system-tools-real test; SYS "a startup switch moves at once, keeps the answer on success and goes back on failure" |
| Security check reads on open, shows 5 of 6 and opens the Firewall pane; no counted buttons | COVERED | system-tools-real "Security check reads on open, counts as 1.0.190 did and opens only the panes it may" |
| switching between the three pages and Storage shows one page at a time | NOT APPLICABLE | each tool is its own page in `#v-tool`; one page at a time is how the shell draws (SHELL "a tool page: where you are, and Esc goes back") |

## storage-cleaner.spec.mjs

| test | outcome | where |
|---|---|---|
| opens on the last result with the disk bar, the headline and safe groups pre-selected | COVERED | ui-tests/storage-real.spec.mjs "Storage opens on the last check, deletes ticked caches only after 1.0.190's one confirmation, and shows what was kept"; a mixed group and the developer groups: SYSP storage tests |
| the app tour marks the title this page keeps for itself | NOT APPLICABLE | the new tour points at the top bar and Home, not at tool pages (S "the tour…" tests) |
| Review expands a group in place; recent items start unticked and the button follows the selection | PORTED | SYSP "Storage: Review opens a group in place: a folder in use cannot be ticked, Show in Finder names the item, and the button follows what is ticked" |
| duplicates keep one copy of every set and similar photos are never pre-selected | COVERED | storage-real "Find duplicate files opens on its group: one copy always kept…", "Find similar photos opens a set: the sharpest is kept…"; ui-tests/storage-backend.spec.mjs |
| a mixed cleanup asks once, frees the caches, and Empty Trash asks first | COVERED | storage-real "Storage opens on the last check…" and "your files go to the Trash without a sheet; Empty Trash asks, then empties through the shell" |
| caches only: Free N, a Delete confirmation, and no Empty Trash after | COVERED | storage-real "Storage opens on the last check…" (the bar goes after the result) |
| Docker prunes its own build cache: confirmed, and said on its row | PORTED | SYSP "Storage: Docker clears its own cache: asked first, sent by id, and its row says it cannot be put back" |
| with no earlier result the check starts on open, streams results, and Stop is a link | COVERED | storage-real "with no earlier check one starts on open; cache folders can be freed early, your files wait for the end" |
| after the fast pass the caches can be freed while the rest of the disk is checked | COVERED | same test |
| developer devices and Claude session history are listed unticked, warn when ticked, and System Data is read-only | PORTED | SYSP "Storage: developer devices and Claude session history start unticked and warn when ticked; other system data is closed and cannot be ticked" |
| the Space map opens folders, goes back by the path or Backspace, and reveals a folder | PORTED | SYSP "Storage › Space map: a folder opens, the path and Backspace go back, and Show in Finder names the folder of that check" |
| Stop cancels a running check without changing anything | PORTED | SYSP "Storage: Stop ends a running check, says nothing was changed, and asks the engine to stop that check" |
| old duplicate and similar-image links open the storage results on their group | COVERED | storage-real "Find duplicate files opens on its group…", "Find similar photos opens a set…" |
| Settings › Storage saves each change and lists folders to skip with links only | COVERED | ui-tests/settings-general-real.spec.mjs "Storage shows the saved check settings and saves each change; a refusal reloads the file" |
| there is no sidebar badge any more: the app has no sidebar (UI item 16) | COVERED | storage-real "Storage opens on the last check…" (`storage_auto_badge_clear` once); the new window has no sidebar either |

## main-window-glass.spec.mjs

| test | outcome | where |
|---|---|---|
| without glass the page is today's opaque page, and the browser has no glass | COVERED | ui-tests/window-glass-real.spec.mjs "no glass, light/dark: Solid, a refusal and no answer are the page exactly as it is without glass"; tests/app-window-glass.test.mjs "only clear, tinted and solid are levels: no shell, a refusal or an unknown answer leaves the opaque page" |
| light glass: the window shows through, the top bar and tool row are clear, panels are panes and inputs are solid | COVERED | window-glass-real "clear glass, light: the window and its bars are see-through, cards and fields are not, and every ink reads" and "tinted glass, light: …" |
| dark glass: … | COVERED | window-glass-real "clear glass, dark: …" and "tinted glass, dark: …" |
| Tinted lets less through than Clear, and Solid is the opaque page | COVERED | the same four tests (0.4 against 0.8, 0.82 dark) and "no glass…"; tests/app-window-glass.test.mjs "the tints are the documented ones…" |

## Gaps

Licence first. None lets a paid action run: the sidecar and the native gate still refuse.

1. **Check link in Shrink or convert media is not held on a Mac without a key (licence).** Old assertion (locked-app.spec.mjs, "Open Media Toolkit … opens the activation modal, not the paid panel"): nothing of the paid panel could be used. New: ui/wire/media.js:489 runs `checkLink()` with no `gate`, so the window posts the typed address to `/api/media-import-previews` (ui/wire/media.js:114). The sidecar refuses, and the page then says "The link could not be previewed." instead of asking to activate. Choose files on the same page is held (ui/wire/media.js:485). It matters because the user is told the link is bad when the real reason is the licence, and the window sends a paid request it knows will be refused. Closed 2026-12-25 by "fix(media): Check link asks to activate on a Mac without a key": ui-tests/gaps-licence.spec.mjs › "Shrink or convert media without a key: Check link asks to activate and sends nothing; once activated the link is checked"; tests/app-gaps-licence.test.mjs › "Check link in Shrink or convert media asks to activate on a Mac without a key, and the typed address is not sent" and "on an activated Mac Check link posts the address once, as before".
2. **While the licence is still being checked, paid tools already say they need a key (licence).** Old assertion (locked-app.spec.mjs, "checking: neutral banner and badge, no Locked chips yet…"): no Locked chip until the answer came. New: `unlocked()` (ui/proto/core.js:142) is false while `checking`, so `canRun` (core.js:144) marks every paid tool: the group line "These need a key. Open any to look.", "Needs a key" on search rows (ui/look/look.js:251), the lock line on the tool page (ui/proto/render.js:46) and "Activate to …" in the status. A paying user sees this at every launch until the check answers. Same root as Node gap 3 (Buy now shown while checking). Closed 2026-12-25 by "fix(licence): paid tools carry no lock mark while the licence is still being checked": ui-tests/gaps-licence.spec.mjs › "while the licence is being checked no paid tool says it needs a key; the marks appear when the answer is that this Mac has none"; tests/app-gaps-licence.test.mjs › "while the licence is being checked a paid tool carries no lock mark, yet stays held; the marks come with the answer" and "the marks follow the state: shown when locked, expired, revoked or removed; not while checking or activated". The old page's busy flag on a paid card (aria-busy) is not brought back: the notice and the pill already say Checking.
3. **The License page offers Buy now to an activated Mac (licence).** Old assertion (licensing-screen.spec.mjs, "an activated app shows no Buy entries"). New: `renderUnlock` (ui/proto/parity-pages.js:274-281) hides Buy now only for a private beta (`PG.lic.noBuy`), not when `st.lic==='active'`. Low today: no control on screen opens this page (`unlockpage`, ui/proto/main.js:82, has no caller), so it shows only if something links to it later. Closed 2026-12-25 by "fix(licence): the License page offers Buy now only to a Mac known to have no licence": ui-tests/gaps-licence.spec.mjs › "the License page offers no Buy now to an activated Mac; it appears if the licence is revoked while the page is open"; tests/app-gaps-licence.test.mjs › "the License page shows no Buy now to an activated Mac or while the licence is being checked, and follows the state while open".

Keyboard and screen reader:

4. **Return and Space on a tool's star do nothing.** Old assertion (tools-page.spec.mjs, "hover shows the star and clicking it toggles the favourite; the keyboard does the same"). New: the star is `role="button" tabindex="0"` (ui/look/look.js:38, ui/proto/core.js:400) and only a click toggles it (core.js:404). ui/data/keys.js gives Return and Space to controls without a tabindex and leaves this one alone (keys.js:12, 27). A keyboard or VoiceOver user reaches the star, is told it is a button, and cannot press it. Closed 2026-12-25 by "fix(tools): Return and Space press a tool's star": ui-tests/gaps-keyboard.spec.mjs › "a tool’s star: Return adds the favourite and Space removes it, and the focus stays on the star"; tests/app-gaps-keyboard.test.mjs › "Return and Space on a tool’s star do what a click does, once; a held key, a chord and another key do nothing". The star keeps the focus after the press (the page is drawn again under it).
5. **The ? button does not say its menu is open.** Old assertion (app-chrome.spec.mjs, the ? menu test): `aria-expanded="true"` while open. New: `helpMenu()` (ui/proto/parity-fix-app.js:13) only switches the menu's class; `#helpbtn` has no `aria-expanded` or `aria-haspopup`. VoiceOver reads "Help, button" with no state. Closed 2026-12-25 by "fix(a11y): the ? button says whether its menu is open": ui-tests/gaps-keyboard.spec.mjs › "the ? button says its menu is open, and closed again however the menu was closed"; tests/app-gaps-keyboard.test.mjs › "the ? button is marked as opening a menu, closed, in the window’s markup".
6. **The action bar's status line is not announced.** Old assertion (action-dock-placement.spec.mjs): the dock's status was `aria-live="polite"`. New: `<span class="status" id="status">` (dist-ui/index.html) has no live region or status role, so "Merged 2 files", "Checking…" and errors written there are not read out. Closed 2026-12-25 by "fix(a11y): the action bar's status line is a polite live region, written only when it changes": ui-tests/gaps-keyboard.spec.mjs › "the action bar’s status line is a polite live region: what a tool says is written once, not again on every redraw"; tests/app-gaps-keyboard.test.mjs › "the action bar’s status line is a polite live region in the window’s markup", "a write to the status line that changes nothing is dropped; a change, and words that come back, are written" and "the window’s own status line is the one taken on when the keys start". Every tool writes the line itself, so the unchanged write is dropped in one place (`quiet`, ui/data/keys.js) and not in each of them.
7. **Date and time fields show no keyboard focus.** Old assertion (focus-consistency.spec.mjs, "every allowed registry tool … uses a visible … focus cue"). New: `.pl-in:focus-visible` (ui/look/look.css:493) is the only cue, and WebKit does not match `:focus-visible` on a date or time input (measured after Tab and after a click: no outline, no ring, on the field or its box). Seen on Working days (the holiday date) and Work hours (each shift's date and times). WebKit still highlights the day or hour being edited inside the field. Closed 2026-12-25 by "fix(a11y): date and time fields show the focus ring in the Mac's web view": ui-tests/gaps-keyboard.spec.mjs › "a date or time field shows the same focus ring as the number beside it, and does not move when it gets it"; tests/app-gaps-keyboard.test.mjs › "the stylesheet gives a focused date or time field the ring of the fields beside it, without waiting for :focus-visible".

Behaviour:

8. **Tools forgets Grid or List and the open group after a reload.** Old assertions (tools-page.spec.mjs, "… and the choice is remembered", twice). New: both live only in memory (`st.tview`, ui/proto/core.js:405; `st.cat`, ui/look/look.js:115); after a restart Tools opens in Grid on the first group. Closed 2026-12-25 by "fix(tools): Tools remembers Grid or List and the open group": ui-tests/gaps-keyboard.spec.mjs › "Tools: List and the open group are still chosen after a reload; back on Grid, the reload opens in Grid" and "Tools: a group or layout kept by an older build that this one does not have is not followed"; tests/app-gaps-keyboard.test.mjs › "choosing List or a group on Tools is kept on this Mac; Grid, the default, keeps nothing" and "after a restart Tools opens in the layout and on the group that were kept; an unknown layout or group is not followed". Kept under the old keys (`officekit.tools.view`, `officekit.tools.chip`); Favorites and Recent are views of the sidebar here, not groups, and are not kept.
9. **After Esc closes ⌘K the window's keys can stop answering.** Seen while porting the shortcuts test (1 run in 3): `closePal()` (ui/proto/core.js:631) hides the search without moving focus, focus stays in the hidden field, and the key handler then treats every key as typing (ui/proto/parity-fix-app.js:165, 171), so ⌥F, ⌥R and type-to-search do nothing until the page is clicked. The ported test clicks the page first. Closed 2026-12-25 by "fix(search): closing ⌘K never leaves the focus in its hidden field": ui-tests/gaps-keyboard.spec.mjs › "Esc closes ⌘K and the focus leaves its field, however fast: ⌥F, ⌥R and typing on Tools answer at once" and "closing ⌘K gives the focus back to the control that had it" (both projects, `--repeat-each 10`: 40 of 40); tests/app-gaps-keyboard.test.mjs › "⌘K closed before its field took the focus does not take it afterwards; left open, it does" and "closing ⌘K gives the focus back to what had it, or lets go of the field when that is gone". The race: `openPal()` focused the field from a 30 ms timer that `closePal()` did not cancel, so Esc inside those 30 ms was followed by the hidden field taking the focus; and a close after that left the focus where it was. The ported shortcuts test (ui-tests/shell-parity.spec.mjs) no longer clicks the page first.
10. **The ⌘K field has no focus cue (low).** Old assertion (focus-consistency.spec.mjs, "search fields focus their single outer border…"): the box took the focus colour. New: `.pal input{outline:0}` (ui/proto/base.css:595) and its box does not change. The field is the only one in the panel and always has the caret. Closed 2026-12-25 by "fix(search): the ⌘K field's box shows that the field has the focus": ui-tests/gaps-keyboard.spec.mjs › "the ⌘K field’s box takes the focus color while the field has the focus, in light and dark, and nothing moves"; tests/app-gaps-keyboard.test.mjs › "the stylesheet colors the edge of the ⌘K field’s box while the field has the focus, and gives the field no ring". The box's one edge (the line under the field) takes the accent color, as the old box's border did; the field still has no ring of its own.
11. **Setup loses the keyboard focus and the scroll position while a model downloads.** Old assertion (first-run-setup.spec.mjs, "the model list keeps its scroll position and focus while the download is polled"). New: each status poll redraws the whole dialog (`pgRefresh()` → `setup(setupStep)`, ui/proto/parity-pages.js:41-42). Measured: Finish, focused, is replaced by a new button and focus falls to the page; the dialog body scrolled to 48 px is back at 0. A keyboard user has to Tab back to Finish every second or so, and on a short window the list jumps to the top. Closed 2026-12-25 by "fix(setup): setup is updated in place while it is polled, so the focus and the scroll stay": ui-tests/gaps-keyboard.spec.mjs › "setup: while a model downloads, Finish keeps the focus and the page stays where it was scrolled; only the progress moves" and "setup: when access turns to Allowed during a poll, the focus stays on the control that had it"; tests/app-gaps-keyboard.test.mjs › "setup drawn again at the step that is up writes nothing when nothing changed, and only the progress while a model downloads". Found on the way and fixed in the same change: an access allowed in System Settings stayed "Allow" in setup when Settings' own reading (on the window's focus) took the change in first; setup now compares with what it shows (ui-tests/gaps-keyboard.spec.mjs › "setup: access allowed in System Settings shows as Allowed when the window gets the focus back").

12. **A setting opened from search is picked out but does not take the keyboard focus.** Old assertion (general-settings.spec.mjs, "opening Settings at a row scrolls to it, highlights it and focuses its control"; also the ergonomics entries). New: the row is scrolled to and marked (`ps-hl`, ui/wire/settings.js:803) and nothing is focused; after Enter in ⌘K the focus is still in the closed search field (`#pin`), the same root as gap 9. Seen every run. A keyboard user who searched for a setting has to Tab from the top of the window to reach it. Closed 2026-12-25 by "fix(settings): a setting opened from search takes the keyboard focus" (and, for the focus left in the search field, by the fix of gap 9): ui-tests/gaps-keyboard.spec.mjs › "a setting opened from ⌘K is picked out and its control has the focus, from another page and from Settings itself" and "every setting in the list takes the focus when it is opened: its control, its card’s first control, or the row itself"; tests/app-gaps-keyboard.test.mjs › "a setting opened by its id is given the focus: with no control of its own to press, the row takes it and stays out of the Tab order"; ui-tests/settings-parity.spec.mjs › "a setting opened from search is brought into view and picked out, then the mark goes" now asserts the focus. Measured before the fix, entry by entry: a row whose control is a switch, a box, a field or a link did take the focus; 16 of the list's entries did not (Theme and "Every app", whose controls are buttons; the four permission rows and a spoken language that is off, which have nothing to press; nine card headings). Those now give it to the chosen button, to the row itself (not a Tab stop) or to the card's first control.
13. **Clipboard › Skip these apps takes a bundle id only.** Old assertion (global-desktop-settings.spec.mjs, "skipped apps save as they are chosen and the bundle-id box stays in step"): the installed apps were listed with a tick each and a search, with the bundle-id box as the advanced way. New: "Add an app…" opens one field for a bundle id (ui/wire/settings.js:692-696), while the row's own help still says "Search installed apps, or add one by bundle id" (ui/proto/parity-settings.js:65). The apps are already read for Windows › ignored apps (`readApps`, ui/wire/settings.js:430), which chooses by name. It matters because this list is how a person keeps a password manager's copies out of the clipboard history, and few people know a bundle id. Closed 2026-12-25 by "fix(settings): Clipboard › Skip these apps lists the installed apps to tick, with a search": ui-tests/gaps-keyboard.spec.mjs › "Clipboard: the installed apps are listed to tick, the skipped ones first; a tick saves at once and the chips below stay in step", "Clipboard: the search narrows the installed apps by name or bundle id as it is typed, keeps the focus, and says when nothing matches", "Clipboard: when the apps cannot be listed the page says so and the bundle-id way still works" and "Clipboard: with 64 apps skipped, ticking one more is refused in words and nothing is saved"; tests/app-gaps-keyboard.test.mjs › "Skip these apps draws the installed apps to tick: the skipped ones first, then by name; a bad bundle id is not offered and a name is text", "a tick on an installed app saves the list at once and is drawn from what the store answers; the 65th app is refused before anything is sent" and "when the installed apps cannot be listed the pane says so, offers no search and keeps the bundle-id way"; ui-tests/settings-parity.spec.mjs › "Clipboard: the panel opens on Text until another filter is chosen, and the apps to skip are saved as they are chosen" now ticks an app. The list is the shell's `list_installed_apps` (unchanged, a paid command), read with the pane; the old page's bundle-id textarea is here the chips and the "Add an app…" field under the list.
14. **The arrow keys do not move between the app tabs in AI agents.** Old assertion (agent-settings.spec.mjs, "MCP tabs show a copy-ready config…"): ArrowRight on a tab chose the next one. New: the tabs are `role="tab"` buttons with a click handler only (ui/wire/settings.js:643); ArrowRight or ArrowLeft leaves the choice where it was, and every tab is a Tab stop. Low: Tab and Space still reach each one. Closed 2026-12-25 by "fix(settings): the arrow keys move between the app tabs in AI agents": ui-tests/gaps-keyboard.spec.mjs › "AI agents: Right and Left arrow move between the app tabs, round and round, and the setting shown follows"; tests/app-gaps-keyboard.test.mjs › "Right and Left arrow on an app tab of AI agents choose the tab beside it; other keys and chords leave the choice alone". Each tab is still a Tab stop, as on the old page.
15. **A tile that opens Settings does not say so (low).** Old assertion (general-settings.spec.mjs, "the tool catalogue labels Mac features…"): cards such as Global Launcher and the ergonomics reminders read "Mac feature · opens in Settings". New: the Tools tiles (ui/look/look.js:128) carry no such line, so the press leaves Tools for Settings without notice. ⌘K does list them apart, under "Mac features" (ui/proto/core.js:652). Closed 2026-12-25 by "fix(tools): a tile that opens Settings says so": ui-tests/gaps-keyboard.spec.mjs › "Tools: the Launcher tile reads "Mac feature · opens in Settings" in Grid and in List, and its press opens Settings › Launcher"; tests/app-gaps-keyboard.test.mjs › "the tile of a tool that opens a Settings page reads "Mac feature · opens in Settings"; a tool with a page of its own keeps its description". In this window only the Launcher tile opens Settings (the ergonomics reminders have a page of their own), and the Node test holds the line to exactly the tools whose press goes there.

Seen while porting, not asserted by an old test:

- A tool asked for (launcher, deep link) while the tour is already showing is dropped when the tour closes, because `tourEnd()` returns to the page the tour started on (ui/proto/parity-fix-app.js:213).
- With no desktop shell (a browser, developers only) Settings › AI agents stays on "Checking…" and Windows on "Reading this Mac's settings…"; the old page said the feature needs the desktop app. Not a gap for a shipped window, which always has a shell.
- In the Space map, opening a folder puts the focus on its first block but the line below the map describes the block under the pointer until the focus moves.
