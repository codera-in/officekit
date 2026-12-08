# Approved: Tools batch 1 (PDF page tools, business documents, CSV workbench, text tools, Markdown editor)

2026-12-08. The owner approved five mocks one at a time, each with "approved" / "approve it", accepting every decision as shown. The temporary mock HTML was removed after approval; this file is the durable record. Acceptance criteria: `docs/PRD.md` → "Tools batch 1 acceptance" (TB-1 … TB-11). ADR: `docs/ARCHITECTURE.md` → 2026-12-08. Every screen below stays within the 3-button limit (checked with `node scripts/check-mock-buttons.mjs`); Choose files stays in the work area.

## 1 · PDF page tools (PDF workbench)

- **Picker: 20 → 28 entries in 6 groups.**
  - Combine & split: Merge PDFs, Split by pages, **Interleave PDFs**, Images to PDF.
  - Pages: Delete pages, Reorder pages, Rotate pages, Resize pages, **Crop margins**, **N-up**, **Booklet**.
  - **Stamps** (new group): Page numbers (moved from Pages), **Header & footer**, **Bates numbering**, Watermark (moved from Edit & optimize).
  - Edit & optimize: Grayscale, Flatten forms & annotations, Compress PDF.
  - Convert & extract: **Documents to PDF**, PDF pages to PNG / JPEG, Extract PDF text, Extract PDF tables, Bank statement.
  - **Compare, security & info** (renamed from Security & info): **Compare PDFs**, Protect PDF, Unlock PDF, **Inspect PDF** (renamed from View metadata), Remove metadata.
  - The compact (≤900px) "PDF tool" menu lists the same six groups.
- **Folded into existing tools, not new entries:**
  - Split by pages: a Page ranges / Odd pages / Even pages toggle.
  - Delete pages: a By number / Blank pages toggle; "counts as blank" choice (almost white / completely white); found pages listed as ticked chips, untick to keep; the run button names the count ("Delete 3 pages").
  - Reorder pages: "Reverse order" and "Reset" text links.
  - Date stamp: the `{date}` token in Header & footer, with a date-format choice.
  - Protect PDF: Password to open / Restrict only / Both; Allow chips (printing, copying text, editing, comments & forms); owner password + confirm; a warning that restrictions alone are not strong protection.
  - Inspect PDF: tabs Document, Pages, Fonts (embedded / subset / not embedded, pages used), Attachments (names and sizes, never opened), Security (encryption, permissions, JavaScript present).
- **New screens** (file in the work area, options, rendered preview, one action in the bar; Download replaces it after the run):
  - N-up: 2/4/6/9 per sheet, order (across then down / down then across), sheet size, orientation, gap, optional page borders; preview of sheets.
  - Booklet: binding edge, sheet, double-sided or fronts-then-backs; blank padding to a multiple of 4 stated in the preview.
  - Crop margins: detect white space or fixed margins, keep-margin, page range, same box on all pages; note that hidden content stays in the file (Redact in the PDF editor removes it).
  - Interleave PDFs: exactly two files A/B, order of B (as is / reversed), when lengths differ (append the rest / stop); output order line.
  - Header & footer: Header / Footer tabs, left · centre · right fields, tokens `{n}` `{total}` `{date}` `{file}`, date format, size, colour, margin, page range ("All pages, skip page 1"); preview band.
  - Bates numbering: ordered file list showing each file's range, prefix, start, digits, suffix, position; result is a ZIP of numbered PDFs plus an index CSV.
  - Compare PDFs: Old/New files; Text changes (default) and Visual tabs; changed-page links; line diff; bar Copy report + Download report (a PDF with changed areas highlighted).
  - Documents to PDF: drop a .md/.txt/.html file, Choose file, or paste; page, margins, text size; page numbers and table-of-contents options; rendered preview.

## 2 · Business documents (Invoice Manager)

- Types: Invoice, Quote, **Proforma invoice**, **Receipt**, **Credit note**, **Purchase order**, **Packing slip**, **Expense report**. Behaviour table as approved:

| Type | Number | Second date | Prices | Payments | Revenue reports | Can become |
| --- | --- | --- | --- | --- | --- | --- |
| Invoice | INV- | Due date | Yes | Yes | Yes | Credit note, receipt |
| Quote | QUO- | Valid until | Yes | No | No | Invoice, proforma |
| Proforma invoice | PRO- | Valid until | Yes | No | No | Invoice |
| Receipt | REC- | Paid on | Yes | Paid at issue | Only if stand-alone | — |
| Credit note | CN- | — | Yes | No (refund recorded) | Reduces its invoice | — |
| Purchase order | PO- | Deliver by | Yes | No | No | Packing slip |
| Packing slip | PS- | Ship date | No (quantities only) | No | No | — |
| Expense report | EXP- | Period | Yes | No (reimbursed flag) | No | — |

- Documents list: **New document ▾** replaces New invoice as the one footer button; menu groups Sell (Invoice ⌘N, Quote, Proforma, Receipt — cash sale, Credit note), Buy & ship (Purchase order, Packing slip), Spend (Expense report). Status chips add Credits and Purchasing; a Type column is added.
- **Clients → Contacts**; each contact is a client, a supplier or both.
- Editor: a **Type** menu replaces the Invoice/Quote tabs; type-specific fields (credit note: For invoice + printed reason, capped at the invoice balance; packing slip: Ship to, Ordered / In this box, "Copy lines from an invoice or purchase order…" link, no prices; expense report: Submitted to, Period, date/category/description/amount lines with category subtotals, no receipt attachments in this version). Bar: Download PDF + Issue <type>.
- Issued invoice: "Credit note…" text link beside Repeat monthly, Duplicate, Void; a Credited row in the totals; each payment row gets a "Receipt REC-…" row action. Bar unchanged (Download PDF, Email…, Record payment).
- **Amount in words:** template setting, off by default; wording "Follow the currency" (₹ → lakh and crore), "Million and billion" or "Lakh and crore"; English only; currency minor units ("…and Fifty Paise Only"); currencies without minor units print whole amounts.

## 3 · CSV workbench (Spreadsheet & data converter)

- A **Convert | Clean & explore** toggle; input, the To format and the bar (Copy, Download) are shared. "Choose another file…" is a text link in Clean & explore.
- Tabs **Table**, **Profile**, **Rules**, **Chart**.
- Table: every row (no 200-row cap in this mode), headers with detected type and blanks/distinct; click a header to sort; filter field; chips Duplicates, Blanks, Rule failures.
- **Steps** row above the table; each step removable; steps replay on the original; the original file is never changed. Leading zeros and date text never change unless the user changes a column's type.
- Column ▾ menu: Sort A→Z / Z→A, Split…, Merge with…, Trim spaces, Change case, Fill blanks, Find & replace…, Change type, Rename…, Delete column. Split/merge open an inline form with a preview and Add step / Cancel links.
- Duplicates: "every column matches" or chosen columns; first row of each group kept; "Remove N duplicate rows" link.
- Profile: column, type, blank, distinct, min, max, notes; Copy profile / Download profile.
- Rules: required, unique, number range, date range, length, one of a list, looks like email / URL / phone, matches a pattern; failing counts; Add rule…, Show failing rows, Save rules for next time (kept on this Mac); Copy report / Download report.
- Chart: Bar / Line, Group by, Value (sum, count, average); up to 12 bars, the rest grouped as Other; uses rows after steps and filter; Copy image / Download chart (SVG or PNG).

## 4 · Text tools (Developer utilities)

- Strip: JSON & YAML, Base64, URL, JWT, Hash, Timestamp, Text, **Lines**, **Find**, **Markdown**, UUID.
- Text view: new rows Slug, Without HTML tags (entities decoded, nothing loaded or run), Straight quotes, Smart quotes, Single spaces, each with Copy; empty state "Insert placeholder text" link with 1/3/5/10 paragraphs. One button: Copy counts.
- Lines: switches Trim spaces, Remove empty lines, Remove duplicates (+ ignore case); Sort Off / A→Z / Z→A / Natural / By length; then Keep / Reverse / Shuffle; an "Applied:" line shows the fixed order trim → remove empty → remove duplicates → sort → reverse or shuffle. Bar: Download .txt, Copy result.
- Find: Replace | Extract. Replace: find, replace with (`$1` groups), Pattern / Match case / Whole words toggles, match count, highlighted matches, result. Extract: Emails, Links, Phone numbers (7–15 digits by shape), Numbers, Hashtags & mentions, My pattern; Remove duplicates, Sort. Patterns are limited to 1 second and 1 MiB of text; an invalid pattern is explained under the field. Bar: Download .txt, Copy result / Copy list.

## 5 · Markdown editor (Developer utilities › Markdown)

- Empty: "Start typing, or drop a .md or .txt file" with "Open file…" and "Paste HTML to convert" links.
- File bar: name, unsaved dot, words and reading time, "Open file…" link.
- Left Markdown editor; right tabs **Preview**, **HTML** (escaped; optional Full page), **Outline** (heading tree; clicking a heading moves the editor; "Insert table of contents at the cursor" with levels; reinserting updates the block between `<!-- toc -->` markers).
- Paste HTML mode: Write Markdown / Paste HTML toggle; scripts, styles, forms and comments removed; "Use in editor" link.
- Bar: **Copy** (Markdown, or HTML on the HTML tab), **Download…** (one dialog: HTML page or PDF; page size and margins; page numbers; table of contents; file name), **Save .md** (always a Save dialog).
- No formatting toolbar; ⌘B, ⌘I, ⌘K, ⌘⇧7, ⌘⇧8, listed in the ⓘ note.
- Draft kept while OfficeKit is open; quitting with unsaved changes asks first.
- Supported: headings, paragraphs, bold, italic, inline code, code blocks, links, bulleted / numbered / task lists, quotes, horizontal rules; images as labelled placeholders (not loaded); tables and raw HTML shown as text. Links are not followed on click; ⌘-click opens them in the default browser.

## Launcher (TB-11)

Every new tool and every folded capability is a global launcher and in-app search result through the shared catalogue, opening its host tool with the option preset.

## Added during review (2026-12-08, not in the approved mocks; owner to confirm)

- "Quit OfficeKit?" dialog (Cancel, Quit) for menu-bar Quit and ⌘Q when a draft, recording or file job would be lost. Dock Quit, logout and shutdown do not ask.
- "Replace the draft?" dialog (Cancel, Open file or Replace) before a file or converted HTML replaces an unsaved draft.

