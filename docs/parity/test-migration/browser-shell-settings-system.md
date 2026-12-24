# Parked browser spec migration: shell, settings, licence, support and system

Every test of the parked Playwright specs in this batch (`legacy/ui-tests/`) gets one outcome: COVERED (a live test already holds it), PORTED (a new browser test in `ui-tests/*-parity.spec.mjs`), NOT APPLICABLE (what replaced it is named) or GAP (the new window does not do it; nothing was changed). A parked file is deleted once every test in it has an outcome. Gaps already listed in `node-shell-settings-security.md` are cited as "Node gap N", not repeated.

Short names: **CSP** ui-tests/csp-parity.spec.mjs · **LIC** ui-tests/licence-parity.spec.mjs · **L** tests/app-licence-parity.test.mjs · **S** tests/app-support-parity.test.mjs · **U** tests/app-updates-parity.test.mjs.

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

## Gaps

Licence first. None lets a paid action run: the sidecar and the native gate still refuse.

1. **Check link in Shrink or convert media is not held on a Mac without a key (licence).** Old assertion (locked-app.spec.mjs, "Open Media Toolkit … opens the activation modal, not the paid panel"): nothing of the paid panel could be used. New: ui/wire/media.js:489 runs `checkLink()` with no `gate`, so the window posts the typed address to `/api/media-import-previews` (ui/wire/media.js:114). The sidecar refuses, and the page then says "The link could not be previewed." instead of asking to activate. Choose files on the same page is held (ui/wire/media.js:485). It matters because the user is told the link is bad when the real reason is the licence, and the window sends a paid request it knows will be refused.
2. **While the licence is still being checked, paid tools already say they need a key (licence).** Old assertion (locked-app.spec.mjs, "checking: neutral banner and badge, no Locked chips yet…"): no Locked chip until the answer came. New: `unlocked()` (ui/proto/core.js:142) is false while `checking`, so `canRun` (core.js:144) marks every paid tool: the group line "These need a key. Open any to look.", "Needs a key" on search rows (ui/look/look.js:251), the lock line on the tool page (ui/proto/render.js:46) and "Activate to …" in the status. A paying user sees this at every launch until the check answers. Same root as Node gap 3 (Buy now shown while checking).
3. **The License page offers Buy now to an activated Mac (licence).** Old assertion (licensing-screen.spec.mjs, "an activated app shows no Buy entries"). New: `renderUnlock` (ui/proto/parity-pages.js:274-281) hides Buy now only for a private beta (`PG.lic.noBuy`), not when `st.lic==='active'`. Low today: no control on screen opens this page (`unlockpage`, ui/proto/main.js:82, has no caller), so it shows only if something links to it later.

## Still parked

Everything in the batch except the four files above.
