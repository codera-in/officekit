# OfficeKit product requirements

**Version:** 1.0.70 · SF-7: a frame change is one undo step, 2026-12-29. Earlier: 1.0.69 · ODS-2: one background start for each new version, 2026-12-23. Earlier: 1.0.68 · On-demand Python sidecar acceptance (ODS-1 … ODS-14), 2026-12-22. Earlier: 1.0.67 · RBC-12 names the two owner exceptions, 2026-12-22. Earlier: 1.0.66 · RBC-14: settled names are not suggested again, 2026-12-22. Earlier: 1.0.65 · Rename files by content (RBC-1 … RBC-13), 2026-12-22. Earlier: 1.0.64 · Storage: developer devices, Claude session history and the System Data list (SSD-1 … SSD-12), 2026-12-15. Earlier: 1.0.63 · Feature renamed to storage cleanup; criteria SCP-n renumbered SCU-n; no comparison with another product, 2026-12-15. Earlier: 1.0.62 · Review round 2: SCU-3 names project memory among what is never included, 2026-12-15. Earlier: 1.0.61 · Review round 1: SCU-2 counts a file as changed when its status-change time is recent too; SCU-3 adds AI assistant caches as a safe group (owner decision 2026-12-15); SCU-6 measured, 2026-12-15. Earlier: 1.0.60 · Storage cleanup upgrade: acceptance criteria SCU-1 to SCU-11, 2026-12-14. Earlier: 1.0.59 · Copy text reads HEIC and HEIF photos, converted on this Mac by the system codec, 2026-12-14. Earlier: 1.0.58 · Copy text (OCR) acceptance OC-1 … OC-8, 2026-12-13. Earlier: 1.0.57 · Screenshot Auto crop acceptance SF-10 … SF-12 (owner: "also can u auto detect borders if possible", answered "Auto crop as a Crop option", same PR), 2026-12-12. Earlier: 1.0.56 · Screenshot frames and click-to-place stamps acceptance (SF-1 … SF-9), 2026-12-12. Earlier: 1.0.55 · Review round 1: MP-2/MP-7 card copy ("code" not "QR code", "No face or code check", detail on the meta line), MP-10 applies to the Vision path, SC-3 transcript order and whole rows, SC-4 no jump pill, 2026-12-10. Earlier: 1.0.54 · Ergonomics active time (EA-1 … EA-6), window layout shortcuts (WL-1 … WL-5), settings row component (SR-1 … SR-4) and Speech Coach inline fixes (SC-1 … SC-7) acceptance, 2026-12-10. Earlier: 1.0.53 · Dictation mic-ready cue acceptance (MR-1 … MR-7): warming pill, ready only on evidence, optional ready sound, Keep mic ready 2 s by default, 2026-12-10. Earlier: 1.0.52 · Screenshot capture bar one-click Mask PII acceptance (MP-1 … MP-11), 2026-12-10. Earlier: 1.0.51 · Media Toolkit drop-first layout, YouTube/X link message and clipboard image thumbnails acceptance (MK-1 … MK-6), 2026-12-09. Earlier: 1.0.50 · Tools batch 1 TB-11: every new tool and folded capability is a launcher result that opens with its option preset, 2026-12-08. Earlier: 1.0.49 · Tools batch 1 acceptance criteria TB-1 … TB-10 (PDF page tools, business documents, CSV workbench, text line tools, Markdown editor), 2026-12-08. Earlier: 1.0.48 · Screenshot Editor refresh acceptance (SE-1 … SE-12) with the owner's 2026-11-29 decisions, 2026-11-29. Earlier: 1.0.47 · Desktops menu-bar acceptance: decision 5 records its departure (the switch is hidden, not shown locked, and the panel-level lock awaits owner approval), CodeRabbit minor comments on PR #11, 2026-11-29. Earlier: 1.0.46 · Desktops menu-bar acceptance: decision 5 quoted as given, with how it is met (review round 1). Earlier: 1.0.45 · Desktops menu-bar acceptance DK-1 … DK-8 with the owner's 2026-11-29 mock decisions. Earlier: 1.0.44 · PR #9 review: card capture exclusion is best effort (macOS 15+ may still capture it), restore refuses a reused name, Lossless per format, decode check on results, request deadlines, 2026-11-28. Earlier: 1.0.43 · Remove a third-party product name, 2026-11-28. Earlier: 1.0.42 · Screenshot capture bar acceptance criteria, with the owner's 2026-11-28 decisions on licence pause, extra hover keys and larger converted results. Earlier: 1.0.41 · Keep process quit and collapsible CPU/RAM details in native System Stats menu-bar drawers. Earlier: 1.0.40 · Move Network diagnostics into the existing Mac menu-bar drawer, remove the app-header duplicate, and improve the gauge/history layout. Earlier: 1.0.39 · Network Stats supports Wi-Fi and wired routes on macOS, Linux and Windows. Earlier: 1.0.38 · Approved Network Stats title-bar rates, router-versus-internet check, and Cloudflare Speed Test shortcut. Earlier: 1.0.37 · Merge System Stats and shared file-intake requirements. Earlier: 1.0.36 · Clarify tray scope and Mac sensor availability, 2026-10-25. Earlier: 1.0.35 · Add shared native file intake and approved System Stats scope.

## On-demand Python sidecar acceptance

Requirements, the current-state map and the measurements are in `review/on-demand-sidecar/requirements.md`. The Rust app is the always-on base; the Python API is a child process that starts when needed and exits when idle. "Python-backed tool" means a tool whose work still runs in the Python API.

- **ODS-1 Launch does not wait for Python.** The main window is usable without a Python process. A Python start failure no longer stops OfficeKit from launching.
- **ODS-2 No Python without need.** With the app open and idle, no Python process runs, including with menu-bar stats, clipboard history, snippets, dictation, the capture bar and Quick controls turned on. These keep working with no Python process: system and menu-bar stats, clipboard history and snippets, dictation cleanup and paste, tool search and the launcher, the release profile, the update check and licence status. One exception (owner, 2026-12-23): the first launch of each app version starts Python once in the background, so that the check macOS makes of new files is over before a tool is opened. It then stops under ODS-6.
- **ODS-3 Start on demand.** Opening a Python-backed tool starts Python. The first action in that tool completes without the user retrying. Target: ready within 3 s at p95 on Apple silicon in the packaged build, measured and recorded (ODS-14); the target is revised if the packaged build cannot meet it.
- **ODS-4 Starting state.** While Python starts, the tool shows a starting state, not an error. If it is not ready within a named timeout, the tool says so and offers one way to try again. The screen stays within the 3-button limit.
- **ODS-5 Licence on first request.** A paid tool works on the first request after a start. There is no window in which a licensed Mac gets "licence required".
- **ODS-6 Idle exit.** Python exits after a named idle period (default 5 minutes) with no request in flight, no job running and no live session state. The exit is graceful: temporary folders are removed and nothing is left beside user files.
- **ODS-7 No lost work.** An idle exit never drops an open PDF with unsaved changes, a loaded table, a picked file or save grant that has not expired, a running or queued job, a pending batch-rename undo or an active folder watch. Each one either survives the exit or holds it off. No user file is ever left under a temporary name by an exit.
- **ODS-8 Recovery.** If Python ends unexpectedly, the next request starts it again and succeeds without reloading the window. Work that was in memory is reported as lost, not shown as still there.
- **ODS-9 Agents.** With OfficeKit open and Python not running, an agent CLI or MCP call starts Python and gets its answer. The registry, the tool list and the licence rules are unchanged, and `tests/mcp_tool_coverage_unittest.py` passes.
- **ODS-10 Background work wakes it.** A capture-bar pipeline, the scheduled storage check and a folder watch start Python when they have work, and it exits again under ODS-6.
- **ODS-11 Security unchanged.** Loopback only. The per-launch API token, the native grant header and the agent token limited to agent routes all still apply. No file contents, tokens or clipboard text are logged.
- **ODS-12 Windows and Linux.** The lifecycle code is the same on every platform. No Python process is left running after OfficeKit exits or crashes.
- **ODS-13 Tests.** The lifecycle state holder is tested through the entry points production calls, with a mutation proof for start, licence push, idle exit, hold-off and restart (P-002). A UI test asserts the starting state and its button count.
- **ODS-14 Measured.** `PERFORMANCE_REPORT.md` records, before and after: memory with the app idle, CPU over an idle hour, launch time to a usable window, and Python start time in the packaged build.

## Screenshot capture bar: Mask PII acceptance

Requirements and the owner's 2026-12-10 decisions are in `review/screenshot-mask-pii/requirements.md`; approved mock `design/mocks/screenshot-capture-mask-pii.html` ("Approve as shown"). macOS only, like the capture bar. Everything runs on this Mac.

- **MP-1 Card row.** The hover card gains a `Privacy: Off | Mask PII` segmented row under Compression; the card is 300 × 368 pt and still shows 2 buttons (Copy, Edit). ⌘M toggles the row. A new card starts at Off unless *Mask every new screenshot* is on.
- **MP-2 One click.** Choosing Mask PII masks the screenshot, replaces the card's file (and the clipboard for clipboard captures), and the card reads "N items masked", adding face and code counts when present after the count on the same line ("7 items masked · 1 face, 1 code"; the file size follows when it fits). The dimensions line shows only the dimensions (review round 1, UX-3).
- **MP-3 Masking survives later changes.** While the row reads Mask PII, every later action on the card (format, compression, downscale, fit under size, strip metadata, aggressive, pipeline) produces a masked result; no action ever writes unmasked pixels while the row reads Mask PII. Choosing Off, or Restore original, returns the unmasked image (Off keeps the current format and compression; Restore returns the untouched original, as today).
- **MP-4 Detection.** The union of: Apple Vision text recognition; Apple Data Detectors (phone numbers, postal addresses, links, email addresses, dates); Apple Natural Language (person names, organisations, places); and OfficeKit's PII rules (email, card with Luhn, IBAN with mod-97, SSN, passport, tax ID, date of birth, labelled fields and English entity cues). Sure and possible matches are both masked. Faces and barcodes (Apple Vision) are masked when their settings are on.
- **MP-5 Mask style.** The *Mask style* setting picks Partial (black box with the PII tool's partial hint, default), Black box, Pixelate (16 px blocks) or Blur. Every style covers each matched word's full box with at least 2 px padding; Partial and Black box leave no part of the value readable except the defined hint.
- **MP-6 Local and private.** No network call. Detected values and screenshot contents never appear in logs, errors or telemetry. Helper input, pixel count and output are bounded as the existing Vision helper is.
- **MP-7 Fallback.** If Apple Vision is unavailable, text is read with the bundled RapidOCR and OfficeKit's rules still run; faces and codes are then not checked and the card says "No face or code check" (when nothing is found on this path the head reads "No details found").
- **MP-8 Nothing found and failure.** Nothing found: the card reads "No personal details found" and the file is not rewritten. Failure: the card reads "Couldn't mask — original kept", the row returns to Off and the file is unchanged.
- **MP-9 Settings.** Settings › Screenshots › Capture bar gains a Privacy group: Mask style (Partial), Also mask faces (on), Also mask QR codes and barcodes (on), Mask every new screenshot (off; runs before auto-compress, undone by Restore original). Changes save immediately; settings files written by earlier versions load with these defaults.
- **MP-10 Speed.** A full-screen Retina screenshot (2880 × 1800) masks in at most 1.5 s p95, warm, on Apple silicon, on the Apple Vision path (measured ≤ 0.67 s). The RapidOCR fallback (MP-7) is best effort and may reach about 1.75 s. While masking, the card's other rows are disabled by the existing one-job-per-card lock.
- **MP-11 Tests.** Regression tests cover: compression and format after masking stay masked; each mask style; nothing found; failure keeps the file; Vision fallback; settings round-trip and defaults; the card's button count is 2.

## Dictation mic-ready cue acceptance

Requirements and the owner's 2026-12-10 decisions are in `review/dictation-mic-ready-cue/requirements.md`; approved mock `design/mocks/dictation-mic-ready-cue.html` ("Approve as shown"). macOS only, like dictation. Design record: `design/decisions/dictation-mic-ready-before-speech.md`.

- **MR-1 Warming pill.** Pressing the dictation key (or starting quick dictation from the menu bar) shows a small, dim pill (about 220 × 40 pt, 82% opaque, fading in from 92% size) with a pulsing amber dot and "Getting mic ready…", in place of the full overlay. It has no buttons; Esc and releasing the key still work. With Speech Coach on, the full HUD stays as today.
- **MR-2 Ready only on evidence.** The pill grows into the full overlay (about 0.18 s spring) with a green dot and "Listening — speak now" only when the microphone delivers its first real sound, the same evidence as P-001. A preview transcript or a failure shown first always wins; the ready text never replaces it. The existing live level meter shows in the ready state.
- **MR-3 Warm press opens ready.** A key press while the microphone is still kept warm (it already delivered sound and is still running with an input) opens straight in the ready state, with no pill.
- **MR-4 Ready sound.** Settings › Dictation › *Ready sound*, off by default. When on, a short, quiet built-in tick (macOS "Tink", 30% volume) plays the moment the ready state shows, including a warm press. Audio in the 120 ms after the tick is ignored for heard-sound and silence decisions, so the tick alone never counts as speech.
- **MR-5 Keep mic ready.** Settings › Dictation › *Keep mic ready*: Close at once / 1 second / 2 seconds (default) / 5 seconds / 30 seconds. Close at once never keeps the microphone open. Every existing release rule still applies (meetings, silent or failed captures, dictation turned off, Listen In takeover). Changing the value while the microphone is warm applies at once: Close at once releases it; another value restarts the hold from now. Any other value is refused by the native command.
- **MR-6 Saved and re-applied.** Both settings are saved on this Mac (`officekit.dictation.ready-sound`, `officekit.dictation.keep-mic-ready-seconds`) and sent to the native layer through `dictation_set_mic_ready` at load, on change, and again when the licence becomes active. A value the native side refuses returns the control to the saved choice.
- **MR-7 Tests.** Regression tests cover: warming text at key-down and never ready before the first sound; a warm press opens ready; the tick plays once only when on; the 120 ms tick guard; keep-seconds validation (Swift and Rust) and 0 = no warm hold; re-arm and release on change; Settings rows, defaults, persistence and re-apply.

## Ergonomics active time acceptance

Requirements and owner decisions: `review/ergonomics-active-time/requirements.md`; approved mock `design/mocks/ergonomics-active-time.html` ("Approve as shown"; away after "2 minutes"; natural break "Yes").

- **EA-1 Real input only.** Activity is hardware keyboard, mouse or trackpad input, or dictation. Events that apps generate do not count.
- **EA-2 Away after 2 minutes.** With no such activity for 120 s the person is away: no reminder opens, and a reminder already on screen pauses.
- **EA-3 Active time only.** Eye rest, move & stretch, water and the posture cooldown count down only while active; snooze counts the same way. The status line's minutes are active minutes.
- **EA-4 Natural break.** Returning after 5 minutes or more away (including sleep) resets eye rest and move & stretch to their full interval; water keeps its timer. The status line says "Break taken while you were away" for a minute.
- **EA-5 Status line.** Matches the mock: "· active time only" while working, a grey dot and "Paused while you're away" while away. Meeting countdowns are unchanged and stay on clock time.
- **EA-6 Tests.** Regression tests cover: timers holding still while away, a reminder after N active minutes spread across idle gaps, the 119 s/121 s boundary, natural break resets (not water), snooze, active seconds in `nextDue`, meetings unaffected, and the three status-line texts.

## Window layout shortcuts acceptance

Requirements: `review/window-layout-shortcuts/requirements.md`; approved mock `design/mocks/window-layout-shortcuts.html` ("Approve as shown").

- **WL-1 Grouped.** The Shortcuts panel lists every window layout exactly once, under Halves, Corners, Thirds, Size, Move and Displays.
- **WL-2 Pictures.** Each layout has a small screen diagram of where the window goes (hidden from screen readers).
- **WL-3 Readable.** Names are 14 px on one line. Shortcuts show as separate 13 px keys, 28 px tall, or "Not set". There is no inner scroll box, and the grid drops to one column when narrow.
- **WL-4 No product names.** Both reset links read "Reset to default shortcuts".
- **WL-5 Behaviour and limits unchanged.** Recording ("Press keys…"), clearing, reset and errors work as before. Keys and × are row actions, so the section still counts 0 buttons.

## Settings row component acceptance

Owner report, 2026-12-10: the Transcript history heading overlapped its rows, and the Record shortcut label overflowed its button ("Can we create a reusable component so we don't have to fix it across the application?"). This restores the approved layout, so no mock was needed.

- **SR-1 One row contract.** In every `.ok-gs-row` the text grows and wraps, and its control (button, select, segmented control, chip) keeps its natural width with its label on one line. When there is no room, the control moves below the text instead of shrinking.
- **SR-2 Cards stay single-column.** No settings card carries a second layout class. The Transcript history card shows its heading above two full-width rows.
- **SR-3 One builder.** `assets/officekit-settings-row.js` builds switch, select, action, segmented and sub-heading rows for the JS-rendered settings screens, with escaped text and the same aria wiring as before.
- **SR-4 Guards.** A lint (`scripts/lint-settings-layout.mjs`, run by the Node tests) flags layout-overriding classes and hand-written rows that break the contract. A CI Playwright audit checks every Settings category in light and dark at 1280 and 420 px wide for overflow and overlap.

## Speech Coach inline fixes acceptance

Requirements: `review/coach-workspace-inline/requirements.md`; approved variant B in `design/mocks/coach-workspace-variants.html` ("b approved").

- **SC-1 One panel.** The Live Workspace has one transcript pad with fixes drawn inline. The separate Improvements list is gone.
- **SC-2 Fix on the words.** Each fix strikes through the spoken words, shows the suggestion right after them, and has a small badge numbered and coloured by rule. A fix whose words are no longer in the transcript is not drawn inline, but still counts.
- **SC-3 Rule once.** A key under the pad lists each rule once, numbered in the order its words first appear in the transcript (fixes not drawn inline come after): the number, the rule name and the rule in plain words. Every rule row shows whole, and the key grows by taking height from the pad, so Done and Copy never move. There is no fixed example anywhere.
- **SC-4 Follows you.** The pad keeps the newest words and fixes in view unless the person scrolls up; scrolling back to the bottom resumes following. (No jump pill: it was not in the approved variant B; review round 1, UX-4.)
- **SC-5 Not a mistake.** Clicking a fix, or pressing Enter or Space on it, opens a small popover with the rule and "Not a mistake". Esc closes it and returns focus.
- **SC-6 Bar unchanged.** ⋯, the improvements count, Done and Copy corrected stay as they are. The window still shows 2 counted buttons.
- **SC-7 Tests.** Regression tests cover: span location (repeated and missing quotes), rule numbering and grouping, no example text, follow and jump, dismiss, no HTML strings with transcript or model text, and the button count.

## Tools batch 1 acceptance

Development-only until installed acceptance; requirements in `review/tools-batch-1/requirements.md`. Every new screen has an approved mock, shows at most 3 buttons, keeps Choose files in the drop zone, and processes files locally.

- **TB-1 PDF page layout.** N-up (2/4/6/9 per sheet, order, gutter), booklet (saddle-stitch imposition, blank padding to a multiple of 4), crop margins (detected whitespace or fixed mm, all or selected pages), delete blank pages (threshold, list shown before deleting), reverse order, odd/even extract, interleave two PDFs (with optional reverse of the second). Output page count and order are verified by reading the PDF back, not only by rendering.
- **TB-2 PDF stamps.** Header/footer with left, centre and right slots and tokens `{n}`, `{total}`, `{date}`, `{file}`; Bates numbering (prefix, suffix, zero padding, start, continuing across several files in order); date stamp. Text is upright on rotated pages; unsupported scripts get the fixed 422.
- **TB-3 PDF compare and inspect.** Compare two PDFs by text (page-aligned line diff) and visually (per-page difference image); inspector adds fonts (embedded/subset), attachments, JavaScript presence and PDF version; Protect gains owner-only permission restrictions (print, copy, edit, annotate).
- **TB-4 Documents to PDF.** Markdown, HTML subset and plain text → PDF with page size and margins; unsupported HTML is dropped, never executed or fetched.
- **TB-5 Business documents.** Receipt, proforma invoice, credit note (references its invoice), purchase order, packing slip (no prices) and expense report join quotes and invoices, each with its own numbering prefix; only invoices take payments and count in revenue reports; credit notes reduce them.
- **TB-6 Amount in words.** Optional line under totals, in western and Indian (lakh/crore) grouping, with currency minor units; exact for every amount the model accepts.
- **TB-7 CSV workbench.** Profile (type, blanks, distinct, min/max), duplicate rows, missing values, trim/case cleaning, split and merge columns, sort and filter, rule-based validation and a simple bar/line chart, within the converter's existing limits; leading zeros and dates are never altered unless the user asks; exports keep the formula-injection guard.
- **TB-8 Text line tools.** Dedupe, sort (A–Z, natural, length), reverse, shuffle, trim, remove empty lines, find & replace (plain and regex with a time and size bound), extract emails/URLs/phone numbers, strip HTML tags, smart ↔ straight quotes, slug, lorem ipsum, Markdown ↔ HTML and Markdown table of contents; results update live and copy with one action.
- **TB-9 Markdown editor.** Open a `.md` or `.txt` file from the drop zone or paste, edit with a live preview, save as `.md`, export HTML or PDF; the preview never runs scripts, loads remote content or follows links inside the app.
- **TB-10 Discovery and counts.** Every new tool or view is searchable, routed and covered by a UI routing test; catalogue counts in `docs/TOOL-GUIDE.md` come from `node scripts/tool-counts.mjs`.
- **TB-11 Launcher.** Every new tool, and every capability folded into an existing tool (odd/even pages, blank pages, reverse order, date stamp, permissions, PDF inspector, each document type, each text operation), is a result in the global launcher and in in-app search, through the shared catalogue (`/api/tools/search`). Choosing a folded capability opens its host tool with that option already selected (for example "Odd pages" opens Split by pages on Odd pages; "Credit note" opens a new credit note). Private-beta builds list them once they join `release-profile.json`. A test asserts each entry's launcher route and preset.

## Network Stats Mac menu-bar view

- Show current upload/download rates, in-memory traffic history, interface and since-startup totals in the existing macOS Network menu-bar drawer. Do not add a duplicate Network chip to the OfficeKit app header.
- Run gateway-versus-internet diagnostics only after the user chooses Run network check. Support Wi-Fi and wired routes; an isolated LAN reports that internet is unavailable.
- Show router and internet timing separately, provide the Cloudflare Speed Test shortcut, and preserve the existing local-address row in the native drawer. The health response itself does not return gateway or local IP addresses.
- Spread the rate gauges across the drawer and draw history across the available chart width.

## System Stats dashboard acceptance

Approved scope: `docs/ui-research/2026-10-24-approved-systemstats.md`.

1. Replace the four-value summary with a local telemetry dashboard for CPU (including per-core usage and history), GPU, memory, disk, sensors, network, and existing process controls.
2. On laptops with readable battery telemetry, show current charge/source/state, battery health or maximum capacity, cycle count, and charge history. Hide the battery section when no battery is detected.
3. Expose optional GPU and battery data to the native tray drawers while preserving existing menu-stat Quick Controls; sensor readings stay in the app view and use native Mac temperature telemetry when available. Unsupported fields are unavailable, never guessed.
4. Keep metrics local and session-only. Add no network service, telemetry storage, database, or tenant fields.

## System Stats menu-bar drawer behavior

- Keep the Top applications list at the bottom of CPU and RAM drawers with the existing rows, order, metrics and row actions.
- A process Quit action shows an inline confirmation in the native drawer. Confirming terminates that process through the existing bounded local process API, refreshes the list in place, and does not foreground the OfficeKit window. Cancel leaves the process list unchanged. Preserve the confirmation that unsaved work may be lost and never force-terminate.
- CPU and RAM drawers start with history and advanced metrics collapsed under one “Show history and details” disclosure. Expanding reveals the existing history, per-core activity, frequency, chip, average-load and memory-breakdown values in place. The sections collapse again when the drawer closes; no preference is persisted.

## OfficeKit shell: shared file intake and Finder Open With

Owner-approved direction (Option A): native window drops and macOS Finder **Open With → OfficeKit** share one file intake and tool chooser. The revised PDF catalog mock was approved by the owner (“approved”, 2026-10-23); the durable approval record is `docs/hld/file-intake.md`.

1. A received file selection shows every compatible tool available in the verified OfficeKit release, grouped by task and searchable. Compatibility uses declared file kinds/extensions, file and folder support, selection count, byte bounds, prerequisites, and release availability.
2. Keep a supported tool visible but disabled when its minimum file count is unmet; state the exact requirement. Do not show tools for unrelated input or silently omit files from a mixed selection.
3. Continue opens the selected tool's existing workflow. Intake never starts processing or bypasses tool-specific validation, review, confirmation, output, or cleanup.
4. Finder Open With supports cold and already-running OfficeKit and multi-file handoff. Window drops use the same intake except a registered Media Toolkit drop target keeps precedence.
5. Native code owns paths and selection grants. The webview sees bounded safe display metadata and opaque IDs only. File content is streamed locally with identity checks when adapting into existing upload-based tools; native-selection tools reuse the opaque selection.
6. Reject unsafe, unsupported, duplicate, unavailable, over-bound, or changed inputs with a useful fixed message. Preserve source files and local-only processing.
7. Advertise only implemented supported file types in Finder at alternate rank. Validate installed macOS registration and cold/warm launch behavior before release.

## Media Toolkit: unified local media preparation

### Desktops menu-bar acceptance

Approved mock (owner, 2026-11-29: "go with your recommendations for desktops"), recorded in `docs/hld/desktops-menu-bar.md` §1a. Decisions: a full-width Desktops switch in the renamed "Menu bar" group; Disable all turns it off; one heading per display; full-screen spaces read-only. Decision 5 is quoted as the owner gave it: "No active licence: … no menu-bar item, banner or launcher rows until activated", and the Quick controls switch "shows the same locked look as other paid tools". The build refuses the whole Quick controls panel, as it does for the other paid switches, so the Desktops switch is hidden rather than shown locked. That departs from the locked look quoted above. The owner has not approved a panel-level lock, so this departure stands until they do; the native licence gate is unchanged. The build also stops the native item, banner and launcher rows whenever the licence is not Active.

1. **DK-1 Switch.** Quick controls → Menu bar gains "Desktops" (off by default). On shows one menu-bar item; off removes it. The choice survives restart. Turning it on does not change or remove the stats items.
2. **DK-2 Current desktop.** The item shows the current desktop's colour dot and name (default "Desktop N"), updating within 0.5 s of a switch by trackpad, keyboard or Mission Control, on each display's own desktop for the screen holding the menu bar. A full-screen app space shows the app's name.
3. **DK-3 Name and colour.** From the drawer the user renames any desktop (1–32 characters, trimmed, no control characters) and picks one of 8 colours. Names and colours stay with the desktop when desktops are reordered, and are forgotten when the desktop is removed. Stored locally only.
4. **DK-4 Go to.** Choosing a desktop in the drawer or a "Go to desktop: <name>" row in the global launcher switches to it (desktops 1–9). It needs Accessibility access and macOS "Switch to Desktop N" shortcuts; when either is missing, the row says so and offers to open the right System Settings pane instead of failing silently.
5. **DK-5 Banner.** When the desktop changes, a centred name banner shows for about 0.5 s and fades. It never takes focus, ignores the mouse, is excluded from screen capture, and can be switched off in the drawer.
6. **DK-6 Degrades safely.** If macOS stops providing the desktop list (private interface missing or changed), the item shows "Desktops" with renaming and Go to disabled and a one-line explanation; nothing crashes and the rest of OfficeKit is unaffected.
7. **DK-7 Bounds and privacy.** At most 16 desktops per display are tracked; names never leave the Mac; no window titles or app contents are read. Paid feature under the licence gate.
8. **DK-8 Button limit.** The drawer shows at most 3 buttons (list rows, switches and the colour picker are not counted).
### Screenshot Editor refresh acceptance

Approved mock (owner, 2026-11-29: "go u with yuour recommendations", every open question answered as recommended). The mock was removed from `design/mocks` after approval; the approved layout and decisions are recorded in `docs/hld/screenshot-editor-refresh.md` §1a, with the build plan in `docs/lld/screenshot-editor-refresh.md`.

Owner decisions (2026-11-29):

1. **Optimize edited copy:** a "PNG · optimized" choice in the Save format menu; the More menu is removed and Copy moves to the dock.
2. **Save and its format caret** count as one button.
3. **Vertical tool rail** replaces the one compact top toolbar.
4. **Steps badges** (numbered 1, 2, 3) come later and are not in this change.
5. **Width presets** scale to the image's short side: S 0.25 %, M 0.65 %, L 1 %, XL 1.6 %, minimum 2 px; the slider fine-tunes.
6. **Position… link and keyboard placement** are in: Enter places a default mark, arrows move it, ⌥+arrows resize it, and Position… opens X / Y / W / H.

Acceptance criteria:

1. **SE-1 Empty state.** Only the drop zone: "Choose image…" (the one counted button), "Capture area" and "Paste from clipboard ⌘V" as text links. No rail, options strip or bottom bar before an image is open. Dropping an image anywhere on the window highlights the zone. The screenshot-shortcut picker moves to Settings.
2. **SE-2 Layout.** Vertical tool rail (Select V, Pen P, Shapes R with flyout Rectangle / Rounded / Circle / Line, Arrow A, Highlight H, Text T, Number N, Eraser E · Crop C, Blur B, Mask M, Pixelate X); slim top row (image name + size, … image menu, Undo / Redo, zoom %, Fit); one 40 px options strip for the active tool only; the canvas fills the remaining window (never hidden behind the bar); bottom bar holds Copy and Save (format caret inside Save). ≤ 3 counted buttons on every screen.
3. **SE-3 Options strip per tool.** Only the active tool's options show (fixes the `.inline-flex` vs `.hidden` bug). Pen / Shapes / Arrow: Colour, Outline, Width S M L XL + slider. Highlight: Fill (translucent), Border. Text: Size S M L XL, Colour, Outline. Mask: colour only (black default). Blur: no options (fixed strong blur). Pixelate: Block size S / M / L. Crop: Ratio Free / Original / 1:1 / 16:9 / 4:3, size readout.
4. **SE-4 Width presets** scale to the image's short side (see decision 5).
5. **SE-5 Text in place.** Text is typed onto the image at final size and outline; Enter adds a line (a text mark holds at most 20 lines, HLD 1.0.1); Esc or click outside finishes; double-click a text mark edits it.
6. **SE-6 Selection.** With a mark selected the strip shows that mark's settings and edits apply to it; nothing selected → "Click a mark to edit it". Delete is a row link plus the Delete / Backspace key; Position… opens X / Y / W / H. No disabled "Delete selected" or "Select an annotation" list. Drawing over an existing mark with a drawing tool starts a new mark (it does not move the existing one).
7. **SE-7 Crop.** Outside the crop is dimmed, not removed, until Apply; Enter applies, Esc cancels; Copy and Save step aside while cropping (Apply crop + Cancel link); Apply is one undo step.
8. **SE-8 Image menu (…).** Replace image…, Rotate 90° right, Rotate 90° left, Clear image.
9. **SE-9 Save.** Save + format caret (PNG · lossless, PNG · optimized, JPEG, WebP); Copy copies the image; ⌘S saves, ⌘C copies (outside text editing).
10. **SE-10 Behaviour.** Marks draw live on the canvas while dragging; one undo step per gesture (drag, text entry, colour pick, crop); the page never scrolls while drawing; hold Space to pan (Pan tool removed); ⌘+ / ⌘− zoom, ⌘0 Fit; ⌘Z / ⇧⌘Z; ? opens a shortcut sheet; each rail tooltip shows its letter.
11. **SE-11 Colours.** Two colours stay (fill/stroke + outline/border); the outline swatch opens outline colour and width. Each tool keeps its own colour (Mask is black by default, not the shared colour). Defaults apply to new marks; strip edits with a mark selected apply to that mark.
12. **SE-12 Narrow window** (1100 × 800, app minimum): same layout; the image name truncates first, then the slider hides; presets, rail and bar never wrap.

Out of scope: steps badges (decision 4); per-image layout presets; any change to the capture bar or the Media Toolkit.

### Screenshot frames and click-to-place stamps acceptance

Owner request, 2026-12-12: "in the screenshot editor, can we have some gradient like frames? … the stamps are not working properly when you apply a tick stamp it is asking us to draw but when you click it automatically the tick should get applied". Mock `screenshot-frames-stamps` shown, then "plan these items and implement it with full test coverage" (taken as approval). Design: `docs/hld/screenshot-frames-stamps.md`.

1. **SF-1 Click places a stamp.** With Stamp active, a click (pointer travel of 6 screen px or less) places the chosen stamp centred on the press point, as one undo step; the tool stays on Stamp and nothing is selected, so the next click places another. A click over another mark places a stamp, it does not select that mark.
2. **SF-2 Drag still makes a callout.** A drag of more than 6 px draws the callout from the stamp to the release point, at the current stamp size, and selects it, as before.
3. **SF-3 Stamp size.** The strip shows Size S, M, L (20, 28, 40 px up to an 800 px short side, scaled up beyond it, 12–256 px). It sets new stamps' size, or resizes the selected stamp around its centre. A placed stamp is hit on its badge, moves, resizes as a circle and erases like other marks. Enter places one stamp in the centre.
4. **SF-4 Naming.** The picker's tooltips say "Check stamp" (not "callout"); the strip title reads "Check stamp selected · click to place, drag to point"; the hint reads "Click to place · drag to point at something".
5. **SF-5 Frame tool.** A Frame button (F) below Remove background; the strip shows nine swatches (None, Sunset, Ocean, Mint, Amber, Sky, Peach, Graphite, Dusk), Padding S/M/L (6/10/16 % of the longer side), Corners 0/12/24 and Shadow (on by default). The canvas takes no gesture while Frame is the tool.
6. **SF-6 Preview.** The canvas shows the frame behind the image as it changes, and the file bar reads "W × H · framed W × H". None removes the frame and the preview.
7. **SF-7 Copy and Save include it.** The frame is added as the last operation, so crop, rotate and every mark apply inside it; PNG, PNG · optimized, JPEG and WebP all carry it. Each change to it is one undo step (owner decision, 2026-12-29), but it never joins the marks; a change makes an earlier saved file out of date.
8. **SF-8 Remembered.** The last choice is remembered on this Mac and applied when Frame is opened on the next image; a new image starts without a frame; unreadable storage falls back to Ocean, M, 12, shadow on.
9. **SF-9 Bounds.** The engine refuses a frame that is not last, an unknown preset, padding or corners, a non-boolean shadow, and a framed size over 40,000 px a side or 40 million pixels, with "The framed image would exceed 40 million pixels. Choose a smaller padding or crop first."

10. **SF-10 Auto crop.** (Owner, 2026-12-12: "also can u auto detect borders if possible"; chose "Auto crop as a Crop option" in this PR; mock `screenshot-auto-crop` "Approved, build it".) Auto, first in the Crop strip, and ⇧C from any tool, switch to Crop and set the pending crop to the content box of the image as it is now, with Ratio back to Free and the chip pressed. Nothing is cut until Apply crop or Enter; the box can be adjusted; Esc or Cancel leaves the image unchanged; Apply is one undo step.
11. **SF-11 What counts as border.** Clear or soft-shadow edges (alpha under 230), and a plain colour (within 12 per channel) that also runs along a neighbouring edge; a line is border when 99.5 % of it matches, so a stray pixel does not stop the trim and a line of content does. A gradient wallpaper, one flat strip of content touching one edge, and content to every edge are not trimmed, and the dock says "No plain border found · the image already fills its edges". The content left must be at least 8 px on each side. Images over 4096 px are scanned scaled and the box is widened to whole pixels, so content is never cut.
12. **SF-12 Current image.** Auto and Remove background read the image as it is now from a fresh render of the edits, never from the last saved file, which can carry the frame or JPEG/WebP loss. A scan made stale by an undo, a new edit or another image is dropped; one scan runs at a time.

Out of scope: custom gradient colours, wallpaper or image backdrops, fixed aspect ratios, and a Frame step in the capture bar's pipelines; content-aware cropping (faces, text) and auto-applying the crop.

### Copy text (OCR) acceptance

Owner, 2026-12-13: asked for the product gaps, then "go ahead" on Copy text; chose "One local API route (Recommended)" and the surfaces "Screenshot editor, Capture bar, Images tool"; approved the mock `ocr-copy-text` ("approevd") after the icon changed to a scan frame ("do it").

1. **OC-1 Local reading.** `POST /api/image-texts` reads PNG, JPEG, WebP, BMP, TIFF, GIF, HEIC or HEIF up to 64 MiB and 40 million pixels on this Mac: Apple Vision first, then the bundled OCR, then Tesseract. It returns the text in reading order, each line with its pixel box, the image size, the detected language (or none) and which reader ran. Nothing leaves the Mac and the text is never logged.
2. **OC-2 Failures are stated.** No reader is 503 "Text reading isn't available on this Mac."; an unreadable image is 422; an unsupported file is 415; an oversized upload is 413. An image with no text is a 200 with no lines.
3. **OC-3 Editor tool.** Copy text (G) is last in the Screenshot Editor rail with the scan-frame icon. It reads the image as edited (a mask hides its text), outlines every line, and shows the line count and language.
4. **OC-4 Choosing.** A click chooses a line, ⇧-click adds or drops one, a drag box chooses the lines it touches; Copy text and ⌘C copy the chosen lines in reading order, or all lines when none is chosen. Esc clears the choice, then leaves; another tool leaves too. The image is not changed, and an edit after reading makes Copy text read again instead of copying stale text.
5. **OC-5 Capture bar.** File › Copy text (⌘T while hovered) copies the capture's text to the clipboard and the card says "Copied N lines of text", "No text found", "Text reading isn't available", "Couldn't read the text" or "Couldn't copy the text".
6. **OC-6 Images › Image to text.** Under Inspect: drop, choose or paste an image; the text appears in an editable box; Copy text (primary) and Download .txt; at most two counted buttons; "Choose image" is in the drop zone.
7. **OC-7 Findable.** Search finds it by OCR, extract text, copy text from image, screenshot to text and similar words.
8. **OC-8 Agents.** `image read-text` is an MCP action, listed in the skill and the agent tool table.

Out of scope: tables, translation, PDFs, and a global shortcut that captures a region and copies its text.

### Screenshot capture bar acceptance

Approved mock (owner, 2026-11-28), recorded in `docs/hld/screenshot-capture-bar.md` §1a after the mock file was removed.

1. **AC-1 Sources.** A new screenshot from the OfficeKit capture shortcut, a new screenshot file in the macOS screenshot folder (from `com.apple.screencapture location`, else Desktop), or an image copied to the clipboard opens a preview. Each source has its own setting; all default off until the owner turns on the capture bar. Files and clipboard items OfficeKit itself wrote never open a second preview, and neither do clipboard writes marked concealed or transient (password managers, OfficeKit's clipboard-history paste); the capture bar's own clipboard writes are not added to clipboard history again. While the licence is not Active the bar takes no new captures and trims nothing (owner, 2026-11-28: "Pause it").
2. **AC-2 Preview.** The default card shows only the image and a "size — saving %" pill (or "Compressing…"), in the chosen corner of the screen holding the pointer. It never takes keyboard focus or activates OfficeKit, joins all Spaces, and asks macOS to leave it out of screen capture (best effort: macOS 15 and later may still capture it). Compression › Lossless is offered only for PNG and WebP cards and is pixel-exact for both. Up to 3 stack; a 4th closes the oldest.
3. **AC-3 Hover.** Hovering expands the card in place to name, format, before → after size, dimensions, Copy and Edit, and the shortcut list. Leaving shrinks it back.
4. **AC-4 Auto-close.** A card closes after the configured delay (default 6 s; 3 s, 10 s, Never). Hover and an open context menu pause it; leaving restarts the full delay. Closing hides the card only; files are kept.
5. **AC-5 Shortcuts.** While hovered: ⌘C copy, ⌘S save as, ⌘E edit, ⌘K crop, ⌘A aggressive, ⌘Z restore, Space Quick Look, ⌘⌫/Esc dismiss, ⌘D compare, plus ⌘F Show in Finder and ⌘1/⌘2/⌘3 convert to JPEG/WebP/AVIF (owner, 2026-11-28: "Keep them"). A card that is still working ignores a second action, from the keys or the menu. Keys typed while not hovering reach the frontmost app unchanged.
6. **AC-6 Context menu.** Right-click opens a native menu with the approved groups (Dismiss, Restore original, Quick Look, Compare, File, Edit, Transform with Downscale / Compression / Convert to / Fit under size submenus, Advanced with Strip metadata and Run pipeline, Settings). Run pipeline lists saved image pipelines and is hidden when there are none.
7. **AC-7 Auto-compress.** By default each capture is lossy-optimised in its own format through the existing media job queue. Options: compress and convert to JPEG, WebP, AVIF or HEIC; run a saved pipeline (one entry per saved image pipeline); off. A same-format result that is not smaller is discarded and the original kept ("Already optimal"); a converted or pipeline result is kept even when larger, because the owner chose that format (owner, 2026-11-28: "Keep the converted file").
8. **AC-8 Originals.** Before a file is replaced, the original is copied to OfficeKit's private app data. Restore original puts it back byte-identical. Originals are deleted after the configured period (default 7 days). A failed compress or transform leaves the user's file unchanged.
9. **AC-9 Transforms.** Each Transform item runs one existing typed media operation on the original and replaces the card's result; Restore still returns the original.
10. **AC-10 Trim copied text.** When on, a plain-text clipboard item with leading or trailing whitespace is replaced by the same text without it; inner whitespace, rich-text items, files and images are untouched; a whitespace-only copy is left as is. Off by default.
11. **AC-11 Settings.** The Screenshot tool gains a Capture bar section matching the mock (0 buttons); every change saves immediately and survives restart.
12. **AC-12 Privacy and bounds.** Processing stays local; no file contents or paths are logged; inputs over 64 MiB are skipped with a message; the clipboard check reads pixels only after the change count moves.

### Animated meeting countdown acceptance

Approved scope: `docs/ui-research/2026-10-21-approved-meeting-countdown.md`.

1. Opt-in local macOS calendars; clear permission, denied, empty, unavailable and failure states. Selected calendars persist without storing event contents.
2. Next eligible timed meeting appears within 30 minutes, live absolute countdown, full watch-check/tap/point/wave character poses and static reduced-motion fallback.
3. All-day, cancelled and self-declined events are excluded; edits, recurring occurrences, overlap, wake/clock changes and stale feeds behave safely.
4. Hide affects one occurrence. At start, a brief wave completes before expiry. Calendar prompts share corner, quiet hours and pause; wellness schedules remain independent.
5. No cloud API/event mutations or calendar-content logs. Main-only calendar permission command; companion keeps only bounded state/action IPC.
6. Source/UI tests, native build and installed calendar/focus/wake acceptance are reported separately; existing development-only gate remains.

## Problem

OfficeKit has useful file tools, but image conversion, image resizing, image metadata removal, PDF compression, screenshot editing, and audio transcription lead to separate flows. It has no shared media preparation queue or desktop-app-level automation layer. People must choose tools and repeat file handoffs to reach a share-ready result.

## Product outcome

Provide one local Media Toolkit that accepts images, video, PDF, and audio, prepares bounded outputs for a chosen format/size/dimension/quality goal, explains the result, and preserves originals. Reuse existing OfficeKit operations and connect distinct existing tools instead of copying their controls into a second implementation.

## Scope

The complete capability and integration checklist, OfficeKit joins, and acceptance criteria are maintained in [the feature requirements](../review/media-toolkit/requirements.md). This scope includes manual, batch, and automation entry points; image/video/PDF/audio transformations; settings; command-line/MCP; and optional explicit external integrations. Platform availability is reported truthfully. The plan does not copy third-party branding, pricing, or licensing model.

## Product behavior

- Common workbench: add/select files, choose media mode and operations, review estimates and fidelity notes, run/cancel, compare per-file source/output sizes, see whether a size target was met, and save a new copy.
- Existing source operations are composed/reused through stable internal operation IDs. Existing user-facing tool IDs and query terms continue to resolve during migration.
- Screenshot Editor sends its explicit edited export into Media Toolkit through an app-private, verified, one-use image staging grant; the editor export and original remain unchanged.
- Voice Transcription can send an explicitly selected local audio file into Audio optimization using the existing read-only native file-selection grant. Transcription stays a separate action and the source is never overwritten.
- Every optimization starts from the selected original. Existing source paths remain unchanged. Results are privately staged, validated, then saved only to the user's chosen destination or a deliberately configured automation destination.
- Automated triggers have distinct opt-in controls and an always-visible pause/disable state. Control+Shift+C is an explicit one-shot action that reads only an image after the keypress; it does not enable clipboard monitoring. A watched folder or monitoring operation never silently expands its file or network scope.
- Network integrations require a user-selected integration and explicit handoff for each result or an explicitly configured recipe. Local transformations do not require network access.
- A public HTTPS media URL may be imported only through a deliberate user action. Show the resolved host and known size before download. Never fetch a URL implicitly from clipboard monitoring, a watched folder, or a pipeline. Reject credentials, private/reserved addresses, unsafe redirects, and responses over the media-import limit.

## Delivery sequence

1. Shared toolkit and queue; merge existing image conversion/resize/metadata routes; common review/save behavior; image fit-under-size and batch.
2. PDF optimization modes and target-size behavior alongside existing lossless compression; page/device crop only where fidelity can be shown.
3. Video compatibility, optimization, crop/downscale, speed, mute, GIF, batch, cancellation, and detected recording handoff.
4. Audio compression/conversion, cover-art handling, loudness normalization, batch, and size targeting; transcription stays a separate action.
5. Opt-in clipboard and watched-folder rules, preset zones, bounded operation pipelines, hotkeys, native file actions, local CLI, and MCP.
6. Explicit upload/file-shelf integrations and platform-specific completion, followed by full packaged and installed acceptance.

Phases are dependency gates, not a claim that later capabilities are available when the initial workbench ships.

## Implemented vertical slice

The capability API lists 27 desktop media operations with per-build availability. The typed operation model contains 30 IDs, including three pipeline-only operations: PDF page-image export, audio speed, and video watermark overlay. The development-profile workbench joins existing image conversion/resizing/metadata removal and lossless PDF compression into the native-selection batch job and streamed copy-save flow. Image and video watermark overlays accept a private, short-lived logo grant through the job API; workbench controls await approval of their mock. PDF visual optimization and fit-to-size rasterize pages under bounds and disclose fidelity loss; centered crop preserves vector content; copy-only `pdf-uncrop` restores each page CropBox to its MediaBox while retaining searchable text and the source. The bounded pipeline CLI exports PDF pages as ordered PNG/JPEG images and ZIPs, applies audio speed as a separate M4A, and renders video watermarks as a new MOV while retaining audio. The typed operation defaults are also inspectable and editable through CLI settings commands shared with the app and MCP. Public URL preview uses a single-use grant before the explicit download. macOS exposes video optimize/size-fit, bounded resize, crop/speed/mute/metadata removal/GIF, plus AV1-in-MP4, H.264 MP4, VP9 WebM, and software x265/HEVC MP4 when bounded local FFmpeg video/audio encoder probes succeed; these optional formats are available to typed jobs, CLI, and MCP while desktop selection awaits mock approval; audio convert/optimize/size-fit/artwork, capability-probed FLAC output, optional typed MP3 output after a host `libmp3lame` probe, and measured mono/stereo LUFS normalization use local adapters. FFmpeg is not bundled and receives only fixed local-file inputs for AV1 or MP3 work. LUFS supports 0.4–120 seconds, uses a -2 dBFS sample-peak ceiling, and does not claim true-peak limiting. Saved typed pipelines and watched folders support validated output-name templates with `{name}`, `{ext}`, and `{media}` placeholders while writing collision-safe sibling copies. The approved Automations view manages opt-in clipboard monitoring, watched-folder grants, safe naming, allowlisted pipelines and recent outcomes; preset-zone bindings stay private and session-only. An enabled native drop target automatically runs its bound pipeline through the normal local job path and creates a separate copy. An optional image-only Finder Quick Action uses the same typed CLI, installs only on user request, refuses collisions with other workflows, and publishes numbered sibling copies. Downscale/crop shortcuts and external integrations remain in progress.

## Success criteria

- One searchable, discoverable Media Toolkit route covers all supported media preparation operations.
- MK-1: With no files the Media Toolkit shows one drop zone with "Choose files…" and "Or use a link"; "Choose files…" is never in the bottom bar.
- MK-2: With files it shows a strip, tabs per media type only in a mixed batch, task tiles and one main button that names the task and count; with nothing chosen the button reads "Prepare" and is disabled.
- MK-3: Opening the Media Toolkit never scrolls the app shell.
- MK-4: A YouTube or X page link is rejected before any request with "This is a YouTube page, not a video file. OfficeKit can't download from YouTube or X…"; direct media hosts are unaffected.
- MK-5: Clipboard history image rows show a thumbnail and pixel size, the selected image shows a preview pane, and Space opens a larger view only when search is empty and an image row is selected.
- MK-6: No Media Toolkit state shows more than three counted buttons.
- Existing tools remain functional and no duplicate engine path is introduced for operations OfficeKit already implements.
- Every capability in the requirements checklist is mapped to an implemented, platform-available operation or a visible accurate status.
- Source preservation, local-first behavior, bounds, cancellation, and explicit external handoff are verified in tests and packaged acceptance.

## Storage cleanup upgrade (2026-12-14)

Owner choice: the full scope, every gap found in a review of the storage analyser. Requirements in `review/storage-cleanup/requirements.md`, design in `docs/hld/storage-cleanup.md`, approved mock `storage-cleanup`.

- SCU-1: A confirmed cleanup of safe cache groups raises measured free space by about the selected size, with no Empty Trash step. The done state says "freed", not "moved to Trash".
- SCU-2: Safe cache deletion never follows a symlink and stays inside the cache root it was found in. It skips files in use and files changed in the last 24 hours (the newer of the modified and status-change times, so a file a package tool just extracted with an old date is kept), and reports in-use, changed-today and failed counts separately.
- SCU-3: Browser, Logs, AI assistant caches and the new Xcode folders appear as safe groups with sizes. Logins, history, cookies and bookmarks are never included, nor are an assistant's settings or a project's memory (`~/.claude/projects`, `~/.cursor/projects`). Owner decision 2026-12-15: "Delete like caches" for AI assistant caches.
- SCU-4: Nothing under the six sync-state folders (iCloud, CloudKit, nsurlsessiond and the others listed in the HLD) is ever a candidate.
- SCU-5: A Downloads folder with one recently opened file is not offered. A two-year-old folder is offered as one item and goes to the Trash.
- SCU-6: Safe groups are reported, and can be freed, before the full-disk walk finishes. On the same fixture tree the full check takes no longer than before (measured 2026-12-15 on a 26,300-file fixture: main 1.00 s, this branch 0.82 s, cache folders ready after 0.18 s; median of 5).
- SCU-7: The Space map renders the home (or chosen) folder, drills in and out, and labels sizes, within the 3-button limit.
- SCU-8: `npm test`, cargo fmt and cargo test are green; the contract, HLD, LLD, DESIGN_SYSTEM and VERSION-HISTORY are updated.
- SCU-9: Applications: the size includes leftovers; a running app and /System apps can't be selected; moving puts the .app and its leftovers in the Trash with ledger records; 1 counted button.
- SCU-10: Startup items: a switch changes `launchctl print-disabled` state; Apple's agents and daemons are never listed; 0 counted buttons.
- SCU-11: Security check: each row comes from a local command or file with a parse test, unknown states show as "Unknown"; 0 counted buttons.

## Storage: developer devices, Claude session history and System Data (2026-12-15)

Owner request 2026-12-15: "add these and keep the selectable.. even add claude and keep it unslected and show warning on selection". Owner choices: devices in their own section, unselected; Claude session history only, to the Trash; System Data as a section on the Clean up page. Requirements in `review/storage-system-data/requirements.md`, design in `docs/hld/storage-system-data.md`, approved mock `storage-system-data` (owner: "1", approve and build).

- SSD-1: A check on a Mac with Android emulators lists each one under DEVELOPER DEVICES with its size; none is ticked.
- SSD-2: Selecting an emulator and confirming moves `<name>.avd` and `<name>.ini` to the Trash, with a ledger record for each so Restore puts both back.
- SSD-3: An emulator with an open file under it is skipped.
- SSD-4: Each iOS runtime is a row; confirming runs `xcrun simctl runtime delete <id>` with that id and no shell, after listing the runtimes again.
- SSD-5: The unavailable-simulators row appears only when simctl reports at least one.
- SSD-6: The Claude row's size counts session transcripts older than 24 hours only; after cleanup every memory note and every file not named like a session still exists.
- SSD-7: Ticking the Claude row (or an iOS runtime) shows its warning before any confirm; unticking removes it.
- SSD-8: The weekly check's summary and the "can be freed safely" headline are unchanged by any new row.
- SSD-9: The System Data section renders one row per item; an unmeasured item reads "Could not be measured".
- SSD-10: With no installer and no snapshots, no leftover rows are shown.
- SSD-11: The page shows at most 3 buttons in every state (UI test asserts the count).
- SSD-12: A saved last check from before this change still opens.

## Rename files by content (2026-12-22)

Owner request 2026-12-22: suggest proper names for downloaded files from what is inside them, quickly, and let people choose which to rename. Decisions and design in `docs/hld/rename-by-content.md`.

- RBC-1: A chosen folder is scanned with subfolders on or off; the scan renames nothing.
- RBC-2: A name that shares a meaningful word with the title or opening text is left alone and counted as already fine.
- RBC-3: Only the start of a document is read, within a byte, page and character limit for its type. Images are read whole within their size limit.
- RBC-4: The model is asked only about files that need a name and have no usable title.
- RBC-5: Each suggestion can be ticked, unticked and edited; only ticked files are renamed.
- RBC-6: Dates, organisations and topics in a suggestion occur in the file. The sort of document (such as "invoice") may be the model's word.
- RBC-7: The extension is kept, equal suggestions are numbered, and one Undo restores every name in the batch for the rest of the session.
- RBC-8: Without the on-device model, titles, first lines and dates still give names and the page says so.
- RBC-9: Files only in iCloud, unfinished downloads, apps, code and project folders are skipped.
- RBC-10: No contents or suggested names are logged or sent off the computer.
- RBC-11: At most 3 buttons in every state (UI test asserts the count).
- RBC-12: PDF, Word, Excel, PowerPoint, OpenDocument, RTF, text, Markdown, CSV, HTML, email, e-book and image files are read; ZIP files are named from their file list; audio and video are skipped. Old .doc, .xls and .ppt files are skipped for now, and a picture with a readable name is left alone unread (owner decisions, 2026-12-22).
- RBC-13: A photo without text is named from its date taken and starts unticked.
- RBC-14: A file renamed here, or left unticked when Rename is pressed, is not suggested again while it keeps that name. The mark holds no name or contents.
