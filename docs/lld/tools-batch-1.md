# Tools batch 1 — LLD

**Version:** 1.0.4 · Note on test files of the 1.0.190 window named here, 2026-12-25. Earlier: 1.0.3 · 2026-12-08 · Review round 2: `src-tauri/src/quit_guard.rs` added to the file map; the Markdown unsaved guard is read by the quit question. Earlier: 1.0.2 · 2026-12-08 · Review round 1: `external_link_open` described as built; the launcher file rows moved to the shared intake catalogue. Earlier: 1.0.1 · 2026-12-08 · As built: the four build branches merged; documents-to-PDF routes moved to `officekit/routes/document_pdfs.py` (the Markdown work owns them, the PDF work owns the picker entry); the launcher's Finder-selection list gained the new PDF tools. Earlier: 1.0.0 · File-by-file plan for the agreed HLD (se-plan stage 5).

Test files (2026-12-25): tests named here that are no longer in the tree were the 1.0.190 window's. They were migrated to the redesigned window and deleted; `docs/parity/test-migration/README.md` lists each one with the test files that hold its cases now.

Inputs: HLD `docs/hld/tools-batch-1.md` 1.0.1 (agreed), contract `API-CONTRACT.md` 1.111.0 → "Tools batch 1", `docs/invoices/API-CONTRACT.md` 1.3.0, approved UI `docs/ui-research/2026-12-08-tools-batch-1.md`, acceptance TB-1 … TB-11 in `docs/PRD.md`.

Contract references use the route as the ID (for example `C:POST /api/pdf/n-up-layouts`); invoice rows use `INV:1.3.0 <bullet>`; HLD sections are `H§n`; acceptance criteria `TB-n`.

## 0. Ground rules for every step
- TDD: write the failing test first, then the code (rules.json `tdd: true`). Python `pytest`, files ending `_unittest.py`; Node `node --test`, files ending `.test.mjs`. WebKit specs run in CI only.
- Every new route: strict Pydantic DTO (`extra="forbid"`), entry in its module's `BODY_LIMITS`, `EXPOSE_HEADERS` for custom headers, a licence-gate classification in `officekit/engines/engine_license_gate.py`, a fixed 422 message constant and stable `code`, no input echo.
- Thresholds and limits are named module constants (`typesafe.md`), never inline literals.
- No `innerHTML` in new UI code; results via `textContent`.
- Python 4 spaces snake_case; JS 2 spaces camelCase.
- Branch: rename the local branch to `feat/tools-batch-1` before the first commit (the current name must not reach the PR).

## 1. Checkpoint commits

| # | Commit (Conventional) | Scope | Acceptance |
| --- | --- | --- | --- |
| 1 | `feat(shell): destination presets and external link command` | Launcher preset plumbing, `external_link_open` | TB-11, TB-9 (links) |
| 2 | `feat(developer): line, find and text transformation tools` | Engine, routes, Text/Lines/Find views | TB-8 |
| 3 | `feat(markdown): markdown engine, editor view and documents to PDF` | Markdown engine, renderings/conversions/tocs, Markdown view, document PDFs | TB-4, TB-9 |
| 4 | `feat(pdf): page layout, stamps, compare and folded options` | Layout, stamps, compare, split/protect/inspect changes, PDF UI | TB-1, TB-2, TB-3 |
| 5 | `feat(data): clean and explore workbench` | Data tables engine/routes, workbench UI | TB-7 |
| 6 | `feat(invoices): document kinds and amount in words` | Models, rules, conversions, PDF, UI | TB-5, TB-6 |
| 7 | `chore(catalog): batch 1 catalogue, launcher entries and docs` | Catalogue entries, presets, counts, TOOL-GUIDE, TESTING, DESIGN_SYSTEM | TB-10, TB-11 |

Each commit leaves `npm test` green. The single PR is raised after step 7 and `/se-review`.

## 2. File map

### Step 1 — presets and external links (H§5.8, H§2 native)

| Path | Change | Ref |
| --- | --- | --- |
| `index.html` (`officekitOpenExtensionView`, ~l.3234) | Call `openView(destination.sliceView, destination)`; core destinations may also carry `preset`, passed to the host opener | TB-11 |
| `assets/officekit-slice-pdf-tools.js`, `assets/officekit-slice-developer.js`, `assets/officekit-slice-invoices.js` | `openView(view, destination)` reads `destination?.preset` and applies it after opening (`applyPreset`) | TB-11 |
| `src-tauri/src/external_link.rs` (new) | `#[tauri::command] external_link_open(url: String)`: trim, ≤ 2,048 chars, no whitespace or control characters, case-insensitive prefix `https://`, `http://` or `mailto:` with a non-empty remainder and no host starting with `/` or `@`, else `Err("unsupported link")`; opens with `tauri_plugin_shell::ShellExt::shell().open` | TB-9 |
| `src-tauri/src/lib.rs` | Register the command in `generate_handler!` | TB-9 |
| `src-tauri/src/license_gate.rs` | Classify `external_link_open` as exempt | TB-9 |
| `src-tauri/src/quit_guard.rs` (new) | Replaces the app menu’s Quit so ⌘Q asks in the main page; page events `officekit-quit-guard-ready` / `-asking` | TB-9 |
| Tests | `src-tauri/src/external_link.rs` unit tests (allowed, `javascript:`, `file:`, data, over-length, whitespace); `tests/ui-extension-presets.test.mjs` (opener receives the destination; preset applied; unknown preset key ignored) | |

### Step 2 — text tools (H§5.5)

| Path | Change | Ref |
| --- | --- | --- |
| `officekit/engines/engine_text_tools.py` (new) | `transform(text, kind) -> str`; `line_operations(text, opts) -> LineResult`; `replace(text, opts) -> ReplaceResult`; `extract(text, opts) -> ExtractResult`; constants `MAX_TEXT_BYTES = 1_048_576`, `MAX_LINES = 200_000`, `PATTERN_TIMEOUT_S = 1.0`, `MAX_SPANS = 10_000`, `MAX_ITEMS = 100_000`, `PHONE_MIN_DIGITS = 7`, `PHONE_MAX_DIGITS = 15`; fixed built-in patterns `EMAIL_RE`, `LINK_RE`, `PHONE_RE`, `NUMBER_RE`, `TAG_RE`; `PatternInvalid(position)`, `PatternTimeout` exceptions | C:POST /api/developer/text-transformations, line-operations, text-replacements, text-extractions |
| `officekit/routes/developer.py` | Four routes + DTOs (`TextTransformRequest`, `LineOperationsRequest`, `TextReplaceRequest`, `TextExtractRequest`) and response models; cap map entries (8 MiB); fixed messages `TEXT_TOOL_ERROR = "Text input is invalid or exceeds supported limits."`, `PATTERN_ERROR = "The pattern is not valid."`, `PATTERN_TIMEOUT_ERROR = "The pattern took too long. Simplify it and try again."` with `code` | same |
| `officekit/engines/engine_license_gate.py` | Classify the four routes with the developer tools | |
| `assets/officekit-slice-developer.js` | Request builders + response validators (`textTransformRequest`, `lineOperationsRequest`, `textReplaceRequest`, `textExtractRequest`, `expect*`); destinations `text_lines`, `text_find` and search-only IDs with presets (`text_find_replace: {mode:'replace'}`, `text_extract_emails: {mode:'extract', kind:'emails'}` …) | TB-8, TB-11 |
| `assets/officekit-dev-views.js` | `VIEWS` adds `lines`, `find` (before `uuid`); `MODE_PANEL`/`PANELS` add `dev_lines`, `dev_find`; `buildLines`, `buildFind`; Text view: five transformation rows (one request each, debounced with the case requests) and the placeholder link + paragraphs select (`PLACEHOLDER_PARAGRAPHS` constant text) | TB-8 |
| `index.html` | Converter mode lists (`devViewModes`, private-beta allow list stays without the new modes, mode → title map) gain `dev_lines`, `dev_find` | TB-8 |
| Tests | `tests/test_text_tools_unittest.py` (each transform incl. Unicode, entities; line order rules, natural sort, ignore case, seeded shuffle; replace groups, whole words, case; invalid pattern position; catastrophic pattern times out; extraction dedupe/sort; limits 413/422); `tests/developer_routes_unittest.py` additions (status codes, caps, no echo); `tests/developer-text-tools-ui.test.mjs` (builders/validators, view order, button counts Lines 2 / Find 2 / Text 1, no `innerHTML`) | |

### Step 3 — Markdown and documents to PDF (H§5.4)

| Path | Change | Ref |
| --- | --- | --- |
| `officekit/engines/engine_markdown.py` (new) | Typed block model (dataclasses mirroring the contract `Block`/`Span` unions); `parse_markdown(text) -> list[Block]`; `parse_html(html) -> (list[Block], Removed)`; `to_html(blocks, full_page, title) -> str`; `to_markdown(blocks) -> str`; `outline(blocks) -> list[Heading]`; `insert_toc(markdown, cursor, levels) -> (str, action)`; `word_count`; constants `MAX_MARKDOWN_BYTES`, `MAX_BLOCKS = 50_000`, `MAX_NESTING = 16`, `SAFE_LINK_SCHEMES = ("http","https","mailto")`, `TOC_START = "<!-- toc -->"`, `TOC_END = "<!-- /toc -->"`, `WORDS_PER_MINUTE = 200` | C:POST /api/developer/markdown-renderings, markdown-conversions, markdown-tocs |
| `officekit/engines/engine_document_pdf.py` (new) | `render_document_pdf(blocks \| text, options) -> bytes` with ReportLab platypus, Noto Sans via `_bundled_font_path`, Courier for Latin-1 code, `TableOfContents` + `multiBuild` when `toc`, footer page numbers; `render_preview(…, page) -> png` through pypdfium2 of the same bytes; constants `MAX_DOCUMENT_PAGES = 2_000`, `PREVIEW_LONG_EDGE = 800` | C:POST /api/pdf/document-pdfs, /previews |
| `officekit/routes/developer.py` | Three Markdown routes + DTOs; `Block` response models as Pydantic discriminated unions (OpenAPI-describable) | same |
| `officekit/routes/document_pdfs.py` (new router; as built, replacing the planned home in `pdf_layout.py`) | `document-pdfs` routes: multipart `file` xor `text`, extension → `source_format`, 415 for other types | same |
| `officekit/routes/__init__.py` | Add `pdf_layout` to `SLICES` | |
| `officekit/engines/engine_license_gate.py` | Classify the five routes | |
| `assets/officekit-markdown-view.js` (new) | Markdown view: textarea, file bar (name, unsaved dot, words, reading time), drop + `Open file…` link (`.md`, `.markdown`, `.txt`, 4 MiB), Paste HTML toggle + `Use in editor`, tabs Preview (DOM from blocks, `textContent` only, links as spans with `title`, ⌘-click → `invoke('external_link_open')`), HTML (text), Outline (click → `setSelectionRange`, insert TOC); shortcuts ⌘B/⌘I/⌘K/⌘⇧7/⌘⇧8; bar Copy / Download… (dialog: HTML page or PDF, page, numbers, TOC, name) / Save .md (`officekitDownloadResultBlob`); unsaved guard read by the quit question (`officekitRequestQuit`); draft kept in memory | TB-9 |
| `assets/officekit-dev-views.js`, `index.html` | `VIEWS` adds `markdown` after `find`; mode `dev_markdown`; script tag for the new file; CSP hash list unchanged (external file) | TB-9 |
| PDF picker (step 4 wires the `Documents to PDF` entry to the same route) | | TB-4 |
| Tests | `tests/test_markdown_engine_unittest.py` (each block and inline type, nesting limit, setext/ATX, task lists, tables/raw HTML → plain, link scheme filtering, escaping of every value, HTML → Markdown drops script/style/form/comments, TOC insert/update idempotent, limits); `tests/test_document_pdf_unittest.py` (page count, extractable text, TOC present, page numbers, Courier vs Noto, unsupported script 422, preview equals page render); route tests; `tests/markdown-view-ui.test.mjs` (no `innerHTML`, block → DOM mapping, button count 3, dialog count 2, ⌘-click calls the command only with modifier, unsaved guard) | |

### Step 4 — PDF tools (H§5.1–5.3)

| Path | Change | Ref |
| --- | --- | --- |
| `officekit/engines/engine_pdf_layout.py` (new) | `n_up(pdf, opts)`, `booklet(pdf, opts) -> bytes \| (fronts, backs)`, `interleave(a, b, opts)`, `content_boxes(pdf, opts)`, `margin_crop(pdf, opts)`, `blank_pages(pdf, opts)`; constants `SCAN_DPI = 36`, `WHITE_LEVEL = {"near_white": 245, "white": 254}`, `BLANK_INK_RATIO = {"near_white": 0.0015, "white": 0.0}`, `MIN_CROP_PT = 36`, `MAX_BOOKLET_PAGES = 1_000`, `SHEETS = {"a4": (595.28, 841.89), "letter": (612, 792)}`, pixel budget from `engine_pdf_images` | C:POST /api/pdf/n-up-layouts, booklets, content-boxes, margin-crops, blank-page-reports, interleavings |
| `officekit/engines/engine_pdf_stamp.py` | `header_footer(pdf, opts, file_name, today)`, `bates(files, opts) -> zip`, preview variants; reuse overlay, cmap check, overlap; constants `MAX_BATES_FILES = 50`, `MAX_SLOT_CHARS = 128` | C:POST /api/pdf/headers-footers(+previews), bates-numberings(+previews) |
| `officekit/engines/engine_pdf_compare.py` (new) | `compare(old, new, opts) -> PdfComparison`, `page_image(old, new, opts) -> png`, `report(old, new, opts) -> pdf`; constants `MAX_COMPARE_PAGES = 2_000`, `DIFF_THRESHOLD = 32`, `TINT_RGBA`, reuse `_myers` budgets | C:POST /api/pdf/comparisons, comparisons/page-images, comparison-reports |
| `officekit/routes/pdf_layout.py` | All step-4 routes above; options DTOs from the contract; `X-OfficeKit-*` headers in `EXPOSE_HEADERS` | same |
| `app.py` `/api/pdf/split` | `parity: Literal["all","odd","even"] = Form("all")`; `AdvancedPdfEngine.split_by_ranges(content, page_ranges, parity)` filters selected source pages; 422 when empty | C:POST /api/pdf/split (changed) |
| `app.py` `/api/pdf/protect`, `engine_pdf_security.py` | `password` optional, `mode`, `owner_password`, `permissions` (JSON list, validated); `protect_pdf(content, user_pw, owner_pw, allow)` builds `pikepdf.Permissions` | C:POST /api/pdf/protect (changed) |
| `engine_pdf_inspect.py`, `officekit/routes/pdf_tools.py` | Fonts (walk page `/Resources/Font`, subset by `ABCDEF+` prefix, embedded by `FontFile*`), attachments (`/EmbeddedFiles` names + sizes, never decoded), `javascript` (`/Names/JavaScript`, `/OpenAction` JS), permissions from the encryption dict; response model fields | C:POST /api/pdf/inspections (changed) |
| `engine_license_gate.py` | Classify all new PDF routes with the PDF tools | |
| `assets/officekit-slice-pdf-tools.js` | `OPERATIONS` rows for `n-up`, `booklet`, `crop-margins`, `interleave`, `header-footer`, `bates`, `compare`, `documents`; option renderers, validation, `doneLine`, previews; Split parity toggle; Delete pages blank mode (calls `blank-page-reports`, chips, then existing delete); Reorder "Reverse order"/"Reset" links; Protect modes + permissions; Inspect tabs; destinations with presets (`pdf_odd_even_pages`, `pdf_delete_blank_pages`, `pdf_reverse_pages`, `pdf_date_stamp`, `pdf_restrict_permissions`) | TB-1…TB-4, TB-11 |
| `index.html` PDF picker (~l.1735) | Six groups and 28 entries in the approved order; compact menu built from the same list | TB-1 |
| Tests | `tests/test_pdf_layout_unittest.py` (n-up counts and placement per per_sheet/orientation, rotated sources; booklet order for 1, 4, 5, 10 pages and both bindings; interleave reverse/uneven; content boxes on fixtures; crop box read back; blank detection on noisy scan fixture vs faint header page); `tests/test_pdf_stamp_header_footer_unittest.py`, `tests/test_pdf_bates_unittest.py` (tokens, rotated pages upright, overflow, index CSV safety, extractable text); `tests/test_pdf_compare_unittest.py` (identical, changed line, inserted/removed page, image-only `no_text`, budgets, report page count); `tests/test_pdf_tools_api_unittest.py` additions; `tests/test_module3_pdf_security.py` additions (modes, permission bits read back, owner≠user, old callers unchanged); `tests/pdf-tools-ui.test.mjs` additions (picker groups/order, button counts ≤3 per new screen, presets) | |

### Step 5 — data tables (H§5.6)

| Path | Change | Ref |
| --- | --- | --- |
| `officekit/engines/engine_file_converter.py` | Extract `read_table(content, filename, sheet_name, null_token) -> DataFrame` and `write_table(df, target_format, null_token) -> (bytes, mime, ext)` from `convert_data_file` (behaviour unchanged; existing tests guard it) | C:POST /api/data-tables, exports |
| `officekit/engines/engine_data_tables.py` (new) | `TableStore` (lock, LRU, idle expiry, `MAX_DATA_TABLES = 3`, `DATA_TABLE_IDLE_S = 1_800`, injectable clock); step union dataclasses + `apply_steps(df, steps)`; `view`, `profile`, `rule_check`, `chart`, `export`; constants `MAX_STEPS = 50`, `MAX_FILTERS = 10`, `MAX_RULES = 50`, `MAX_VIEW_LIMIT = 500`, `MAX_FAILING_ROWS = 1_000`, `CHART_MAX_BARS = 12`, `MAX_SPLIT_COLUMNS = 10`; regex via `engine_text_tools` timeout | all `C:/api/data-tables*` rows |
| `officekit/routes/data_tables.py` (new) | Eight routes; DTOs with discriminated `Step`, `Condition`, `Rule`; 201 + `Location`; 404 `table_expired`; caps | same |
| `officekit/routes/__init__.py`, `engine_license_gate.py` | Register slice; classify with `data_converter` | |
| `assets/officekit-data-workbench.js` (new) | Mode toggle host, table load (`POST /api/data-tables`, re-upload on 404), windowed rows by 500, header menu, inline split/merge forms, steps row (remove = resend shorter list), filter field parser (`column op value`), chips, tabs Table/Profile/Rules/Chart, rule editor, `localStorage` rule sets (try/catch), inline SVG chart + PNG via canvas, bar actions Copy / Download per tab | TB-7 |
| `assets/officekit-slice-developer.js`, `index.html` (data convert panel ~l.2623) | Toggle markup, "Choose another file…" link, mount point; destinations `data_clean_explore` etc. with presets (`{mode:'explore', tab:'profile'}` …) | TB-7, TB-11 |
| Tests | `tests/test_data_tables_unittest.py` (store limits/expiry with fake clock; every step incl. leading zeros kept, change_type failures counted; filter ops; dedupe keys; profile; each rule kind; chart top-12 + other; export guard; steps purity: same steps → same result); `tests/test_data_tables_routes_unittest.py` (201/Location, 404 expired, caps, 422 bounds); `tests/data-workbench-ui.test.mjs` (step list ↔ requests, re-upload on expiry, button counts, no `innerHTML`) | |

### Step 6 — invoices (H§5.7, INV:1.3.0)

| Path | Change | Ref |
| --- | --- | --- |
| `officekit/invoices/models.py` | Widen `Draft.kind`; optional kind fields; `Line.category`, `Line.ordered_quantity`; `Numbering` prefixes with defaults; `Client.roles`; `Template.amount_in_words`; `DocumentConversion` replacing `QuoteConversion` (old payload shape still accepted) | INV:1.3.0 Kinds, Numbering, Draft fields, Contacts, Conversions, Amount in words |
| `officekit/invoices/domain.py` | `KIND_RULES`; replace checks at `:135`, `:204`, `:273`, `:322`, `:400`; `field_not_allowed_for_kind`; credit-note issue/void with balance check under the revision; receipt from payment (idempotent); `credited` on records; reports net of credits | INV:1.3.0 Transitions, Totals and reports |
| `officekit/invoices/words.py` (new) | `amount_in_words(amount: Decimal, currency: Currency, wording) -> str`; `MINOR_UNIT_NAMES` table; western and Indian scales | INV:1.3.0 Amount in words |
| `officekit/invoices/pdf.py` | Kind sections, hidden price columns for packing slips, category subtotals, amount-in-words line | TB-5, TB-6 |
| `officekit/invoices/routes.py` | Conversion DTO generalised; error codes mapped (409/422) | INV:1.3.0 |
| `assets/officekit-slice-invoices.js` | New document ▾ menu, Type select, kind fields, Contacts label + roles, Credit note… link, Receipt row action, chips, Type column, template setting; destinations with presets (`invoice_credit_note: {newKind:'credit_note'}` …) | TB-5, TB-6, TB-11 |
| Tests | `tests/test_invoices_kinds_unittest.py` (rule table covers every kind incl. prefix; field/kind validation; credit cap and release on void; receipt once per payment; reports net of credits, stand-alone receipts counted once; PO needs supplier); `tests/test_invoices_words_unittest.py` (0, 1, teens, 10^5 lakh, 10^7 crore, 10^15, paise/cents, precision 0); `tests/test_invoices_storage.py` addition (1.2.1 fixture library loads and round-trips); `tests/test_invoices_pdf.py` additions (extractable title per kind, packing slip has no prices); `tests/invoices-ui.test.mjs` additions (menu, Type select, button counts) | |

### Step 7 — catalogue, launcher and docs (TB-10, TB-11)

| Path | Change | Ref |
| --- | --- | --- |
| `officekit/tool_catalog/pdf_tools.py`, `developer.py`, `invoices.py` | Browse entries (H§1 table, column 3) and search-only entries (column 4) with keywords; no alias spam (existing note) | TB-10, TB-11 |
| `tests/ui-search-routing.test.mjs` | Every new ID resolves to a destination and its preset | TB-11 |
| `tests/test_license_gate_unittest.py` | Feature table rows for new tools | |
| `docs/TOOL-GUIDE.md` (`node scripts/tool-counts.mjs`), `docs/TESTING.md`, `DESIGN_SYSTEM.md` (PDF picker groups, Markdown view, data workbench), `README.md` feature list if it lists tools | Docs currency, each with version bump + VERSION-HISTORY row | |

## 3. Interfaces (shared types)

```python
# engine_markdown.py — mirrors the contract Block union
Span = Text | Strong | Em | Code | Link          # Link(href: str | None, children: list[Span])
Block = Heading | Paragraph | ListBlock | CodeBlock | Quote | Rule | Image | Plain
@dataclass(frozen=True) class Heading: level: int; spans: list[Span]; anchor: str; line: int
@dataclass(frozen=True) class ListBlock: ordered: bool; start: int; items: list[ListItem]
@dataclass(frozen=True) class ListItem: checked: bool | None; blocks: list[Block]

# engine_data_tables.py
Step = Trim | Case | FillBlanks | Replace | Split | Merge | ChangeType | Rename | Delete | Dedupe | KeepFiltered | Sort
def apply_steps(frame: DataFrame, steps: Sequence[Step]) -> tuple[DataFrame, list[int]]  # frame, changed-row count per step

# invoices/domain.py
@dataclass(frozen=True) class KindRule:
    second_date: Literal["due_date", "valid_until", "paid_on", "deliver_by", "ship_date", "period", None]
    shows_prices: bool; payable: bool; acceptable: bool; in_revenue: Literal["yes", "no", "standalone", "reduces"]
    conversions: frozenset[str]; prefix_field: str; party_role: Literal["client", "supplier", "any"]
KIND_RULES: Mapping[str, KindRule]
```

```js
// openView contract (index.html shell → slices)
// openView(sliceView: string | undefined, destination: { tab, slice, preset?: object, ... }) => void
```

## 4. Error handling
- Engines raise typed exceptions (`PdfOutputLimitError`, `PatternInvalid(position)`, `PatternTimeout`, `UnsupportedScript`, `TableExpired`, `DigitsOverflow`, `CropEmpty`, `NoText`, invoice `DomainError(code)`); routers map them to the contract status and `{detail, code}` with fixed messages; anything else is the generic 500 envelope with no input.
- UI: validation messages under the field; request errors in the existing error dialog (Close, plus Report issue only for unexpected errors); success as the existing toast; 404 `table_expired` silently re-uploads once, then shows the error.

## 5. Test-plan hooks
- `docs/TESTING.md` gains a "Tools batch 1" section listing the files above and the TB mapping.
- Fixtures: `tests/fixtures/batch1/` — rotated-page PDF, scanned PDF with blank and near-blank pages, two versions of a text PDF, image-only PDF, Markdown sample with every block, 50,000-row CSV generator (not committed as data), 1.2.1 invoice library.
- Coverage: new Python modules at 100% line coverage on the diff (rules: TDD; owner override needed otherwise); JS logic covered by the new `.test.mjs` files.
- Packaged checks: `npm run test:sidecar` after step 7 (new routes in the sidecar).

## 6. Pitfalls mapping
As H§7; each row's guard is a named test in the files above (no-echo, attachment names, strict ranges, structure read-back, preview parity, pixel budget before render, no `innerHTML`, counts from the registry).
