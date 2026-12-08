# Tools batch 1 — HLD

**Version:** 1.0.2 · 2026-12-08 · Review round 2: even pages and each line operation have their own search entry; the quit guard is described as built. Earlier: 1.0.1 · 2026-12-08 · Owner agreed the HLD and its four technical choices ("Agree, write the LLD"). Earlier: 1.0.0 · First draft for owner review (se-plan stage 4).

Status: agreed by the owner 2026-12-08. Requirements: `docs/PRD.md` → "Tools batch 1 acceptance" (TB-1 … TB-11) and `review/tools-batch-1/requirements.md`. Approved UI: `docs/ui-research/2026-12-08-tools-batch-1.md` (all five mocks approved 2026-12-08). ADR: `docs/ARCHITECTURE.md` → 2026-12-08. Contract: `API-CONTRACT.md` 1.111.0 → "Tools batch 1 (development profile)" and `docs/invoices/API-CONTRACT.md` 1.3.0.

## 1. Problem and scope

OfficeKit lacks common office operations that sit next to tools it already has: PDF page layout and stamping, PDF comparison, documents to PDF, business documents beyond invoices and quotes, a way to look at and clean a table before converting it, line-level text tools, and a Markdown editor. The batch adds them **inside existing tools** (ADR 2026-12-08), keeps every screen within 3 buttons, processes everything locally, and makes every new capability a launcher result (TB-11).

| Item | Host tool | New tool IDs (browse) | New search-only IDs (folded, launcher presets) |
| --- | --- | --- | --- |
| 1 PDF page tools | PDF workbench | `pdf_n_up`, `pdf_booklet`, `pdf_crop_margins`, `pdf_interleave`, `pdf_header_footer`, `pdf_bates`, `pdf_compare`, `pdf_from_documents` | `pdf_odd_even_pages`, `pdf_delete_blank_pages`, `pdf_reverse_pages`, `pdf_date_stamp`, `pdf_restrict_permissions`, `pdf_inspect` (renames `pdf_metadata_view` in the UI; the ID is kept) |
| 2 Business documents | Invoice Manager | — | `invoice_proforma`, `invoice_receipt`, `invoice_credit_note`, `invoice_purchase_order`, `invoice_packing_slip`, `invoice_expense_report`, `invoice_amount_in_words` |
| 3 CSV workbench | Spreadsheet & data converter | — | `data_clean_explore`, `data_profile`, `data_duplicates`, `data_validate`, `data_chart` |
| 4 Text tools | Developer utilities | `text_lines`, `text_find` | `text_slug`, `text_strip_html`, `text_smart_quotes`, `text_placeholder`, `text_extract_emails`, `text_extract_links`, `text_extract_phones`, `text_find_replace` |
| 5 Markdown editor | Developer utilities | `markdown_editor` | `markdown_to_html`, `html_to_markdown`, `markdown_toc` |

Out of scope (stated in the approved UI record): Markdown tables, footnotes and raw HTML rendering; save-in-place for opened Markdown files; receipt attachments on expense reports; non-English amount in words; scripts outside the bundled Noto Sans (Latin, Greek, Cyrillic) in PDF stamps and document PDFs; PDF/A.

## 2. Reuse vs new

**Reuse (no duplication):**
- PDF: `read_api_upload` + body caps, `BoundedPdfBuffer`/`PdfOutputLimitError`, fixed `PDF_INPUT_ERROR_MESSAGE`, `content_disposition_attachment`, strict `parse_page_ranges`, the slice router pattern (`officekit/routes/pdf_tools.py`, `slice_routers()`, `slice_body_limits`), the stamp engine (`engine_pdf_stamp.py`: overlay per page size and `/Rotate`, bundled font, cmap check, overlap detection, preview-from-output-path), pypdfium2 rendering and pixel budgets (`engine_pdf_images.py`), `delete_pages`/`reorder_pages`/`split_by_ranges` (`engine_pdf_advanced.py`), `protect_pdf` (`engine_pdf_security.py`), `inspect` (`engine_pdf_inspect.py`), the Myers diff and its budgets (`_myers.py`, `engine_developer.compare_text`), the ReportLab document pattern (`engine_result_exports.py`).
- Invoices: Pydantic models, `calculate_totals`, numbering, the generic `records` store and revision checks, ReportLab `pdf.py`, conversions with idempotency keys.
- Data: the converter's bounded reader and writers (`engine_file_converter.py`), `engine_spreadsheet_safety.py`, `engine_sql_export.py`.
- Text: `regex` package (already pinned), developer router DTO/cap/licence-gate pattern, the Developer utilities `VIEWS` strip, `head()`/`dock()`/`copy()`/`saveFile()` helpers, `officekitDownloadResultBlob`.
- UI: PDF workbench `OPERATIONS` table and `window.OfficeKitPdfSlice`, the invoice slice renderers, `officekit-results.js` actions, the inline-SVG graph style of `officekitRenderHistoryGraph`.

**New:**

| Area | New module | Purpose |
| --- | --- | --- |
| PDF | `officekit/engines/engine_pdf_layout.py` | N-up, booklet imposition, interleave, content boxes, margin crop, blank-page scan |
| PDF | `officekit/engines/engine_pdf_compare.py` | Page alignment, per-page text diff, visual diff image, highlighted report PDF |
| PDF | `engine_pdf_stamp.py` (extended) | Header/footer bands with tokens, Bates numbering across files |
| Markdown | `officekit/engines/engine_markdown.py` | One parser: Markdown → `Block` tree; HTML → `Block` tree; writers to escaped HTML, Markdown and ReportLab flowables; TOC insert/update |
| PDF | `officekit/engines/engine_document_pdf.py` | `Block` tree / plain text → PDF (ReportLab platypus, Noto Sans, Courier for Latin-1 code) |
| Text | `officekit/engines/engine_text_tools.py` | Transformations, line operations, replacements and extractions with bounded `regex` |
| Data | `officekit/engines/engine_data_tables.py` | In-memory table store, step engine, views, profiles, rules, charts, exports |
| Routes | `officekit/routes/pdf_layout.py`, `officekit/routes/data_tables.py`; additions to `officekit/routes/developer.py`, `officekit/routes/pdf_tools.py` (inspections) and `app.py` (split, protect) | Contracted endpoints |
| Invoices | `officekit/invoices/words.py`; `KIND_RULES` in `domain.py` | Amount in words; per-kind behaviour |
| Native | `external_link_open` Tauri command | ⌘-click a Markdown preview link: http(s)/mailto only, ≤ 2,048 characters, opened with `tauri-plugin-shell` in the default browser |
| UI | `assets/officekit-data-workbench.js`, `assets/officekit-markdown-view.js` | Clean & explore mode; Markdown view (kept out of the already large slice files) |

## 3. Contract surface

Authoritative tables: `API-CONTRACT.md` → "Tools batch 1 (development profile)" (31 rows, 3 of them changes to existing routes) and `docs/invoices/API-CONTRACT.md` → "Tools batch 1 changes (1.3.0)". Summary of the shape decisions:

1. **Derived results are POSTs to plural nouns** that compute and return without storing (`/api/pdf/n-up-layouts`, `/api/developer/line-operations`), the convention already used by page rotations and image renditions. No verbs in new URLs; the three legacy verb routes (`/api/pdf/split`, `/api/pdf/protect`, `/api/pdf/pages/delete`) only gain optional fields.
2. **Folded options extend existing routes additively:** `parity` on split (a page list for 2,000 pages would pass the 4,096-character form limit), `mode`/`owner_password`/`permissions` on protect (default `open` keeps today's behaviour), more fields on inspections. Reverse order needs nothing (Reorder already sends the full order). Blank pages are a read-only report; deletion uses the existing delete route, so the user sees and untick pages first.
3. **Data tables are the one stateful resource.** A 50,000-row file is parsed once (`POST /api/data-tables` → `201` + `Location`) and kept in memory (≤ 3 tables, 30 min idle, cleared on quit, never on disk). Every view/profile/rule/chart/export request carries the full ordered `steps`, so the server holds only the original and the result is a pure function of (original, steps); removing a step is just sending a shorter list. Expiry is a 404 `table_expired`; the client re-uploads the file it still holds.
4. **One Markdown model.** `markdown-renderings` returns a typed `Block` tree for the preview, the outline, escaped HTML and counts; `document-pdfs` renders the same tree; `markdown-conversions` goes HTML → tree → Markdown. The UI never inserts HTML: the preview is built from the tree with `textContent` (P-011), and the HTML tab shows the HTML as text.
5. **Errors:** each route has one fixed public 422 message and a stable `code` for the cases the UI explains (`pattern_invalid` with `position`, `pattern_timeout`, `digits_overflow`, `crop_empty`, `no_text`, `credit_exceeds_balance`, `table_expired`, …).
6. **Tenancy: not applicable.** OfficeKit is a single-user desktop sidecar bound to 127.0.0.1 with the app's session token; there is no tenant. Every row says `n` with that justification, as every local route in the contract does; `rules.json` has no `globalTables` because there are no tables of tenant data.
7. **Semantic decisions: none.** Every judgement is a rule with a named threshold (blank page ink ratio, content-box white level, phone-number shape, page alignment by text similarity). No model is called.

## 4. Data model

### 4.1 No new persistent stores except invoices

PDF, text, Markdown and data-table routes store nothing. Data tables live in a process-local dict guarded by a lock: `{table_id: {frame (pandas, dtype=str), name, columns, created, last_used, cache: (steps_hash, frame)}}`, evicted least-recently-used beyond `MAX_DATA_TABLES` = 3 and after `DATA_TABLE_IDLE_S` = 1,800 s. Memory is bounded by the converter's 250,000-cell limit per table (worst case three tables plus one cached derivation each). Saved CSV rule sets are a per-viewer convenience in `localStorage` (wrapped in try/catch), not server data.

### 4.2 Invoice library (`officekit/invoices/`, SQLite `records` JSON payloads)

The library stores documents, clients and businesses as JSON payloads in `records(collection, id, payload)` with an append-only `history`; there are no per-kind tables. Changes (contract 1.3.0):

| Entity | Change | Stored-data effect |
| --- | --- | --- |
| Document (`documents`) | `kind` enum widened; optional `source_document_id`, `reason`, `ship_to`, `ship_date`, `deliver_by`, `paid_on`, `payment_method_label`, `period_start`, `period_end`, `reimbursed`; lines gain `category`, `ordered_quantity`; record gains derived `credited` | None: all optional with defaults; old payloads validate unchanged |
| Business numbering | six new `*_prefix` fields with defaults | None: defaults fill missing keys on read |
| Client (`clients`) | `roles` ⊆ {client, supplier}, default `["client"]` | None |
| Template | `amount_in_words {enabled=false, wording=currency}` | None |

Queries added: credited total per invoice = sum of issued, non-void credit notes whose `source_document_id` is the invoice (computed on read from the documents collection already loaded for the business; ≤ the existing per-business document bound). Receipt-per-payment uniqueness uses the conversion idempotency record already stored with conversions. The library schema version does not change; a test loads a 1.2.1-era fixture library and round-trips it.

## 5. Engines and flows

### 5.1 PDF layout (`engine_pdf_layout.py`)
- **N-up:** each source page becomes a form XObject (`pikepdf` `Page.as_form_xobject`), scaled to fit its cell with rotation honoured, placed on new sheets of the chosen size; optional border via a thin rectangle in the sheet content stream. Output page count = ceil(pages / per_sheet), checked by reading the output back.
- **Booklet:** pad to a multiple of 4 with blank pages, then saddle-stitch order (for n pages, sheet s front = [n−2s, 2s+1], back = [2s+2, n−2s−1], mirrored for right binding), 2-up per side; `fronts_then_backs` returns two PDFs in a ZIP. Page order is verified by reading the placed XObject references back.
- **Interleave:** page-object copies in A1, B1, … order (B reversed when asked); uneven tails appended or dropped.
- **Content boxes and blank pages:** render each page with pypdfium2 at `SCAN_DPI` = 36 into grayscale; a pixel is ink when below `WHITE_LEVEL` (near_white 245, white 254); content box = ink bounding box mapped to points; blank when ink ratio < `BLANK_INK_RATIO` = 0.0015 (near_white) or 0 (white). The pixel budget is checked from page sizes before rendering (P-165).
- **Margin crop:** sets `/CropBox` (and `/TrimBox`) only; content is not removed (the UI says so). Read back: every affected page's CropBox equals the computed box.

### 5.2 Stamps (extend `engine_pdf_stamp.py`)
- **Header/footer:** three slots per band, rendered with the existing overlay path at left/centre/right anchors inside the margin; tokens expanded per page (`{date}` formatted once at request time in the local date); overlap detection reused; unsupported glyphs → 422 `unsupported_script` via the existing cmap check.
- **Bates:** files processed in order with one running counter; each file stamped through the same overlay; `bates-index.csv` written with the spreadsheet-safety guard; `digits_overflow` checked before any stamping. Output text is extractable (structure check, P-071).
- **Previews** call the same functions with `preview_page` (P-164).

### 5.3 Compare (`engine_pdf_compare.py`)
- Text per page via the existing text extractor; pages aligned with a Myers diff over page fingerprints (normalised text hash), so inserted/removed pages appear as `added`/`removed`; matched pairs with different text get a line diff with the developer engine's budgets (`MAX_SEARCH_WORK`, `MAX_INLINE_SPAN_WORK`). Image-only PDFs → 422 `no_text`; the Visual tab still works.
- Visual: both pages rendered at the requested DPI, size-normalised, `ImageChops.difference` thresholded, changed pixels tinted, returned side by side.
- Report: a ReportLab summary page, then each changed page of the new PDF with translucent rectangles over changed regions (bounding boxes of the difference image clusters).

### 5.4 Markdown and documents (`engine_markdown.py`, `engine_document_pdf.py`)
- Parser: a line-based block pass (ATX/setext headings, fenced and indented code, quotes, lists with task markers and nesting, rules, paragraphs) then an inline pass (code spans, emphasis by delimiter runs, links and autolinks, images). Tables and raw HTML lines become `plain` blocks. Bounds: 1 MiB input, ≤ 50,000 blocks, nesting ≤ 16; exceeded → 422.
- HTML input: `lxml.html` parse with no network and no entity expansion beyond HTML's; `script`, `style`, `form`, `iframe`, `object`, comments dropped (counted for the UI); known tags mapped to blocks; unknown tags keep their text.
- Writers: escaped HTML (every text and attribute value escaped; `href` kept only for http, https, mailto and `#anchor`, else dropped); Markdown (for HTML → Markdown); ReportLab flowables with Noto Sans, Courier for code that is Latin-1, otherwise Noto Sans; optional table of contents via platypus `TableOfContents` and page numbers in the footer.
- TOC: outline from heading blocks; insert at cursor, or replace the block between `<!-- toc -->` markers.

### 5.5 Text tools (`engine_text_tools.py`)
Transformations: slug (NFKD, ASCII fold, lowercase, hyphen runs collapsed), strip HTML (lxml text content with entities decoded, block tags → newlines), quote conversions with a fixed mapping, single spaces. Line operations applied in the fixed order trim → remove empty → dedupe (case-folded when asked) → sort (`natural` splits digit runs) → reverse/shuffle (`random.Random(seed)`). Replacements and extractions use `regex` with `timeout=PATTERN_TIMEOUT_S` (1 s); compile errors → `pattern_invalid` with the error position only (never the pattern text). Built-in extract patterns are fixed, linear-time expressions; phones match 7–15 digits by shape.

### 5.6 Data tables (`engine_data_tables.py`)
Upload reuses the converter's bounded reader (no inference: all cells text; `type` is detected for display only, using the converter's safe-numeric and date-text rules). Steps are applied in order to a copy; `change_type` is the only step that alters cell text (number → canonical decimal, date → ISO, failures left as-is and counted). Views paginate after filter and sort; `highlight` marks rows; duplicate groups keep the first row. Profiles compute blank, distinct, min/max (typed), mean for numbers and the most common value. Rules evaluate per row with the pattern timeout. Charts aggregate after steps and filter, top 12 by value plus `other`. Exports call the converter writers with the same safety guard.

### 5.7 Invoice kinds
`KIND_RULES` (frozen mapping in `domain.py`) is read by `compute_status`, issue/transition validation, `record_payment`, reports and the PDF writer, replacing the five hard-coded checks. Credit-note issue validates and applies the credit under the library revision lock; void releases it. `words.py` converts a `Decimal` to English words for western and Indian grouping with a minor-unit name table. The PDF writer adds kind-specific sections: "Credit for <number>" + reason; packing slip without price columns or totals; expense report category subtotals; receipt "Paid on" and method; amount in words after totals.

### 5.8 UI integration
- **PDF workbench:** eight `OPERATIONS` rows and option renderers in `officekit-slice-pdf-tools.js`; the hand-written picker in `index.html` regrouped into six groups (Stamps new; Compare, security & info renamed); Split, Delete pages, Reorder, Protect and Inspect gain their approved controls; the compact menu follows.
- **Invoice Manager:** New document ▾ menu, Type select, kind-specific fields, Contacts label and roles, Credit note… link, Receipt row action, Credits/Purchasing chips, Type column, template setting.
- **Converter:** Convert | Clean & explore toggle; `officekit-data-workbench.js` owns the table (windowed rendering of rows by `offset`/`limit` pages of 500), steps row, header menu, chips and the four tabs; chart drawn as inline SVG from `series`, PNG via canvas.
- **Developer utilities:** `VIEWS` gains Lines, Find and Markdown (after Find, before UUID); the Text view gains five rows from `text-transformations` and the placeholder link; `officekit-markdown-view.js` owns the editor (textarea), tabs, file bar, the unsaved state, Download dialog and the quit guard.
- **Launcher presets (TB-11):** catalogue entries in `officekit/tool_catalog/` (browse entries and search-only entries with keywords); slice destinations carry `preset` (for example `pdf_odd_even_pages: {tab: 'pdf', pdfTool: 'split', preset: {parity: 'odd'}}`). The shell's `openView(sliceView, destination)` passes the destination so the host applies the preset; existing callers ignore the second argument.
- **Quit guard:** the Markdown view exposes `hasUnsavedChanges()`, which the quit question (menu-bar Quit, and ⌘Q through `src-tauri/src/quit_guard.rs`) reads; quitting asks once.

Search entries added in review: `pdf_even_pages` (Split, even) and `text_dedupe_lines`, `text_sort_lines`, `text_reverse_lines`, `text_shuffle_lines`, `text_trim_lines`, `text_remove_empty_lines` (Lines, with that option set). `pdf_inspect` opens on the Fonts tab.

## 6. Security, privacy and limits
- Local only; no network calls are added. HTML input is parsed without fetching anything; images in Markdown are never loaded; the preview has no live links; ⌘-click goes through `external_link_open` (http, https, mailto only; anything else ignored).
- File contents and text are never logged or echoed in errors (P-013). Pattern errors return a position, not the pattern.
- Every route has a body cap, a DTO with bounds, and a work budget: page counts (2,000 for compare and previews, 1,000 for booklets), pixel budgets before rendering, diff budgets, 1 s regex timeout, 50,000-block Markdown limit, 50 steps / 10 filters / 50 rules per data request, ≤ 3 in-memory tables.
- PDF encryption: protect keeps AES-256 (R=6); a restrict-only file has an empty user password and an owner password, and the UI states restrictions are advisory.
- Spreadsheet outputs (Bates index CSV, data exports) keep the formula-injection guard.

## 7. Pitfalls check

`docs/PITFALLS.md` is git-ignored and absent from this worktree; the IDs below are the ones the existing PDF and developer HLDs cite.

| Pitfall | How this plan avoids it |
| --- | --- |
| P-011 HTML built from user data | Markdown preview built from the block tree with `textContent`; HTML shown as text; no `innerHTML` in new code (UI test greps the new files) |
| P-013 / P-016 echoed input, unstable errors | One fixed 422 per route + stable `code`; tests assert no input text in error bodies |
| P-015 unsafe download names | All attachments via `content_disposition_attachment`; tests with Unicode and path-like stems |
| P-029 lenient page ranges | Every `page_ranges` through `parse_page_ranges`; parity applied after strict parsing |
| P-042 catalogue entry without route/UI test | Each new catalogue ID has a destination, a routing test and (for browse IDs) a route test |
| P-071 render-only verification | Output checks read structure back: page counts and order, CropBox values, extractable stamp text, encryption permissions bits |
| P-150 hand-edited counts | `node scripts/tool-counts.mjs` regenerates TOOL-GUIDE counts |
| P-164 preview differs from output | Previews call the output functions with `preview_page` |
| P-165 decode before budget | Pixel budget computed from page/media sizes before any render |

## 8. Test plan outline (detail in the LLD)
- Python engine tests per module (`tests/test_pdf_layout_unittest.py`, `test_pdf_compare_unittest.py`, `test_pdf_stamp_header_footer_unittest.py`, `test_pdf_bates_unittest.py`, `test_markdown_engine_unittest.py`, `test_document_pdf_unittest.py`, `test_text_tools_unittest.py`, `test_data_tables_unittest.py`, `test_invoice_kinds_unittest.py`, `test_invoice_words_unittest.py`) covering normal, boundary, invalid and failure cases; API tests per router for status codes, caps, fixed messages and headers; a 1.2.1 invoice-library fixture round trip.
- Node UI tests: routing and presets for every new catalogue ID (`ui-search-routing.test.mjs`), button counts per new or changed screen (≤ 3), PDF workbench wiring, data workbench steps, Markdown view (no `innerHTML`, quit guard), invoice kind fields.
- Rust: `external_link_open` scheme allowlist unit tests.
- WebKit specs in CI only (no local Playwright WebKit).

## 9. Release boundary
All new tool IDs and routes stay out of `release-profile.json` (development profile only) until installed-app acceptance; the licence gate classifies every new route. The launcher lists them in development builds now and in private beta once they join the profile.

## 10. Owner questions settled in the mocks; none open
The approved mock decisions (§1–§5 of the UI record) cover every behaviour choice. Design choices made here within that scope, for the owner to confirm with this HLD: the in-memory data-table resource (§3.3), the `external_link_open` native command (§2), `parity` on the legacy split route (§3.2), and keeping the `clients` resource name while the UI says Contacts (invoice contract 1.3.0).
