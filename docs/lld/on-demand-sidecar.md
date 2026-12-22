# On-demand Python API — LLD

**Version:** 1.2.0 · Step 5 as built, 2026-12-23. Earlier: 1.1.0 · Step 4 as built, 2026-12-23. Earlier: 1.0.0 · Step 1 as built, 2026-12-22.

Design: `docs/hld/on-demand-sidecar.md`. This file covers steps 1, 4 and 5; step 3 is in `docs/lld/global-desktop-tools.md`. Each later step adds its section when the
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
waiting for a restart and its licence; a dropped request; the limit of 64, which counts a request until its answer has been passed on. `measure_the_added_time` is the measurement.
