# Pitfalls

> Retro log for this repo. When a reviewer catches something the implementer missed,
> the implementer appends an **Active** entry here — including *why* it was missed, not
> just what it was. Skills read the Active section as extra rules before implementing.
>
> Lifecycle: **Active** → **Retired** (no longer applicable — code/feature removed,
> assumption changed) or **Completed** (addressed by a durable change — a `.claude/se-rules/`
> rule, a hook, a test, a template). Move the whole entry; never delete history.

## Active

<!-- template — copy for each new pitfall; IDs are sequential and never reused.
     An entry WITHOUT a regression test is incomplete — the test is what makes the
     lesson permanent. Caught-in can be: review round, dev, or production.
### P-001 — <short title>
- Date: YYYY-MM-DD · Feature: <feature-slug> · Caught in: <review round N | dev | production>
- Missed by: se-senior-engineer · Caught by: <se-qa (QA-3, MAJOR) | user | Sentry>
- What happened: <the defect / omission>
- Root cause (retro): <why it was missed, and WHICH PHASE let it through — planning, design, implementation, or review>
- Prevention: <the rule/check/habit that would have caught it; promoting this into .claude/se-rules/, a hook, or the test suite moves the entry to Completed>
- Test: <path/to/regression.test — fails before the fix, passes after; REQUIRED>
- Linear: <issue id — ticket updated with root cause + prevention>
-->

### P-304 — A fallback tested only with instant failures, and a reset that a running request undid
- Date: 2027-01-02 · Feature: network-offline-face · Caught in: CodeRabbit on PR #146 (after the board closed)
- Missed by: se-senior-engineer, se-code-reviewer, se-qa, se-architect · Caught by: CodeRabbit
- What happened: (1) The reach check's first connection to 1.1.1.1 could use the whole 2 s deadline, so behind a firewall that silently drops it the fallback address never got any time and the item read Offline; every test used ports that refuse at once. (2) A change of reach state cleared the panel's last full check, but a full check already running wrote its older "Connection looks healthy" back under "No internet".
- Root cause (retro): review. The fallback was reviewed for which address it picks, not for how much time it has; the reset was reviewed for the stored value, not for the requests already on their way to write it.
- Prevention: the first try gets half the deadline (`FIRST_TRY_SHARE`); the full check captures a revision and drops its answer if the revision moved. Rule 11 in .claude/se-rules/personas/reviewer.md.
- Test: `network_reach.rs` `a_silently_dropped_first_try_still_leaves_time_for_the_second` (red with the whole deadline on the first try); `tests/network-offline-face.test.mjs` "a full check already running when the state changes does not write its older answer back" (red without the revision check).

### P-303 — A new native command and its background state were checked only by their own tests
- Date: 2027-01-02 · Feature: network-offline-face · Caught in: se-review round 1 on PR #146
- Missed by: se-senior-engineer · Caught by: se-code-reviewer (CR-1, CR-2 MAJOR), se-qa (QA-1 MAJOR), se-ux-reviewer (UX-1 MAJOR)
- What happened: (1) `network_reach` was not added to `COMMAND_CLASSES` in license_gate.rs, which two existing tests require; only `cargo test network_reach` was run. (2) Turning the Network item off kept an old "Offline", which Settings and the launcher draw, and a check still running wrote its answer back. (3) No test called the one line that starts the check (P-002 again). (4) "Checked N s ago" was put in the header row, which has no room beside the title (P-003 again).
- Root cause (retro): implementation. The change was tested from its own module outward, not from every place that already owns commands, state and layout.
- Prevention: a new Tauri command runs the full `cargo test` (the command tables are checked there); state kept between checks resets when its switch goes off and drops answers from an earlier run (a generation number); a test drives the production entry point (`officekitUpdateDrawers`), not only the helper; panel text goes where the native layout has room (the note, not the header's aside).
- Test: `tests/network-offline-face.test.mjs` "the drawer loop starts the check…", "turning the item off forgets an offline state…", "…the panel says which and when…" (each seen red by mutation); `license_gate.rs` `every_tauri_command_is_classified_exactly_once`.

### P-300 — A guard stopped one way to spoil the last words and let the other through
- Date: 2026-12-30 · Feature: tinyasr · Caught in: CodeRabbit on PR #133 (after the board closed)
- Missed by: se-senior-engineer, se-review board · Caught by: CodeRabbit (Minor)
- What happened: a model or pack change was refused while a stopped recording was still being transcribed, because it unloads the engine. A language change that keeps the engine was not, so the stretches still waiting would have been heard as the new language. For every other model that gap was older. The board had seen that the comment promised more than the code did (CR-8), and the comment was changed instead of the code.
- Root cause (retro): implementation and review. The guard was written for "the engine is dropped", not for everything a waiting stretch reads when its turn comes: the engine, the language, the translation setting.
- Prevention: before guarding work that is still queued, list what each queued piece reads when it starts, and guard the change of each. When a comment and the code disagree, first ask whether the comment is the correct one.
- Test: `src-tauri/src/lib.rs` `a_tinyasr_language_in_another_pack_is_a_model_switch…` (same pack, and Whisper, while transcribing) and `translation_is_not_changed_while_a_stopped_recording_is_being_transcribed` (found while writing this entry).
- Linear: none.

### P-299 — An early return skipped the step every other exit does
- Date: 2026-12-30 · Feature: tinyasr · Caught in: review round 1
- Missed by: se-senior-engineer · Caught by: se-code-reviewer (CR-1, MAJOR)
- What happened: a model change switches the dictation shortcut off, saves that, and switches it back on at every exit. The new exit "TinyASR has no language yet" did not, so quitting before choosing a language left the shortcut off for good.
- Root cause (retro): implementation. The test for the new exit ran with the shortcut off, the one setup where nothing needs putting back.
- Prevention: before adding a return to a function that changes something and undoes it later, list what its other exits put back. Test the new exit with that thing switched on.
- Test: `tests/app-speech-models.test.mjs` "TinyASR: choosing the model keeps a language it knows…" (the shortcut on).
- Same pull request, CodeRabbit: the exit that starts a download kept the wish only in memory, for every model, so quitting during the download lost it too. The fix for one exit is checked against all of them: `keepDictationShortcutWish`, same test file. Its second look found the other side: with the wish saved, the switch shows On during the download, and choosing Off did not cancel the pending "turn back on". A saved wish and a pending one are cleared together ("the shortcut comes back when the download ends, unless it was switched off meanwhile").
- Its third look: "off, change, on again" had two more holes. Turning the shortcut off ended a dictation being spoken, and with it the state that the shell's "stop recording first" check reads, so check before the first step, not after it (`pauseDictationShortcut`). And an Off chosen while a restore was waiting for the shell was undone, so read the saved choice again after every wait (`setDictationShortcut`, `restoreHotkey`). Tests: `tests/dictation-ui.test.mjs`, `tests/app-gaps-dictation-settings.test.mjs`.
- Linear: none.

### P-298 — A new kind of id reached one screen's list and not the places that compare it
- Date: 2026-12-30 · Feature: tinyasr · Caught in: review round 1
- Missed by: se-senior-engineer · Caught by: se-qa (QA-3), se-ux-reviewer (UX-1, UX-2, UX-3), se-code-reviewer (CR-2, CR-6), MAJOR
- What happened: TinyASR is one model with 37 packs, listed as `tinyasr:<pack>`. The Downloaded models row compared that with `tinyasr`, so no pack ever said "In use", although the approved mock shows it. The audio pages, not in the diff at all, offered a Download that could only be refused, and gave every pack the size 40 MB.
- Root cause (retro): implementation. The screens were compared with the mock by layout, not line by line, and only the page being changed was searched for uses of the model id, state and size.
- Prevention: when a value gets a new form or a new "not yet" state, search the whole app for every reader of it and decide what each shows. Compare a build with its mock text by text, in every state the mock has.
- Test: `tests/app-speech-models.test.mjs` "TinyASR: only the pack of the chosen language is marked In use"; `tests/app-dictation-parity.test.mjs` "TinyASR without a language says to choose one…"; `ui-tests/audio-real.spec.mjs` the same.
- Linear: none.

### P-297 — A counter for "history moved" also hid the failure of the edit still on screen
- Date: 2026-12-29 · Feature: image-editor-freeze · Caught in: CodeRabbit on PR #132 (after the board signed off)
- Missed by: se-senior-engineer, se-review board · Caught by: CodeRabbit (Minor)
- What happened: to keep an undone edit quiet, a late result was dropped whenever history had moved. A frame step moves history without replacing the picture, so with a frame undone meanwhile, a mark or crop that then failed to draw said nothing, and the crop was not put back. The first fix told the failure but left the mark in the picture's list with no undo step (older behaviour), and its browser test passed without the fix, because "Undone." clears itself after 3 s (code reviewer, CR-9 and CR-10).
- Root cause (retro): implementation and review. One flag answered two questions: is this message out of date, and is this edit gone. The tests covered a late success after a frame step and a late failure after an undo, not a late failure after a frame step.
- Prevention: a guard that swallows an error asks only whether the thing that failed is gone, never whether anything else happened since. Test the guard for every kind of step against both outcomes, and assert the message that must appear, not that another one is gone. A refused edit restores exactly what it changed.
- Test: `tests/screenshot-objects.test.mjs` "an edit undone while its image is still being drawn…"; `ui-tests/screenshot-parity.spec.mjs` "a mark whose picture fails is told and comes off the image…". Same pull request, same reviewer: `result_copy_image` measured its 64 MiB limit on the base64 text only, which lets two bytes more through; `result_save` beside it checks the decoded bytes too. A limit is tested at the exact size and one over: `src-tauri/src/workspace_native.rs` `a_copied_image_is_refused_over_the_size_limit…`.
- Linear: none.

### P-296 — Copy froze the window on a phone photo, and Undo looked dead
- Date: 2026-12-29 · Feature: image-editor-freeze · Caught in: production (owner report: "its getting stuck", "undo is also not working", "app is frozen now")
- Missed by: se-senior-engineer · Caught by: owner
- What happened: (1) Copy in the Image editor passed `getImageData().data` to Tauri's `Image.new`. Tauri sends that as JSON, one number at a time: a framed 2934 × 3706 photo is 43 million values, and the window hung at 99 % CPU and 1.7 GB. A sample of the frozen web view showed `JSON.stringify` over a `Uint8ClampedArray`. (2) ⌘Z and the tool letters did nothing while the Width slider kept focus, because every INPUT counted as typing. (3) After Undo the bar still said "Pixelate added.", and a frame could not be undone. (4) The shortcuts sheet sat in the corner under the traffic lights: base.css's `*{margin:0}` takes away a dialog's own centring. (5) Esc on the sheet also left the editor. Review round 1 found the same family again: with Copy text or Remove background on, Esc ended the tool behind the sheet instead; ⌘Z and ⇧C reached the image behind it; an edit undone while still being drawn put its own message back over "Undone."; and the tests' stub of the new key rule was the old, broken rule.
- Root cause (retro): implementation and review. The 16-million-pixel limit was taken as proof that Copy was bounded, but nobody timed it; the tests used a 1 × 1 image and a stubbed clipboard. The sheet's tests checked that it was visible, not where it was, and that Esc closed it, not that the editor stayed.
- Prevention: images cross to the shell encoded (base64 PNG, as `result_save`), never as pixels; the clipboard write permission is removed, so the old call cannot come back. A key guard asks whether a control takes text, not whether it is an INPUT. A test for a dialog checks its place and what is behind it after Esc. Every key handler of the editor asks one function, `officekitScreenshotKeysTaken`, and the tests run the real one (`tests/helpers/screenshot-keys.mjs`). Anything said after an await first checks that the edit is still the current one.
- Test: `tests/screenshot-editor-ui.test.mjs` "copy in the app sends the encoded PNG to the shell as one string, never raw pixels"; `src-tauri/src/workspace_native.rs` `a_copied_png_*`; `tests/screenshot-objects.test.mjs` "a slider, checkbox or colour well…" and "an edit undone while its image is still being drawn…"; `tests/image-text.test.mjs` "G works while a slider keeps the focus…"; `tests/screenshot-frame.test.mjs` "each frame change is one undo step…"; `ui-tests/screenshot-parity.spec.mjs` "? opens the shortcut sheet…", "Undo and Redo say so…", "⌘Z and the tool letters work right after the Width slider…".
- Linear: none (owner-reported, no ticket).

### P-302 — A new pitfall reused a number another entry already had
- Date: 2027-01-02 · Feature: tool-count-headline · Caught in: CodeRabbit on PR #145 (after the board signed off)
- Missed by: se-senior-engineer, se-review board · Caught by: CodeRabbit (Minor)
- What happened: the new entry took P-296, one past the first heading in Active (P-295), while a newer entry lower down already had P-296 (the highest was P-300).
- Root cause (retro): the number came from the first heading, not the highest in the file, and nothing checked that numbers are unique.
- Prevention: take the highest P-number in the file plus one; `tests/pitfalls-ids.test.mjs` fails on any repeated number, so no reviewer has to catch it.
- Test: `tests/pitfalls-ids.test.mjs` "no two pitfalls share a number" (seen red on the reused P-296).

### P-301 — A typed count in the headline went stale, and the first fix's test did not guard Home
- Date: 2027-01-02 · Feature: tool-count-headline · Caught in: owner report, then se-review round 1 (QA) on PR #145
- Missed by: se-senior-engineer (first commit) · Caught by: owner ("website has 160+ tools but app says 65+"), se-qa (QA-1 MAJOR, QA-2 MINOR)
- What happened: Home and the intro said "65+ tools." while the catalogue grew to 172. The fix derived the number from ui/tools.json, but its test only rejected the old "65+" literal, so a typed "170+" in ui/look/look.js, or a build passing a fixed 170, still passed.
- Root cause (retro): a marketing number was typed as copy instead of derived from its source; the test checked the symptom (no "65+") rather than the rule (the headline comes from the count).
- Prevention: a count that describes the product (tools, formats, languages) is computed from its list at build time; its test asserts every surface reads the computed value and that the build passes the list's own length.
- Test: `tests/app-intro.test.mjs` "Home and the intro say how many tools there are…" (M1 typed "170+ tools." in look.js and M6 `toolsSaid(170)` both seen red); `ui-tests/intro-real.spec.mjs` expects the exact `toolsSaid(count)`.

### P-295 — A fix for one path broke a second path that shares the same state
- Date: 2026-12-29 · Feature: break-upnext-pill · Caught in: CodeRabbit on PR #131 (after the board signed off)
- Missed by: se-senior-engineer, se-review board · Caught by: CodeRabbit (3 × Minor)
- What happened: (1) recording "no app" when a window appears over OfficeKit also hit Coach me, which opens the Live Workspace right after a reminder press, so Done there left OfficeKit in front instead of returning to the call. (2) The pill's "Could not skip" note was timed but not tied to its reminder, so the next pill could show it. (3) The pill had no live region of its own, so its first appearance was never announced; the card's region is hidden with the card.
- Root cause (retro): implementation and review. `PREVIOUS_FRONT_PID` is shared by the reminder and the Live Workspace, and the board checked the reminder paths only; transient UI state (the note) was keyed by time alone; hiding the card also hid its announcer.
- Prevention: when a fix changes shared state, list every caller of it (here `remember_frontmost_app`: reminder show, Live Workspace open, including from Coach me) and walk each through the new rule. State shown for an action carries the id it belongs to. A view that hides a container checks what live regions go with it.
- Test: `src-tauri/src/ergonomics.rs` `every_press_on_a_reminder_returns_to_the_app_in_use_not_only_the_first` (Coach me case, seen red with the press ignored); `ui-tests/ergonomics.spec.mjs` "the warning before a break is a small pill…" (note scoped to its reminder, announcement).
- Linear: none.

### P-294 — The app to return to was used up by the first press on a reminder
- Date: 2026-12-29 · Feature: break-upnext-pill · Caught in: owner report ("when I'm trying to close it, it opens the app")
- Missed by: earlier fixes, which only stopped macOS reopen events from showing the main window · Caught by: owner
- What happened: a press on a reminder activates OfficeKit, so the reminder hands the person back to the app they were in. `return_to_previous_app` cleared the remembered app (`swap(0)`), so only the first press worked: Start break returned, but ✕ or Done later in the same reminder had nothing to return to and left OfficeKit's window in front.
- Root cause (retro): implementation. "Return once" assumed one press per reminder; a break takes two or three. The earlier fixes guarded the reopen path and were never checked against a second press.
- Prevention: the remembered app is recorded fresh when a reminder (or the Live Workspace) appears, 0 when OfficeKit itself is in front, then refreshed each tick with any other app; each press returns to it and none uses it up. The first version of this fix kept it forever, so a reminder over OfficeKit sent the person to an app from hours before (review round 1, ARCH-1/CR-1/QA-2), and its test matched source text, a repeat of P-287 (QA-1): the decision now lives in `record_front_app`, which the test drives. The warning before a break is now a pill that covers nothing.
- Test: `src-tauri/src/ergonomics.rs` `every_press_on_a_reminder_returns_to_the_app_in_use_not_only_the_first`; `ui-tests/ergonomics.spec.mjs` "the warning before a break is a small pill…".
- Linear: none (owner-reported, no ticket).

### P-293 — A new setting row was missed by search, kept after deactivation, and dropped a quick second click
- Date: 2026-12-29 · Feature: temperature-unit · Caught in: CodeRabbit on PR #130 (after the board signed off)
- Missed by: se-senior-engineer, se-review board · Caught by: CodeRabbit (3 × Minor)
- What happened: Settings › General › Temperature was not in `assets/officekit-settings-index.js`, so ⌘K and the launcher could not find it. The row checked only `SR.saved`, which keeps the last reading after the Mac is deactivated, so it stayed and every click failed. A click made while a save was running was ignored, so the earlier choice won.
- Root cause (retro): implementation. The row copied Glass, which has the same three gaps; the board compared it with Glass and took that as the standard.
- Prevention: a new Settings row gets an index entry (the inventory test now fails without one), a `locked` check of its own, and serialised saves where the last click wins. Copying a neighbour copies its bugs too: check the neighbour against these three.
- Test: `ui-tests/settings-general-real.spec.mjs` "Temperature keeps the last choice made while a save runs, and hides when the Mac is deactivated"; `ui-tests/settings-search-real.spec.mjs` (fahrenheit, celsius); `tests/app-parity-inventory.test.mjs`.
- Linear: none (owner-reported, no ticket).

### P-292 — Two surfaces that must agree computed the same number in two languages
- Date: 2026-12-29 · Feature: temperature-unit · Caught in: review round 1
- Missed by: se-senior-engineer · Caught by: se-code-reviewer (CR-1, MAJOR), se-architect (ARCH-1), se-qa (QA-1, QA-2, MAJOR)
- What happened: the launcher widget (Swift `rounded()`, halves away from zero) and Home (`Math.round`, halves up) showed −1° and 0° for −0.5 °C. Follow macOS used "not metric" for the default unit, which is not macOS's rule (Liberia, Myanmar). The calls that give both surfaces the unit had no test.
- Root cause (retro): implementation. "They always agree" was met by sending one flag, but each side still rounded on its own, and the tests used round numbers (25 → 77) where the two rules agree.
- Prevention: when two surfaces must show the same value, test the boundary where their languages differ (negative halves for rounding) on both sides with the same cases, and put the decision in a pure function with a test of every arm.
- Test: `tests/home-weather.test.mjs` and `tests/macos-launcher-logic-tests.swift` (−0.5, 0.5, −0.4, −22.5 in °F); `app_settings::tests::follow_macos_takes_the_chosen_unit_and_otherwise_the_region_default`; `launcher_widgets_tests::the_panel_and_home_carry_the_same_temperature_unit`.
### P-291 — Tests that accepted a wrong answer: a later rule, a bar running ahead, an older frame's callback
- Date: 2026-12-29 · Feature: weather-bar-storage-progress (PR #129) · Caught in: review (CodeRabbit, after the board signed off)
- Missed by: se-senior-engineer and the review board · Caught by: CodeRabbit (three minor threads on #129)
- What happened: the Reduce motion test searched all CSS after the block, so a matching rule later in the file passed it. The Storage test asked only that the delay had grown, so a bar that ran twice as fast passed. The no-fade step let an earlier change's frames restore the fade during a newer change; no test overlapped two changes.
- Root cause (retro): tests. Each checked that the right value appeared, not that it was the only value that could pass: no bound on where the match came from, no comparison with the elapsed time, no overlapping calls.
- Prevention: a source pin is cut to its own block; a motion test compares the animation's position with the clock (`Animation.currentTime` against `performance.now()`); a delayed callback that undoes a state change is tied to the change that scheduled it (a turn counter) and tested with two changes overlapping.
- Test: `tests/work-card-motion.test.mjs` (Reduce motion block only), `ui-tests/storage-real.spec.mjs:232` (position against the clock, within 400 ms), `tests/home-weather.test.mjs` "when the tint changes…" (two overlapping changes; red on the code before the turn counter).
- Linear: none.

### P-290 — The working card's bar started over on every redraw (recurred)
- Date: 2026-12-29 · Feature: weather-bar-storage-progress (PR #129) · Caught in: production (owner: "the progress is always getting restarted … I think that is recurring again")
- Missed by: se-senior-engineer (earlier fix) · Caught by: owner; round-1 review then found the reduced-motion copy (se-ux-reviewer UX-1, MAJOR)
- What happened: Clean up storage › Checking this Mac redraws its whole page, card included, on every status poll. The CSS animations of the moving bar and the ring had no delay, so each new card began them at the left. The earlier fix (`startTime=0` in `ui/look/work.js`) only covered the card `wkSync` keeps, not pages that draw a new one. The first fix here missed the Reduce motion rule, whose `animation` shorthand reset the delay again.
- Root cause (retro): implementation. `work.js` already set `--wk-at` (the elapsed time) on every card, but no CSS rule used it, and the fix was checked on one caller and one motion setting.
- Prevention: every animation on the working card (and any shorthand that overrides it, including under `prefers-reduced-motion`) starts at `var(--wk-at,0ms)`, so a redraw carries on whoever draws the card.
- Test: `tests/work-card-motion.test.mjs` (all three animations; red with any delay removed), `ui-tests/storage-real.spec.mjs` "while the check runs, its card is drawn on every poll and the moving bar carries on instead of starting over" (red on the old CSS: delay `0s`).
- Linear: none (owner-reported, no ticket).

### P-289 — The CI re-run helper could re-run a superseded run, and its test only read the text
- Date: 2026-12-29 · Feature: CI on one macOS machine (PR #128) · Caught in: review (CodeRabbit)
- Missed by: author's own tests · Caught by: CodeRabbit (four threads on #128)
- What happened: the first `rerun-unacquired.yml` re-ran any run with a "not acquired by Runner" job. A run that a newer push had superseded qualified, and re-running it would cancel the newer run in the same concurrency group. A failed annotation lookup read as "nothing to re-run". The test only matched strings in the workflow, so removing the no-match guard still passed, and the command checks allowed an extra filter that would drop the `@linux-gap` tests from both jobs.
- Root cause (retro): implementation and tests. The logic sat in inline shell that no test ran, and the assertions checked that words were present rather than what the helper does.
- Prevention: workflow logic with a decision in it goes in a script under `scripts/` with its dependencies passed in, and its test runs it against a fake for each branch (match, no match, superseded, lookup down, attempt limit). Command checks match the whole line.
- Test: `tests/ci-rerun-unacquired.test.mjs`; the whole-command checks in `tests/verify-built-license-config.test.mjs` and `tests/tested-tree.test.mjs`

### P-287 — Green CI and our own tests passed 14 defects that CodeRabbit then found in PR #126
- Date: 2026-12-27 · Feature: reminders, weather, Bluetooth, meeting notes, rename (PR #126) · Caught in: review round after push (CodeRabbit), after CI had passed
- Missed by: implementation and our own review of the PR (CI passed) · Caught by: CodeRabbit
- What happened: 14 real defects, two of them Major. A reminder covered the screen with a hit area the native check rejects (2560 px wide). A call offer waited behind a break prompt the screen was not showing ("Off" while the mic was busy). An unknown microphone state (macOS older than 14.4, or a failed read) was treated as free, so a full-screen break could cover a call. A Home reading from the last city was shown for a minute after the city changed. An expired forecast hour was shown. A regenerated meeting title took today's date, not the meeting's, and dropped a calendar title when the event was no longer selected. Unknown battery drew the empty battery face. Two "regression" tests only read the source text.
- Root cause (retro): planning and review. For each new state (mic busy/unknown, city, forecast hour, battery level, title source) we tested the normal case. We did not list the unknown value, the context changing while the page was open, or a late answer. Two tests matched strings in the source, so they passed on the wording, not on what the app does. CI passed because it only exercised the cases above. Our review did not check the diff against a list of states, so nothing asked for the unknown, changed-context and late-answer cases.
- Prevention: for every new state variable, write down (in the LLD or the PR) its unknown value, what happens when the context changes while the page is open (city, calendar, device, date), and what happens when a late answer arrives. Each one gets a test that drives the behaviour. A test that only matches text in a source file does not count as a regression test; extract the logic into a file the test can run (ui/data/meeting-titles.js, assets/ergonomics-hit-tiles.js). Native "cannot say" answers are a separate code (-1), never the same as "none" (0).
- Test: `src-tauri/src/call_detect.rs` (`a_failed_native_read_is_unknown_not_a_free_microphone`, `zero_means_nothing_is_capturing_and_a_count_names_the_apps`), `src-tauri/src/ergonomics.rs` (`an_unknown_microphone_state_keeps_a_wellness_reminder_a_corner_card`, `a_busy_microphone_with_off_hides_only_the_wellness_reminder`), `src-tauri/src/launcher_widgets_tests.rs` (`a_forecast_hour_that_has_ended_is_waiting_not_shown`), `tests/ergonomics-hit-tiles.test.mjs`, `tests/meeting-titles.test.mjs`, `tests/test_rename_by_content_unittest.py` (`equal_suggestions_are_reserved_in_name_order…`). Still open at the time of writing: the Bluetooth battery items (need an approved mock) and the two text-only tests in `tests/review-fixes-126.test.mjs` (need a DOM harness).
- Linear: none (PR #126 review)

### P-286 — The tour test only read the text, so a covered card passed
- Date: 2026-12-23 · Feature: app tour · Caught in: the owner's first start of v1.1.0
- Missed by: se-frontend · Caught by: the owner
- What happened: on step 5 the settings panel covered the tour card, the app behind it was nearly black, and on
  three steps the outline was in the wrong place. A test also failed on `main` because it assumed version 1.0.
- Root cause (retro): implementation and review. The target was raised above the whole tour, which only works for
  small targets. The full-window layer had `role="dialog"`, and dialogs later got a solid fill. The outline followed
  the window's scrolling, but the app scrolls inside. The test checked the words on each step, not what is visible.
- Prevention: a test for something drawn over the page asks what is on top (`elementFromPoint`) and where it sits.
  `role="dialog"` goes on the visible box, never on a full-window layer. Tests take the version from the app.
- Second miss (v1.1.1, found in the installed app): step 6 had no outline, because the desktop app replaces the
  Storage page and keeps its title there. Check UI fixes on the page the desktop app shows, not only the web page.
- Test: `ui-tests/app-tour.spec.mjs`, `ui-tests/storage-cleaner.spec.mjs`, `tests/app-tour-ui.test.mjs`.

### P-288 — A new saved field was not allowed by the store's validator
- Date: 2026-12-28 · Feature: Meeting notes titles on #126 · Caught in: CI (ui-suite, 9 Linux and macOS meeting tests)
- Missed by: se-senior-engineer, unit tests · Caught by: CI UI suite ("Could not save these notes")
- What happened: the title source was added to the notes' `inputs`, but the local store only accepts `coachSessionId` there. Every meeting save was refused, and the UI showed a save error.
- Root cause (retro): tests. The Node tests called the saving code without the store's validator, and the UI tests were not run before the fix was pushed.
- Prevention: a field added to a saved record is added to the store's validator in the same change, and the store's test covers both its accepted values and a refused one.
- Test: `tests/local-records.test.mjs` ("notes keep how their title was made, and an unknown title source is refused")

### P-285 — A regular reading waited on the main thread
- Date: 2026-12-23 · Feature: menu-bar stats · Caught in: performance check of the installed v1.0.195
- Missed by: se-senior-engineer, since the first public release · Caught by: `sample` on the running app
- What happened: with menu-bar stats on, the window froze for about 0.15 seconds every 5 seconds.
- Root cause (retro): implementation. `system_hardware_metrics` was a plain `#[tauri::command]`, which runs on the
  main thread, and slept when its last sample was over 5 seconds old. It is read every 5 seconds, so the sample was
  nearly always just too old. The test for #107 looked only for commands that wait for Python.
- Review catch (CodeRabbit, #108): the first fix kept samples longer but still timed them with the clock people can
  set, so a correction changed the watts. Time between two readings uses a monotonic clock.
- Prevention: a command that waits for anything is `#[tauri::command(async)]`. A limit on how old a saved value may
  be is well above the interval it is read at.
- Test: `tests/native-command-threads.test.mjs`, `tests/macos-hardware-tests.swift`.

### P-280 — A state that is only passed through was treated as an end state
- Date: 2026-12-23 · Feature: on-demand-sidecar · Caught in: review after merge (#105)
- Missed by: se-senior-engineer · Caught by: CodeRabbit
- What happened: a licence change that failed while Python was stopping was reported as delivered, although Python
  can refuse to stop. A finished media job had no expiry for a moment, so the new background check could delete its
  copies.
- Root cause (retro): implementation. Each path was tested before and after the change of state, never in between.
- Prevention: for every new background reader or retry, list the states a record passes through and test one read in
  each; set the fields that belong together under one lock.
- Test: `a_licence_change_reaches_a_running_python_and_waits_for_the_start_otherwise` (Rust),
  `tests/test_media_jobs_unittest.py::test_a_job_that_just_finished_is_not_out_of_date`

### P-281 — A failure was ignored and reported as success
- Date: 2026-12-23 · Feature: on-demand-sidecar · Caught in: review after merge (#105)
- Missed by: se-senior-engineer · Caught by: CodeRabbit
- What happened: a rename that could not be rolled back counted as put right; a journal entry that could not be
  deleted was forgotten, so the next start would have undone a finished rename; Python counted as stopped although
  ending it had failed.
  The first fix repeated it (#107): the record of a half-finished repair could be cleared away, and a settled folder
  was tried again with the others. The second fix (still #107) let two jobs repair one rename at the same time, work in
  folders of another job, and use an undo twice.
- Root cause (retro): implementation. The code asked whether the step had run, not whether it had worked.
- Prevention: after a second finding in the same code, list its states and callers and simplify it, instead of adding
  another exception. For every ignored error, write down what the next start or the next caller finds, and test that.
- Test: `tests/test_rename_journal_unittest.py::test_files_a_failed_repair_left_behind_are_not_renamed_and_are_tried_again`,
  `::test_a_rename_whose_record_cannot_be_cleared_is_taken_back`,
  `::test_a_rename_that_is_only_partly_taken_back_keeps_its_record`,
  `::test_a_settled_folder_is_not_touched_when_another_one_is_tried_again`,
  `::test_a_repair_stays_in_the_folders_of_the_rename_that_asks_for_it`,
  `::test_two_jobs_do_not_repair_the_same_rename_at_once`,
  `::test_an_undo_works_once_also_when_its_record_cannot_be_deleted`,
  `it_counts_as_stopped_only_once_the_process_is_gone` (Rust)

### P-282 — A file, port or process was trusted because of where it is
- Date: 2026-12-23 · Feature: on-demand-sidecar · Caught in: review after merge (#105)
- Missed by: se-senior-engineer · Caught by: CodeRabbit
- What happened: tokens were sent to whatever held Python's port during a start; recovery and undo could take a file
  that another program had put in the same place.
  The first fix repeated it (#107): an undo accepted a file by size and time alone, and a licence change was sent
  again after a stop that nobody had answered.
- Root cause (retro): design. The check and the use were two steps, and only the first one was looked at.
- Prevention: prove who it is before a secret is sent; compare the identity again after a move, and put back what is
  not ours.
- Test: `a_licence_change_reaches_a_running_python_and_waits_for_the_start_otherwise` (Rust),
  `tests/test_rename_journal_unittest.py::test_a_file_replaced_while_it_is_put_back_is_left_where_it_was`,
  `::test_an_undo_leaves_out_a_file_that_was_replaced_as_it_was_renamed`,
  `::test_an_undo_moves_nothing_on_a_drive_with_another_number_and_is_kept`,
  `a_missed_licence_change_is_given_only_to_a_python_that_proves_itself_again` (Rust)

### P-283 — Something that always ran became optional, and its users were not checked
- Date: 2026-12-23 · Feature: on-demand-sidecar · Caught in: review after merge (#105)
- Missed by: se-senior-engineer · Caught by: CodeRabbit
- What happened: requests kept deadlines of 15 to 30 s although Python may need 60 s to start; the invoice page kept
  a folder the new process did not know; the editor kept an expired PDF; saved file ids did not match after a drive
  was connected again.
  Making the deadlines longer (#107) would have frozen the window, because one command waited on the main thread.
- Root cause (retro): planning. The plan listed what Python holds, not who relies on it being there.
- Prevention: when a lifetime changes, list every caller and every saved id, and test each one after a restart.
- Test: `tests/invoices-ui.test.mjs` ("a folder the helper forgot…"), `tests/helper-start.test.mjs` ("an open PDF is
  reported as closed…"), `tests/test_rename_journal_unittest.py::test_an_undo_works_after_its_drive_came_back_under_another_number`.
  `tests/native-command-threads.test.mjs`. The deadlines have no test.

### P-284 — The author's own review was the only one
- Date: 2026-12-23 · Feature: on-demand-sidecar · Caught in: review after merge (#105)
- Missed by: se-senior-engineer · Caught by: CodeRabbit
- What happened: #102 and #103 were merged after a review by the session that wrote them. It found four bugs; an
  independent one then found 11 major ones.
- Root cause (retro): review. Code, tests and review shared the same assumptions.
- Prevention: rules 5, 6 and 8 in `.claude/se-rules/personas/reviewer.md`.
- Test: none possible; it is a step of the workflow.

### P-279 — A refused start-up read taken as "the user turned it off"
- Date: 2026-12-22 · Feature: clipboard history · Caught in: production
- Missed by: se-senior-engineer · Caught by: user ("anything i copy from paradev terminal is not added to history")
- What happened: the clipboard worker read its settings before the licence reached the Python API, got a 403, treated it as capture off, and never asked again. No copy was recorded until a restart or a settings change.
- Root cause (retro): design. Two start-up threads had no agreed order, "any HTTP answer" counted as ready, and a failed read fell back to the same value as a user's "off".
- Prevention: a failed or refused read is its own state, never a settings value; whatever a worker was refused for must tell it when that changes. Core features should not depend on Python (HLD on-demand-sidecar 1.1.0).
- Test: `global_clipboard::tests::capture_settings_refused_before_the_licence_arrives_are_read_again_after_it`

### P-002 — New native behaviour tested only through pure helpers (again)
- Date: 2026-12-10 · Feature: dictation-mic-ready-cue, screenshot-mask-pii · Caught in: review round 1
- Missed by: se-senior-engineer · Caught by: se-qa (QA-1, QA-2, QA-3, QA-4, MAJOR)
- What happened: the warm press opening ready, the warm-hold change applying at once, and the
  120 ms tick guard in the audio tap were each tested only through a pure Swift helper. Deleting the
  line that wires each into `OfficeKitAudioCapture` left every test green. Masked HEIC conversion,
  the one capture-bar path with its own code, was missing from the MP-3 action loop.
- Root cause (retro): implementation. P-001's lesson ("drive the state holder, not only its
  helpers") was in the Completed section, so it was not read as an active rule; the agent brief
  asked for "tests" without asking for a mutation proof on the wiring line.
- Prevention: for native state behaviour, the test calls the same entry point production calls
  (a seam on the state holder, not a parallel helper), and every new branch of a shared runner
  (here: the HEIC path) is in the cross-action test loop. Agent briefs for native work ask for one
  mutation proof per new behaviour.
- Test: `tests/macos-dictation-hotkey-state.swift` (warm start, warm-hold change, tap decision — each
  seen red under the qa.md mutations), `src-tauri/src/capture_bar/runtime.rs` (MP-3 loop with
  `convert:heic`).
- Linear: none (owner-reported work, no ticket).
- Recurred: 2026-12-30 · tinyasr · se-qa QA-1 (BLOCKER), QA-2 (MAJOR): the TinyASR branches inside
  `dictation_model_delete`, `dictation_set_spoken_language` and `dictation_prepare_model` had no test, and
  `engine.is_none()` was asserted on a state that never had an engine. Each command is now one call to a
  function the tests call (`remove_speech_model`, `spoken_language_choice`, `begin_prepare`,
  `select_speech_model`), and each of QA's mutations was seen red in `src-tauri/src/lib.rs`.
- Recurred: 2026-12-11 · capture-bar-working-spinner · se-qa QA-1 (BLOCKER): the working-overlay
  spinner's start/stop wiring had no test; deleting `startAnimation`, the re-render guard or the
  hidden-ancestor check left every test green. Fixed by moving the overlay to
  `src-tauri/macos-capture-bar-working.swift`, compiled into the capture-bar test binary, with an
  injected counting spinner; all three mutations seen red.
- Recurred: 2026-12-29 · weather-bar-storage-progress (PR #129) · se-qa QA-1 (MAJOR): the Home
  title-bar tint was tested by running `homeBarTint` on a stand-in window and reading `look.css` as
  text; a rule tinting every page stayed green. Fixed with `ui-tests/home-weather-bar.spec.mjs`,
  which reads the computed colours of the real bar on Home, on Files and with no reading.

### P-003 — Overlay text laid out at one card size only
- Date: 2026-12-11 · Feature: capture-bar-working-spinner · Caught in: review round 1
- Missed by: se-senior-engineer · Caught by: se-code-reviewer (CR-1, MAJOR), se-qa (QA-2, MAJOR)
- What happened: putting a 16 pt spinner beside "Masking personal details…" (162 pt) truncated the
  text on stacked older cards, which are 176 pt wide; it was checked only on the newest card and the
  hover card.
- Root cause (retro): implementation. The capture bar has three overlay sizes (`previewSize`,
  `olderSize`, the 280 × 150 hover preview) and the change was reasoned about at one.
- Prevention: any text placed on a capture-bar card is laid out by a pure function and tested at
  every card size with every text it can show (fitting width kept, no overlap, inside the box).
- Test: `tests/macos-capture-bar-logic-tests.swift` `workingOverlayLayout()` (failed at 160 < 162 on
  the older card before the stacked layout used the full width).
- Linear: none (owner-reported work, no ticket).

## Retired

## Completed

### P-001 — Dictation said "Listening…" before the microphone was on
- Date: 2026-12-10 · Feature: dictation-overlay · Caught in: production (owner use)
- Missed by: se-senior-engineer · Caught by: user
- What happened: the held-key overlay showed "Listening…" at key-down, before `AVAudioEngine`
  started (0.2–2 s, longer on Bluetooth). The first words went into a microphone that was not
  on yet. A dead or muted input was only reported after key release (#46), so the person had
  to say the whole sentence first.
- Root cause (retro): design. The overlay state followed the *request* to capture, not the
  *evidence* of audio. `engine.start()` succeeding was treated as "recording". The #46 fix
  detected silence at stop time but never asked when the user could have known earlier.
- Prevention: a UI state that promises the device is working ("Listening", "Connected",
  "Recording") is shown only after the device has proven it (first non-zero sample), with a
  named timeout that reports failure while the user can still act.
- Test: `tests/macos-dictation-hotkey-state.swift` (begin → "Getting mic ready…", first sound →
  "Listening — speak now" (texts as of 2026-12-10; originally "Starting microphone…" / "Listening…"), never over a transcript or failure; run by
  `scripts/run-macos-dictation-hotkey-tests.mjs`; seen red when `begin()` was reverted to
  "Listening…"), `src-tauri/src/lib.rs`
  (`a_silent_held_key_capture_ends_now_and_the_later_release_does_nothing`,
  `a_live_ended_or_foreign_capture_is_left_alone`, `a_silent_menu_bar_capture_ends_like_the_held_key`),
  `src-tauri/src/dictation.rs` (`mic_start_tests`).
- Review catch (round 1, QA-1/QA-2 MAJOR): the first version only tested pure helpers; the code
  that shows the text and abandons the capture had no test, so the original bug could return green.
  Lesson: a regression test for a UI-state bug must drive the state holder, not only its helpers.
- Linear: CR-391
- Review catch (PR #126, CodeRabbit, 2026-12-26): a weather reading that arrived while Files was open re-rendered
  Home and blanked Files; a reading was kept after the city changed; two devices with one name shared one battery
  level; a meeting title with one unsupported word was saved; a cancel during the title step still returned success;
  the native menu-bar feed dropped devices with no overall level. Lesson: a late background result must check the
  page it is for before drawing, and matches must use an identity (city place, device identity), not a display name.
