# OfficeKit MCP and agent skill support

Version: 1.4.1 (2026-12-25) · `pii-scan` can answer `column_values_skipped: true`. Earlier: 1.4.0 (2026-12-23) · The app owns the agent session, and an agent call starts the Python API when it is not running. Earlier: 1.3.3 (2026-12-15) · The startup-items and security-status agent reads are development-only (not in the release profile). Earlier: 1.3.2 (2026-12-14) · System `startup-items` and `security-status` (read-only); Applications removal and startup item changes stay in the app. 1.3.1 (2026-12-13) · Image `read-text` (Copy text, OCR on this Mac). 1.3.0 (2026-12-12) · Every one-shot tool is offered to agents (113 actions, up from 41),
every route is offered or excluded with a reason (CI-enforced), `help <group>` lists actions, and
two-file tools take their files in order. Earlier: 1.2.0 (2026-12-11), agent tools served by the
running app, readable licence errors and the call log; 1.1.1 (2026-10-21).

## What it is

`officekit-mcp` is a stdio [MCP](https://modelcontextprotocol.io) server that lets local AI
agents (Claude Desktop, Claude Code, Cursor, Codex) use OfficeKit's offline tools. The same
tools run as a CLI for the skill.

### Where requests go (the agent session)

Paid tools need the licence entitlement that the desktop app verifies and pushes into **its own**
sidecar process. The agent CLI and MCP server are separate processes, so they never hold it.
Until 1.0.166 they served requests in-process anyway, and every licensed tool failed with
`HTTP 403: None` (the licence gate's error envelope was not read). Free tools such as `calc`
worked, so the bug looked like "anything with a file fails".

Now, owner decision 2026-12-11:

- On start, the app mints a per-launch **agent token** and writes
  `~/.officekit/agent-session.json` (`{version, port, token, pid}`, mode 0600, written atomically;
  override the path with `OFFICEKIT_AGENT_SESSION`). `port` is the app's own gateway, so a call
  starts the Python API when it is not running (changed 2026-12-23; before, the sidecar wrote the
  file with its own port). The token is minted fresh at every launch and handed to Python at each
  start, which removes it from its environment once read. Readers ignore a file whose `pid` is no longer running, so a crash or SIGKILL
  needs no cleanup. A normal exit also removes the file, but only if it is still that app's.
- The CLI and MCP server read the file (ignored if it is a symlink, not owned by the user,
  readable by others or malformed) and send requests to `127.0.0.1:<port>` with that token.
  Files are still read by the CLI under the folder policy below and uploaded over loopback.
- The API accepts the agent token **only** on the routes in `officekit/mcp/registry.py`. Every
  other route still needs the desktop's API token. The licence gate, request validation and size
  limits apply as before.
- The session is re-read on every call. A long-running MCP server started before OfficeKit
  follows the app being opened, relaunched (same port, new token) or quit; no agent restart.
- With no session file (OfficeKit not open, a source checkout, or Windows, where the POSIX
  owner, mode and pid checks do not apply and no helper ships), requests are served
  in-process. A source checkout needs `OFFICEKIT_DEV_UNLOCK=1` for paid tools.
- A session file left behind by an app that died is reported as "Could not reach the OfficeKit
  app. Open OfficeKit and try again." The same message can appear in the moment the app
  is still starting. A call that runs past 10 minutes says "OfficeKit did not finish within
  10 minutes."

Errors read both of the API's shapes, `{"detail": ...}` and `{"error": {"code", "message"}}`.
A licence error adds "Open OfficeKit and make sure it is activated, then try again."

### Log file

Each tool call appends one line to `~/Library/Logs/OfficeKit/agent.log` (elsewhere
`~/.officekit/logs/agent.log`; override with `OFFICEKIT_AGENT_LOG`): time, group, action and
`ok`, `error http=<status> code=<api error code>` or `error kind=<local error class>`. Lines never
hold paths, file names, parameters, results or error messages. The log rotates to `agent.log.1`
at 1 MiB. A failure to write it never fails a call. If the app cannot write its session file,
it says so on its standard error, not here. That is the line to look for
when agents say the app cannot be reached while it is open.

### Scope
- Every action maps to a route the app serves, so request validation, size limits and release
  scope stay in one place.
- **Every tool reaches agents unless it is excluded on purpose (owner rule, 2026-12-12).**
  `officekit/mcp/registry.py` is the single list: each API route is either an action in `GROUPS`
  or listed in `NOT_FOR_AGENTS` with its reason. `tests/mcp_tool_coverage_unittest.py` fails on any
  route that is neither, so a new tool cannot ship without that choice, and the default is to
  expose it. The same test checks that each action matches its route (method, input kind, upload
  fields, JSON options) and that every consumer offers every action: the MCP tool enums, the CLI,
  the agent token's allow-list, `SKILL.md`, the Settings group lists (Rust and JS) and the table below.
- Excluded, with reasons in the registry: process control, storage cleanup and Trash restores
  (they move files and need the user's review), folder tools on native file grants (file jobs,
  workspaces, duplicate finder, folder compare: phase 2 needs a folder adapter), Media Toolkit
  jobs and automations, invoice libraries, data tables, the PDF editor and signing (stateful
  sessions), live previews, licence, support and update plumbing, and dictation. Nothing exposed
  deletes or overwrites a user file.
- Two-file tools (`pdf compare`, `pdf compare-report`, `pdf interleave`, `image compare`) take
  `files` in the order `help` gives; `pdf watermark` takes an optional image after the PDF.
  Options that are JSON objects (`options`, `operations`, `layout`, `sheet`) are passed as objects,
  and `help` shows their fields from the route's own model.
- Images that a JSON result carries as base64 or a data URI (a QR code, a diff image) are written
  to the output folder and replaced by their path; `dev data-uri-encode` keeps its data URI,
  because that is its result.
- Network diagnostics (`system network-*`) are included: they run only when the agent calls them,
  and their results (including local addresses) reach the model provider.
- Startup items and the security status are read-only. Turning a startup item on or off, and
  removing apps, are not offered: they change what runs on this Mac or move files to the Trash.
- `system startup-items` and `system security-status` are development-only for now: the
  private-beta release profile (`release-profile.json`) does not include `GET /api/startup-items`
  or `GET /api/security-status`, so an activated private-beta app answers them with 404.
- Password and passphrase generators are not offered: the generated secret would be written into
  the agent's conversation. Users generate secrets in the app.
- **Never exposed, enforced in code:** clipboard history and snippets, dictation and transcript
  history, recents. They can hold passwords and other secrets the user never gave an agent.
  `assert_no_sensitive_actions()` in `officekit/mcp/registry.py` stops the server from starting if
  any registered route path contains one of those markers; a test covers it. Do not add an
  override flag.

## Tools (7)

| Tool | Actions |
| --- | --- |
| `officekit_help` | the actions of a group, or the parameters of one action |
| `officekit_calc` | loan-emi, compound-interest, simple-interest, vat-sales-tax, freelance-rate, margin-markup, break-even, depreciation, roi, cagr, percent-of, percentage-change, discount, ages, date-difference, business-days, work-hours, time-zone-convert, time-zones, averages, statistics, fractions, gcd-lcm, quadratic, geometry, math-eval, units-convert, units-all, units-catalog, colors-convert, result-export |
| `officekit_dev` | devtools, hashes, json-diff, text-diff, text-analysis, text-case, text-transform, line-operations, text-replace, text-extract, markdown-convert, markdown-render, markdown-toc, qr-code, uuids, timestamp-convert, time-zones, rename-plan, data-convert, data-sheets, data-uri-encode, data-uri-decode |
| `officekit_pdf` | text, tables, tables-export, inspect, page-counts, password-check, merge, split, split-groups, delete-pages, reorder-pages, rotate-pages, resize-pages, images-to-pdf, document-to-pdf, watermark, page-numbers, headers-footers, bates, grayscale, flatten, n-up, booklet, content-boxes, margin-crop, blank-pages, interleave, compare, compare-report, compress, strip-metadata, protect, unlock, to-images, extract-statement, statement-csv, statement-xlsx, statement-xls |
| `officekit_image` | convert, resize, resize-batch, rendition, rendition-batch, screenshot-edit, collage, contact-sheet, icon-pack, compare, palette, read-text, metadata-report, strip-metadata |
| `officekit_privacy` | pii-scan, pii-redact |
| `officekit_system` | info, resources, metrics, network-health, network-ping, network-dns, network-interfaces, startup-items, security-status |

Development-only actions (not in the private-beta release profile): `system startup-items`,
`system security-status`.

Grouping keeps the always-loaded tool definitions small; `officekit_help` returns exact
parameters on demand, generated from the app's OpenAPI schema and, for JSON-object form options,
from the route's own model. Without an action it lists the group's actions with one line each.

Size with 113 actions (2026-12-12, chars / 4): tool definitions 4,391 chars, about 1,100 tokens
(was about 770 for 41 actions; `tests/mcp_server_unittest.py` caps it at 1,500); skill description
about 100 tokens (was 80); skill body about 970 tokens, loaded only when the skill is used (was about 400).

## Safety model

- `pii-scan` returns findings as type, location and a partial hint (`•••••••••••••.com`), never
  the raw value, matching the app's default Mask behaviour. `pii-redact` works on finding ids.
  When `pii-scan` answers `column_values_skipped: true`, the file was too large for its name,
  address and birthday columns to be searched; the agent tells the user those are not in the findings.
- Inputs must be inside allowed folders: `OFFICEKIT_MCP_ALLOWED_DIRS` (path-separator list),
  default the working directory, `~/Documents`, `~/Downloads`, `~/Desktop` and the output folder.
  To grant more folders, open Settings → AI agents in the app and choose **Change…** next to
  **Read from** (saved to `agent-settings.json`, below) or set the variable in the agent's MCP config. A folder refusal
  reads "… is outside the allowed folders", never HTTP 403. A 403 is a licence or API refusal and
  carries its reason.
  Symlinks are resolved first; hidden files and folders are refused; inputs over 256 MB are refused.
- Outputs go to `OFFICEKIT_MCP_OUTPUT_DIR` (default `~/OfficeKit Output`), created on demand,
  never overwriting (`name-2.ext`).
- `OFFICEKIT_MCP_TOOLS=pdf,calc` limits which groups are offered (`none` offers only `officekit_help`).
- Tool results are returned to the agent and therefore to its model provider; the app says so.

### Saved settings

Settings → Agent settings writes `~/.officekit/agent-settings.json` (mode 0600, written atomically;
override the path with `OFFICEKIT_AGENT_SETTINGS`):

```json
{ "version": 1, "tools": ["pdf", "calc"], "allowed_dirs": ["/Users/me/Documents"], "output_dir": "/Users/me/OfficeKit Output" }
```

Precedence per value: environment variable, then this file, then the built-in default. The Rust
commands refuse bad input and `officekit/mcp/settings.py` re-validates on every start, falling back
to the restrictive defaults when the file is missing or invalid. A whole drive, relative paths,
unknown keys and unknown tool groups are rejected. `allowed_dirs` is only written after the user
changes folders, so untouched installs keep the default list.

## Install

In the app: Settings (bottom of the left rail) offers, in order, **Install skill** (recommended:
about 80 tokens until used) and **Connect through MCP** (copy-ready config per client, about 770
tokens per session). Both launch the bundled helper `Contents/Resources/binaries/officekit-media`
with `--agent-cli` or `--agent-mcp`; the same launcher still serves the Media Toolkit through
`--mcp-server` and its CLI. The helper is only bundled on macOS today; elsewhere Settings says it
is unavailable and disables Install and Copy.

Claude Code: `claude mcp add officekit -- '<helper>' --agent-mcp`. Claude Desktop and Cursor take
`{"mcpServers":{"officekit":{"command":"<helper>","args":["--agent-mcp"]}}}`; Codex takes
`[mcp_servers.officekit]` with `command` and `args = ["--agent-mcp"]`.

The skill installer writes `~/.claude/skills/officekit/SKILL.md` with the helper path filled in.
It updates a file it previously wrote and refuses to overwrite any other skill of that name.

Development without the app: `python mcp_main.py` (MCP) or `python mcp_main.py call ...` (CLI).

## Measurements (2026-10-19, macOS, Python 3.14, source checkout, 30-page 28 KB PDF)

Token figures are character counts divided by 4 (estimates, not a tokenizer).

| Metric | Result |
| --- | --- |
| Tool definitions, shipped (7 grouped tools) | 3,064 chars, about 770 tokens |
| Baseline: one tool per route (41 tools, schemas from OpenAPI) | 17,663 chars, about 4,400 tokens |
| `initialize` | 67 ms |
| `tools/list` | under 1 ms |
| First tool call (imports the app) | 530 ms |
| Warm calculator call | 2.5 ms |
| PDF text, 2 pages | 68 ms, 4.5k chars returned inline |
| PDF text, 30 pages | 1.06 s; 69k chars saved to a file, about 500 chars preview returned |

Reading: the grouped design costs about 770 tokens per session, about 82% less than a flat
tool-per-route design. The 30-page extraction keeps about 69k characters (roughly 17k tokens)
out of the context unless the agent chooses to read the file.
Not measured: end-to-end token savings on real agent tasks (needs a client and model run),
the packaged binary's startup (PyInstaller build not done), Windows.

## Skill + CLI mode (no MCP)

The same binary also runs as a CLI, so a skill can use OfficeKit without an MCP connection:

```
officekit-mcp call <group> <action> [--file PATH]... [--params 'JSON']
officekit-mcp help <group> <action>
```

It reuses `OfficeKitMcpServer.call_tool`, so folder rules, masking and the sensitive-data guard
are identical (`tests/mcp_cli_unittest.py`). Exit code 0 prints the result to stdout; 1 prints the
error to stderr; 2 means unusable `--params`. `assets/agent-skill/SKILL.md` documents it with a
`{{OFFICEKIT_BIN}}` placeholder that the installer replaces with the real binary path.

### Skill vs MCP (2026-10-21, same machine; tokens are chars / 4 estimates)

| | MCP | Skill + CLI |
| --- | --- | --- |
| Always in context, every session | about 766 tokens (tool definitions) | about 80 tokens (skill description) |
| When actually used | nothing more | +394 tokens (skill body, loaded on demand) |
| One loan-EMI call | 34 tokens | 26 tokens (plus the Bash tool's own overhead) |
| Latency per call | 2.5 ms warm | about 920 ms (new process, imports the app each time) |

Reading: the skill is about 90% cheaper when OfficeKit is not used in a session, and about 38%
cheaper even in a session that uses it (474 vs 766) before counting calls. MCP is about 370 times
faster per call, so a task with many calls is slower through the CLI (10 calls is roughly 9 s).
Skills only work in clients that load skills; MCP works across clients. Not measured: real agent
runs, the Bash tool's per-call token overhead, Windows.

Default recommendation: Settings offers "Install skill" first and MCP as the alternative for
clients without skills or for call-heavy workflows.

## Settings screen

Implemented from the approved mock (`docs/ui-research/2026-10-21-approved-settings-ai-agents.md`),
skill first. Settings is a browsing destination like Activity: no persistent action bar and the rail
does not auto-collapse. Code: `assets/officekit-agents.js`, `src-tauri/src/agent_settings.rs`.
Tests: `tests/agent-settings-ui.test.mjs`, `ui-tests/agent-settings.spec.mjs` (desktop and compact
WebKit, native commands faked), `cargo test` module `agent_settings`, `tests/mcp_settings_unittest.py`.

Not verified here: the screen against a real packaged app (the native commands are covered by Rust
unit tests and the UI by a fake of them), and Windows (no bundled helper there yet).
