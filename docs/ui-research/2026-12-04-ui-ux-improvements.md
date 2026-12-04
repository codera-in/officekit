# UI/UX improvements — branch `ui-ux-improvements`

Items the owner raised on 2026-12-04, in the order given.

Workflow:
1. **Mock phase, one item at a time.** Each item is mocked (before and after), inspected in the Superset Browser,
   checked with `node scripts/check-mock-buttons.mjs`, and approved before the next item starts.
2. **Build phase, all at once.** After every item is approved, all of them are implemented in one stretch, with tests.
3. **One PR** for the whole list.

Status values: `raised` → `mocked` → `approved` → `implemented` → `verified`.

Build phase finished 2026-12-04: all 21 items are implemented with tests. The approved HTML mocks were removed from the worktree after approval; each item's section below records the approved decision. Checks that need a real Mac (native panels, title-bar inset, notarized build) are listed in the pull request.

| # | Item | Screen | Status | Mock | Notes |
|---|------|--------|--------|------|-------|
| 1 | Copy gives no feedback on the screenshot capture overlay | Capture bar card (native Swift panel) | implemented | Waived by owner | See item 1 below |
| 2 | Switching between desktops doesn't work (can't go to a full-screen app) | Desktops menu-bar drawer (native Swift) | implemented | `design/mocks/desktops-fullscreen-go-to.html` | See item 2 below |
| 3 | Move "Trim copied text" to clipboard history; regroup the whole Settings page | Settings page, Clipboard & Snippets Studio, Launcher page | verified | `design/mocks/settings-regroup.html` | See item 3 below |
| 4 | Mac features (clipboard, launcher, windows, desktops, screenshots, dictation, ergonomics) live in Settings, not tool pages; search finds tools, Mac features and every setting (⌘K, catalogue, launcher) | Settings, ⌘K search, tool catalogue, launcher | verified | `design/mocks/settings-search-mac-features.html` | Builds on item 3. Voice Transcription and Screenshot editor stay tools |
| 5 | **Crash:** app aborts when an ergonomics reminder window opens (about every 20 min) | Reminder companion window (Rust/AppKit) | implemented | — | See item 5 below. Build first. |
| 6 | Revamp the audio tools as three separate tools: Voice Transcription (Record / Transcribe a file / History), Meeting Notes, Speech Coach; each ends with a "Related" line linking its siblings; dictation setup moves to Settings › Dictation | Audio tool pages, Settings › Dictation | implemented | `design/mocks/voice-transcription-revamp.html` | Depends on items 3 and 4 |
| 7 | Use the full window: one 42 px header row on every tool, edge-to-edge work area for editor-style tools, full-width two-pane layout for calculators and result tables (EMI…), readable column for forms, no app footer | All tool pages (PDF editor, Screenshot editor, calculators, …); Screenshot editor also gets larger tool-rail icons and a new Remove background tool (Vision, macOS 14+) | implemented | `design/mocks/full-page-workspace.html` | Document view gains about 190 px in a 700 px window |
| 8 | Unlock PDF gives no success feedback, and Unlock PDF stays as the primary button: add ready / working / done states (plus wrong-password / no-password for Unlock). Owner: apply to **all PDF and image tools** in this PR, including batch results and text results | All 17 PDF and image tools (no Word tools exist; Office conversion is in the Media Toolkit) | implemented | `design/mocks/unlock-pdf-result.html` | One shared result component |
| 9 | Storage analyser: open on the last result (disk bar, "X GB can be freed safely", safe groups pre-selected, your files never), review in place, done → Empty Trash…; automatic weekly check (idle and on power) and a macOS notification when free space is under 10% / 20 GB or more than 10 GB can be freed; Settings › Storage. Duplicate files and similar photos fold into the results as "Your files" groups (one copy always kept, similar photos never pre-selected); the Fast Duplicate Finder and Find Similar Images pages go, and their search entries open the group | Storage analyser, Settings › Storage, macOS notifications (new), Fast Duplicate Finder, Find Similar Images | implemented | `design/mocks/storage-auto-check.html` | Never deletes automatically (PRD 2026-10-14 kept) |
| 10 | Menu-bar drawers compact and usable: CPU, Memory, GPU, Network, Quick controls. Headline number in the header, small labelled meters instead of rings, short history strip, 26 px list rows with Quit on hover, links instead of buttons, unavailable rows hidden; Quick controls 28 px rows, "Pause all for 1 hour" link, labelled menu-bar chips | `macos-drawers.swift`, `quick-controls.js` | implemented | `design/mocks/menu-bar-drawers-compact.html` | 300 px wide, max about 420 px tall (from 460–900) |
| 11 | Developer tools instant and compact: Network diagnostics merges DNS, Ping and Interfaces (one host field, Enter runs DNS and ping; This Mac loads on open); JSON & YAML, URL, JWT and Data Converter are live side-by-side with no Run buttons, Copy as the main action; category becomes "Developer & network" | Network diagnostics, JSON & YAML Formatter, URL Encoder & Decoder, Offline JWT Inspector, Spreadsheet & Data Converter | implemented | `design/mocks/developer-tools.html` | Brings Network diagnostics under the button limit |
| 12 | System overview loads fully on open: CPU, Memory, Disk and Battery tiles; one "What's using your Mac" table (CPU, Memory, Energy; Quit on hover); "For this Mac" suggestions with fix-it links; "This Mac" replaces "Redacted system summary"; Copy summary | System overview (System Information, CPU & Memory Overview) | implemented | `design/mocks/system-overview.html` | Shares meters and list with item 10 |
| 13 | Color converter instant: one field with any format auto-detected, every format at once with Copy each (HEX, RGB, HSL, HSV, Swift), Pick from screen (NSColorSampler), opacity slider, recent colours, WCAG contrast check; no Convert or Clear; Unit Converter gets the same treatment | Color Converter, Unit Converter | implemented | `design/mocks/color-converter.html` | Item 11 instant rule |
| 14 | All dropdowns opaque: native macOS select menus are see-through; one shared OfficeKit menu component enhances every `<select>` (real select kept hidden), solid in both themes, keyboard and VoiceOver like native, filter field over 12 options | Every HTML dropdown in the app | implemented | `design/mocks/opaque-dropdowns.html` | AppKit menus in Swift panels unchanged |
| 15 | One Tools page: Home and All Tools merge into "Tools" (app opens on it); sidebar Tools + Activity + Settings; Recent row of 4 with what-you-did hints, Favorites section, every tool as a compact row by category, category chips, no Open Tool / View all links, marketing heading removed | Home, All Tools, Favorites, Recent tools pages; sidebar | implemented | `design/mocks/one-tools-page.html` | Old routes redirect to sections |
| 16 | Slim app chrome: one 40 px bar in the title-bar row (Tools, Activity, search, Settings, ?); sidebar and footer removed; ? menu holds Tour, shortcuts, Report a problem, Appearance, version, update; licence pill only when trial/expired; window layout to Settings | Top bar, sidebar, footer on every page | implemented | `design/mocks/app-chrome-slim.html` | Builds on 4 and 15 |
| 17 | Invoices revamp (UI only; same storage, API and money rules): first-run card and workspace list; home with Outstanding / Overdue / Paid / Drafts tiles and status chips; editor with Bill to + Due, line items as a searchable table, live totals and live PDF preview, autosave; issued view with timeline and pre-filled payment; Clients/Items list+detail; Reports period chips; Settings behind ⚙ with live design preview | Invoices module | implemented | `design/mocks/invoices-revamp.html` | Uses 7, 14, 16 |
| 18 | Ergonomics settings page: one Settings › Ergonomics page (item 4) with "next reminder" status and Pause; each reminder one row with a toggle and an inline sentence; head-angle and meetings rows; companion and quiet hours; autosave, no Save; 5 catalogue entries become search entries | Ergonomics (Break, Eye rest, Water, Head-angle, Meeting countdown) | implemented | `design/mocks/ergonomics-settings.html` | Detail for item 4; crash fix is item 5 |
| 19 | File tools: 15 File Utilities entries become 6 tools (Rename files, ZIP & archives, Compare, File inspector, Find files, Split & join); Duplicate Finder goes to Storage; old IDs stay as search entries | File Utilities category | implemented | `design/mocks/file-tools.html` | Uses 9 and 15 |
| 20 | Image tools: 18 entries become 4 (Resize, convert & compress batch with presets and steps; Image editor = Screenshot editor renamed; Collage & contact sheet; App & web icons); EXIF/colours → File inspector, Compare Images → Compare, Similar → Storage, Data URI → Developer utilities, Media Toolkit listed under Video & audio | Images category | implemented | `design/mocks/image-tools.html` | Uses 7, 9, 11, 19 |
| 21 | Rest of Developer & Data: JSON Compare + Text Diff → Compare › Text (JSON detected, structural changes by path); Timestamp Converter → workbench Timestamp with time zones; Text Metrics + Change Case → workbench Text; UUID → new workbench view; QR code → Images, revamped (Link/Wi-Fi/Text/Contact/Email, live, Copy image) | JSON Compare, Text Diff, Timestamp, UUID, QR, Text Metrics, Change Case | implemented | `design/mocks/developer-data-tools.html` | Extends 11, 19, 20 |

**Build order** (one commit per item, one PR): 5 (crash) → 1 → 2 → 3 → 4 → 7 → 8 → 6 → 9 → 10 → 11 → 12 → 13 → 14 → 15 → 16 → 18 → 19 → 20 → 21 → 17 (Invoices last, the largest). Items 3 and 4 come before 6 because the audio tools
move their setup into Settings › Dictation. Item 7 comes before 8 because the result states sit inside the new header and layout.

## 1. Capture bar Copy feedback

**Problem.** Copy on a capture bar card writes the image to the pasteboard (`copyImage` in
`src-tauri/macos-capture-bar.swift`) but nothing on screen changes. The ⌘C shortcut and the menu's
"Copy to clipboard" item behave the same way, so the user cannot tell whether the copy worked.

**Agreed behavior** (mock waived by owner, 2026-12-04):
- After a successful copy, the Copy button reads **"Copied ✓"** on a green fill for about 1.5 s, then returns to "Copy".
- If the card is not hovered (the copy came from ⌘C or the menu), the resting card's pill shows "Copied" for the same time.
- If the image cannot be read, the button reads **"Copy failed"** on a red fill, and the pasteboard is left as it was.
  Today the code clears the pasteboard and writes only the file URL.
- Clicking Copy again while it reads "Copied ✓" copies again and restarts the timer.
- VoiceOver announces "Copied to clipboard" or "Copy failed".
- No new buttons. The button count is unchanged.

**Tests.** Add the copy result and feedback state to `macos-capture-bar-logic.swift`, where they can be unit-tested,
and cover success, the unreadable-image failure and a repeat click.

## 2. Desktops drawer: going to a full-screen app

**Problem.** Go to presses ⌃N, which full-screen spaces don't have. So a full-screen app's row shows "—" and
can't be clicked (`deskRow` in `src-tauri/macos-desktops.swift`, `plan_go_to` in `src-tauri/src/desktops.rs` refuses
`Fullscreen`). With one desktop plus a full-screen Chrome, nothing in the drawer can switch. Also: the header says
"1 desktops", and the footer hint is a single line that cuts off "rename it."

**Approved by owner 2026-12-04** (mock `design/mocks/desktops-fullscreen-go-to.html`, 0 counted buttons in every frame):
- Full-screen rows get a Go to row action, and clicking the name also goes there. Go to finds the app's full-screen
  window through Accessibility, raises it and activates the app, and macOS switches to that space.
- A current full-screen app is tinted and shows "✓ Here".
- The header reads "1 desktop · 1 full-screen app", with the right plural for each count.
- The footer hint wraps instead of being cut off.
- If the window can't be found, the drawer stays open, shows a red line and reads the list again. Without Accessibility
  access, Go to is greyed out, the same as for desktops today.
- The launcher's "Go to desktop" list includes full-screen apps by the same path.

## 3. Settings page regroup

**Owner request.** "Trim copied text" belongs with the clipboard history settings. Redo the whole Settings page so
related items sit together.

**Approved by owner 2026-12-04, as mocked**, including moving the tool pages' settings into Settings and adding the
theme to General (mock `design/mocks/settings-regroup.html`; Before 4 buttons (over), every After pane 3 or fewer):
- Settings gets a left list of categories, and one category pane shows at a time: General, Clipboard & snippets, Launcher,
  Screenshots, Speech to text, Windows & desktops, Permissions, AI agents.
- Clipboard history and snippets settings move from the Clipboard & Snippets Studio page into Clipboard & snippets.
  **Trim copied text** sits in Clipboard history. The studio page keeps the clip list and the snippet editor, with a link to the settings.
- Each background switch moves next to its details. The screenshot shortcut goes with the Capture bar, and General keeps only
  app-wide settings (startup, appearance, Finder, setup).
- AI agents: "Show output folder" becomes an in-text link, so the pane shows 3 buttons.
- Settings links (the Capture bar's Settings item, Configure links, the setup banner) open the matching category.
- Stored keys and defaults don't change. Trim copied text stays in the capture-bar settings file.
  Implementation must check that trimming still runs when the capture bar is off.

**Implemented 2026-12-04** (`assets/officekit-settings.js`, `assets/officekit-general-settings.js`):
- Trimming runs whether or not the capture bar is on (`CaptureBarSettings::trim_on`); the Rust and Playwright tests cover both.
- The last category opened is remembered on this Mac. `switchTab('global-launcher')` and `switchTab('ergonomics')` open their category.
- "Open at login" is set only in General; the copy in the clipboard card is hidden. "Use OfficeKit from any app" shows in both
  Clipboard & snippets and Launcher, because the launcher needs it on.
- The access banner's Allow, like Allow in Permissions, is a row action and not a counted button. Text links and segmented
  options are never given a button icon or `.btn` by the shared icon script.
- Each category's button count is asserted in `ui-tests/general-settings.spec.mjs`.

## 4. Mac features in Settings, and search that finds everything

**Owner idea 2026-12-04:** system-wide helpers (clipboard manager, desktops and so on) are Mac features, not tools, so they belong in
Settings, "to make it easy for users". Then: "the search should work for all the things", including settings.

**Approved by owner 2026-12-04** (mock `design/mocks/settings-search-mac-features.html`; builds on item 3):
- **Settings sidebar** in two groups, with an on/off dot on each Mac feature:
  - OfficeKit: General, Permissions, AI agents.
  - Mac features: Clipboard & snippets, Launcher, Screenshots, Dictation, Windows & desktops, Ergonomics.
- **Moved into Settings:** Recent clips and the snippet list live in Clipboard & snippets. The Clipboard & Snippets Studio, Global Launcher
  and Ergonomics tool pages are removed, and old links redirect to the matching category. Voice Transcription and the Screenshot editor stay tools.
- **Search covers tools, Mac features and every setting.** It works the same in ⌘K, the catalogue and the system-wide launcher.
  - Typing "trim" finds the Trim copied text setting, showing its current On/Off state and its category.
  - Result order: Mac features, then Settings (capped at 4, with "Show all N"), then Tools.
  - In the launcher, Enter opens the setting; ⌘↵ toggles an on/off setting without opening OfficeKit.
  - Opening a setting result goes to its category, scrolls to the row, highlights it for 2 s and moves focus to it.
- **The catalogue** keeps cards for Mac features, labelled "Mac feature · opens in Settings".
- **One local settings index** serves ⌘K, the catalogue and the launcher. A test checks that every settings row is in the index.

**Implemented 2026-12-04:**
- The index is `assets/officekit-settings-index.js`, a script that assigns one plain-JSON object. The app's CSP does not
  allow `fetch` of local files, so it is not a `.json`. Rust reads the same file with `include_str!` (`launcher_settings()`).
  `tests/settings-index.test.mjs` checks the format; `ui-tests/general-settings.spec.mjs` checks every visible settings
  control is covered by an entry.
- ⌘K and the catalogue match on the Mac (label, extra words, then help text; every typed word must match). Tool search is
  unchanged, and settings still answer when it is unavailable.
- Launcher: settings rows are listed with the tools (they follow the "Show tools" switch). Enter opens OfficeKit at the row
  through the `launcher-open-setting` event.
- **Not built yet:** ⌘↵ in the launcher to toggle an on/off setting without opening OfficeKit. Each setting is saved by a
  different native store, so this needs a per-setting write path; Enter opening the row covers the need for now.
- The full clip list and snippet editor stay as one view, "All clips and snippets", reached from "Show all clips" in
  Settings › Clipboard & snippets (with a "← Clipboard settings" link back). It is no longer a catalogue page. Its Transform
  buttons became one menu, so it shows at most 3 counted buttons.

## 5. Crash when a reminder window opens

**Owner report 2026-12-04:** the app crashed (SIGABRT, v1.0.151) while on Voice Transcription. Owner chose to fix it on this
branch and ship it with the UI items.

**Evidence.** All 7 crash reports on the owner's Mac with this signature (`__rust_foreign_exception` → `abort` on the main thread,
inside tao's `control_flow_end_handler`) have the `start_companion_pointer_loop` thread just started, and each crash came
about 20 minutes after launch, which is the default eye-reminder interval. This includes 1.0.145 on 2026-12-02 (four times) and
1.0.151 on 2026-12-04. Five other 1.0.145 crashes are an ordinary Rust panic within 2 minutes of launch. They have not recurred
since and are tracked separately.

**Root cause.** `make_non_activating` (`src-tauri/src/ergonomics.rs`, added in #17) calls `object_setClass` to change
tao's NSWindow into NSPanel at runtime, then sets `NonactivatingPanel`. AppKit raises an NSException. The exception unwinds into
Rust's event-loop callback, and Rust aborts the process.

**Fix (build phase, first):**
- Remove the class swap. Show the reminder with `orderFrontRegardless`. Record the frontmost app before showing it, and
  reactivate that app after Done, Snooze or Skip, so OfficeKit still doesn't come forward (keeps the #17 behaviour).
- Run every AppKit call made from Rust on the reminder path inside an Objective-C exception guard. An exception becomes a logged
  error and the reminder is skipped, so the app doesn't abort.
- Regression tests: a guard test showing a raised NSException is caught and turned into an error, and a Rust test
  showing the show path never calls the class swap. Add a PITFALLS entry: never `object_setClass` on tao windows; NSExceptions must not cross into Rust.

## 6. Audio tools revamp

**Owner request 2026-12-04:** "revamp" Voice Transcription; keep Meeting Notes and Speech Coach as separate tools; add
related tools "if it makes life simple and easy for users".

**Approved by owner 2026-12-04** (mock `design/mocks/voice-transcription-revamp.html`; Before 15 buttons (over), every After
frame 3 or fewer):
- **Voice Transcription:** a one-line status ("Ready · model · language · mic", with a link to Settings › Dictation) and tabs for
  Record, Transcribe a file and History. Recording shows a timer, level meter and live transcript, with Stop as the only button.
  The result has Transcript and English translation tabs (translation only for models that support it) and is saved automatically.
  The bar holds Copy, Download .txt and Open in Finder. Choose file… is in the drop zone. Setup shows as a numbered checklist only when
  something is missing.
- **Meeting Notes:** its own page with Record (mic plus Mac audio by default, mic only as an option; named after the current
  calendar meeting when calendar access is on), Import a recording, and Saved meetings. Notes are made when recording stops, so
  "Generate meeting notes" goes. The result has Notes and Transcript tabs. The formatter is still extractive, so it isn't called AI
  (keeps the 2026-10-17 audio-tools-split decision).
- **Speech Coach:** its own page with Overview (pace, filler words, trend) and Sessions. "Start a practice session" is the one button.
  "Clear coach history" is a link. The live-cue switch stays in Settings › Dictation.
- **Related line:** each audio page ends with one line of text links to its 2 siblings, with a few words each. It comes from the
  tool catalogue that search uses, shows at most 3 links, and hides while recording.
- **Settings › Dictation** gets the key, model, languages, downloaded models, smart dictation, per app, personal dictionary,
  Speech Coach switch, troubleshooting and history retention. Microphone and Accessibility go to Settings › Permissions.
- **Removed:** Save to History (results save automatically), Clear transcript and notes (replaced by a Delete link), and Optimize audio
  copy (it stays in the Media Toolkit).
- Stored keys, transcript history and saved meeting notes stay compatible.

## 7. Full-window tool layout

**Owner request 2026-12-04:** use the whole window for tools with a work area, keep the title minimal; then "same for" the EMI
calculator and the Screenshot editor; bigger editor icons, different or bigger Undo/Redo arrows, and a Remove background tool.

**Approved by owner 2026-12-04** (mock `design/mocks/full-page-workspace.html`; button counts unchanged in every frame):
- **One header row (42 px) on every tool:** "All tools › Tool name ⓘ". The description moves into the ⓘ (hover, focus, VoiceOver). The
  eyebrow label and the description line go. Esc still goes back. Work-area tools also put the open file (with Replace…/Close), page
  and zoom, Undo/Redo and ⋯ in this row.
- **No app footer.** The version and tagline move to Settings › General › About.
- **Three layout types:**
  - Work area (PDF editor, Screenshot editor, PDF compare, redaction preview, image tools with a preview): full width and height, no card or margins.
  - Calculator / result table (EMI and the other finance calculators, Bank Statement results, Network diagnostics): inputs and answer
    in a 300 px left column, the table fills the rest with one scroll area and fixed headings. Under 900 px it stacks.
  - Form (converters, Compress, audio tools, Settings): a centred column of about 760 px.
- **Screenshot editor:**
  - Capture bar settings moves into ⋯. "On this device" and "original untouched" move into ⓘ.
  - The tool hint moves into the bar's status.
  - Tool rail: 40 px targets with 22 px line icons, a clear selected state, and name plus shortcut on hover.
- **Undo/Redo** (PDF and Screenshot editors): 34 px buttons with 20 px curved-arrow line icons, with "Undo (⌘Z)" / "Redo (⇧⌘Z)" on hover.
- **Remove background (new):**
  - Last in the Screenshot editor rail, shortcut R. It finds subjects as soon as it's chosen; click to keep or drop a subject.
  - Background can be none, white or a colour. Saves as PNG to keep transparency; JPEG uses the chosen colour.
  - One undoable step. Runs on the Mac with Apple Vision (macOS 14+), with no download or upload. Greyed out with "Needs macOS 14" on older systems.
  - The same engine also powers a batch "Remove background" in the Media Toolkit, and search finds it.
  - Native code: validate the input, keep the image bounded, and add tests for no subject, multiple subjects and an unsupported OS.
- **Addendum, calculators without a table (owner screenshot of Simple interest, approved by owner 2026-12-04):**
  - Applies to Simple interest, Compound interest, VAT & sales tax, Freelance hourly rate, Margin & markup, Break-even, Depreciation and Everyday percentages.
  - Inputs go in the 300 px left column (as EMI), with the unit menu beside its field.
  - One big answer with its formula in words, then 1–3 secondary values as plain rows. No boxed cards, so nothing overflows or breaks mid-word.
  - Values that repeat an input ("Duration in years"), the method and the footnote move into ⓘ.
  - The bar has Copy only. Save result and Download… go, because there's no file. History still records the result.
  - Tests: no result text overflows its column at 900 px width; long method text stays in ⓘ; button count 1.

## 8. Clear result states for every PDF and image tool

**Owner report 2026-12-04:** after unlocking a PDF there's no success feedback, and Unlock PDF stays as the primary button. Owner then
asked for "the structure for all the pdf / word / image tools". No Word tools exist; Office conversion is in the Media Toolkit.

**Approved by owner 2026-12-04** (mock `design/mocks/unlock-pdf-result.html`; every After frame has 2 buttons or fewer):
- **One shared result component**, with three states:
  - Ready: one primary action; once a file is chosen the drop zone shrinks to a file row with "Change".
  - Working: the button shows progress and is disabled.
  - Done: a green card with a headline, details and "Your original is unchanged", plus a "Do another" link. The tool's action leaves the bar.
    The bar holds Download (and Copy when the result is text or a table). Download becomes "Show in Finder" after saving. VoiceOver announces the result.
- **Batch:** the headline counts successes and the total saving, each file gets a row, and a failed file shows its reason and a fix-it link
  without hiding the successes. "Download N files" saves only the files that worked.
- **Unlock PDF:**
  - Plain help text (no NFKC/byte wording; the limit is only shown if exceeded), with Return to unlock.
  - A wrong password shows an inline red error and nothing is saved.
  - A PDF with no password says "nothing to unlock", with a link to Protect it instead.
  - The password field is cleared on success and never logged.
- The "never guesses passwords" note appears once. The unrelated CSV note at the bottom of the page goes.
- **Coverage:** all 17 tools listed in the mock's table. The PDF editor, Screenshot editor and Find Similar Images are workspaces, so they only
  get "Saved ✓" in the bar for 2 s.
- **Never two primary buttons in the bar.** UI tests assert each tool's states and button counts.
- Find Similar Images becomes part of the storage results (item 9), so the "Saved ✓" note for it no longer applies.

## 9. Storage analyser: results, automatic checks, notification, duplicates and similar photos

**Owner request 2026-12-04:** the storage analyser needs functionality and usability improvements, an automatic scan, and a prompt or notification
when something needs cleaning. Then: "about the duplicate file finder / similar image finders?"

**Approved by owner 2026-12-04** (mock `design/mocks/storage-auto-check.html`; 1 button or none in every After frame):
- **The page opens on the last result**, never on an empty form.
  - A disk bar ("451 of 494 GB used · 43 GB free") coloured by type, with the removable part hatched.
  - A headline: "31.6 GB can be freed safely, and 17.8 GB more in your files once you've checked them".
  - "Checked 2 h ago · Check now" sits in the header. With no earlier result, the check starts on open.
- **Two groups:**
  - **Safe** (pre-selected): build data, app, package and AI assistant caches.
  - **Your files** (never pre-selected): duplicate files, similar photos, old downloads.
- **Review** expands a group in place, with Show in Finder per item. Items used in the last 7 days start unticked.
- **One button:** "Move N GB to Trash", which follows the selection.
- **Done** uses the item 8 card: "N GB moved to Trash, you can still put them back". It says the space returns when the Trash is emptied, shows free
  space before and after, and has "Empty Trash…" with a confirmation. Permanent tool-cache clears say so on their row. Restore is a link.
- **Checking:** results stream in with a time estimate. Stop is a link, and the check carries on if you leave the page.
- **Automatic check:**
  - On by default, weekly. Low priority, only when idle and on power, with the existing limits; it stops on wake or battery.
  - Runs from the menu-bar process, so the window doesn't need to be open.
- **Notification** (new native macOS support, permission asked the first time it's needed):
  - Text: "Your Mac is 91% full · 31.6 GB can be freed safely", with **Review** and **Not now** (wait a week). A sidebar badge shows the amount.
  - Fires only when free space is under 10% or 20 GB, or more than 10 GB can be freed safely.
  - At most weekly, respects Do Not Disturb, never repeats dismissed findings, and contains no file names. "Your files" groups never trigger it.
- **Settings › Storage** (new, OfficeKit group): auto-check on or off, how often, both thresholds, scope, old-download age and folders to skip.
- **Duplicate files:**
  - Exact copies confirmed by a full-content hash. One copy per set is always KEEP, enforced in the engine.
  - A "Keep" rule (oldest, newest, folder). Photos libraries, app bundles and .git are skipped.
- **Similar photos:**
  - One set at a time; the sharpest is marked BEST and kept. Nothing is selected until the set is seen.
  - Only Pictures, Desktop and Downloads are checked by default. The Photos library is never touched.
- **"Choose a folder…"** in the work area checks one folder or drive.
- **The Fast Duplicate Finder and Find Similar Images pages are removed.** Their search and catalogue entries become "Find duplicate files" and
  "Find similar photos", which open that group. Old links redirect.
- **Never deletes automatically** (PRD 2026-10-14 kept). Nothing leaves the Mac.
- **Tests:**
  - Notification thresholds and weekly throttling, and dismissed findings not repeating.
  - Pre-selection rules, and the idle and power gate.
  - The last result loading on open, and the engine refusing to trash the last copy.
  - Similar sets never pre-selected, the Photos library skipped, and old links redirecting.

## 10. Compact menu-bar drawers

**Owner request 2026-12-04** (screenshots of the CPU, Memory, GPU, Network and Quick controls drawers): "make it compact / usable".

**Approved by owner 2026-12-04** (mock `design/mocks/menu-bar-drawers-compact.html`; 0 counted buttons in every drawer):
- **Every drawer** (`src-tauri/macos-drawers.swift`):
  - 300 px wide and at most about 420 px tall; longer lists scroll inside.
  - The header carries the headline number, and nothing below repeats it.
  - No big rings: one row of up to three small, labelled meters with units, plus one 34 px history strip where history matters.
  - List rows are 26 px: name, grey process count, small bar, value. Quit appears only on the hovered or focused row, and asks first if the app has unsaved work.
  - Actions are footer links (Activity Monitor ↗, Check again, Settings ↗).
  - Rows that only say "Unavailable" are hidden.
- **CPU:** user/system, temperature and load meters; tabs are Apps and Cores.
- **Memory:** the header reads "27.3 of 32 GB". Pressure is a coloured word (Normal, Warning, Critical) on a small meter. Tabs are Apps and Breakdown.
- **GPU:** model and cores in the header; Device, Renderer and Tiler meters; Power. The per-app row is removed.
- **Network:**
  - The header shows ↓/↑ speeds with units, with interface and address on one line.
  - Health is one line plus the Router and Internet latencies, and Since start-up totals. The history artefact is fixed.
  - Run again and Network settings become links.
- **Quick controls** (`assets/quick-controls.js`):
  - 28 px rows, with a subtitle only when useful (never just "Enabled"). Meeting Recorder gets a "Record" link.
  - "Disable all" becomes a "Pause all for 1 hour" link that restores itself.
  - Menu-bar items are labelled chips. Desktops moves into the Desktop group, which fixes the clipped tooltip. HUD position and "All settings ↗" stay.
- **Keyboard:** arrows move through the list, Return or ⌘Q quits (with confirmation), Esc closes. VoiceOver reads the header value first.
- **Tests:**
  - Swift logic: unit formatting, "of N GB", the pressure word and colour, hidden unavailable rows.
  - UI: Quick controls row height and labelled chips.

## 11. Developer tools: instant and compact

**Owner request 2026-12-04:** "developer tools" (screenshot of Network diagnostics).

**Approved by owner 2026-12-04** (mock `design/mocks/developer-tools.html`; every After frame has 2 buttons or fewer):
- **Network diagnostics** merges DNS Lookup, Ping Diagnostics and Network Interfaces. The three catalogue and search entries stay and open the matching tab.
  - **Check a host:** one field. Enter runs DNS and a 4-packet ping together. The result shows Reachable or not, min/average/max/jitter with a small chart,
    and the DNS records with a Copy row action each.
  - Recent hosts are links. Options (resolver, record types, count, timeout) open in a popover.
  - A DNS failure skips ping and explains the reason in plain words. The bar holds Copy report.
  - **This Mac:** loads on open and refreshes on network change. The active connection comes first, with copyable values; inactive interfaces collapse into one line. Copy all.
  - "What leaves this Mac" moves to ⓘ and shows once on first use. This brings the page under the button limit, as AGENTS.md asks.
- **JSON & YAML Formatter:**
  - Live and side by side, with auto-detect. Pretty, Minify and To YAML are tabs, and indent is a menu.
  - Errors are marked on their line with a plain explanation and safe one-click fixes (trailing comma, single quotes, unquoted keys).
  - Copy and Download. If the clipboard holds JSON when the tool opens, it's pasted in.
- **URL Encoder & Decoder:** two linked fields that update each other, a query-parameter table, and Copy for the side you need.
- **Offline JWT Inspector:**
  - Coloured parts, with "Valid until … · expires in …" as the headline and readable dates beside timestamps.
  - Signature checking is an opt-in link. The token is never stored.
- **Spreadsheet & Data Converter:** the same side-by-side layout with a live preview; From and To are menus; Download.
- **Common rules:**
  - Results update as you type (150 ms debounce), or on Enter for network checks. No Run, Format, Encode or Decode buttons.
  - Copy is the main action. Keyboard: ⌘↵ copies, ⌘O opens a file, ⌘L focuses the input. Nothing is saved to disk.
- **Category:** "Developer & Data" and "Network" become **Developer & network**.
- **Addendum (owner screenshot of "Developer utilities", approved by owner 2026-12-04):** "Developer utilities" is one page with 11 operations in a dropdown and a
  Run locally button. It becomes one workbench:
  - A left list of 7 utilities: JSON & YAML, Base64, URL (URL Encoder joins here), JWT, Hash, Timestamp, Text.
  - Pasting picks the view, with a "Looks like…" note. Input and result sit side by side and update live; Run locally goes; Copy is the one button.
  - Hash absorbs the separate Cryptographic Hash Generator. It shows SHA-256, SHA-512, SHA-1, MD5 (the last two labelled "not for security") and
    CRC32 at once, with a compare field and links for HMAC (key) and hashing a file.
  - Timestamp accepts seconds, milliseconds or ISO and shows local, UTC and relative time together.
  - Text shows counts and case conversions at once.
- **Tests:**
  - Live update and debounce; JSON error line, column and safe fixes; URL round-trip.
  - JWT expiry wording; DNS failure skipping ping; This Mac loading on open; button counts.

## 12. System overview

**Owner screenshot 2026-12-04:** System overview opens mostly empty: two collapsed "Show" panels, plus a CPU card with big rings.

**Approved by owner 2026-12-04** (mock `design/mocks/system-overview.html`; 1 button):
- **Loads fully on open**, live while visible and paused when hidden. Still no monitoring when the page is closed.
- **Four tiles:**
  - CPU: %, temperature, load and a trend.
  - Memory: "N of M GB", pressure and swap.
  - Disk: free space, % full and a "Free up space" link to Storage (item 9).
  - Battery: %, health and cycles. Hidden without a battery.
- **"What's using your Mac":** one table with CPU and memory, sortable by CPU, Memory or Energy, with Quit on hover (item 10 rules and components).
- **"For this Mac":** local-rule suggestions, each a plain sentence with one fix-it link where possible (disk over 90% → Storage; an app over 25% of
  memory). Passing checks are listed last with ✓.
- **"This Mac"** replaces "Redacted system summary": model, chip, memory, storage, macOS and uptime. No serial number, user name or network details.
- **Copy summary** is the only button. It copies "This Mac" plus the four tile values and no app names.
- "System Information" and "CPU & Memory Overview" both open this page. "Suggested concurrent jobs" moves into ⓘ.
- **Tests:** loads without clicks; battery tile hidden without a battery; suggestion rules; Copy summary content; button count.

## 13. Color converter (and Unit Converter)

**Owner screenshot 2026-12-04:** the Color converter needs two format menus and a Convert button, shows one result, and the colour panel covers the form.

**Approved by owner 2026-12-04** (mock `design/mocks/color-converter.html`; 1 button):
- **One input field.** It accepts HEX (#RGB, #RGBA, #RRGGBB, #RRGGBBAA), rgb(), hsl() and hsv(), with the format detected automatically.
  Invalid input is explained in place, and the last valid colour stays shown.
- **Every format at once,** each with a Copy row action: HEX, RGB, HSL, HSV, and Swift `Color(...)` (sRGB).
- **Swatch** over a checkerboard, with:
  - **Pick from screen** using `NSColorSampler` (no screen-recording permission).
  - "Colours…" opening the system panel as a separate floating window.
  - An opacity slider, and recent colours (last 12, local, cleared from ⓘ).
- **WCAG contrast check:** white text on the colour, and the colour on white, showing the ratio and AA or fail. It uses the solid colour.
- **Bar:** "Copy <format>", using the format used last. Convert and Clear are removed. Format rules move into ⓘ.
- **Unit Converter:** one field with the unit detected ("5 km", "72°F"), every related unit listed at once, and Copy on each row.
- CMYK, named colours and colour profiles stay out of scope.
- **Tests:** parsing every format with and without alpha; round-trips; invalid-input messages; contrast against known WCAG values; recent-colour cap; button count.

## 14. Opaque dropdowns

**Owner request 2026-12-04:** "remove the transparency for all dropdowns" (screenshot of the Capture bar "Close after" menu, with the row below showing through).

**Cause.** HTML `<select>` opens as a native macOS menu in WKWebView, and macOS draws it translucent. CSS can't change that.

**Approved by owner 2026-12-04** (mock `design/mocks/opaque-dropdowns.html`):
- **One shared component** enhances every `<select>`: those in `index.html`, those built in JS (Capture bar, Media, Files, Results) and the speech-model picker.
  The real select stays in the DOM, hidden, as the source of value and change events.
- **Appearance:** an opaque theme-surface background (alpha 1) with a 1 px border and a shadow, in light and dark. The highlighted row has a clear fill and the check is in the accent colour.
- **Placement:** opens below the field and at least its width, flips above when there's no room, is never clipped, and closes on scroll or outside click.
- **Long lists:** over 12 options get a filter field. Optgroups stay as headings. Fixed height with scrolling.
- **Keyboard and VoiceOver:** Space, Return or ↓ opens; arrows move; type-ahead; Return picks; Esc closes and restores focus.
  Uses `role="listbox"` and `aria-activedescendant`.
- AppKit menus in the Swift panels are unchanged.
- **Tests:**
  - No visible select opens the native menu.
  - Keyboard path; value and change-event sync.
  - Computed menu background alpha = 1 in both themes.

## 15. One Tools page

**Owner request 2026-12-04:** "remove home / all apps" (screenshots of Home and All Tools).

**Approved by owner 2026-12-04** (mock `design/mocks/one-tools-page.html`; 0 buttons):
- **Home and All Tools merge into "Tools",** the page the app opens on. Favorites and Recent tools stop being separate pages.
  The sidebar keeps Tools, Activity and Settings (item 16 may move these to the top bar).
- **Recent:** one row of the last 4 tools, each with a short "what you did" hint (file name or value already shown in History). It's hidden when "Keep history" is off.
  Full history and "Clear history" live in Activity.
- **Favorites:** a section, drag to reorder, plus a "★ Favorites" chip. With no favourites, it shows one line: "Star a tool to keep it here".
- **Every tool is a compact row** (icon and name) grouped by category, 3 per row. Hovering shows the description and a ☆. Clicking the row opens the tool.
  List view adds the description line.
- **Removed:**
  - The "All categories (113)" menu; category chips replace it.
  - "Open Tool →", "View all →" and "Browse all tools →".
  - The marketing heading and the Home subtitle.
- Grid/List and the chosen chip are remembered locally. Old routes (`home`, `tools`, `favorites`, `recents`) open Tools at the matching section.
- **Tests:** opens on Tools; old routes redirect; chip filtering; favourite toggle by hover and keyboard; Recent hidden with history off; button count 0.

## 16. Slim app chrome

**Owner request 2026-12-04:** "these icons?" (screenshots of the top bar and the sidebar), then "what about the left nav bar".

**Approved by owner 2026-12-04** (mock `design/mocks/app-chrome-slim.html`):
- **One 40 px bar** in the title-bar row (Tauri overlay title bar) beside the window buttons. It holds Tools (⌘1), Activity (⌘2), centred search, Settings (⌘,) and ?.
  The bar's empty areas drag the window.
- **The left nav bar is removed completely.** Collapse goes; Home, Favorites and Recent go (item 15); Activity and Settings move to the bar.
- **The footer is removed.**
- **? menu:** Update to … (when ready, with a dot on ?), Take the tour, Keyboard shortcuts, Report a problem…, Appearance (Light / Dark / Auto), and the version with licence status.
- **Removed from the bar:**
  - "Files stay on this Mac" moves to the search placeholder and the ? menu.
  - The Check for Updates button goes; checks stay automatic.
  - Window layout moves to Settings › Mac features › Windows (item 4) and the menu-bar menu.
- **Licence pill** only when it needs attention: "Trial · N days left", "Licence expired" or "Activate". Clicking it opens Settings › Licence.
- Every removed control keeps its shortcut and its app-menu entry. Under 720 px wide, search collapses to an icon.
- **Tests:** bar contents; update dot; licence pill states; tour from ?; old routes; no footer or sidebar.

## 17. Invoices revamp

**Owner request 2026-12-04:** "next is whole invoice module" (screenshot of the empty Invoices page).

**Approved by owner 2026-12-04** (mock `design/mocks/invoices-revamp.html`; every screen ≤ 3 buttons).
**UI only:** the SQLite workspace, API, revisions and conflicts, issued snapshots, Decimal money rules, recurring catch-up and backup/restore are unchanged.
- **First run:** a "Start invoicing" card with 3 steps, Choose a folder… and Restore from a backup…
  - Earlier workspaces are rows with name, path, profile count and last opened. A missing one offers Locate…
  - The last workspace reopens on launch.
- **Home:**
  - Tiles: Outstanding, Overdue, Paid this month, Drafts to review. Each filters the list.
  - Status chips with counts; search filters as you type; overdue shows days; hovering a row shows its next step.
  - Tabs: Documents, Clients, Items, Recurring, Reports. Settings and Data folder go behind ⚙. The profile switch is in the header.
  - One button: New invoice.
- **Editor:**
  - Only Bill to (search, inline + New client) and Due (on receipt / 7 / 14 / 30 days / date) before the items. The rest comes from the profile and client, in one editable line.
  - Line items are table rows. Type to search saved items or keep a one-off; Tab and Return move between cells. Extras are on the right-click menu.
  - Server totals and the live PDF preview update 400 ms after typing stops (`document-previews`). Preview PDF and "out of date" are removed.
  - Drafts autosave (PUT with `expected_revision`; a 409 keeps the local draft). Invoice / Quote toggle in the header.
  - Buttons: Download PDF and Issue invoice.
- **Issued:**
  - A timeline, Total / Paid / Balance, and the payment form pre-filled with the balance and today's date. Payment rows have Correct…
  - Bar: Download PDF, Email… (share sheet with the PDF attached), Record $N.
  - Header links: Repeat monthly… (a schedule from this invoice), Duplicate, Void…
  - A quote's main action is Convert to invoice; Accept, Decline and Deposit invoice are links.
- **Clients and Items:** list and details side by side, autosave, the client's invoices and balance. One button: New invoice for <client>.
- **Recurring:** rows (client, amount, frequency, next date, Pause). New schedules are created from an invoice.
- **Reports:** period chips, load on open, a currency chip only when the profile has several, Download CSV.
- **Settings (⚙):** sections Business details, Invoice design (live preview), Taxes (one sentence each), Currencies (one line each, details under Edit), Numbering,
  Payment details, Workspace & backup (path, Show in Finder, last backup, Back up now, Restore…, Switch workspace…, history).
  Autosave, no buttons. A backup reminder appears on the home after 30 days.
- **Tests:** first run to first invoice; reopen and missing workspace; tiles and chips; item search; autosave and 409; preview debounce; payment pre-fill and part payment;
  repeat from invoice; report chips; settings autosave; button counts.

## 18. Ergonomics settings page

**Owner screenshot 2026-12-04:** "ergonomics?" (the five Ergonomics catalogue cards).

**Approved by owner 2026-12-04** (mock `design/mocks/ergonomics-settings.html`; 0 buttons). This is the detail for item 4's Settings › Ergonomics.
- **Status line:** what's on and the next reminder times, Pause ▾ (1 hour, until tomorrow, until turned back on), and Try one now.
- **Reminders:** one row each, with a switch and a sentence holding the values as step menus.
  - Eye rest: 20 min / 20 s.
  - Break: 50 min / 5 min.
  - Water: 1 hour.
  - Head angle (AirPods Pro): dwell 30 s. Shows "Needs AirPods Pro" where unsupported, and "Calibrated · Recalibrate" once calibrated.
  - Meeting countdown: 30 min, calendars and "offer to record calls". Permission denied shows an Open Privacy settings link.
  - Everything still starts off.
- **When not to remind me:**
  - Quiet hours.
  - New: during calls, screen sharing and full-screen video (existing detection, no new permissions).
  - New: idle or lock over 5 min resets timers (system idle time).
- **Companion:** corner picker; Reduce motion (follows macOS).
- **Snooze** is on the reminder itself.
- **Autosave** through the existing schema check. The stored format is unchanged, and values off the step list show as "Custom: N".
- The Ergonomics category and its 5 cards leave the tool list. Search entries open this page at the matching row. Quick controls (item 10) keeps a one-line switch with Pause.
- Depends on item 5 (companion crash fix).
- **Tests:**
  - Toggles apply at once; step and custom values round-trip.
  - Pause durations; quiet hours across midnight; call and away suppression.
  - Unavailable head angle; calendar permission denied.
  - Search lands on the right row; button count.

## 19. File tools: 15 entries become 6

**Owner screenshot 2026-12-04:** "file tools" (File Utilities, 15 entries).

**Approved by owner 2026-12-04** (mock `design/mocks/file-tools.html`; 1 button per screen). Existing engines are reused, with no new file access.
- **File inspector** replaces File info, File Type Detector, File Checksum Generator and the single-link Symlink view.
  - Shows real type vs extension (with "Rename to .ext…"), size, dates, permissions and location (Show in Finder).
  - Checksums: SHA-256, SHA-512, MD5 labelled "not for security". A check-against field.
  - Several files become a list. Bar: Copy details. Read-only.
- **Find files** replaces the File age, Empty file, Empty folder (from Storage & Cleanup) and folder Symlink finders.
  - One folder and one pass. Chips with counts: Not opened in N, Empty files, Empty folders, Broken links, Wrong extension, Modified between…
  - Review-only, with Show in Finder on hover. Bar: Copy list.
- **Compare** replaces Compare Folders and Compare two files.
  - Two folders: Different / Only left / Only right / Same chips; Download CSV.
  - Two files: identical, or the first differing byte, with a text side-by-side when they're text.
- **ZIP & archives** replaces Compress & Extract ZIP, Create ZIP, Extract ZIP and Archive inspector.
  - The dropped input picks the mode: an archive opens browse and extract into a new folder; files make a ZIP. A manual toggle is also available.
- **Rename files:** modes Number, Find & replace, Change case, Add text, Use date taken. Live old → new preview, clashes flagged before running, session undo.
- **Split & join:** part sizes by purpose (4 GB USB/FAT32, 2 GB, 100 MB, 25 MB Gmail, custom). Join from any part finds, verifies and rebuilds.
- **Fast Duplicate Finder** moves to Storage › Duplicate files (item 9).
- All old IDs and keywords stay as search entries that open the new tool in the right mode. Favourites, recents and links migrate.
- **Tests:** old IDs route correctly; inspector mismatch and checksum compare; Find files chip counts in one pass; compare files vs folders; ZIP mode by input;
  rename clashes and undo; split sizes and join from any part; button counts.

## 20. Image tools: 18 entries become 4

**Owner screenshot 2026-12-04:** "image 18 tools".

**Approved by owner 2026-12-04** (mock `design/mocks/image-tools.html`; 1 button per screen). Existing engines are reused.
- **Resize, convert & compress** replaces Universal Image Converter, Resize, Compress, Rotate & Flip, Grayscale, Color Adjustments, Border & Rounded Corners, DPI / PPI
  and Media Toolkit's image operations.
  - Presets: Smaller for email, For the web (WebP), Instagram 1080, Print 300 DPI. "My settings" is remembered.
  - Ordered steps run in one pass with one write per image: Resize, Format, Compress, Remove location & camera info (default on only in the email and web presets).
    "+ Add a step" offers Rotate & flip, Black & white, Brightness & colour, Border & corners, DPI and Remove background (item 7 engine).
  - Before/after preview with the new size. The bar shows a total estimate ("about", sampled on up to 3 images).
  - Output goes to a new folder next to the originals (Change…). Originals are unchanged.
  - Old entries open this tool with only their step.
- **Image editor:** the Screenshot editor renamed. Item 7/8 behaviour, the shortcut and the search term are unchanged.
- **Collage & contact sheet:** one tool with "One image" or "Pages (PDF)", live preview and drag to reorder.
- **App & web icons:** the Icon Pack Generator, renamed.
- **Moves:**
  - EXIF Viewer and Dominant Colors → File inspector › Photo section (item 19). Location stays hidden until Show; "Make a clean copy…" opens the batch tool.
  - Compare Images → Compare (item 19).
  - Find Similar Images → Storage (item 9).
  - Image ↔ Data URI → Developer utilities › Base64 (item 11).
  - Media Toolkit is listed under Video & audio. Its image search terms open the batch tool.
- All old IDs and keywords stay as search entries. Favourites and recents migrate.
- **Tests:** preset steps; step order; one write per image; estimate within 25% on fixtures; originals unchanged; old IDs route;
  photo section and hidden location; collage and contact-sheet outputs; button counts.

## 21. The rest of Developer & Data

**Owner screenshot 2026-12-04:** "what about these tools" (JSON Compare, Text Diff, Timestamp Converter, UUID Generator, QR Code Generator, Text Metrics, Change Case).

**Approved by owner 2026-12-04** (mock `design/mocks/developer-data-tools.html`). Engines are reused.
- **Compare** (item 19) gets tabs: Text, Files & folders, Images. Dropping files switches tabs.
  - Text tab, when both sides parse as JSON: compares by structure (key order ignored) and lists changes by path.
  - Otherwise it's a line diff. Chips: Changes, Side by side, As plain text.
  - Copy changes produces a patch or Markdown (chosen in ⓘ). Today's size limits stay. This replaces JSON Compare and Text Diff.
- **Developer utilities** (item 11):
  - Timestamp replaces Timestamp Converter: any format in, all formats out, "+ Add time zone" (up to 8, remembered locally).
  - Text replaces Text Metrics and Change Case. The Turkish/Azeri casing becomes a language menu in ⓘ.
  - **New UUID view:** v4 / v7 / v5 (namespace and name), count, case. Fresh on open or ⌘R; over 20 offers .txt/.csv. Copy is the button.
- **QR code** moves to Images (Images becomes 5 tools).
  - Kinds: Link, Wi-Fi, Text, Contact, Email. Live as you type. Size, colour and an optional logo.
  - Bar: Save PNG or SVG…, Copy image.
  - "Use this Mac's network" appears only if macOS already allows reading the Wi-Fi name; there's no new permission prompt.
  - Content is never stored.
- **Category "Developer & network":** Developer utilities, Compare (also under Files), Spreadsheet & data converter, Network diagnostics.
- All 7 old IDs and keywords stay as search entries. Favourites and recents migrate.
- **Tests:** JSON detection and structural changes; plain-text fallback; patch/Markdown export; timestamp formats and zones; UUID versions and count; QR kinds; old IDs route; button counts.
