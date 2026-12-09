# Approved: Check for updates in the ? menu, and tool counts that include options

**Version:** 1.1.0 · 2026-12-09 · Record the owner's approval words; the update check is gated on an active licence.

Owner's words: the Help menu mock was approved with "Approve" (2026-12-09); the tool count was approved as "go with b .. because sum shoudl match" (variant B, 2026-12-09). The mock pictures were removed after approval, so this text is the record.

2026-12-09. The owner approved two mocks. The temporary mock HTML was removed after approval; this file is the durable record. Each screen stays within the 3-button limit (checked with `node scripts/check-mock-buttons.mjs`): the ? menu adds 0 counted buttons, the update dialog 1 (Close).

## 1 · Check for updates… in the ? menu

PR #40 removed the top-bar refresh button, which left no way to check for an update by hand.

- **Check for updates…** is the first item of the ? (Help) menu.
- It shares the top slot with **Update to x.y.z**: once an update is found, Update to … replaces it, so the menu never shows two update rows and nothing moves.
- Clicking it closes the menu and opens the existing update dialog: Checking for updates… → You're up to date / OfficeKit x.y.z is available / Couldn't check for updates. During a download it reopens the progress, as the old button did.
- It is hidden while the licence is not active and in the private-beta build, like every other update control.
- Copy fix: the download dialog hint now reads "Close this and the download continues; choose Check for updates… in the Help menu to see it again." (it pointed at the removed refresh button).

## 2 · Tools page chip counts include options (owner chose variant B)

Before: the All chip counted only tools with their own card (87 of 166 catalogue entries); the 79 search-only entries are options inside a tool (sort lines, receipt, data profile…).

- **All** counts every entry search can find (166 in the development build).
- **Category chips** count the same way, options included (for example Developer & network 9 → 43, Images 5 → 19), so the numbers follow one rule. The owner chose this over "only All changes" so the counts add up.
- A chip still appears only for a category that has cards. The five ergonomics reminders are search-only and have no chip, so the category chips add up to All minus those five, plus tools listed in two categories (Compare).
- The cards are unchanged: one card per tool. The screen-reader heading still announces the number of cards shown.
