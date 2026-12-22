# On-demand Python API — LLD

**Version:** 1.0.0 · Step 1 as built, 2026-12-22.

Design: `docs/hld/on-demand-sidecar.md`. This file covers step 1 only. Each later step adds its section when the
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
