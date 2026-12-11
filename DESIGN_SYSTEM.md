# OfficeKit design system

**Version:** 1.9.46 · Review round 1: status words and the Quit error on glass use the Good, Warn and Bad inks; the meter and the warming amber are contrast-tested (light amber `#9A5B00`); the web glass tokens match the ink table, 2026-12-11. Earlier: 1.9.45 · Native glass overlays: the capture bar, dictation HUD, Quick Access, Stats drawers and Speech Coach workspace use macOS Liquid Glass, with a Glass setting (Clear · Tinted · Solid) and text colours that read on glass (approved mocks `native-overlay-liquid-glass` and `menu-bar-glass-and-setting`, 2026-12-11). Earlier: 1.9.44 · The update check is in the ? menu, and All counts search-only options (2026-12-09). Developer tools instant and compact (approved mock `developer-tools`, 2026-12-04): JSON & YAML, URL, JWT and Spreadsheet & Data are live and side by side (input left, output right, no Run button, Copy is the main action); Network diagnostics is one page with one host field (Enter runs DNS, then ping) and a This Mac section that loads on open, with one Copy button; the Developer & Data and Network gallery groups merge into Developer & network, 2026-12-04. Earlier: 1.9.41 · Licence check-in review round 1: removed uses the accent tone like locked; the notice slot is rewritten only when its text changes; a failed Check now shows a notice toast without Report bug, 2026-12-03. Earlier: 1.9.40 · Licence check-in notices: the Activated dialog shows Last checked, and its Works offline row only while checks fall behind; an amber strip (no button) in the last seven days of the offline window; Expired's badge reads Check now; a new Removed notice with a reset link and an Activate badge, 2026-12-03. Earlier: 1.9.39 · Update available banner at the top of the work area: Update… (one counted button), What's new as a text link, × hides it until the next version; the app checks at launch, every 6 hours and on return to the front after an hour (approved mock `update-available-banner`, 2026-12-02). Bank Statement's Choose button sits in its drop zone, and the bottom bar never takes a Choose or Select button, 2026-12-03. Earlier: 1.9.38 · Screenshot Editor round 1 review: the rail's tool buttons are 32 px (a known deviation, accepted: 13 tools and two separators need about 560 px and the rail gets 424 px at 1100 × 800), Position… and Delete are text links in the strip, and the zoom readout shows image pixels. Earlier: 1.9.37 · Buy entries while unlicensed (owner-approved mocks 2026-12-01): the locked notice's in-text Buy now link, the Activate dialog's "No license key yet? Buy now ↗" line and the License page's Buy now button open `officekit.app/buy`; hidden while checking and once active. Earlier: 1.9.36 · PDF Editor layout: slim head and one toolbar (Annotate / Edit / Sign), the page fills the window, pages at the left, settings at the right only when needed, one primary action in the bottom bar (approved mock `pdf-editor-revamp`, 2026-12-01).

OfficeKit — The everyday toolbox for your computer.

This is the canonical UI specification for OfficeKit. The shared light/dark tokens in [design/officekit-tokens.css](design/officekit-tokens.css) are imported into the production stylesheet. The interaction prototype [design/mocks/officekit-final-flow.html](design/mocks/officekit-final-flow.html) remains a separate reference, and component ownership is described in [design/COMPONENT_STRUCTURE.md](design/COMPONENT_STRUCTURE.md). Do not treat the word “final” in the prototype filename as approval.

## Design intent

The storage tool defaults to the entire computer's readable local disks. Per-volume multicolour bars and labelled legends show mutually exclusive estimated categories, unclassified used space and measured available capacity. Category colours use shared `--ok-storage-*` tokens in both themes; labels/sizes make the chart usable without colour. Largest-file/folder tables remain inspection-only. Cleanup candidates require exact selection, plan review and confirmation, with Trash versus permanent tool effects explicit. Docker usage is an inspection table separate from the host overview; Docker volumes are never cleanup candidates. Scan coverage includes a macOS Full Disk Access settings action, manual permission guidance and no automatic grant or scan. Folder analysis remains an optional scope; system results and cleanup controls are hidden in that scope. Cleanup actions use the shared reserved action area, which never covers results or status.

Make an everyday task feel immediate and its result dependable. The distinctive element is the small Toolkit mark and restrained utility-blue actions; the working area stays quiet. Prefer clear rows, readable numbers and direct labels to decorative dashboards. Offline/local processing is a contextual fact, not a permanent promotional banner. The shell must remain useful with analytics disabled.

Working brand: Utility blue + Toolkit. The user endorsed a beautifully simple desktop-utility approach and selected the OfficeKit monogram app icon; the broader palette and screen remain open for review. Alternative concepts remain in `design/mocks/officekit-branding.html`. No trademark clearance is implied.

## Product principles and app-wide consistency

Text inputs, selects and textareas use their existing border in `--ok-focus` while focused, without an extra outline/ring/shadow or layout change. Composite search fields place daisyUI's `input` class on the enclosing field; inner inputs stay transparent and borderless. Home/catalogue search focus the enclosing border and Quick Search focuses its existing divider. Keep visible keyboard outlines for buttons, checkboxes, radios, ranges and canvas controls. This is the approved refinement in `docs/ui-research/2026-10-16-approved-field-focus.md`.

Action buttons use the existing Font Awesome set with a 16px decorative icon and 8px label gap inside daisyUI controls. Keep labels and accessible names unchanged. Cancel, Clear, Reset and Close stay quiet text actions. Reuse existing icons; preserve affordances through pending and selected-file text updates. Sidebar, tabs, tool cards and canvas tool patterns retain their established treatment. See `docs/ui-research/2026-10-16-approved-action-icons.md` for approval and verification scope.

Tool page titles share the 28px `--ok-title` token and a clear heading weight. Every tool presents task controls, result actions and status in the permanent bottom action area below the scrolling workspace. Reserve its actual wrapped height so results remain visible. Preserve existing control handlers, form ownership and immutable result snapshots. Browsing screens show no empty bar. Field-specific editing controls remain beside their content. Duplicate cleanup uses neutral outlined selection/Trash controls and an explicit error-outlined final confirmation; keep a verified file in each group. The durable approved decision is `docs/ui-research/2026-10-16-approved-duplicate-cleanup.md`, mirrored in the local review folder.

Duplicate Finder always includes subfolders in desktop searches. Find selects identical files or identical folders; folder matches are inspection-only and include exact relative names, empty-directory structure and file contents. Names and locations expose full local paths on hover; each row provides Show in Finder using scan-bound native identity resolution. Name, Date modified and Size headers sort whole groups in either direction using accessible buttons and aria-sort; remove separate sort dropdown/direction controls. Paginate 10/25/50/100 groups per page and preserve file selections across pages/sorting. Keep file-selection controls before the table and pagination after it. The table scrolls with the workspace; task/result actions remain in the reserved bottom bar. Use a compact chooser and result heading with Complete/Partial badge; matching rules, coverage and Finder/path explanations live under Details. Select all duplicates spans every page while retaining one verified file per group; disclose the 10,000-copy batch limit when applicable. Recursive scope follows `docs/ui-research/2026-10-16-approved-duplicate-finder-navigation.md`; the latest layout follows `docs/ui-research/2026-10-16-approved-persistent-tool-actions.md`.

The Activity destination combines running work, recent operation results, saved results and recent tools. Long-running file, storage and PDF workspace jobs expose their current phase and operation-specific counters; file duplicate scans distinguish potential recovery from actual bytes moved to Trash, and storage estimates are labelled as estimates. Continue in background leaves the job running while navigating within the open app; the Activity destination and compact monitor keep it observable and cancellable. Jobs and their live monitor state are held only for the current app session, so closing OfficeKit ends in-progress work. Activity replaces the separate History navigation entry; old History routes forward to Activity. Quick access duplicates global search and the category list, so it is omitted. Entering a tool screen automatically collapses the sidebar while the user can still expand it manually for navigation. Desktop windows require at least 1100×760 logical pixels to protect the workspace and persistent action area. Approved implementation direction and exact approval are recorded in `docs/ui-research/2026-10-17-approved-persistent-activity.md`.

The primary audience is people using a desktop toolbox to complete everyday document, image, file and dictation tasks. The app must feel capable without requiring knowledge of engines, APIs, temporary storage or internal workspaces. Keep the existing monogram and semantic roles; use the selected Ice Blue palette and restrained glass materials to create a fresh, spacious shell while preserving clear task hierarchy and readable controls.

| Principle | Required behavior | Review evidence |
| --- | --- | --- |
| Simple | One primary action per task state; show essential inputs first; advanced controls use one labelled Details section | Count primary actions and visible fields on the complete screen |
| Intuitive | Controls use concrete verbs and familiar placement; selected input → run → inspect result → copy/download | A first-use walkthrough completes without implementation instructions |
| Appealing | Shared tokens, aligned edges, consistent density and quiet canvas; no per-tool decorative palette | Compare complete screens in both themes against the token reference |
| Consistent | Same meaning uses the same label, icon, location, state and feedback across tools | Registry-wide UI/action matrix, not isolated screenshot review |
| Direct | Act on selected originals; keep complete results usable immediately | No mandatory workspace-copy/import step in desktop filesystem tasks |

Every screen MUST use shared navigation, control, field, result, status and dialog patterns. Consistency applies to behavior as well as appearance. Different result types retain meaningful differences; do not force an image canvas into a calculator form or expose a universal list of irrelevant formats.

## Component library

Use daisyUI 5.7.50 components for reusable controls and patterns that it provides: buttons, inputs, selects, textareas, checkboxes, switches, radios, ranges, tabs, alerts, badges, cards, dialogs and tables. Apply the library classes in both static markup and runtime-created UI. Do not create or maintain parallel custom versions of an available library component. Keep custom markup and styling only for product-specific interactions the library does not provide, such as the PDF editing workspace, screenshot annotation canvas and file dropzone; use daisyUI controls inside those surfaces.

Use three tool layouts only:

1. **Compute/text:** heading, essential form, one Calculate/Convert/Generate action, result. Side-by-side when space permits; stacked inputs then result on narrow layouts.
2. **Files/batches:** choose original files/folders, task options, one named action, summary and per-item results. Preview precedes in-place mutations. Output destinations are explicit.
3. **Canvas/live work:** persistent task actions, compact relevant tools, working area and contextual settings. Recording/capture state stays visible; configuration does not displace the working area.

Exceptions MUST name the user need and the shared behaviors they retain. They cannot invent a second Copy/Download convention, color system or feedback model.

## Before and after

| Existing pattern (source review) | Required direction |
| --- | --- |
| Bank statement landing screen | Neutral Tools landing with local search and personal shortcuts |
| Broad tab search destinations | Exact tool ID and usable route; no placeholder listings |
| Pricing/update/license controls in task header | Settings owns administration; navigation owns destinations |
| Temporary calculator output | Result snapshot with Copy, Export and Save result |
| Separate colored export buttons | One Export entry, meaningful format choices in a dialog |
| Dollar-only labels | Explicit currency, units, assumptions and display precision |
| Browser alerts and raw crash report as routine feedback | Inline field errors, actionable operation errors, optional technical details |
| Operation error rendered in an unrelated section | Dismissible app-wide toast plus persistent recovery message beside the operation that failed |
| Local support ticket described as delivered | Local draft versus remotely acknowledged submission |

This is a comparison of code behavior, not a visual before/after screenshot. The prior reconstruction remains in `design/mocks/officekit-ux-review.html`.

## Foundations and theme

Use semantic `--ok-*` tokens; no literal colors, spacing, radius or type sizes in production components except inside token definitions. The reference CSS includes every value for both themes. Mode choice: System / Light / Dark, default System; persist only the user's explicit override. Observe OS changes only in System. Theme affects app chrome, not the report background. Resolve the stored preference before first paint; map shared Tailwind utility surfaces and native controls across every tool; keep image pixels and exported paper readable and faithful. Test every registered tool destination, all settings and dialogs, plus desktop and compact widths.

### Apple Pro optical architecture & Space Black dark mode

The visual revamp follows Apple Human Interface Guidelines for desktop utilities on macOS Sequoia / Sonoma:

1. **Optical specular hairline lighting (`--hairline`):** In place of heavy, solid 1px borders (`border-slate-300`, `border-slate-800`), surfaces utilize subtle edge reflections (`inset 0 1px 0 rgba(255, 255, 255, 0.90)` in Light Glass and `inset 0 1px 0 rgba(255, 255, 255, 0.12)` in Space Black). This simulates physical glass edges catching overhead ambient lighting, producing crisp squircle elevation without visual fatigue.
2. **Liquid Glass split-pane materials:** App window chrome, sidebar navigation and persistent status overlays use frosted translucency (`backdrop-filter: blur(28px) saturate(180%)`).
3. **Space Black contrast engine:** Dark mode adopts deep obsidian canvas (`#090E17`), elevated glass cards (`rgba(24, 34, 48, 0.85)`), and an automatic primary accent shift from San Francisco Blue (`#0284c7`) in Light Glass to Electric Azure (`#38bdf8`) in Space Black, meeting WCAG AAA contrast requirements against dark backgrounds.
4. **Design invariants:** Standard button height is 40px on desktop and $\ge 44$px at compact/touch widths (900px and below); page titles consistently inherit the 28px `--ok-title` token; zero horizontal document overflow is enforced across all viewports.

| Role | Light Glass | Space Black |
| --- | --- | --- |
| Canvas | #EDF2F7 (`--bg-canvas`) | #090E17 (`--bg-canvas`) |
| Window surface | rgba(255, 255, 255, 0.88) | rgba(18, 26, 38, 0.90) |
| Sidebar surface | rgba(246, 248, 251, 0.78) | rgba(14, 20, 30, 0.85) |
| Card / Panel surface | rgba(255, 255, 255, 0.92) | rgba(24, 34, 48, 0.85) |
| Input well / track | rgba(238, 242, 246, 0.90) | rgba(30, 42, 58, 0.92) |
| Hairline reflection | inset 0 1px 0 rgba(255,255,255,0.90) | inset 0 1px 0 rgba(255,255,255,0.12) |
| Text | #0F172A | #F8FAFC |
| Muted text | #475569 | #94A3B8 |
| Accent | #0284C7 (San Francisco Blue) | #38BDF8 (Electric Azure) |
| Text on accent | #FFFFFF | #090E17 |

Success, warning and error have independent semantic tokens and always a textual label. Accent never means “success.” Decorative separators may be subtle; interactive input boundaries and focus indicators must meet nontext contrast requirements.

Typography: bundled/native system sans stack, 15px body with 1.5 line-height, 13px secondary labels, 12px only for supplementary timestamps/captions, 18px section heading, 28px page title (`--ok-title`), 42px main numeric result. Use tabular numerals for money/tables, natural sentence case, and a real minus sign for negative values. Body copy stays under 78 characters per line. One principal result has visual emphasis; subsidiary values are smaller. Locale-format numbers, dates, decimal separators and currency; store unformatted numeric values with explicit units. Do not round intermediate calculations merely to match displayed precision.

Spacing scale: 4 / 8 / 12 / 16 / 20 / 24 / 32 / 40px. Standard buttons, single-line inputs and selects are 40px high on desktop and at least 44px high at compact/touch widths (900px and below). Icon-only buttons use the same height and a square minimum width. Buttons with intentionally wrapped labels may grow to fit; their minimum height and padding stay shared. Textareas use a 160px minimum height and may be taller when the task needs more visible writing space. Range, color, checkbox and radio controls retain their native/library-specific dimensions. Radii: 8px control, 14px panel, 18px dialog, squircle card corners (`rounded-2xl`). Use restrained translucency, backdrop blur and hairline highlights on app chrome, navigation, panels, and transient overlays; keep document paper, image pixels and dense data surfaces opaque and faithful. Soft atmospheric color may sit behind app chrome, but task surfaces must not use decorative gradients. Short 140ms color transitions may acknowledge interaction; reduced motion disables them.

## Brand use

The selected app mark is a geometric O/K monogram: a white rounded O loop and K strokes on a full-bleed violet field, with one short amber underline. Use the vector silhouette, not a font glyph or emoji, in generated platform assets. Wordmark: OfficeKit, one word, no alternate capitalization, no version badge attached. Clear space around the mark equals one quarter of its width. Keep the O counter and K gap open at small system sizes; the 16px and 32px macOS ICNS renditions have been inspected after decoding. `scripts/build-app-icons.mjs` is the single artwork source; `npm run icons:build` regenerates `app-icon.png`, Tauri PNGs, the Windows ICO and the macOS ICNS using the pinned Tauri CLI encoder. The native build runs this generator before bundling so installers cannot silently retain stale platform images, and tests assert shared asset parity and compare Apple-decoded ICNS sizes against Tauri-generated output. Reinstall a rebuilt app to refresh macOS's cached Login Items icon. Keep the app icon separate from UI accent tokens while the broader palette remains under review. Do not add shadows or outlines. App icons are dedicated platform assets with platform-appropriate masks and safe areas, not browser favicons stretched to installer size.

## Shell and navigation

Desktop rail: 196px expanded, 64px collapsed. Main column: at most 1080px for forms/reports, left aligned, 32px page padding; canvas and wide tables may use available width. Navigation: Home, All tools, Favorites, Recent tools, History; Help & feedback and Settings at the bottom. History includes All and Saved filters; tool history is another filter of the same dataset, not a separate storage system. Recent tools are deduplicated tool shortcuts, not recent results.

Home MUST show at most five distinct recent tools, newest first, beside favorites where width permits. All tools owns catalogue filters/Gallery/List. Favorites and Recent tools have full views. Empty states provide one useful next action. Never fill Home with the entire history or catalogue.

Title bar, notice when present and navigation MUST remain visible while main content scrolls. Size the shell from actual layout; no hardcoded banner offsets. Sidebar categories may scroll independently. The sidebar has an explicit Collapse/Expand button, accessible icon names/tooltips when collapsed, preserved focus and remembered explicit preference. Tool entry may collapse the rail by default until the user chooses otherwise. Route changes and collapse MUST preserve drafts, active jobs and result state.

At 900–1100px, reduce rail/padding and stack the result form if needed. Below 760px, use a compact navigation row or drawer with textual labels; do not rely on hover or unlabelled icons. The mock uses a wrapping row to inspect compact behavior. Support 200% zoom without clipping actions. Actual desktop minimum width is 900px; inspect 390px as a resilience case, not a new mobile-product commitment.

One back/breadcrumb control per screen. Title, Favorite tool and Tool history serve different roles and never duplicate another destination. Search is local, supports aliases, and opens a specific tool. Cmd/Ctrl+K focuses search; display the platform-appropriate shortcut. Enter opens the first matching tool; production arrow-key selection needs a complete accessible list pattern. Escape dismisses transient UI. Cmd/Ctrl+B toggles navigation; proposed Option/Alt+R and Option/Alt+F open recent tools and favorites, subject to platform-conflict checks. Bare-letter tool shortcuts work only in that workspace outside editable controls, composition and modified key events. Every shortcut has a visible control equivalent. Do not invent an LLM or online search to browse tools.

### Liquid Glass In-App System Banner

The app banner is a frosted glass status surface (`backdrop-filter: blur(24px)`) integrated into the app header, replacing legacy rigid gradient stripes. It features:
- **Three dynamic modes:** Release announcement mode (features/updates with action link), Quick Tip mode (workflow shortcuts), and Active Task mode (asynchronous job tracking).
- **Embedded mini progress bar:** Shows active task percentage during batch processing, storage scans, or OCR pipelines without displacing main view content.
- **Translucent frosted styling:** Bordered with subtle glass hairline highlights (`--hairline`), easily dismissible with a quiet action button.

### Floating Siri-Style Speech-to-Text (STT) Overlay HUD

A floating Dynamic Island / Siri HUD overlay anchored to the bottom-center of the window:
- **Global accessibility:** Summoned globally via `⌥ Space` (Option+Space) or toolbar microphone trigger; dismissible instantly via `Esc` or clicking outside.
- **Live auditory feedback:** Dynamic pulsing waveform soundbars animate in real-time with mic input volume and live transcription text.
- **Spatial elevation:** Translucent obsidian pill (`rgba(18, 20, 26, 0.92)`) with ambient radial cyan/indigo blur halo (`box-shadow: 0 20px 50px rgba(0,0,0,0.5), 0 0 35px rgba(0, 113, 227, 0.35)`).

### Tactile Progress Bar System

Asynchronous tasks (batch conversion, storage scanning, duplicate finder, OCR) use an Apple HIG multi-state progress feedback system:
- **Shimmering electric neon track:** Gradient fill from San Francisco Blue (`#0071e3`) to Electric Azure (`#38bdf8`) on deep recessed tracks (`rgba(30, 42, 58, 0.92)`).
- **Multistage pipeline states:** Discrete stage nodes (e.g., Scan $\to$ Hash $\to$ Classify $\to$ Complete) with glowing pulse rings on the active stage.
- **Indeterminate mode:** Smooth bidirectional shimmer pulse for unmeasured phases (e.g. disk directory walk).

## Native glass overlays

The windows OfficeKit shows outside its main window use the system's glass, so they look like part of macOS. The owner approved two mocks on 2026-12-11: `native-overlay-liquid-glass` (capture bar and dictation HUD) and `menu-bar-glass-and-setting` (Quick Access, Stats drawers, the Network drawer's text, the Speech Coach workspace and the setting). The mock files were removed after approval; this section is the record.

- **Where.** The capture bar's detail card, the dictation HUD and its "Getting mic ready…" pill, Quick Access, every Stats drawer, and the Speech Coach Live Workspace. The main window and the ergonomics companion are unchanged.
- **Material.** `NSGlassEffectView` on macOS 26 and later; the `.popover` blur (`NSVisualEffectView`) on macOS 14 and 15. The Stats drawers are native popovers, which turn to glass on macOS 26 by themselves. Quick Access and the Speech Coach workspace are web pages: the glass is a native view behind the page, placed under the card through `glass_place`, and the card becomes see-through. On Windows and Linux nothing changes.
- **Shape.** Capsules for buttons, chips, selects and hovered rows. Corner radii on glass: capture bar card 18, HUD 22, Quick Access 18, Speech Coach workspace 24. Meters are 6 pt rounded tracks with a light top edge. Quit is a red glass capsule.
- **Glass setting.** Settings › General › Appearance › Glass: **Clear** (default, most see-through), **Tinted** (frosted, easier to read) or **Solid** (no transparency), with three previews under the control. It is shown only on macOS and applies at once to every overlay. Reduce Transparency in macOS settings always wins and makes them Solid. The level is a veil over the material: Clear 34%, Tinted 68–72%, Solid opaque (values in `src-tauri/macos-glass-logic.swift`).
- **Text on glass.** Glass follows the system light or dark appearance, so text colours must too. Never use `.linkColor`, `.secondaryLabelColor` or a fixed light-mode colour on glass: on dark glass they were unreadable (the Network drawer's dark-blue links and teal values, owner report 2026-12-11). Use the glass ink roles in `src-tauri/macos-glass-logic.swift`, which are tested against the worst-case light and dark glass: primary text at least 7:1, everything else at least 4.5:1.

  | Role | Dark glass | Light glass | Use |
  | --- | --- | --- | --- |
  | Primary | `#FFFFFF` | `#10161F` | Titles, values |
  | Secondary | white 78% | `#10161F` 74% | Labels, captions, units |
  | Link | `#8EC5FF` semibold | `#0A52B5` semibold | Text links |
  | Good | `#6EE7A8` | `#0C6331` | Success words |
  | Bad | `#FF9C94` | `#A61D13` | Failure words |
  | Warn | `#FFB340` | `#7C4000` | Warnings, upload speed |
  | Accent | `#9FD6F2` | `#0D5878` | Speech Coach status |

  Non-text marks keep at least 3:1: the dictation level meter (`#B8A8FF` / `#5B3CC4`, held to 4.5:1 because it is a glyph string) and the "Getting mic ready…" amber (`#FFB021` / `#9A5B00`). The web glass pages use the same values (`--ok-*` and `--qc-link` in `assets/coach-workspace.css` and `quick-controls.html`), and a node test checks them against the same worst-case glass.
- **Values stay primary.** A status colour goes on a dot or a single status word, never on a thin value. Drawer fact lines put the tone as a dot before a primary, semibold value. A status word (Memory pressure's Normal, Warning or Critical; a failed Quit) uses the Good, Warn or Bad ink, never a system colour; fills and dots may keep the system tint.
- **Speech Coach workspace.** The transcript keeps a near-opaque sheet (dark 62%, light 80%) so it always reads; Done and Copy corrected are capsules, Copy corrected keeps the accent.

## Desktops menu-bar item

Shows the macOS desktops (Spaces) in the menu bar. It is off by default and turned on in Quick controls → Menu bar → Desktops. The approved mock is `review/desktops-menu-bar/approved-mock.html`.

- **Item.** A coloured dot and the current desktop's name, placed left of the stats items. Names are cut at 14 characters and end with an ellipsis (`Mail & calend…`). A full-screen app shows its app name. The item follows the active screen.
- **Colours.** Eight colours in the drawer and on the item. The `--ok-desk-*` names below are the tokens for them. Their values are defined natively in `src-tauri/macos-desktops.swift` (light and dark), not in the web CSS, so the drawer and the item share one list. A desktop nobody has coloured shows the grey `none` dot (the mock's `--ok-muted`, drawn in the secondary label colour), and no swatch is selected until the user picks one. An earlier build's stored `purple` loads as `violet`. Each colour is shown with its light and dark hex:

  | Token | Drawer name | Light | Dark |
  | --- | --- | --- | --- |
  | `--ok-desk-blue` | Blue | `#2f7fc1` | `#5aa6e6` |
  | `--ok-desk-teal` | Teal | `#2a958a` | `#4cc0b2` |
  | `--ok-desk-green` | Green | `#3d9a4f` | `#6cc47c` |
  | `--ok-desk-yellow` | Yellow | `#c29a1c` | `#e6c24a` |
  | `--ok-desk-orange` | Orange | `#d0702e` | `#f0934f` |
  | `--ok-desk-red` | Red | `#c9474f` | `#f07a80` |
  | `--ok-desk-pink` | Pink | `#c4528f` | `#ea7fb8` |
  | `--ok-desk-violet` | Violet | `#7d5cc4` | `#a98cf0` |

- **Drawer.** A 320 px popover under the item. Each display has a heading with its desktop count. Desktops are listed in order. A click on a desktop's name, or on its Go to, goes to that desktop and closes the drawer. A double-click on the name, or Return on the focused name, renames it. The current desktop is marked "Current desktop" on a tinted row. Full-screen spaces are read-only, show the app name and have a hollow ring. Rename is inline: a text field on the row, Return saves and Esc cancels, with names of 1 to 32 characters counted the same way in Swift and Rust (Unicode scalars; the menu bar cuts at 14). A refused save says "Could not save that name. Try again." under the list. Below the name field, eight colour swatches form one radio group: Tab reaches them, Space picks one, and VoiceOver reads each colour's name and whether it is selected. The footer holds the "Name banner when switching" switch, which is on by default, then the hint "Names and colours stay on this Mac. Double-click a name to rename it."
- **Keyboard and VoiceOver.** Each name and each Go to is a real button: Tab reaches it, Space or VoiceOver's press goes to the desktop, and VoiceOver offers "Rename" as a custom action. Without Accessibility access, Go to is greyed with the tooltip "Needs Accessibility access" and cannot be pressed.
- **Notices.** The drawer shows at most one notice at a time, with one primary button: "Open Accessibility settings" (access missing) or "Open Keyboard settings" (a Switch to Desktop shortcut off or changed). The shortcut notice's title is "Turn on the Switch to Desktop shortcuts" (wrapping), followed by three numbered steps: open Keyboard settings and Keyboard Shortcuts, choose Mission Control, tick the named shortcuts. The notice clears when access is granted. A launcher refusal shows a short notice and opens the same pane, with no button.
- **Banner.** When the current desktop changes, a banner shows the new name. It is centred across the screen that switched, with its centre 52% down from the top. It fades in over 0.1 s, holds 0.3 s and fades out over 0.1 s. With Reduce motion on it appears and leaves without fading. It never takes focus and ignores the mouse. It is excluded from screen sharing and recording (`sharingType = none`), so it stays out of a screen recording. VoiceOver announces "Switched to <name>".
- **Launcher rows.** While the item is on, each user desktop other than the current one has a row "Go to desktop: <name>". Its subtitle is "Desktop N" or the reason Go to cannot run, such as "Shortcut off · Return opens Keyboard settings". Hidden search words are "desktop go switch space". The rows match the name or "desktop" or "go", and come first only for a query containing "desk" or "go to". Full-screen spaces are not listed. At most 32 rows are listed, and they count inside the launcher's 1000-item limit.
- **Quick controls.** The group that was "Menu bar stats" is now "Menu bar". Under the eight stat tiles, one full-width switch row reads "Off" or "On · <current name>". The name stays on one line and is cut with an ellipsis, so the row never grows and the panel does not scroll. The panel polls the status while it is visible, so a switch shows within two seconds. "Disable all" turns it off too. The panel is 880 px tall, so the row fits without scrolling.
- **Licence.** Desktops runs only while the licence is Active. Without it there is no menu-bar item, banner or launcher row, the drawer's changes are refused, and the Quick controls panel shows the same locked look as the other paid tools. Turning the licence back on restores the item if the switch was on.
- **Unavailable.** When the desktop list cannot be read on this macOS version, the item reads "Desktops" with a hollow dot. The drawer explains why and offers an in-text "Report this" link (not a button), which opens Help & feedback with the bug title "Desktops unavailable on macOS <version>". The form is pre-filled only when it is empty, so an unsent draft is kept. "Report this" pre-fills the macOS version and nothing else from Desktops: no desktop name is read into it or sent. The macOS version is the only diagnostic Desktops supplies itself. If the user then sends the report, Help & feedback also submits what its form discloses (the OfficeKit version, the Mac model, the install hash and the activation hash when present); refer to that submission disclosure. Saved names are kept, and launcher rows are hidden.
- **Buttons.** The drawer's primary button appears only in a notice, so it shows one button at most. The names, Go to, the colour swatches (a radio group), the banner switch and the "Report this" link are list-row actions, a choice or links, so they are not counted.

## Tool gallery and list

Tools is a Mac-style gallery grouped by category, with a List view over the same registry. Search and personal favorite/recent shortcuts stay on this page. Use category headings and available-tool counts; gallery tiles show the icon, tool name, one-line purpose and favorite control. List rows expose the same tool/action metadata with less vertical space. One category filter and Gallery/List controls affect the same data, preserving the query and ordering when switched. Retain the user's preferred view locally in production. Omit empty categories and unavailable tools; the All count is the real catalogue size (every tool and option search finds, owner 2026-12-09), never a made-up number; no price/rating badges, promotional heroes or storefront clutter.

Default category groups: PDF & Documents, Images, Calculators, Unit & Data Converters, Files, Storage & Cleanup, Privacy & Security, Developer & network and System. Spreadsheet/data tools, developer utilities and network diagnostics share Developer & network (2026-12-04; the network tools stay paid by tool id). Existing Dictation may have its own group. Sort tools alphabetically within each group by default. A user can favorite/open a tool in either view; search has an explicit empty state and Clear search. Native app-gallery inspiration is about familiarity and discoverability, not copying another product's branding/assets. The prototype illustrates three categories; only the calculator flow runs.

## Tool and result anatomy

Tool heading → essential inputs → one execution action → result. Use a split form/result view when width permits; otherwise stack in that order. Advanced input options belong in Details, not another settings screen. Field labels stay visible, help is specific and units explicit. Keep form values across recoverable failure.

The result includes: principal value, supporting values, input/assumption summary, optional detailed table, shared action toolbar. Calculate is the primary action before a result; Download is the primary result action after completion. Save result is secondary and visibly toggles Saved. Copy copies meaningful plain text with input context, unless the control explicitly says Copy value. A star means favorite tool; a bookmark means saved operation. Never interchange them.

Every computed result MUST expose one action row with Copy result and Download… (or explicit type-specific labels). Primary task actions and result actions stay in one persistent bottom action dock for long tool flows; status feedback sits beside its controls. Shared result actions use the same bottom placement. Do not duplicate controls. Keep field-specific correction and annotation controls with their work area. Copy and Download operate on the same immutable completed snapshot. The full result is the default scope, even when the preview is shortened. Selection exports MUST say Selected results and show the count.

| Result | Clipboard default | Download capabilities |
| --- | --- | --- |
| Scalar/calculation | Value with units and meaningful inputs/assumptions | Implemented text/JSON/report serializers |
| Text/transcript/code | Complete text with original line breaks | Appropriate TXT/Markdown/source/JSON formats |
| Table/list/report | Tab-separated rows with headers; all rows by default | Implemented CSV/XLSX/JSON/report formats |
| Image/canvas | Rendered image with current edits | Supported PNG/JPEG/native image formats |
| Binary file/archive/PDF | Explicitly labelled Copy summary when clipboard file support is unavailable | Original generated file; ZIP only for meaningful multiple-file bundles |
| Secret | Explicit user-requested value only | Tool-specific explicit download; no automatic history/metadata retention |

Formats come from actual capabilities, never from a universal menu. With one format, download directly; with multiple formats, one Download dialog shows format, scope and filename/extension. Do not place separate colored buttons for every format. Desktop uses native Save As where appropriate; browser initiation feedback says Download started, not Saved. Clipboard/save feedback MUST await the actual write and distinguish cancellation from failure. Copy must never silently mean filename/path.

Changing an input after calculation marks the displayed result as “Inputs changed — calculate to update.” Copy, export and save still refer to the displayed snapshot, with its original inputs, never a mixed stale/current state. Calculating again creates a new operation and never mutates an existing saved snapshot. Reopening displays the original snapshot and version; Use these inputs prepares a new run without executing it. Name edits change a saved label only. Saving a file result retains a local artifact or clearly marks an external reference; never promise retention for temporary downloads.

History rows display a meaningful title, tool/time, short outcome and saved state. Open the row through a semantic button/link; avoid nesting clickable controls. Missing output: “File unavailable” plus Locate file. Removing history/bookmarks does not remove user-owned files. Clearing history excludes saved results by default; provide an explicit option for them. No confirmation for harmless bookmark toggles; confirm destructive actions according to their actual impact.

Dictation history uses compact transcript cards with source and timestamp, a short readable preview, and clearly labelled Open, Copy, Download and Remove actions. Users may enable automatic cleanup at 7, 30 or 90 days; it defaults off. When enabled, cleanup runs on app launch and periodically while the app is open. State the expiry on each transcript and keep Clear history available independently of this setting. Transcript retention applies only to local dictation history, not saved meeting notes or source audio.

## Shared states

| State | Behavior |
| --- | --- |
| Operation error | Show a dismissible app-wide alert toast independent of scroll position; keep recovery context beside the action that failed until retry or dismissal. Field validation stays inline. |
| Empty tools/favorites/history | One next action; no fabricated examples in production |
| Invalid field | Inline message linked by aria-describedby, aria-invalid; focus first invalid field |
| Queued/running | Stable result frame, honest progress; Cancel only when supported |
| Partial completion | Per-item successes/errors; retry failed subset without rerunning successes |
| Recoverable error | What failed, retained input, explicit retry or correction; technical details collapsed |
| Cancelled | Distinct terminal state; explain output handling |
| Missing artifact | Preserve summary and identify which output is unavailable |
| Offline | Local tools work; online actions show queued draft or connection requirement |
| Empty search | Query context, Clear search, optional feature request; do not collect query via analytics |
| Sent reports | Help & feedback has two tabs, New report and My reports. My reports lists the reports sent from this Mac, newest first: title, type, date sent, reference and a Received or Fixed in version pill; loads on open with no Refresh button; footer is Close only; a fixed report leaves the list 10 days after the fix is found (owner-approved 2026-12-01, mock `support-my-reports`) |
| Input mistake | A message the user fixes (reserved hotkey, rejected or unreadable file, missing choice) carries no Report bug link; Report bug is for app failures only (owner-approved 2026-12-01) |

Approved 2026-12-01 (mock `ui-suite-decisions`): PDF Editor "Delete selected" is a red text link beside the Selection control, shown only while something is selected, so the screen stays at three counted buttons. Action-button icons are 16px wide (Font Awesome 7's `--fa-width` is pinned). The File Hash SHA-256 / SHA-512 toggle is 40px tall, matching fields and buttons. UI tests check main-window layouts at the 1100px minimum window width, not narrower.

The synchronous calculator mock intentionally has no fake progress spinner/cancellation. Long-job states must receive their own approved mocks before implementation.

## Export rules

Extend meaningful result exports with Markdown, self-contained HTML, editable PPTX, JSON and selected ZIP bundles. Prepare for AI chat is a local context-pack preset with a preview and explicit omission/redaction choices, not a network AI feature. Preserve input/assumption/provenance context; distinguish original/export times. Markdown/code fences and HTML must safely represent untrusted content; no hidden instructions, scripts or remote resources. PPTX needs a designed readable slide sequence with editable data, not screenshots of app chrome. Export choices appear through capability metadata for the result type, not every format for every tool. These additions need updated approved export mocks before product implementation.

One Download dialog with format, preview when meaningful, content options and attribution. Export is the underlying operation; Download is the consistent visible action for computed results. PDF is a report with text/tables, CSV is interoperable data, JPEG/PNG is a designed summary—not a screenshot of the app. PNG is preferred for sharp text, JPEG remains available. Default report background is white regardless of app theme. PDF table pagination repeats headers and footer without overlapping content. CSV money fields carry currency codes; decimal separator remains explicit and interoperable; prevent spreadsheet formula execution when arbitrary text is included.

## Direct filesystem interaction

Desktop filesystem tools MUST read approved selected originals directly, using streaming I/O and bounded buffers/workers. Keep path grants, manifests and job state in memory; do not clone input folders into an OfficeKit workspace or load complete inputs into RAM. Native picker grants and validated local processing boundaries are prerequisites; browser upload inputs are not a substitute for usable native file references.

The visible flow is Choose files/folders → named task action → inspect → Copy/Download. Remove Copy selection to workspace, Selected copies and Clear temporary workspace. Reset selection releases references and never deletes originals or outputs. Batch rename previews and applies changes in the same folder with collision-aware rollback/recovery. Split/join and archives write to an explicit destination. Small operation-specific temporary output files may support atomic publication; source-tree duplication is prohibited. File permissions, changes during execution and partial completion receive item-specific recovery. Keep existing path/symlink/archive protections.

## Screenshot and annotation workspace

Empty state: until an image is open, the Screenshot tab shows only the drop zone: Choose image… (the one counted button), with Capture area and Paste from clipboard ⌘V as text links. Dropping an image anywhere on the window highlights the zone. No tool rail, options strip or dock shows before an image is open, and the screenshot shortcut picker lives in Settings › General. Once an image is open, the workspace has five parts. A vertical tool rail on the left has one letter per tool (V select, P pen, R shapes with a flyout for rectangle, rounded, circle and line, A arrow, H highlight, T text, N number, E eraser, C crop, B blur, M mask, X pixelate), and each tooltip shows its letter. A slim top row holds the image name and size, a … image menu (Replace image…, Rotate 90° right, Rotate 90° left, Clear image), Undo, Redo, the zoom percentage and Fit. One 40 px options strip shows only the active tool's options, or the selected mark's options; with nothing selected it reads "Click a mark to edit it". The canvas fills the rest of the window and is never hidden behind the bottom bar. The dock holds the hint, Copy and Save. Save is one button with a format caret: PNG · lossless (default), PNG · optimized, JPEG and WebP. The screen shows at most three counted buttons (AGENTS.md); the tool rail is a tool tray and is not counted, and Delete, Position… and the crop Cancel are links. Mask stays fully opaque.

Colour, size and presets: each tool keeps its own colours and width, and defaults apply to new marks. Pen, shapes and arrows have Colour, Outline and Width (S, M, L, XL and a slider); highlight has Fill (translucent) and Border; text has Size, Colour and Outline; Mask has Colour only and defaults to black, not the shared colour; blur has no options (a fixed strong blur); pixelate has Block size S, M or L; crop has Ratio (Free, Original, 1:1, 16:9, 4:3) and a size readout. Width presets are a share of the image's short side: S 0.25 %, M 0.65 %, L 1 %, XL 1.6 %, with a 2 px minimum. Text sizes come from the image width (S 24, M 32, L 44, XL 64 at 2400 px wide). With a mark selected, strip edits change that mark, and Position… opens X, Y, W and H for it. With nothing selected, strip edits set the tool's defaults.

Interaction: with a drawing tool, a drag always starts a new mark, so drawing over an existing mark never moves it; with Select, a click selects a mark and a drag moves it, and a click without a drag still selects. Marks draw live while you drag. Each gesture is one undo step (drag, text entry, colour pick, crop, preset), and history is capped at 20 steps. Text is typed in place at its final size and outline: Enter adds a line (up to 20 lines), Esc or a click outside finishes, and double-click edits it again. Crop dims the area outside the crop instead of removing it; the dock then shows Apply crop and a Cancel link, Enter applies, Esc cancels, and Copy and Save return afterwards. Hold Space to pan; releasing it restores the tool, and there is no Pan tool. ⌘+ and ⌘− zoom, ⌘0 fits, ⌘S saves, ⌘C copies outside text fields, ⌘Z and ⇧⌘Z undo and redo, and ? opens the shortcut sheet. With a tool active, Enter places a default mark in the centre, arrows move it, ⌥+arrows resize it, and Delete or Backspace removes it.

Narrow window (1100 × 800, the app minimum): the same layout. The image name truncates first, then the slider hides; the rail, presets and dock never wrap. The design is recorded in `docs/hld/screenshot-editor-refresh.md` (with `docs/lld/screenshot-editor-refresh.md`). The approved mock was removed from `design/mocks` after approval; the approval and the decisions are recorded in that HLD §1a and in `docs/PRD.md` → Screenshot Editor refresh acceptance.

Text, highlights, arrows, circle, rectangle and freehand remain individually selectable and editable until export. Select shows handles; drag moves; arrow keys nudge 1px, Shift+arrow 10px; Delete removes outside text editing; Undo/Redo restores state. Text is placed and edited in place (see Interaction above). Provide a keyboard alternative for drawing/placing geometry; no drag-only critical action.

**PDF Editor layout (2026-12-01).** The page is the screen. Above it are a slim head (file name, page count, Replace… and Close links, then the Object list, page number and a Zoom menu) and one toolbar: a segmented Annotate / Edit / Sign switch, that mode's tools as segmented toggles, then Undo and Redo. Every page is listed at the left. A settings panel at the right appears only for a tool with settings or a selected object. The bottom bar has exactly one primary action, chosen by the task: Download PDF; Apply edit while a selected object has unapplied changes (Esc discards them); Recognise this page, then Apply reviewed text; Read certificates, then Sign PDF. Every other action is a text link. With no PDF open, Choose PDF… sits in the drop zone, and dropping a PDF anywhere on the editor opens it. Below 900px the tools fold into one Tool menu, the page list becomes a row and the settings move under the page.


**Narrow segmented switches and Show cards (2026-12-01).** A switch in a narrow column (the Clipboard History / Snippets / Dictation switch) puts each icon above its label in equal thirds, 40px tall, as a segmented toggle (`aria-pressed`), so no label is clipped and none counts toward the button limit. A card whose content waits behind Show (`details.ok-on-demand`) is only as tall as its heading while closed, even in a grid row beside a taller card.


**Privacy claims and the announcement slot (2026-12-01).** Say only what is true: files are processed on this Mac, and OfficeKit goes online only for licence checks, updates and reports the user sends. The header chip reads "Files stay on this Mac" with that sentence as its hover text. There is no always-on announcement banner; the slot under the header appears only while the licence needs attention, has no buttons and cannot be dismissed. The private-beta tool summary is the Private beta badge's hover text.

**Floating capture card (macOS capture bar).** A native, non-activating panel in a screen corner, outside the main window: by default only the screenshot and a size pill (0 buttons); on hover it grows in place to a detail card with Copy (primary) and Edit (2 buttons), × Dismiss and a shortcut legend. Up to 3 cards stack away from the corner; older cards rest at 0.85 opacity. It never takes keyboard focus from the frontmost app; everything else lives in the native right-click menu. Edit and Crop open this workspace with the capture loaded. Its settings live in Settings, in a Capture bar card right under General, not in this workspace (owner decision 2026-12-01): only Show the capture bar shows until the bar is on, then "Show it for" (macOS screenshots, OfficeKit capture shortcut, clipboard) and "Behaviour" rows appear, indented. Turning the bar on with no source on also turns on macOS screenshots. The workspace keeps one in-text "Capture bar settings" link, and the bar's own Settings menu item opens the same card.

Two independent colors are mandatory for annotations: text fill + outer outline; translucent highlight fill + outer border; shape/arrow/freehand stroke + outer outline. Outer width is adjustable with the outline swatch and the width presets. Mask is the one exception: it has a single colour (black by default) and no outline, and it stays fully opaque. Each tool keeps its own colours. A soft glow may accompany the outline but does not replace the second color. Strip edits apply to the selected annotation; with nothing selected they set the tool's defaults for new annotations. Selection handles are not exported. Preview, copied image and downloaded image MUST agree on crop-relative coordinates, fonts, colors, strokes and outer outlines. Delete removes annotation objects without damaging original pixels.

## Shared component and content rules

Use the shared control dimensions and radii defined in Foundations and theme; those tokens are the only source of truth. A local padding/height utility must not silently create a new button size. Primary actions use the Ice Blue accent in both themes. Green is reserved for success feedback and completed states; warnings and errors use their semantic tokens. Use one accent family across tools rather than choosing a color per tool. Text labels are sentence case and task verbs are specific: Compare folders, Calculate payment, Convert image. Avoid Run tool, Submit, Create download and storage implementation terms in user flows. Keep input labels above fields; hints sit below and only explain a meaningful choice. Required fields, validation and disabled reasons follow one pattern.

No extra bordered card around every field. Group by user purpose with 24px section gaps and 12–16px field gaps; use borders for actual groups and shadows only for overlays. Icons use one family and never convey an action alone without an accessible name. Preserve the existing platform monogram; broad accent/branding changes require review.

Success appears beside the action in a stable status area, not a modal. Field errors appear below the field and focus the first invalid input. Operation errors retain local recovery plus the existing app-wide toast. Long jobs show actual progress where measurable, safe Cancel where supported and per-item partial outcomes. Show feedback within 100ms; after 300ms show busy status; beyond 3s show useful progress or elapsed state without fabricated estimates. Never claim completion from a requested event alone, including native paste.

## Adoption and verification

Before app-wide rollout, create a registry-wide matrix for each tool: layout family, input controls, action labels, result snapshot source, Copy representation, Download formats, long-job/error/empty behavior and justified exceptions. Review every available screen and registered tool route at desktop and 900px compact widths; verify standard field/button dimensions and primary-action color in the rendered DOM, then inspect 390px reflow, both themes and 200% zoom. Contrast floors are 4.5:1 normal text and 3:1 large text/necessary boundaries. Keyboard focus cannot be hidden by fixed chrome or sticky action rows. Motion honors reduced motion and uses transform/opacity only. Keep route-wide layout checks in `ui-tests/design-consistency.spec.mjs` so local padding or color utilities cannot silently reintroduce drift.

Migrate shared patterns first, then representative calculator, text, table, file and canvas tools, then all remaining registry entries. Do not add a new framework solely for consistency. Keep the production source/build relationship intact. Passing a few representative mocks is not proof of registry-wide adoption.

Current review mock: `design/mocks/workspace-and-annotation-refresh.html`. Durable scope and implementation handoff: `review/workspace-and-annotation-refresh/requirements.md` and `handoff.md`. Temporary mocks are removed after approved decisions have been captured, per repository workflow. Production implementation remains subject to mock and architecture gates.

Optional removable footer: “Generated with OfficeKit · officekit.app.” Optional timestamp includes timezone. No watermark over results. Footer attribution can default on for reports; creator metadata defaults off. Plain CSV has no extra promotional row/comment; optional metadata goes into a separate JSON file in a selected ZIP bundle. Converted user PDFs/images remain clean unless the user explicitly requests a report/watermark. The current mock is an export preview only; no actual files are generated.

ReportSnapshot stores original result time separately from export time, engine/tool version, inputs, units, assumptions, allowed output sections and table data. Never export passwords, JWTs, license keys, usernames, full paths, device IDs or secrets through generic metadata. Actual sensitive user content explicitly selected for export is handled by the specific tool, not accidentally attached by the shared report system.

## Privacy and communications

Sharing defaults off. Two independent choices: anonymous usage counts and a coarse activity heartbeat. No event recording before consent, no retrospective collection, no persistent identity in the proposed payload. Server infrastructure sees source IPs; disclose this and minimize operational logs. Opt-out stops sends and purges queues. Consent controls must be equally accessible and must not imply a tradeoff in access to paid/local features. See `design/officekit-branding-and-privacy-plan.md` for payload, retention and server proposals. The mock performs no network operations or durable storage.

Feedback choices: Report a bug, Request a feature, Leave a testimonial. Diagnostics are optional, previewable and redacted. Publication permission for a testimonial is separate. Only remote acknowledgement earns a Sent/Received state. Do not label a locally saved draft as triaged. Keep update, license, feedback and analytics purposes distinct.

## Update dialog

Approved 2026-11-27 (mock `update-check-dialog`). The desktop window does not display browser alert boxes, so the update entries in the ? menu open a modal dialog (`#update-dialog`, same backdrop and card as the other dialogs) and no update message is ever sent as an alert. The entry point moved from the removed header button to the ? menu (approved 2026-12-09): Check for updates… when no update is known, and Update to x.y.z in the same top slot once one is found; the menu is hidden while the licence is not active and in private beta. At launch the check is quiet: it only shows the green dot on the ? button and the Update to … row, and no dialog opens by itself. Choosing Update to … opens the dialog for what the check found; Check for updates… runs a check and opens the same dialog with its result. Views, each with at most two buttons: update found (versions, size, release notes as plain text, Not now and Download update); downloading (progress bar with "N of M MB" and a percentage, Cancel download; closing the dialog keeps the download running and choosing Check for updates… or Update to … again shows it); ready (Close and Open installer, with a Show in Finder text link, saying the file was checked against the published checksum); failed (plain reason, "Nothing was installed", Close and Try again); up to date (Close); cannot check (Close, says everything else keeps working offline). A release whose manifest has no checksum shows the notes and a Close button only. Esc and a click on the backdrop close it. The dialog never shows a file path. Open installer mounts the DMG; the user drags OfficeKit to Applications, nothing replaces the running app.

## Locked-app state

While the app is not active (checking, locked, expired, revoked, removed) the announcement slot shows one `role="status"` licence notice (no button, no dismiss; accent for locked and removed, warning for expired, error for revoked) and the header badge reads Checking, Activate, Check now, Activate or Activate. Expired's Check now runs a licence check at once; it does not open the activation form. Removed shows its approved title and text with the line "Lost your key? Reset your license on officekit.app." (in-text link, opens the reset page). While active, the slot shows only the amber strip (`ok-lock-notice--warn`, no button) in the last seven days of the offline window, and the Activated dialog's Works offline row appears only then. Locked tools carry a warning-token "Locked" chip (lock icon plus the word) and an `aria-label` "Open <name>, locked: activation needed"; they stay enabled and open the activation modal with the status line "Activate OfficeKit to use <name>." Free categories (Calculators, Unit Converters, Developer & network in the catalog) never carry a chip, except Clipboard & Snippets Studio, which sits in Developer & network but is a locked Pro studio by owner decision (2026-10-22), and the three Network diagnostics tools, which joined the category on 2026-12-04 and stay paid by tool id. The banner shows the approved title, one approved sentence and the keep line; Checking has no sentence. The slot is a polite live region, so a notice is rewritten only when its text changes (a poll that finds the same notice leaves it alone). A Check now that fails shows a notice toast (no Report bug action), since being offline is expected there. While locked, the keep line carries an in-text **Buy now ↗** link; the Activate dialog shows one centered line under its actions, "No license key yet? Buy now ↗"; and the License page offers a primary Buy now button. All three open `officekit.app/buy` in the browser, are hidden while checking and once active, and are links or the page's one primary button, so no screen gains a button (owner-approved mocks 2026-12-01, `review/dodo-checkout/requirements.md`). Sub-modes of the mixed Converter tab (Media Toolkit, Image Resize, Image Metadata) are held by the same guard as every other way in, so "Open Media Toolkit" opens the activation modal while locked. The first-run App Tour keeps every step while locked but does not switch to a paid tab, so no modal opens over the tour. Chips on Home quick-start cards sit on the title row so a locked card is the same height as a free one. The sidebar studios and Settings take the chip too (it replaces the decorative count; hidden in the collapsed rail, where the label still names the lock). The update button and its dot are hidden. Checking shows no chips. Styles are `.ok-lock-chip` and `.ok-lock-notice*` in `assets/officekit.input.css`; the guard is `requireLicensedTool()` in `index.html`.

## Accessibility and implementation gate

Use WCAG 2.2 AA as the target: normal text 4.5:1, large text 3:1, necessary UI boundaries/focus 3:1. Verify the actual combinations, not just token swatches. Semantic headings/buttons/forms; visible labels, accessible icon names, logical tab order, focus return after dialogs, polite success status and assertive actionable error status. Focus is not removed for aesthetics. Avoid color-only status and screen-reader-only information needed by sighted users. Native select/details/dialog are preferred when they satisfy behavior. Keyboard and screen-reader checks complement static contrast calculations.

Before product code: approve the exact mock/brand, record the user's words and date, declare contracts, and verify complete screens at desktop/compact widths in both themes. Existing source/production code is untouched by this design proposal. Subsequent changes to this spec require a version bump and `docs/VERSION-HISTORY.md` entry. Every new tool follows the existing shared anatomy; exceptions need a task-specific reason and approved mock.

## Review checklist

- Can a first-time user find and complete the task with no instructions?
- Do inputs, result snapshot, export and saved state refer to the same operation?
- Does every extra control earn its space, with no duplicate destination/actions?
- Are failures, missing artifacts, empty states and offline use understandable?
- Do theme, keyboard, contrast, zoom and localization work across the whole screen?
- Are reports usable without branding, and telemetry truly optional?
- Does the implemented screen match an approved artifact rather than a verbal direction?
