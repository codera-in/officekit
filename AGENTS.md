# Repository Guidelines

## Project Structure & Module Organization

OfficeKit is a Tauri 2 desktop app with a local Python API. `app.py` defines API routes; reusable Python engines live in `officekit/engines/`. `backend_main.py` launches the packaged API sidecar, while `desktop_main.py` is the optional Python desktop launcher. The Tauri shell and Rust commands are in `src-tauri/`; `index.html` and `assets/` provide the UI and shared resources. Node, Python, Rust, and browser tests live in `tests/` and `ui-tests/`. Build, smoke-test, and benchmark helpers are in `scripts/`; the licensing and support backend lives in a separate private repository. Treat `dist-ui/`, `src-tauri/resources/`, and build outputs as generated artifacts. Product and UX guidance is in `docs/`, `design/`, and `DESIGN_SYSTEM.md`.

## Build, Test, and Development Commands

- `npm ci` installs the locked JavaScript dependencies.
- `npm run dev` starts the Tauri desktop app with the local development setup.
- `npm test` runs Node and Python suites and enforces configured coverage gates.
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` checks Rust formatting.
- `cargo test --manifest-path src-tauri/Cargo.toml` runs native Rust and bridge tests.
- `npm run build` builds UI assets, the Python sidecar, and desktop installers.
- `npm run test:sidecar` and `npm run test:macos-dmg` smoke-test packaged components; the DMG test requires macOS.

## Coding Style & Naming Conventions

Use four spaces and `snake_case` in Python, two spaces and `camelCase` in JavaScript, and `rustfmt` defaults in Rust. Keep API inputs and outputs typed, validated, bounded, and explicit about errors. Preserve local-first processing; never log file contents or secrets. Follow existing module patterns.

## Testing Guidelines

Add regression tests with bug fixes, covering invalid input, boundaries, failures, and normal behavior. Python tests use `pytest` and commonly end in `_unittest.py`; JavaScript tests use Node's test runner and end in `.test.mjs`. Base UI changes on approved design guidance and add UI/search/routing tests. Run focused tests, then `npm test`; run Rust and packaged smoke tests for native or packaging changes.

## Commits and Pull Requests

Use Conventional Commit prefixes such as `feat:`, `fix:`, `docs:`, or `chore(tauri):`. Pull requests should explain user-visible behavior, link an issue, list tests/platforms checked, and include UI screenshots. Call out packaging, permission, and configuration changes.

## Review

Before a pull request into `main` is merged, it is reviewed by reviewers other than its author, internal first: the review board (`/se-review`) signs off, and only then does CodeRabbit review it. Open the pull request as a draft (CodeRabbit skips drafts), run `/se-review` until it closes and put its sign-off table in the pull request description, then mark it ready for CodeRabbit and fix what it finds. CodeRabbit alone is not enough. Owner rule, 2026-12-29. The author's own review does not count. Only the owner can decide otherwise, for one pull request, and its description says so. Use the checklist in `.claude/se-rules/personas/reviewer.md`. When an outside review finds a real problem that ours missed, the same pull request adds the regression test, the pitfall entry and, when no rule would have caught it, the rule (rule 8 there). Owner rule, 2026-12-23.

## Security & Configuration

Never commit signing credentials, license secrets, private files, or installers. Keep network use explicit; validate paths and archive contents, and avoid shell-interpolated input. Review `docs/TESTING.md` before changing file-processing or licensing boundaries.

## AI agent tools

Every tool is available to AI agents unless it is excluded on purpose. Owner rule, 2026-12-12. When you add or change an API route, add it as an action in `officekit/mcp/registry.py` (the default) or list it in `NOT_FOR_AGENTS` there with the reason. `tests/mcp_tool_coverage_unittest.py` fails until you do. The registry feeds every consumer: the MCP server, the CLI the skill runs, and the agent token's route allow-list. Keep the other consumers in step in the same change: the action lines in `assets/agent-skill/SKILL.md`, the tool table in `docs/MCP-AGENT-SUPPORT.md`, and, for a new group, `TOOL_GROUPS` in `src-tauri/src/agent_settings.rs` and `GROUP_IDS` in `assets/officekit-agents.js`. The same test checks all of them. Exclude only for a stated reason: secrets (clipboard, dictation, generated passwords), deleting or moving user files, process control, the user's private records, stateful sessions with no agent adapter yet, or app plumbing. Give a JSON-object form option its model in `options` so `help` can show its fields.

## Mock Review Workflow

Always open HTML design mocks in the Superset Browser and inspect them there before presenting them for review or asking for approval. Use a new browser tab when opening a mock so existing browser work is preserved.
After approval, remove temporary Superset preview files and mock HTML from the worktree; retain the approved decision in the relevant durable documentation.

## Button Limit

No page may show more than 3 buttons at once, counting the bottom action bar and any buttons in the page body (tabs, segmented toggles, list-row actions and in-text links are not counted). Run `node scripts/check-mock-buttons.mjs <mock.html>` on every mock before asking for approval. Prefer one primary action, with at most one Copy and one Download for the result; load data on open instead of adding a Load or Refresh button per section. Hide or remove the rest rather than shrinking them. Every UI mock must show the button count, and UI tests must assert it for new or changed screens. Screens that exceed this today (for example Network diagnostics after a lookup and a ping) are to be brought under it as they are touched.

Exception: the PDF editor and the Screenshot editor are full editors and may show more than 3 buttons (Back, Undo, Redo, Fit and their tool controls). Owner decision, 2026-12-04. The limit still applies to every other screen.

## File and Folder Selection

"Choose files…" and "Choose folder…" belong in the work area (the drop zone), never in the bottom action bar. The bar holds the action on the chosen input (run, copy, download). Owner rule, 2026-11-05; tools that still put them in the bar are fixed when touched.

## Approved Privacy and Image Annotation Behavior
- The PII file-preparation flow defaults to partial Mask, retaining only limited hints; explicit Redact fully replaces selected values.
- Screenshot Editor supports Text, translucent Highlight, Circle, and Rectangle annotations alongside crop, blur, and opaque mask tools.
- Screenshot Editor stamps place on a click (a drag still draws a callout), and the Frame tool adds a gradient backdrop that Copy and Save include. Owner approval, 2026-12-12; details in DESIGN_SYSTEM.md → Screenshot and annotation workspace.
- Screenshot Editor Crop has Auto (⇧C): it proposes the content box (clear or plain-colour edges) as the pending crop, which the user applies or adjusts. Owner approval, 2026-12-12.
- Copy text reads the text in an image on this Mac through one route (`POST /api/image-texts`, Apple Vision first): the Screenshot Editor's last rail tool (G, scan-frame icon) copies chosen lines or all text, the capture bar has File › Copy text, and Images has Image to text. Owner approval, 2026-12-13; details in DESIGN_SYSTEM.md and docs/hld/ocr-copy-text.md.
- Screenshot Editor Crop has Panel (⇧P): with it on, a click proposes the card, dialog or window under the pointer as the pending crop. Remove background on a UI screenshot (one subject covering 90% or more) turns Panel on instead of cutting. Owner approval, 2026-12-13 (mock `screenshot-panel-crop`).
