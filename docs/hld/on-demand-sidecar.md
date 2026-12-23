# On-demand Python API behind a Rust gateway — HLD

**Version:** 1.1.7 · Runtime holds, shutdown and rename journal as built; a tool that leaves the screen keeps its files, 2026-12-23. Earlier: 1.1.6 · Folder watcher built in Rust, so a watch no longer keeps Python running, 2026-12-23. Earlier: 1.1.5 · Dictation cleanup and pipeline reads built; the folder watcher follows in its own pull request, 2026-12-23. Earlier: 1.1.4 · Step 6 built on macOS; other systems keep Python for system stats and processes, 2026-12-23. Earlier: 1.1.3 · Gateway built and measured; release and licence status move to step 6, 2026-12-23. Earlier: 1.1.2 · Restart after a crash as built: failed starts are retried with growing waits instead of a `failed` state; steps 2 to 4 marked built, 2026-12-23. Earlier: 1.1.1 · Review of step 1: how long a quit waits for a rename, how helpers end with the app on Linux, who writes clipboard changes between steps 3 and 5, 2026-12-23. Earlier: 1.1.0 · Owner decision: core features belong to the app itself (Rust or Swift) and Python is a background worker for PDF and converters; delivery reordered with the clipboard first, 2026-12-22. Earlier: 1.0.1 · Step 1 built and measured; the 41 MB lazy-loading floor corrected, numpy and the PDF and image libraries stay loaded at start, 2026-12-22. Earlier: 1.0.0 · First version, agreed by the owner ("ok go ahead"), 2026-12-22.

Requirements, the current-state map and the measurements: `review/on-demand-sidecar/requirements.md`.
Acceptance criteria ODS-1 … ODS-14: `docs/PRD.md`. Decision record: `docs/ARCHITECTURE.md`, 2026-12-22.
Contract: `API-CONTRACT.md` → "On-demand Python API behind the Rust gateway". Approved mock `on-demand-sidecar`
(owner: "approved", 2026-12-22), recorded in `DESIGN_SYSTEM.md` → Shared states → "Tool helper starting".

## Problem and scope

The Python API starts with the app and never stops. Measured on the installed v1.0.192: it holds 136 to 147 MB
while the app sits open, launch waits for it, and when it crashes every tool fails until the app is reopened. It
cannot simply be started on demand, because the app calls it constantly with no tool in use: a stats poll every
10 s or faster, every clipboard copy, a licence push every 15 minutes, and several calls at page load.

In scope: a Rust gateway in front of the Python API; moving the always-on routes into Rust; starting Python on
demand and stopping it when idle; the "Initialising…" state; recovery after an unexpected end.

Out of scope here, sequenced at the end: moving tool engines (images, spreadsheets, PDF) to Rust or Swift;
retiring the Python copies of routes Rust answers.

## Measured starting point

| What | Value |
|---|---|
| Python API memory, app idle | 146.7 MB (136 MB right after a start) |
| Rust app memory | 210.2 MB |
| Python API start, installed build, warm disk | 1.10 to 1.13 s (4 runs) |
| Web framework alone (FastAPI, pydantic, uvicorn) | 39 to 41 MB, 0.25 to 0.47 s |
| The whole app with every tool library stubbed out: the real floor for lazy loading | 84 to 85 MB, against 121 MB, from source |
| Packaged helper built on this Mac, before step 1 | 132 MB, 1.40 s (median of 8) |
| Packaged helper built on this Mac, after step 1 | 110 MB, 1.16 s (median of 8) |

Version 1.0.0 gave 41 MB as the floor. That counted the web framework only. OfficeKit's own routes, models and
engine code take about 45 MB more, and lazy loading cannot remove them; only stopping the process can.

Not measured yet: the first start after an install or update, a start after a reboot,
and the share of Python's CPU time that is polling. Each is measured in the pull request that can measure it
(ODS-14). The gateway's added time was measured in step 5 and is in the delivery table.

## Shape

```
 Web UI (fetch) ─┐
 Rust features ──┼─▶ Gateway (Rust, 127.0.0.1:8000) ──▶ answers itself: health, release, licence status,
 Agents (CLI/MCP)┘        │                              tool search, stats, clipboard, dictation cleanup
                          │ everything else
                          ▼
                 Backend supervisor (Rust) ──start / stop──▶ Python API (private loopback port)
```

Three Rust parts, each in its own module:

- **`backend/supervisor.rs`** owns the Python child. One state machine: `stopped → starting → ready → stopping →
  stopped`, plus `failed`. It is the only code that spawns, health-checks, pushes the licence to, and stops Python.
  It replaces the per-feature copies of the address and tokens and the two HTTP client styles used today.
- **`backend/gateway.rs`** is the loopback HTTP listener. It authenticates, answers the routes Rust owns, and
  streams everything else to Python through the supervisor. Built on `hyper` and `tokio`, which the app already
  ships as dependencies of Tauri; no new runtime.
- **`backend/native_routes/`** holds the Rust implementations of the always-on routes, one file per group.

Rust features that call Python today (clipboard panels, capture bar, storage check, file intake, invoices) call the
supervisor's client directly, not over HTTP to the gateway.

## Lifecycle

| Event | What happens |
|---|---|
| App launch | The gateway binds its port and the window loads. Python is not started. The agent session file is written by Rust. |
| A Python-backed tool opens | The page calls `backend_prewarm`. The supervisor starts Python and returns at once. |
| First forwarded request | If Python is not ready the gateway holds the request, waits for the start, pushes the licence, then forwards it. |
| While running | The licence is refreshed every 15 minutes. The gateway counts forwarded requests in flight. |
| No forwarded request for `IDLE_STOP_AFTER` (300 s) | The gateway sends `POST /api/runtime-shutdowns {reason: "idle", force: false}`. `202`: Python cleans up and exits. `409`: the answer lists what is holding it; the gateway checks again when the shortest hold expires, or in 60 s. |
| Python ends unexpectedly | State becomes `stopped`. Requests in flight get `502 backend_restarted`. Until start-on-demand (step 9) it is started again at once; after failures in a row the waits are 1 s, 5 s, then 60 s, and it never gives up. |
| Quit or update | `POST /api/runtime-shutdowns {force: true}`, wait up to 3 s, then kill. While a batch rename is moving files the wait is up to 30 s. A process ended after that is rolled back from the rename journal at the next start. |

A background start that nothing is waiting for never shows anything. A start has `BACKEND_START_TIMEOUT` (60 s),
long enough for the first start after an update.

**What starts Python:** a Python-backed tool opening, a file dropped on the window or opened from Finder, a
capture-bar pipeline with work to do, the scheduled storage check when it is due, and any agent call to a route
Rust does not answer. **What never starts it:** launch, the Tools page, search, stats, clipboard, snippets,
dictation, Quick controls, the licence loop and the update check. Window focus does not start it.

## What holds an idle stop

Python reports these through `GET /api/runtime-holds`. Nothing in this table is ever dropped by an idle stop (ODS-7).

| State in Python's memory | Hold kind | Ends when |
|---|---|---|
| A request being served | `request` | The response is sent |
| Running or queued file, media or PDF job; a scan; a cleanup plan | `file-job`, `media-job`, `pdf-job`, `scan`, `cleanup` | The job ends. A finished file or media job and a finished scan hold until their result expires (30 minutes), because the page still reads, saves or cleans from it |
| An open PDF in the editor | `pdf-document` | The editor closes it, or 30 minutes idle |
| A loaded table | `data-table` | The tool closes it, or 30 minutes idle |
| Picked files and save grants | `file-selection`, `output-grant`, `restore-grant` | The tool releases them, or 30 and 10 minutes |
| Staged screenshots | `staged-media` | Used, or 5 minutes |
| An open invoice library | `invoice-library` | 30 minutes without use. Invoices are saved as they change; the page then reconnects to the folder as it does after a launch |
| Uploaded copies | `workspace` | The page removes them, or 30 minutes without use |
| Batch-rename undo (8 hours today) | `rename-undo`, only when the disk could not be written | Kept in a journal on disk, so it survives a stop and a crash |

Two decisions make this workable:

- **Rename journal.** Batch rename writes its plan to a file of its own in `rename-journal/` in the app data folder
  before it moves a file, and turns that file into the undo when all have moved. One file per rename, so two copies of
  OfficeKit cannot overwrite each other. At start Python rolls back a rename whose process has ended. Files are
  recognised by their id on disk and never replace another file; a missing drive is tried again for 30 days. This also closes today's risk from a crash mid-rename.
- **No release on leaving a tool.** The first version of this design released files when a tool left the screen. Coming
  back would then show a tool without the files that were chosen in it, which is worse than Python staying up to
  30 minutes longer. Files are released where they are today: when others are chosen, or the tool is cleared.

In practice Python stops 5 minutes after the last tool use, or when the last hold expires.

## The "Initialising…" state

As approved: nothing covers the page and there is no toast.

- The page's one API wrapper (the patched `fetch` in `index.html`) knows the backend state from the
  `backend-state` event. When a request made by a user action has waited 300 ms on a start, the visible tool's
  status slot shows a spinner and "Initialising…" through `officekitOutcome` in its `working` state.
- When the state becomes `ready` the slot is cleared and the tool's own progress takes over.
- Background reads (polls, loads on open) never show it.
- `503 backend_unavailable` and `502 backend_restarted` are mapped in the wrapper to the existing error popup with
  the two approved messages. Each tool's own action is the retry.
- A tool with no status slot shows nothing during the wait of about one second.

Controls: none added, none moved, none removed.

## Security

- The gateway is new listening code, so it gets the same guards as the Python API and applies them first:
  loopback bind only, `Host` and `Origin` checks, a constant-time token comparison, the body limit before a body
  is read, and the agent token only on agent-registry routes.
- An unauthenticated request never starts Python.
- Python moves to a private port and still checks the token, the origin and the native grant itself. A local
  process that finds the port gains nothing it does not have today.
- The native grant token never reaches the page. The gateway strips `X-OfficeKit-Native-Grant` from requests that
  come from the page or an agent, and adds it only for calls Rust makes.
- The agent token is minted by Rust once per launch and given to Python at each start.
- Logs carry method, path template, status and duration. No bodies, query values, tokens or file names.

## Data

No hosted database. Two local changes, reviewed by the code reviewer and QA (this repo has no DBA persona):

- `clipboard.db` (SQLite): Rust becomes the owner of the schema and its migrations in the clipboard pull request.
  The Python engine stops migrating and pruning at import and opens the file as it finds it.
- `rename-journal/<id>.json`: new, in the app data folder (0700, files 0600), written atomically; paths and file ids
  only. Removed after the undo, after 8 hours, or when 20 newer ones exist.

The three temporary roots carry the process id that made them (`officekit-workspaces-pid<id>-…`, `officekit-media-pid<id>-…`,
`officekit-media-staging-pid<id>-…`). At every Python start, those whose process is gone are removed. Folders from
versions before step 1 carry no process id, so they are left for the system to clear.

## Platforms

One lifecycle on macOS, Windows and Linux. No Python process outlives OfficeKit (ODS-12), also
when the app is killed: on Windows the child is placed in a job object. On Linux a process group would not end with
its parent, and the one-file launcher sits between the app and Python, so the app gives the child the read end of a
pipe as its input and Python exits when that pipe closes. PDF workers check that the process that owns them still
exists. Both are tested with a hard kill of the app and of the launcher. Windows and Linux ship a one-file build that
unpacks at every start; its start time is measured before on-demand is turned on there, and they stay always-on
behind a build flag if it misses the 3 s target.

## New direct dependencies and their triggers

| Crate | Needed for | Trigger |
|---|---|---|
| `hyper`, `tokio` (already shipped inside Tauri) | Gateway listener and forwarder | The gateway itself |
| `plist`, `unicode-normalization`, `form_urlencoded`, `percent-encoding` (already in the lock file) | App names, tool search, queries and paths in Rust | Python must not be needed for them. System stats use macOS calls directly instead of `sysinfo`, which does not report memory the way Activity Monitor does |
| `caseless` (already in the lock file) | Dictation cleanup in Rust | Names such as "Maße" must match as they do in Python, and Rust's own lower-casing does not fold them |
| `fancy-regex`, new | Dictation cleanup in Rust | The cleanup rules look at the text around a match and match repeated words, which `regex` cannot do |
| `rustix` (already in the lock file) | Saving a copy into a watched folder | It must never replace a file or follow a link, which the standard library cannot promise |
| `rusqlite` (bundled SQLite), new | Clipboard store in Rust | Every clipboard copy keeps Python awake |

## Pitfalls check

- **P-002 (native behaviour tested only through helpers).** The supervisor's state machine takes its clock, its
  process spawner and its HTTP client as injected parts, and tests drive the same `handle(event)` entry point the
  app calls. One mutation proof each for: start on first request, licence push before the first forward, idle
  stop, a hold delaying the stop, restart after an unexpected end, and no start for an unauthenticated request.
- **P-003 (text laid out at one size only).** "Initialising…" goes into status slots of different widths. A UI
  test shows it in each slot family in `officekitOutcome.dock` at the 1100 px minimum window width and asserts no
  truncation and that no control moves.

## Delivery

### What belongs where

Owner, 2026-12-22: "Core functionality should be part of the core app, not the Python. Python is more like a
Background worker for other stuff." A core feature must work with Python stopped, crashed or not yet licensed.

| Rust or Swift (core app) | Python (background worker) |
|---|---|
| Licence and activation (already in Rust; Python keeps only a copy of the answer) | PDF: create, edit, read, tables, sign, compare |
| Clipboard history and snippets | Converters: documents, spreadsheets, PowerPoint, images |
| System stats, processes, network, startup items, security status | Data tables and their exports |
| Dictation text cleanup | Media pipelines, until ported |
| File selection, storage scan and cleanup, applications, trash | Invoice PDFs |
| Calculators, units, colours, text and developer tools, tool search | |
| Invoice records, folder watches, support tickets | |

### Order

Each pull request stays under the 50-file limit and leaves the app shippable.

| # | Pull request | Gives |
|---|---|---|
| 1 | **Built.** Lazy imports in the Python API; sweep of old temp folders; baseline in `PERFORMANCE_REPORT.md` | 23 MB less memory (17%) and a 0.24 s faster start (17%) |
| 2 | **Built. Fix.** Clipboard history stays off when the licence reaches Python after the clipboard worker asks | Copies are recorded after every launch |
| 3 | **Built.** Clipboard store in Rust: the watcher writes `clipboard.db` itself; Python stops recording copies. Its page routes still pin and delete, in the same file under SQLite locking, until Rust answers them in pull request 5 | A copy is saved whatever Python is doing |
| 4 | **Built.** Backend supervisor: restart after a crash, licence push on every start and after sleep. The one client and the start and stop states come with the gateway (5) and on-demand start (9), their first users | A crash no longer needs an app restart |
| 5 | **Built.** Gateway: listener, authentication, streaming forwarder; health and clipboard routes answered by Rust | **Decision point passed:** 0.25 ms added to a small request, 5 ms to a 50 MB upload (debug build) |
| 6 | **Built.** Release, tool search and update check in Rust; system stats, support summary and processes in Rust on macOS. Banner and licence status stay in Python: the app never asks for them | Page load and the stats poll no longer need Python |
| 7 | **Built:** dictation cleanup in Rust; the capture bar reads pipelines from disk; folder watcher in Rust, with the Python one removed | Nothing in the background needs Python |
| 8 | **Built.** Runtime holds and shutdown routes; rename journal | Python can report and stop safely |
| 9 | Start-on-demand, idle stop and prewarm; "Initialising…" and the two error messages; Windows job object; final measurements | Python runs only for PDF and converter work |

## Risks

| Risk | Handling |
|---|---|
| A route answered by Rust drifts from its Python copy | A parity test replays recorded requests against both and compares shapes; it runs in `npm test` |
| The forwarder slows large uploads | Streamed, never buffered; measured in pull request 3 against a direct call, with the result recorded |
| A request arrives as Python is stopping | The stop is decided inside Python under one lock; a refused request gets `503` before any work and the gateway starts Python again for it |
| Dictation paste gets slower | It stops using HTTP entirely in pull request 7 and calls the Rust function |
| Users with a folder watch or clipboard history see less gain before their pull request lands | Stated in the release notes of each step; the gain grows step by step |
| The start is slow after an update or reboot | 60 s timeout; "Initialising…" stays visible; measured in pull request 9 |

## After this

The rest of the left-hand column, each group as its own plan: calculators, units, text and developer tools; then file
selection, storage, applications and trash; then invoice records. A Python copy of a route is removed once Rust
answers it for the page and for agents.
