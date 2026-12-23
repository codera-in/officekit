# On-demand Python API — LLD

**Version:** 1.7.5 · CodeRabbit reviews of #107: a repair stays in the folders of the rename that asks for it, an undo is refused on a drive with another number, a licence change missed during a stop is sent only after a refusal, 2026-12-23. Earlier: 1.7.4 · One background start for each new version, 2026-12-23. Earlier: 1.7.3 · CodeRabbit review of #102 and #103: renames that cannot be put right yet, licence changes during a start or stop, deadlines that include a start, 2026-12-23. Earlier: 1.7.2 · Rename recovery after a drive is connected again, and an undo that waits for it, 2026-12-23. Earlier: 1.7.1 · Python proves who it is before it gets a token, 2026-12-23. Earlier: 1.7.0 · Step 9 as built; repeated JSON keys when a clip is formatted, 2026-12-23. Earlier: 1.6.0 · Step 8 as built, 2026-12-23. Earlier: 1.5.0 · Step 7, folder watcher as built, 2026-12-23. Earlier: 1.4.0 · Step 7 without the folder watcher, as built, 2026-12-23. Earlier: 1.3.0 · Step 6 as built, 2026-12-23. Earlier: 1.2.0 · Step 5 as built, 2026-12-23. Earlier: 1.1.0 · Step 4 as built, 2026-12-23. Earlier: 1.0.0 · Step 1 as built, 2026-12-22.

Design: `docs/hld/on-demand-sidecar.md`. This file covers steps 1 and 4 to 9; step 3 is in `docs/lld/global-desktop-tools.md`. Each later step adds its section when the
owner has chosen to continue past the step 1 decision point.

## Step 1 — libraries on first use, and the temp-folder sweep

No route, response, screen or packaging option changes.

| File | Change |
|---|---|
| `engine_media_import.py` | aiohttp imported in `_request`; `PinnedAddressResolver` implements aiohttp's resolver methods without inheriting from it |
| `engine_network_dns.py` | dnspython and idna imported in the functions that use them; the resolver factory defaults to `None` |
| `engine_result_exports.py` | openpyxl imported where the workbook is made |
| `engine_text_tools.py`, `engine_markdown.py` | lxml imported in the two HTML readers |
| `engine_images_to_pdf.py`, `engine_media_pdf.py`, `engine_pdf_compare.py`, `engine_pdf_stamp.py`, `engine_pdf_tool_common.py` | ReportLab imported in the drawing functions |
| `engine_document_pdf_layout.py` (new) | The ReportLab half of `engine_document_pdf.py`, moved unchanged; loaded by `render_document_pdf` |
| `officekit/invoices/routes.py` | `invoices/pdf.py` imported by the three routes that need it |
| `engine_temp_roots.py` (new) | Folder names that carry the process id, and `sweep_abandoned` |
| `engine_media_jobs.py`, `engine_media_staging.py`, `engine_workspaces.py` | Temp roots named through `owned_prefix` |
| `backend_main.py` | Starts the sweep in a background thread when the API starts |

Imports sit inside functions, as the engines already do elsewhere, so PyInstaller still finds them.

The sweep removes a folder only when its whole name matches, it is a real folder (not a link) owned by this user, and
its process has ended. A reused process id only delays removal.

## Tests

- `tests/test_startup_imports_unittest.py`: a fresh process imports the app and none of the listed libraries is loaded.
- `tests/test_temp_roots_unittest.py`: ended and running processes, near-miss names, links, files, another user's
  folder, one failing removal, every store's folder name, and the sweep at sidecar start.
- Mutations seen red: ReportLab or aiohttp imported at start, a running process not spared, another user not spared,
  a store without the process id, the sidecar not sweeping. Removing the link check stays green because
  `shutil.rmtree` refuses a link itself.

## Step 4 — the app keeps the Python API running

| File | Change |
|---|---|
| `src-tauri/src/backend.rs` (new) | `supervise`: waits for the process to end and starts it again. `Host` is what it needs from the app, so tests run the same loop. `wait_or_nudge`: a wait that counts time asleep and can be cut short |
| `src-tauri/src/lib.rs` | `start_backend` and `wait_for_backend` moved out of setup and shared by the first start and restarts. `BackendProcess` remembers that the app is quitting, under the same lock as the start |

- A restart uses the same port and tokens, so the page and the Rust features need no change.
- After a restart the licence is pushed at once. It is also pushed within 30 s of waking when the 15 minutes passed
  during sleep; before, tools could be refused for up to 15 minutes after a long sleep.
- What Python held in memory is lost with the process: running jobs, picked files, open documents. Step 8 covers what
  must survive.
- A run of 60 s or more counts as healthy and resets the waits.

Tests in `backend.rs`: restart at once, growing waits, a process that ends soon after every start, no start while
quitting, and a wait ended by a nudge, by sleep and by a clock set back.

## Step 5 — the gateway

| File | Change |
|---|---|
| `src-tauri/src/gateway.rs` (new) | `Gateway::serve` on `hyper` and `tokio`: `Host`, `Origin` and token checks, own routes on a blocking thread, everything else streamed to Python on a fresh loopback connection |
| `src-tauri/src/lib.rs` | `bind_gateway_from` opens port 8000 (or a free one) and keeps it. Python gets a free port of its own. `officekit_api_origin` returns the gateway. `is_own_route` and `answer_own_route` are the list of routes the app answers |
| `src-tauri/src/global_clipboard.rs` | `answer_api`: the page's clipboard requests, with the licence rule |

- `BackendApiAddress` is now Python's private port; the Rust features that call Python use it directly.
- `BackendReady` turns false when Python ends and true when the licence has reached the new process. A forwarded
  request waits for it, up to 10 s, then up to 60 s for the port to open. Nothing has been sent by then, so waiting
  cannot run a request twice. Once sent, a request is never repeated.

Tests (`gateway_tests.rs`) use real sockets: refused callers never reach Python; the page can read refusals; own
routes work with Python down; forwarded requests keep method, path, query, body and headers, except the native grant, `Expect`, and headers that
describe one connection (the hop-by-hop ones and any named by `Connection`);
waiting for a restart and its licence; a dropped request; the limit of 64, which counts a request until its answer has been passed on, and the separate limit
of 64 for own routes. `measure_the_added_time` is the measurement.

## Step 6 — app data

| File | Change |
|---|---|
| `src-tauri/src/own_routes.rs` (new) | The list of routes the app answers, their query and body checks, and the licence rule. A private beta build answers only the routes in `release-profile.json`, and captures no clipboard because it has no clipboard routes |
| `src-tauri/src/system_native.rs` (new, macOS) | One function per kernel or IOKit reading, each optional |
| `src-tauri/src/system_stats.rs` (new, macOS) | Metrics, resource overview and support summary from those readings |
| `src-tauri/src/system_processes.rs` (new, macOS) | Process list, grouping by application, and Quit |
| `src-tauri/macos-hardware.swift` | `officekit_macos_registry_read`: named IOKit properties as JSON, in place of running `ioreg` |
| `src-tauri/src/tool_search.rs`, `tool-search-index.json` (new) | Tool search over a copy of the Python catalogue |
| `src-tauri/src/update_check.rs` (new) | The release manifest check |
| `officekit/tool_catalog/__main__.py` | `--write` refreshes the search copy and the recorded answers |

- **Search has one source.** Tools, search words and rules are still edited in Python, which answers agents. A Python
  test fails when the copy is out of date and names the command; a Rust test compares the answers to the recorded ones.
- **Processor load** is added up from the per-core counters. The kernel refreshes its own total only a few times a
  second, so a 100 ms sample of that total can show no time passing.
- **Quit** checks the start time as well as the process number while it waits, so a reused number is not taken for
  the old process. A start time that cannot be read does not count as ended, and a refused signal is reported.
- **Still separate programs:** `pmset` (battery state, each reading), `ioreg` (graphics time per process, only while
  the process list is open) and `system_profiler` (battery health, every 30 minutes).

On one Mac the two sides gave the same values field by field. A reading took 47 ms in a debug build and 250 ms in
Python. `cargo test --lib print_the_answers -- --ignored --nocapture` prints the app's side.

## Step 7 — dictation cleanup and saved pipelines

| File | Change |
|---|---|
| `src-tauri/src/dictation_cleanup.rs` (new) | Python's cleanup rules: smart removals, word list, dictionary, spoken punctuation. Case folding (`caseless`), word characters and digits follow Python's definitions. Text over 1 MiB between replacements is refused, because the app, unlike the Python process, must not run out of memory |
| `src-tauri/src/media_pipelines.rs` (new) | Reads and checks `media-pipelines.json` |
| `src-tauri/src/lib.rs`, `dictation_quality.rs` | `dictation_cleanup_and_paste` calls the function; the HTTP request and its body are gone |
| `src-tauri/src/capture_bar/media.rs` | The capture bar's pipeline menu and runs use the file |
| `tests/fixtures/dictation-cleanup-parity.json` (new) | Cases with Python's answers; the Python and Rust tests both replay them |

- **A rule that gives up changes nothing.** The patterns that look around a match have a step limit. Past it the rule
  is skipped and the words stay.
- **An unusable pipelines file** gives an empty menu, as a failed request did. The app never writes the file. Python
  replaces it whole, so a read needs no lock, and still checks every operation when a job is submitted.

## Step 7 — watched folders

| File | Change |
|---|---|
| `src-tauri/src/folder_watches.rs` (new) | The watches: reading folders, waiting for files to settle, following jobs, reporting outcomes |
| `src-tauri/src/folder_publish.rs` (new) | Adds a file to a folder without replacing one or following a link |
| `src-tauri/src/media_worker.rs` (new) | Asks Python for one file: a read grant, a media job, the prepared copy |
| `src-tauri/src/own_routes.rs`, `gateway.rs` | The watch routes, and the refusal to delete a pipeline a watch uses |
| `src-tauri/src/workspace_native.rs` | `media_folder_watch_open` adds the watch in the app; no folder grant is made in Python |
| `officekit/engines/engine_media_folder_automation.py` | Removed, with its routes and tests |
| `officekit/engines/engine_media_models.py` | `outputSequenceStart` on a media job |

- **Python only sees single files.** Each file gets its own read grant, given back when its job ends, or ended by its
  own time limit if that request fails. The app checks that the grant holds one file and that it is still the file that
  settled before it asks for the job. Only the app can write to the folder.
- **While Python is away** settled files wait and nothing is reported. A job Python forgot because it ended is
  submitted again, at most twice, so a file that ends Python cannot do so forever. The same holds when Python ends after
  the copy was ready but before the app had all of it. A copy has a time limit by size, so a stuck one cannot stop the
  other watches.
- **Before a copy is saved** the source must still be the same file, checked again after the copy is written. The copy
  is written under a temporary name and dropped on any failure. On Windows the folder and those above it are held open
  meanwhile, which stops anyone replacing them with a junction; this part is compiled for Windows but not yet run there.
- **A pipeline being deleted while a folder is added** is checked again once the watch exists. In the short time left
  the delete can still win; the watch then pauses and says that its pipeline was removed.
- **A private beta** has no page to manage watches, so the picker refuses to add one.
- **Running jobs are followed first**, so a removed pipeline or an unreadable folder no longer leaves a watch that
  cannot be removed.

`folder_watches::tests::prepares_files_with_a_running_python` is the check against a real Python API; it is ignored by
default because it needs one running.

## Step 8 — holds, shutdown and the rename journal

| File | Change |
|---|---|
| `officekit/engines/engine_runtime.py` (new) | `RuntimeState` (requests in flight, the decision to stop) and `RuntimeMiddleware` |
| `officekit/engines/engine_rename_journal.py` (new) | One private file per rename: `moving`, then `undo`; rollback at start, also when the drive has a new device number since. New names and entries are synced to disk in that order, where the drive can do it; not on Windows. An entry stays when its folder or all of its files are not there, and when a file still has a temporary name; a rename or undo of a file with a temporary name tries the rollback again and is refused while it fails. A folder that is not there is tried at the next start of Python. Only the folders of that rename are tried, one job at a time, and settled folders leave the entry. An entry is given up after 30 days. An undo moves nothing on a drive with another number and is kept until it expires. A used undo that cannot be deleted is emptied |
| `officekit/engines/engine_file_jobs.py` | Writes the journal, restores an undo by its id; a rename or undo waits up to 30 s for the rollback at start, then asks to try again |
| 13 stores | `holds()`: `(kind, seconds left)` per piece of work, None when it does not end by itself |
| `app.py` | The two routes; `close_stores()` |
| `backend_main.py` | Rollback at start; stores closed as soon as the server ends |

- **State only comes from requests and running jobs.** The stores are asked off the event loop; if a request arrived
  meanwhile, the process does not stop. No lock spans the stores.
- **The process ends as on Ctrl+C**, so the answer to the stop request is sent first. Python joins its worker threads
  before `atexit` runs, so `backend_main.py` closes the stores itself; otherwise running jobs would not be cancelled.
- **An undo brings its selection back** only when it is asked for, with the id and folder it was made for.
- **A rename that cannot be written down** still runs, as before; its undo is then in memory and holds the process.
- **A new store with state in memory** needs `holds()` and a place in `runtime_state.sources`;
  `test_every_store_that_keeps_work_in_memory_is_asked` compares the two.

## Step 9 — start on demand

| File | Change |
|---|---|
| `src-tauri/src/backend.rs` | `Backend`: the states, `connect` (starts Python and waits for it), `prewarm`, the idle stop and `quit`. `Host` is what it needs from the app, so tests run the same loop with a clock of their own |
| `src-tauri/src/backend_process.rs` (new) | `PythonProcess`: starts the helper, waits for its health answer, pushes the licence, asks it to stop, ends it |
| `src-tauri/src/gateway.rs` | A forwarded request holds a `Use` of Python until its answer has been sent. `Gateway::for_app` is the private port for the app's own calls |
| `src-tauri/src/agent_session.rs`, `agent-routes.json` (new) | The agent session file and the routes the agent token may call, written from the registry by `python3 -m officekit.tool_catalog --write` |
| `src-tauri/src/license_gate.rs` | `backend_state` and `backend_prewarm`; `check_backend_status` is gone, nothing called it |
| `officekit/engines/engine_parent_watch.py` | Ends Python when the app has gone, on every system |
| `assets/officekit-helper.js` (new) | Prewarm on opening a tool, "Initialising…", and the two error messages |

- **Refused requests start nothing.** The host, origin, token and agent route are checked first.
- **Python proves who it is first.** Its port is free while it is stopped, so another process could take it. The app
  sends a random challenge to `/api/health` and no token. Only an answer signed with this launch's token counts as
  ready; the token, the licence and requests follow after that.
- **The licence comes before the first request.** Python counts as ready only when it has been offered the licence. A push
  that fails for 10 s does not hold the request any longer; the next push follows as usual.
- **Idle means no request for 300 s.** Python is then asked, never told: a `409` keeps it, and it is asked again after 60 s.
- **First launch of a version** starts Python once in the background (`start_once_for`), because the first start of new files takes about 30 s on a Mac. `python-started-version` in OfficeKit's own folder names the version once that start worked.
- **Licence changes** go only to a process that proved it is ours. One that comes while Python is asked to stop is given again if Python refuses, so a deactivation is never lost.
- **Stopped** means the process is gone. Until then it still has the port, and no other one is started.
- **Deadlines** of the app's own requests to Python (`backend::with_start`) include the 60 s a start may take.
- **Quit** waits 3 s, or up to 30 s while a rename journal says files are being moved, and then ends the process.
- **The waiting text belongs to a press.** A request made within 1 s of a press on a tool's page may show it, after 0.3 s
  and only while Python is starting. Polls and loads on open never do. The line's earlier words come back afterwards.
- **An open PDF** makes Python refuse an idle stop, so when Python stops while the editor has one, it ended unexpectedly.
  The editor then closes the document and says so.

One difference from Python remains in the app's clipboard code. A JSON object with a repeated key keeps both when a clip is
formatted; Python kept only the last one. Nothing the user copied is dropped that way.

Tests: `backend_tests.rs`, `backend_process_tests.rs`, `gateway_tests.rs`, `tests/helper-start.test.mjs` and
`ui-tests/helper-start.spec.mjs`. `a_real_python_starts_for_a_request_and_stops_when_idle` is the check against a real
Python API; it is ignored by default because it starts one.
