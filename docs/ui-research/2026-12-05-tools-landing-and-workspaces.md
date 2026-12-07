# Approved: Tools landing, updates, onboarding shortcuts and workspace redesign

2026-12-05. The owner approved the combined mock package (eight items) with "option b for landing page. everything else approved", and later chose option **D** for the Window Manager shortcut link and the longer capture-preview close delays ("mock not required"). Shipped in PR #41. The temporary mock HTML and preview files were removed under the repository mock workflow; this record keeps the decisions.

## Tools page (landing)

- No visible "Tools" heading and **no tool count anywhere**: not in the header, the search placeholder ("Search tools, settings and tasks") or the end line. The count stays only in a screen-reader status line.
- No greeting ("Good morning" was rejected).
- Subtitle row "Everything runs on this Mac", category chips on one scrolling row, category panels, 4-column cards on a wide window (3 at 1100 px or less), a drag grip on reorderable cards, and a plain background.
- First run shows a welcome with three suggested tools (Speech to text, PDF editor, Storage analyzer).
- End line: "That's everything · Can't find a tool? Search ⌘K".
- **Variant B "At a glance"** row: Storage (% used), CPU & memory, Clipboard (count of clips today and the time of the last one, **never the copied text**), and Dictation ("Ready", with the key named). Each tile opens its tool, and the data loads once when the page opens.

## Window chrome and onboarding

- macOS traffic lights move to y 22 so they line up with the title row.
- The onboarding shortcuts step is a simple list. Click a key to record a new one, Esc cancels, and a clash names the other shortcut and explains how to override it.

## Updates

- The ready dialog offers **Later** and **Install and restart**. The app quits, swaps the bundle and reopens, refusing if dictation is recording. If the app can't be replaced in place, it opens the DMG instead.
- Quick controls shows an update row and a "What's new" link. The release notes come from the PR "## Release notes" section, published as `releases.json` on the GitHub release (no backend change).

## Quick controls: Window Manager

- Option D: tapping the Window Manager name or its chevron opens Settings › Windows. Only the switch toggles the feature. The link is an `<a>`, so the page keeps 0 counted buttons.

## Screenshot capture

- The post-screenshot preview card shows format and compression controls.
- Close-the-preview choices are 30 seconds, 1 min, 2 min, 5 min and Never. 3, 6 and 10 seconds are retired, and a saved retired value becomes 30 seconds.

## Reminder card, meeting reminder and Live Workspace

- The cards can be dragged by a grab bar or grip, and the position they are left in is remembered.
- At most two buttons on a reminder card. "Not now" and "Hide this meeting" are text links. ⋯ (Replay, Pause all · 1 hour) and ✕ are row actions, not counted buttons.
- A meeting about to start offers **Join** when the calendar event has an allowed video link, and "Open Calendar" otherwise.
- Live Workspace uses the app colours. The footer is Done and Copy corrected, and ⋯ holds Clear now and Auto-clear (After 2 / 5 / 10 min, Off). **Auto-clear defaults to 2 minutes.**
