// PDF tools — specs read from the PDF workbench (index.html #tab-pdf, PDF_TOOL_COPY ~4672, renderPdfOptions ~5105),
// assets/officekit-slice-pdf-tools.js (defaults/validate/renderOptions), app.py PDF routes, officekit/routes/pdf_tools.py,
// officekit/routes/pdf_layout.py and officekit/engines/engine_pdf_*.py, and assets/officekit-pdf-editor.js.
// Every workbench tool shares one panel: drop zone "Drop PDF files here" (link "Select PDFs"), file rows, options,
// then the bottom dock with one primary button. After a run a green done card replaces the form and the dock's
// primary becomes Download (or Copy for read-only reports). Real layout for tab "pdf" is "wide" (tool-layout.js
// falls through to wide); "form" is the closest SPEC value.

(function () {
const PDF_ZONE = "Drop PDF files here";
const PAGES_HELP = "For example: 1-3, 5. Ranges must be ascending and not overlap.";
const RANGE_ERROR = "Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.";
const INVALID_PDF = "The PDF file is invalid or the requested operation is unsupported.";

SPEC({
  id: "pdf_unlock",
  src: "index.html:4682, index.html:5155 (renderPdfUnlockOptions), app.py:1688, officekit/engines/engine_pdf_security.py:65",
  lede: "Save a copy of a PDF that you can already open with its password.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · enter its existing password if required.",
    sample: [{ name: "Bank-statement-Mar-2026.pdf", meta: "4 pages · 312 KB · password protected" }]
  },
  fields: [
    { id: "password", label: "Password for this PDF", type: "password", help: "The password you use to open it. OfficeKit never guesses passwords." }
  ],
  action: "Unlock PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Bank-statement-Mar-2026_unlocked.pdf",
    meta: "PDF unlocked · It now opens without a password. · 298 KB",
    note: "Your original is unchanged. If the PDF already opens without a password the form says so and offers Protect it instead.",
    copy: false, download: true, reveal: true
  },
  errors: [
    "Incorrect password. Please enter the valid password provided by your bank or institution.",
    "That password is too long for a PDF (127 bytes at most)."
  , "That password didn’t open this PDF. Check caps lock and try again.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_protect",
  src: "index.html:4683, index.html:5138-5150, assets/officekit-slice-pdf-tools.js:2089-2140, app.py:1738",
  lede: "Encrypt a new PDF copy with a password you choose, or restrict printing, copying and editing.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · choose a password you can safely retain.",
    sample: [{ name: "Payroll-Q3.pdf", meta: "6 pages · 1.1 MB" }]
  },
  fields: [
    { id: "mode", label: "Protection", type: "seg", options: ["Password to open", "Restrict only", "Both"], default: "Password to open" },
    { id: "password", label: "New PDF password", type: "password", showIf: { field: "mode", is: "Password to open" },
      help: "Use a strong, unique password. Maximum 127 NFKC-normalized UTF-8 bytes. OfficeKit cannot recover it if lost." },
    { id: "confirm", label: "Confirm new PDF password", type: "password", showIf: { field: "mode", is: "Password to open" } },
    { id: "passwordBoth", label: "Password to open", type: "password", showIf: { field: "mode", is: "Both" } },
    { id: "confirmBoth", label: "Confirm password to open", type: "password", showIf: { field: "mode", is: "Both" } },
    { id: "owner", label: "Owner password (needed to change the restrictions)", type: "password", showIf: { field: "mode", is: "Restrict only" } },
    { id: "ownerConfirm", label: "Confirm owner password", type: "password", showIf: { field: "mode", is: "Restrict only" } },
    { id: "ownerBoth", label: "Owner password (needed to change the restrictions)", type: "password", showIf: { field: "mode", is: "Both" } },
    { id: "ownerConfirmBoth", label: "Confirm owner password", type: "password", showIf: { field: "mode", is: "Both" } },
    { id: "allowPrint", label: "Allow: Printing", type: "toggle", default: true, showIf: { field: "mode", is: ["Restrict only", "Both"] } },
    { id: "allowCopy", label: "Allow: Copying text", type: "toggle", default: false, showIf: { field: "mode", is: ["Restrict only", "Both"] } },
    { id: "allowEdit", label: "Allow: Editing", type: "toggle", default: false, showIf: { field: "mode", is: ["Restrict only", "Both"] } },
    { id: "allowAnnotate", label: "Allow: Comments & forms", type: "toggle", default: false, showIf: { field: "mode", is: ["Restrict only", "Both"] },
      help: "Restrictions alone are not strong protection: many PDF apps ignore them, and anyone can open the file. Add a password to open for anything confidential." }
  ],
  action: "Protect PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Payroll-Q3_protected.pdf",
    meta: "PDF protected · AES-256 encryption · 1.1 MB",
    note: "Remember the password: it can’t be recovered. The password fields are cleared once the copy exists.",
    copy: false, download: true, reveal: true
  },
  errors: ["Passwords do not match.", "Use a different owner password from the password to open.", "Enter the password again to confirm.", "Enter a new password above to match this confirmation.", "Enter an owner password.", "Owner passwords do not match.", "Check the passwords: password to open needs a password, restrict only needs an owner password, and both needs two different passwords.", "Password must be non-empty and within the supported size limit.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_merge",
  src: "index.html:4673, index.html:5568-5580 (acceptPdfSelection), app.py:1822",
  lede: "Combine selected PDFs in the order shown.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: true, min: 2, max: 20,
    zone: PDF_ZONE,
    hint: "Merge accepts 2–20 files (64 MiB total). Original files are never changed.",
    sample: [
      { name: "Lease-agreement.pdf", meta: "12 pages · 2.4 MB" },
      { name: "Inventory-schedule.pdf", meta: "5 pages · 810 KB" },
      { name: "Appendix-B.pdf", meta: "3 pages · 640 KB" }
    ],
    reorder: true
  },
  fields: [],
  action: "Merge PDFs",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Lease-agreement_merged.pdf",
    meta: "3 PDFs merged into 1 · 20 pages · 3.8 MB",
    note: "In the order shown. Your originals are unchanged.",
    copy: false, download: true, reveal: true
  },
  errors: ["Merge accepts no more than 20 PDF files.", "Selected PDF files exceed the 64 MiB processing limit.", "Select between 2 and 20 PDF files to merge.", "Combined PDF inputs exceed the 64 MiB processing limit.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_split",
  src: "index.html:4674, index.html:5112-5115, index.html:5365-5398 (renderPdfSplitGroups), assets/officekit-slice-pdf-tools.js:2000, app.py:1852, app.py:1923",
  lede: "Create named PDFs from non-overlapping page groups in one ZIP, or save only the odd or even pages.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · 2–50 named groups · up to 2,000 selected pages · 64 MiB output cap.",
    sample: [{ name: "Annual-report-2026.pdf", meta: "48 pages · 6.2 MB" }]
  },
  fields: [
    { id: "parity", label: "Split by", type: "seg", options: ["Page ranges", "Odd pages", "Even pages"], default: "Page ranges" },
    { id: "g1name", label: "Output filename", type: "text", default: "cover.pdf", showIf: { field: "parity", is: "Page ranges" } },
    { id: "g1pages", label: "Pages", type: "text", placeholder: "For example: 1-3, 5", showIf: { field: "parity", is: "Page ranges" } },
    { id: "g2name", label: "Output filename", type: "text", default: "appendix.pdf", showIf: { field: "parity", is: "Page ranges" } },
    { id: "g2pages", label: "Pages", type: "text", placeholder: "For example: 1-3, 5", showIf: { field: "parity", is: "Page ranges" },
      help: "Split output will be downloaded together in one ZIP. Use 1-based page numbers and ascending ranges. Pages cannot appear in more than one group. Select up to 2,000 pages total; the ZIP output is capped at 64 MiB. Duplicate or unsafe filenames are rejected." }
  ],
  action: "Create 2 PDFs",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Annual-report-2026_split-pages.zip",
    meta: "2 PDFs created · cover.pdf (pages 1-2), appendix.pdf (pages 41-48) · 1.4 MB",
    note: "They are saved together in one ZIP file. With Odd or Even pages the button reads “Save odd pages” and the result is one PDF.",
    copy: false, download: true, reveal: true
  },
  errors: [INVALID_PDF, "Page group filenames must be unique, ignoring letter case.", "A source page cannot appear in more than one output group.", "No selected page matches the chosen odd or even pages.", "Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.", "A selected page is outside this PDF.", "Page ranges must be in ascending order.", "Correct the page selection to continue.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_compress",
  src: "index.html:4675, index.html:5132, index.html:4869-4872, app.py:1948, officekit/engines/engine_pdf_advanced.py:300",
  lede: "Lossless stream recompression. Image resolution and visual quality are unchanged.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 64 MiB.",
    sample: [{ name: "Site-survey-photos.pdf", meta: "22 pages · 18.4 MB" }]
  },
  fields: [
    { id: "preset", label: "Lossless preset", type: "select", options: ["Fast", "Balanced", "Maximum"], default: "Fast" }
  ],
  action: "Compress PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Site-survey-photos_compressed.pdf",
    meta: "Compressed copy created · 18.4 MB → 18.1 MB, 2% smaller.",
    note: "Lossless output may be smaller or larger than the original. When it is not smaller the card says “This PDF was already well compressed.”",
    copy: false, download: true, reveal: true
  },
  errors: [INVALID_PDF, "The processed PDF exceeds the supported 64 MiB output limit."],
  custom: null
});

SPEC({
  id: "pdf_to_images",
  src: "index.html:4676, index.html:5133-5136, index.html:4876-4880, app.py:2132, officekit/engines/engine_pdf_images.py:187",
  lede: "Render every page locally. Choose resolution and format before exporting.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · all pages export in order to one ZIP.",
    sample: [{ name: "Product-brochure.pdf", meta: "8 pages · 3.6 MB" }]
  },
  fields: [
    { id: "format", label: "Image format", type: "select", options: ["PNG", "JPEG"], default: "PNG" },
    { id: "dpi", label: "Resolution", type: "select", options: ["72 DPI", "150 DPI", "300 DPI"], default: "72 DPI" },
    { id: "quality", label: "JPEG quality (1–100)", type: "number", default: 90, min: 1, max: 100, showIf: { field: "format", is: "JPEG" } }
  ],
  action: "Render pages",
  live: false,
  compute: null,
  result: {
    kind: "files",
    title: "Product-brochure_pages.zip",
    meta: "8 pages saved as images · PNG · 72 DPI · in one ZIP file.",
    items: [
      { name: "page-001.png", meta: "595×842 · 210 KB" },
      { name: "page-002.png", meta: "595×842 · 184 KB" },
      { name: "page-003.png", meta: "595×842 · 196 KB" },
      { name: "page-008.png", meta: "595×842 · 142 KB" }
    ],
    copy: false, download: true, reveal: true
  },
  errors: [INVALID_PDF, "DPI must be a whole number from 36 to 300", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_delete_pages",
  src: "index.html:4679, index.html:5120-5123, index.html:5290-5360 (renderPdfPageManagement), assets/officekit-slice-pdf-tools.js:2015, app.py:1879",
  lede: "Select pages to remove, then review the new PDF before downloading.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 2,000 pages · at least one page must remain.",
    sample: [{ name: "Board-pack-Nov.pdf", meta: "24 pages · 4.1 MB" }]
  },
  fields: [
    { id: "mode", label: "Delete", type: "seg", options: ["By number", "Blank pages"], default: "By number" },
    { id: "blank", label: "Counts as blank", type: "select", options: ["Almost white (specks and scan noise allowed)", "Completely white"], default: "Almost white (specks and scan noise allowed)", showIf: { field: "mode", is: "Blank pages" } }
  ],
  action: "Create PDF without selected pages",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Board-pack-Nov_pages-removed.pdf",
    meta: "Pages deleted · 3 pages removed · 21 pages left. · 3.6 MB",
    note: "Deleting pages creates a new PDF. It is not secure redaction; removed information may still exist in other copies or files.",
    copy: false, download: true, reveal: true
  },
  errors: ["This task accepts one PDF. Choose a single file.", "Page previews could not be rendered.", "At least one page must remain in the PDF.", "Select non-empty PDF files only.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null,
  customNotes: [
    "By number: a thumbnail grid of 24 pages at a time (“Showing 1–24 of 24 pages”, Previous pages / Next pages), each card shows the page image, “Page N” and its size in pt.",
    "Each card has a “Delete this page” toggle that becomes “Keep this page”; marked cards turn red and faded.",
    "Output preview line: “3 pages selected for removal · 21 will remain”; the run stays disabled if every page is marked.",
    "Blank pages: after loading it lists “N blank pages found. Untick a page to keep it.” as ticked chips; the button reads “Delete N pages”."
  ]
});

SPEC({
  id: "pdf_reorder_pages",
  src: "index.html:4680, index.html:5124-5130, index.html:5290-5360, assets/officekit-slice-pdf-tools.js:2083, app.py:1901",
  lede: "Arrange page thumbnails with controls, drag and keyboard shortcuts.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 2,000 pages · mixed page sizes are preserved.",
    sample: [{ name: "Scanned-contract.pdf", meta: "9 pages · 5.3 MB" }]
  },
  fields: [],
  action: "Create reordered PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Scanned-contract_reordered.pdf",
    meta: "Pages reordered · 9 pages in the new order. · 5.3 MB",
    copy: false, download: true, reveal: true
  },
  errors: ["The PDF page count changed while it was being previewed. Select it again.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null,
  customNotes: [
    "Above the grid: text links “Reverse order” and “Reset”.",
    "Thumbnail grid, 24 pages at a time, each card with the page image, “Page N”, its size in pt and ↑ / ↓ move buttons.",
    "Cards can be dragged, or moved with Alt + ↑ / Alt + ↓ when focused. Hint: “Use the arrows, Alt + ↑ / Alt + ↓, or drag pages to change order. Page dimensions are shown in points.”",
    "Output preview line: “9 pages · order preview · output: reordered.pdf”."
  ]
});

SPEC({
  id: "pdf_editor",
  src: "index.html:1952 (#tab-pdf-editor), assets/officekit-pdf-editor.js:52-344",
  lede: "Edit content, review scanned text, annotate and sign a separate PDF. Processing stays on this device.",
  layout: "work",
  tabs: ["Annotate", "Edit", "Sign"],
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: "Edit, annotate or sign a PDF",
    hint: "Drop a PDF here. The original file is never changed.",
    sample: [{ name: "Supplier-agreement.pdf", meta: "14 pages · 2.2 MB" }]
  },
  fields: [],
  action: "Download PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "edited.pdf",
    meta: "14 pages · revision saved",
    note: "Changes applied. The original PDF is unchanged.",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose a PDF smaller than 64 MiB.", "Eraser removes annotations only. Original content is unchanged."],
  custom: "pdf-editor",
  customNotes: [
    "Head row (in the 42 px tool bar): file name and “14 pages”, links Replace… and Close; at the right an Object picker (“Select annotation or content”, select tools only), Page number field “of 14”, and Zoom (Fit width, Fit page, 50%–400%).",
    "Toolbar: mode toggle Annotate / Edit / Sign, then that mode’s tools, then Undo (⌘Z) and Redo (⇧⌘Z). Annotate: Select, Pen, Highlight, Text, Shapes, Eraser, Pan. Edit: Edit text, Edit images, Add text, Add image, Recognise scanned text. Sign: Signature appearance, Sign with certificate.",
    "Work area: page thumbnails rail on the left, the page in the middle (drag on the page to place), settings panel on the right only for tools that have settings.",
    "Settings panel: Shapes picks Rectangle, Circle, Line, Arrow or Text callout; text tools have Text and Text size (6–120); style has Colour (#185c89), Outline colour, Line width (1–24), Outline width (0–24); “Place by coordinates” (X, Y, Width, Height in PDF points).",
    "Selecting existing text shows a text box, Replacement font (12 built-in fonts, matched to the original) and Text size; an image shows Replacement image, Rotate image, Crop image and Delete selected. Any change turns the primary into “Apply edit”.",
    "Recognise scanned text: Installed OCR language (eng) and Output (Editable reconstruction / Searchable text layer); primary “Recognise this page”, then each region shows the scan crop and editable text, a review tick, and primary “Apply reviewed text”.",
    "Sign with certificate: Certificate source (Certificate file .p12 / .pfx or USB DSC token), certificate password, Visible signature (drag on the page), Reason (optional), link “Check existing signatures”; primary goes Read certificates → Sign PDF → Download PDF, with a Signature verification panel (integrity, trust, revocation, timestamp).",
    "Bottom bar: status line (with Cancel while a job runs) and exactly one primary action, normally “Download PDF” (saves edited.pdf)."
  ]
});

SPEC({
  id: "pdf_table_extractor",
  src: "index.html:4677, index.html:4760-4826 (renderPdfTableOptions), index.html:5617-5629, app.py:2032, app.py:2047",
  lede: "Preview selectable text tables, then export one table to CSV, legacy XLS or XLSX.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 50 pages, 40 tables and 64 MiB. Scanned pages and unruled layouts are not reconstructed.",
    sample: [{ name: "Price-list-2026.pdf", meta: "6 pages · 420 KB" }]
  },
  fields: [],
  action: "Find tables",
  live: false,
  compute: null,
  result: {
    kind: "table",
    title: "3 tables found · Page 2 · Table 1 · 42 rows · 4 columns",
    columns: ["Code", "Item", "Unit", "Price"],
    rows: [
      ["A-100", "Steel bracket, small", "each", "2.40"],
      ["A-101", "Steel bracket, large", "each", "3.15"],
      ["A-220", "Hinge, brass", "pair", "6.80"],
      ["B-014", "Wood screw 4×40", "box of 200", "9.95"],
      ["B-015", "Wood screw 5×60", "box of 100", "8.50"]
    ],
    note: "Showing 6 of 42 rows · 4 columns · source cell text is preserved. Values stay text; inspect the preview before export.",
    copy: true, download: true, reveal: false
  },
  errors: ["No selectable PDF tables were found. Scanned-page OCR is not included in this export.", "No selectable tables were found. Scanned-page OCR and unruled-layout reconstruction are not supported in this export.", "Choose a PDF file.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null,
  customNotes: [
    "After Find tables a radio list “3 tables found · choose one” shows “Page 2 · Table 1 · 42 rows · 4 columns” per table; the first is selected.",
    "Copy table copies it as tab-separated text; Download offers CSV, XLS or XLSX, named Price-list-2026_page_02_table_01."
  ]
});

SPEC({
  id: "pdf_text_extract",
  src: "index.html:4678, index.html:5117-5119, index.html:5630-5645, app.py:2079, officekit/engines/engine_pdf_text.py:63",
  lede: "Extract selectable text in page order and download it as TXT or Markdown.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 50 pages, 64 MiB and 8 MiB of output. Scanned image pages are reported; OCR is not included.",
    sample: [{ name: "Tenancy-guide.pdf", meta: "5 pages · 760 KB" }]
  },
  fields: [
    { id: "pages", label: "Pages (optional)", type: "text", placeholder: "For example: 1-3, 5", help: "Use page numbers or ascending ranges such as 1-3, 5. A scanned image page has no selectable text; this tool does not run OCR." },
    { id: "format", label: "Download format", type: "select", options: ["Plain text (.txt)", "Markdown (.md)"], default: "Plain text (.txt)" }
  ],
  action: "Extract text",
  live: false,
  compute: null,
  result: {
    kind: "text",
    title: "Tenancy-guide_text.txt",
    meta: "Text extracted · 5 pages · 1,184 words · 7,402 characters · no selectable text on page 4",
    text: "--- Page 1 ---\nA guide for tenants\nThis guide explains your rights and responsibilities while you rent a home.\n\n--- Page 2 ---\nBefore you move in\nCheck the inventory carefully and note any damage in writing.",
    copy: true, download: true, reveal: true
  },
  errors: [RANGE_ERROR, "A selected page is outside this PDF.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_rotate_pages",
  src: "assets/officekit-slice-pdf-tools.js:43, 162-164, 1173-1178, officekit/routes/pdf_tools.py:376",
  lede: "Turn selected pages. Page content is not redrawn; the turn is stored as the page rotation.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 2,000 pages · 64 MiB.",
    sample: [{ name: "Site-plans-scan.pdf", meta: "10 pages · 7.8 MB" }]
  },
  fields: [
    { id: "angle", label: "Turn", type: "select", options: ["90° right", "180°", "90° left"], default: "90° right" },
    { id: "pages", label: "Pages (blank = all)", type: "text", placeholder: "1-3, 5", help: PAGES_HELP }
  ],
  action: "Rotate pages",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Site-plans-scan-rotated.pdf",
    meta: "Pages rotated · 4 pages turned · 7.8 MB",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose a turn of 90°, 180° or 270°.", RANGE_ERROR, "A selected page is outside this PDF.", "Correct the page selection to continue.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_from_images",
  src: "assets/officekit-slice-pdf-tools.js:44, 142-144, 165-169, 916-920, 1179-1186, officekit/routes/pdf_tools.py:391",
  lede: "Combine images into one PDF, one page per image, in the order shown.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".gif", ".bmp"], multiple: true, min: 1, max: 200,
    zone: PDF_ZONE,
    hint: "Choose 1–200 images (PNG, JPEG, WebP, TIFF, GIF, BMP) · 64 MiB total · up to 40 MP each.",
    sample: [
      { name: "Receipt-01.jpg", meta: "3024×4032 · 2.1 MB" },
      { name: "Receipt-02.jpg", meta: "3024×4032 · 1.9 MB" },
      { name: "Receipt-03.png", meta: "1170×2532 · 1.2 MB" }
    ],
    reorder: true
  },
  fields: [
    { id: "pageSize", label: "Page size", type: "select", options: ["A4", "Letter", "Legal", "Same as image"], default: "A4" },
    { id: "orientation", label: "Orientation", type: "select", options: ["Match each image", "Portrait", "Landscape"], default: "Match each image" },
    { id: "fit", label: "Fit", type: "select", options: ["Fit inside margins", "Fill page (crop)", "Actual size (image DPI)"], default: "Fit inside margins" },
    { id: "margin", label: "Margin (0–50 mm)", type: "number", default: 10, min: 0, max: 50, unit: "mm" }
  ],
  action: "Create PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "images.pdf",
    meta: "3 images combined into 1 PDF · 3 pages · 4.6 MB",
    note: "One page per image, in the order shown. Focus a row and press Alt+↑ or Alt+↓ to reorder.",
    copy: false, download: true, reveal: false
  },
  errors: ["Select non-empty PNG, JPEG, WebP, TIFF, GIF or BMP images only.", "Images to PDF accepts no more than 200 images.", "Margin must be a whole number from 0 to 50 mm.", "The images exceed the 64 MiB processing limit.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_watermark",
  src: "assets/officekit-slice-pdf-tools.js:46, 170-183, 1189-1222, officekit/routes/pdf_tools.py:425-455",
  lede: "Stamp text or an image on selected pages of a new copy.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 64 MiB · text up to 200 characters (Latin, Greek and Cyrillic).",
    sample: [{ name: "Draft-proposal.pdf", meta: "11 pages · 1.6 MB" }]
  },
  fields: [
    { id: "kind", label: "Stamp", type: "seg", options: ["Text", "Image"], default: "Text" },
    { id: "text", label: "Text (up to 200 characters)", type: "text", default: "CONFIDENTIAL", showIf: { field: "kind", is: "Text" } },
    { id: "image", label: "Choose image…", type: "text", placeholder: "PNG or JPEG, up to 8 MiB. No image chosen.", showIf: { field: "kind", is: "Image" } },
    { id: "position", label: "Position", type: "select", options: ["Center", "Tile", "Top left", "Top center", "Top right", "Bottom left", "Bottom center", "Bottom right"], default: "Center" },
    { id: "opacity", label: "Opacity (5–100%)", type: "number", default: 30, min: 5, max: 100, unit: "%" },
    { id: "fontSize", label: "Font size (8–144 pt)", type: "number", default: 48, min: 8, max: 144, unit: "pt", group: "Details" },
    { id: "angle", label: "Angle (−90 to 90°)", type: "number", default: 35, min: -90, max: 90, unit: "°" },
    { id: "color", label: "Color (#RRGGBB)", type: "text", default: "#B91C1C" },
    { id: "pages", label: "Pages (blank = all)", type: "text", placeholder: "1-3, 5", help: "The watermark is page content, not a security control; it can be edited out." }
  ],
  action: "Add watermark",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Draft-proposal-watermarked.pdf",
    meta: "Watermark added · Draft-proposal-watermarked.pdf · 11 pages · 1.7 MB",
    note: "Preview · page 1 and first landscape page, rendered by the engine as you change settings.",
    copy: false, download: true, reveal: false
  },
  errors: ["Enter 1–200 characters for the watermark text. Control characters are not allowed.", "The watermark image must be 8 MiB or smaller.", "Color must be a #RRGGBB value.", "The text uses characters the bundled font can't draw. Latin, Greek and Cyrillic are supported.", "The preview could not be created. Check the file and settings.", "Enter pages such as 1-3, 5. Ranges must be ascending and not overlap.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_page_numbers",
  src: "assets/officekit-slice-pdf-tools.js:47, 184-195, 1223-1245, officekit/routes/pdf_tools.py:456-482",
  lede: "Add numbers in the page margin of a new copy.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 64 MiB · roman numerals stop at 3,999.",
    sample: [{ name: "Policy-handbook.pdf", meta: "36 pages · 2.9 MB" }]
  },
  fields: [
    { id: "format", label: "Format", type: "select", options: ["1, 2, 3", "Page 1", "Page 1 of N", "i, ii, iii", "I, II, III", "Custom…"], default: "1, 2, 3" },
    { id: "template", label: "Template ({n} and {total} only)", type: "text", default: "Page {n} of {total}", showIf: { field: "format", is: "Custom…" } },
    { id: "start", label: "Start at", type: "number", default: 1, min: 0, max: 9999 },
    { id: "position", label: "Position", type: "select", options: ["Bottom center", "Bottom right", "Bottom left", "Top center", "Top right", "Top left"], default: "Bottom center" },
    { id: "pages", label: "Number these pages (blank = all)", type: "text", placeholder: "1-3, 5" },
    { id: "margin", label: "Margin (0–50 mm)", type: "number", default: 10, min: 0, max: 50, unit: "mm", group: "Details" },
    { id: "fontSize", label: "Font size (6–36 pt)", type: "number", default: 10, min: 6, max: 36, unit: "pt" },
    { id: "countSkipped", label: "Count unnumbered pages", type: "toggle", default: false, help: "Example: with pages 1–2 left out and the box unchecked, page 3 shows “1”." }
  ],
  action: "Add page numbers",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Policy-handbook-numbered.pdf",
    meta: "Page numbers added · 36 of 36 pages numbered · 2.9 MB",
    note: "Preview · pages 1, 2 and the first selected page, rendered by the engine.",
    copy: false, download: true, reveal: false
  },
  errors: ["Use a template with {n} and {total} only, up to 64 characters.", "Roman numbers start at 1 and stop at 3,999.", "Content may sit under the number on pages 1, 2. Move the number or create anyway.", "The preview could not be created. Check the file and settings.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_resize_pages",
  src: "assets/officekit-slice-pdf-tools.js:48, 196-210, 1247-1266, officekit/routes/pdf_tools.py:483",
  lede: "Change page dimensions of a new copy, either scaling content or changing only the canvas.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 64 MiB · custom sizes from 72 to 14,400 pt.",
    sample: [{ name: "US-invoice-letter.pdf", meta: "3 pages · 280 KB" }]
  },
  fields: [
    { id: "preset", label: "New size", type: "select", options: ["A4 (210 × 297 mm)", "A5", "Letter", "Legal", "Tabloid", "Custom"], default: "A4 (210 × 297 mm)" },
    { id: "orientation", label: "Orientation", type: "select", options: ["Keep each page’s", "Portrait", "Landscape"], default: "Keep each page’s" },
    { id: "mode", label: "Content", type: "seg", options: ["Scale to fit", "Change canvas only"], default: "Scale to fit" },
    { id: "width", label: "Width", type: "text", showIf: { field: "preset", is: "Custom" } },
    { id: "height", label: "Height", type: "text", showIf: { field: "preset", is: "Custom" } },
    { id: "unit", label: "Unit", type: "select", options: ["mm", "in", "pt"], default: "mm", showIf: { field: "preset", is: "Custom" } },
    { id: "anchor", label: "Anchor", type: "select", options: ["top left", "top center", "top right", "center left", "center", "center right", "bottom left", "bottom center", "bottom right"], default: "center", showIf: { field: "mode", is: "Change canvas only" } },
    { id: "pages", label: "Pages (blank = all)", type: "text", placeholder: "1-3, 5", help: "Scale to fit shrinks or enlarges content proportionally and centers it. Change canvas keeps content at 100%; trimmed content stays in the file." }
  ],
  action: "Resize pages",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "US-invoice-letter-resized.pdf",
    meta: "Pages resized · Resized copy · 3 pages · 284 KB",
    copy: false, download: true, reveal: false
  },
  errors: ["Custom sizes must be between 72 and 14,400 pt.", "Enter width and height with at most two decimal places.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_grayscale",
  src: "assets/officekit-slice-pdf-tools.js:49, 211-214, 1267-1273, officekit/engines/engine_pdf_grayscale.py:28",
  lede: "Convert colors to gray in a new copy. Keeping text and vectors is the default.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 64 MiB · rasterizing is limited to 100 pages.",
    sample: [{ name: "Quarterly-slides.pdf", meta: "18 pages · 5.4 MB" }]
  },
  fields: [
    { id: "method", label: "Method", type: "select", options: ["Keep text and vectors (recommended)", "Rasterize pages"], default: "Keep text and vectors (recommended)" },
    { id: "dpi", label: "Rasterize resolution", type: "select", options: ["150 DPI", "300 DPI"], default: "150 DPI", showIf: { field: "method", is: "Rasterize pages" },
      help: "Keep text and vectors converts colors and images in place, and text stays selectable. Rasterize turns each page into a gray image: text is no longer selectable and the file may grow." }
  ],
  action: "Convert to grayscale",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Quarterly-slides-grayscale.pdf",
    meta: "Converted to grayscale · 18 pages · 5.1 MB",
    copy: false, download: true, reveal: false
  },
  errors: ["This PDF uses colour features that vector grayscale cannot convert exactly. Use the rasterized option instead; its text will no longer be selectable.", "Rasterized grayscale supports up to 100 pages.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_flatten",
  src: "assets/officekit-slice-pdf-tools.js:50, 215-218, 1274-1293, 1609-1614, officekit/routes/pdf_tools.py:521",
  lede: "Make field values and comments part of the page so they can no longer be edited.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 64 MiB · signed fields need confirmation.",
    sample: [{ name: "Application-form-filled.pdf", meta: "4 pages · 520 KB · 23 fields · 5 annotations" }]
  },
  fields: [
    { id: "scope", label: "Flatten", type: "select", options: ["Forms and annotations", "Forms only", "Annotations only"], default: "Forms and annotations",
      help: "This can’t be undone in the new copy. Fields stop being editable and comments can’t be moved or deleted. Your original stays unchanged." }
  ],
  action: "Flatten PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Application-form-filled-flattened.pdf",
    meta: "PDF flattened · 4 pages · 498 KB",
    note: "If the PDF has a signed signature field, a red warning asks you to tick “I understand the signature will no longer be valid” before it runs.",
    copy: false, download: true, reveal: false
  },
  errors: ["Confirm the signature warning to flatten this PDF.", "XFA forms cannot be flattened by this tool.", "A form field or annotation has no appearance that can be drawn.", "A signed field will lose its signature. Confirm before flattening.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_n_up",
  src: "assets/officekit-slice-pdf-tools.js:51, 219-225, 1323-1344, officekit/routes/pdf_layout.py:332",
  lede: "Place 2, 4, 6 or 9 pages on each sheet of a new PDF.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 2,000 pages · 64 MiB.",
    sample: [{ name: "Training-slides.pdf", meta: "32 pages · 4.8 MB" }]
  },
  fields: [
    { id: "perSheet", label: "Pages per sheet", type: "select", options: ["2", "4", "6", "9"], default: "4" },
    { id: "order", label: "Order", type: "select", options: ["Across, then down", "Down, then across"], default: "Across, then down" },
    { id: "sheet", label: "Sheet size", type: "select", options: ["A4", "Letter", "Same as the first page"], default: "A4" },
    { id: "orientation", label: "Orientation", type: "select", options: ["Automatic", "Portrait", "Landscape"], default: "Automatic" },
    { id: "gap", label: "Gap between pages (0–20 mm)", type: "number", default: 5, min: 0, max: 20, unit: "mm", group: "Details" },
    { id: "borders", label: "Draw a border round each page", type: "toggle", default: false },
    { id: "pages", label: "Pages (blank = all)", type: "text", placeholder: "1-3, 5" }
  ],
  action: "Create N-up PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Training-slides-n-up.pdf",
    meta: "N-up PDF created · 8 sheets · 4.9 MB",
    note: "Preview · the first two sheets, drawn as numbered grids (1 2 / 3 4, 5 6 / 7 8).",
    copy: false, download: true, reveal: false
  },
  errors: ["Gap must be from 0 to 20 mm.", RANGE_ERROR, "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_booklet",
  src: "assets/officekit-slice-pdf-tools.js:52, 226-232, 367-378, 1346-1365, officekit/engines/engine_pdf_layout.py:214-249",
  lede: "Arrange pages two to a sheet so the printed stack folds into a booklet.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 1,000 pages · 64 MiB.",
    sample: [{ name: "Event-programme.pdf", meta: "14 pages · 2.3 MB" }]
  },
  fields: [
    { id: "binding", label: "Binding edge", type: "seg", options: ["Left", "Right"], default: "Left" },
    { id: "sheet", label: "Sheet", type: "select", options: ["A4 landscape", "Letter landscape"], default: "A4 landscape" },
    { id: "printing", label: "Printing", type: "select", options: ["Double-sided printer", "Fronts, then backs (two PDFs in a ZIP)"], default: "Double-sided printer",
      help: "14 pages → 4 sheets, printed on both sides · 2 blank pages added to make a multiple of 4. Fold the printed stack in half and staple along the fold." }
  ],
  action: "Create booklet",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Event-programme-booklet.pdf",
    meta: "Booklet created · 2 blank pages added · 2.4 MB",
    note: "Sheet 1 front shows pages 16 | 1 (16 is blank), back shows 2 | 15. Fronts, then backs gives fronts.pdf and backs.pdf in one ZIP.",
    copy: false, download: true, reveal: false
  },
  errors: ["Booklets support up to 1,000 pages.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_crop_margins",
  src: "assets/officekit-slice-pdf-tools.js:53, 233-240, 1367-1397, officekit/routes/pdf_layout.py:83, 358",
  lede: "Trim white space or fixed margins from the visible page area.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 2,000 pages · 64 MiB.",
    sample: [{ name: "Research-paper-scan.pdf", meta: "16 pages · 3.2 MB" }]
  },
  fields: [
    { id: "mode", label: "Crop", type: "seg", options: ["Detect white space", "Fixed margins"], default: "Detect white space" },
    { id: "keep", label: "Keep a margin of (0–50 mm)", type: "number", default: 3, min: 0, max: 50, unit: "mm", showIf: { field: "mode", is: "Detect white space" } },
    { id: "uniform", label: "Use the same box on all pages", type: "toggle", default: true, showIf: { field: "mode", is: "Detect white space" } },
    { id: "top", label: "Top (mm)", type: "number", default: 10, min: 0, max: 200, showIf: { field: "mode", is: "Fixed margins" } },
    { id: "right", label: "Right (mm)", type: "number", default: 10, min: 0, max: 200, showIf: { field: "mode", is: "Fixed margins" } },
    { id: "bottom", label: "Bottom (mm)", type: "number", default: 10, min: 0, max: 200, showIf: { field: "mode", is: "Fixed margins" } },
    { id: "left", label: "Left (mm)", type: "number", default: 10, min: 0, max: 200, showIf: { field: "mode", is: "Fixed margins" } },
    { id: "pages", label: "Pages (blank = all)", type: "text", placeholder: "1-3, 5",
      help: "Cropping hides the margins; the hidden content stays in the file. To remove content, use Redact in the PDF editor." }
  ],
  action: "Crop margins",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Research-paper-scan-cropped.pdf",
    meta: "Margins cropped · 16 pages cropped · 3.2 MB",
    note: "Content found: 168 × 241 mm across the pages read.",
    copy: false, download: true, reveal: false
  },
  errors: ["The crop would leave less than half an inch of the page. Use smaller margins.", "Each fixed margin must be from 0 to 200 mm.", "These pages look blank, so there is nothing to crop to.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_interleave",
  src: "assets/officekit-slice-pdf-tools.js:54, 241-243, 354-364, 1399-1415, officekit/routes/pdf_layout.py:377",
  lede: "Alternate the pages of two PDFs, for example scanned fronts and backs.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: true, min: 2, max: 2,
    zone: PDF_ZONE,
    hint: "Choose two PDFs: A, then B · 64 MiB total.",
    sample: [
      { name: "Scan-fronts.pdf", meta: "6 pages · 2.8 MB" },
      { name: "Scan-backs.pdf", meta: "6 pages · 2.6 MB" }
    ],
    reorder: true
  },
  fields: [
    { id: "orderB", label: "Order of B", type: "select", options: ["As is", "Reversed (scanned back to front)"], default: "As is" },
    { id: "uneven", label: "When the lengths differ", type: "select", options: ["Add the rest at the end", "Stop at the shorter file"], default: "Add the rest at the end",
      help: "A: Scan-fronts.pdf · B: Scan-backs.pdf. Output order: A1, B1, A2, B2, A3, B3, A4, B4, A5, B5, A6, B6 · 12 pages" }
  ],
  action: "Interleave PDFs",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "interleaved.pdf",
    meta: "PDFs interleaved · 12 pages · 5.4 MB",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose two PDFs: A, then B.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_header_footer",
  src: "assets/officekit-slice-pdf-tools.js:55-58, 244-260, 1417-1436, officekit/routes/pdf_layout.py:389-408",
  lede: "Add text, page numbers, the date or the file name to the top and bottom of each page.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 64 MiB · Latin, Greek and Cyrillic text.",
    sample: [{ name: "Project-report.pdf", meta: "20 pages · 2.7 MB" }]
  },
  fields: [
    { id: "band", label: "Band", type: "seg", options: ["Header", "Footer"], default: "Footer" },
    { id: "hLeft", label: "Left", type: "text", default: "", showIf: { field: "band", is: "Header" } },
    { id: "hCentre", label: "Centre", type: "text", default: "", showIf: { field: "band", is: "Header" } },
    { id: "hRight", label: "Right", type: "text", default: "", showIf: { field: "band", is: "Header" } },
    { id: "fLeft", label: "Left", type: "text", default: "", showIf: { field: "band", is: "Footer" } },
    { id: "fCentre", label: "Centre", type: "text", default: "Page {n} of {total}", showIf: { field: "band", is: "Footer" } },
    { id: "fRight", label: "Right", type: "text", default: "", showIf: { field: "band", is: "Footer" },
      help: "Tokens: {n} page number · {total} page count · {date} today’s date · {file} file name." },
    { id: "dateFormat", label: "Date format", type: "select", options: ["8 Dec 2026", "2026-12-08", "08/12/2026", "12/08/2026"], default: "8 Dec 2026" },
    { id: "range", label: "Pages", type: "select", options: ["All pages", "All pages, skip page 1", "Custom…"], default: "All pages" },
    { id: "pages", label: "Pages to stamp", type: "text", placeholder: "1-3, 5", showIf: { field: "range", is: "Custom…" } },
    { id: "fontSize", label: "Font size (6–36 pt)", type: "number", default: 10, min: 6, max: 36, unit: "pt", group: "Details" },
    { id: "color", label: "Colour (#RRGGBB)", type: "text", default: "#000000" },
    { id: "margin", label: "Margin (0–50 mm)", type: "number", default: 10, min: 0, max: 50, unit: "mm" }
  ],
  action: "Add header & footer",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Project-report-stamped.pdf",
    meta: "Header & footer added · 20 pages · 2.7 MB",
    note: "Preview · the first page in the range, rendered by the engine. If text may cover content the line names the pages to check.",
    copy: false, download: true, reveal: false
  },
  errors: ["Fill at least one header or footer field.", "Each field holds up to 128 characters, with the tokens {n}, {total}, {date} and {file} only.", "The text uses characters the bundled font can't draw. Latin, Greek and Cyrillic are supported.", "This PDF has one page, so there is nothing left after skipping page 1.", "The preview could not be created. Check the file and settings.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_bates",
  src: "assets/officekit-slice-pdf-tools.js:59, 261-274, 414-431, 1438-1467, officekit/routes/pdf_layout.py:410",
  lede: "Number every page across several PDFs in order, with a prefix and an index.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: true, min: 1, max: 50,
    zone: PDF_ZONE,
    hint: "Choose 1–50 PDFs in order · 128 MiB total.",
    sample: [
      { name: "Exhibit-A-correspondence.pdf", meta: "18 pages · 1.9 MB" },
      { name: "Exhibit-B-invoices.pdf", meta: "27 pages · 3.4 MB" },
      { name: "Exhibit-C-minutes.pdf", meta: "12 pages · 880 KB" }
    ],
    reorder: true
  },
  fields: [
    { id: "prefix", label: "Prefix", type: "text", default: "DOC-" },
    { id: "start", label: "Start at", type: "number", default: 1, min: 0, max: 999999999 },
    { id: "digits", label: "Digits", type: "number", default: 6, min: 1, max: 12 },
    { id: "suffix", label: "Suffix", type: "text", default: "" },
    { id: "position", label: "Position", type: "select", options: ["Bottom right", "Bottom centre", "Bottom left", "Top right", "Top centre", "Top left"], default: "Bottom right" },
    { id: "fontSize", label: "Font size (6–24 pt)", type: "number", default: 9, min: 6, max: 24, unit: "pt", group: "Details" },
    { id: "margin", label: "Margin (0–50 mm)", type: "number", default: 8, min: 0, max: 50, unit: "mm" }
  ],
  action: "Number pages",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "bates-numbered.zip",
    meta: "Pages numbered · last number DOC-000057 · 6.3 MB",
    note: "You get a ZIP: each PDF numbered with -bates added to its name, and bates-index.csv listing each file’s first and last number.",
    copy: false, download: true, reveal: false
  },
  errors: ["The last number needs more digits than chosen. Increase the digits.", "Bates numbering accepts no more than 50 PDFs.", "The text uses characters the bundled font can't draw. Latin, Greek and Cyrillic are supported.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_compare",
  src: "assets/officekit-slice-pdf-tools.js:60, 275-276, 1469-1476, 1503-1555, officekit/routes/pdf_layout.py:87-88, 434-460",
  lede: "See what changed between two versions of a PDF, as text or side by side.",
  layout: "form",
  tabs: ["Text changes", "Visual"],
  input: {
    kind: "files", accept: [".pdf"], multiple: true, min: 2, max: 2,
    zone: PDF_ZONE,
    hint: "Choose two PDFs: the old version, then the new one · 64 MiB each.",
    sample: [
      { name: "Contract-v3.pdf", meta: "9 pages · 410 KB" },
      { name: "Contract-v4.pdf", meta: "9 pages · 418 KB" }
    ],
    reorder: true
  },
  fields: [
    { id: "whitespace", label: "Spaces", type: "select", options: ["Compare spaces exactly", "Ignore spaces"], default: "Compare spaces exactly",
      help: "Old: Contract-v3.pdf · New: Contract-v4.pdf. Move a file up or down in the list to swap old and new." }
  ],
  action: "Compare PDFs",
  live: false,
  compute: null,
  result: {
    kind: "diff",
    title: "2 pages changed · 3 lines added · 2 lines removed",
    lines: [
      ["=", "4.1 The Supplier shall deliver the Goods to the Site."],
      ["-", "4.2 Delivery shall take place within 30 days of the order."],
      ["+", "4.2 Delivery shall take place within 21 days of the order."],
      ["=", "4.3 Risk passes to the Buyer on delivery."],
      ["-", "7.1 Either party may end this agreement with 60 days’ notice."],
      ["+", "7.1 Either party may end this agreement with 90 days’ notice."],
      ["+", "7.2 Notice must be given in writing."]
    ],
    note: "Changed pages: Page 3, Page 6. Visual shows old and new pages side by side with changed areas tinted. Download report saves comparison-report.pdf with changed areas highlighted.",
    copy: true, download: true, reveal: false
  },
  errors: ["These PDFs have no selectable text to compare. Use the Visual tab instead.", "The PDFs differ too much to compare line by line. Use the Visual tab instead.", "Select non-empty PDF files only.", "This task accepts one PDF. Choose a single file.", "Selected PDF files exceed the 64 MiB processing limit.", "The PDF file is invalid or the requested operation is unsupported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_from_documents",
  src: "assets/officekit-slice-pdf-tools.js:61, 145-149, 277-282, 1478-1500, officekit/routes/document_pdfs.py:83",
  lede: "Turn a Markdown, text or HTML document into a clean PDF.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".md", ".markdown", ".txt", ".html", ".htm"], multiple: false, min: 0, max: 1,
    zone: PDF_ZONE,
    hint: "Drop a .md, .markdown, .txt, .html or .htm file (4 MiB), or paste text.",
    sample: [{ name: "Onboarding-notes.md", meta: "14 KB" }]
  },
  fields: [
    { id: "text", label: "Or paste text", type: "textarea", placeholder: "# Title\n\nWrite or paste Markdown, plain text or HTML.", help: "Shown only while no file is chosen" },
    { id: "sourceFormat", label: "Pasted text is", type: "select", options: ["Markdown", "Plain text", "HTML"], default: "Markdown" },
    { id: "page", label: "Page", type: "select", options: ["A4", "Letter"], default: "A4" },
    { id: "margin", label: "Margin (10–40 mm)", type: "number", default: 20, min: 10, max: 40, unit: "mm", group: "Details" },
    { id: "fontSize", label: "Font size (9–14 pt)", type: "number", default: 11, min: 9, max: 14, unit: "pt" },
    { id: "pageNumbers", label: "Page numbers", type: "toggle", default: true },
    { id: "toc", label: "Table of contents from the headings", type: "toggle", default: false, help: "Tables and raw HTML are shown as plain text. Links stay as text." }
  ],
  action: "Create PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Onboarding-notes.pdf",
    meta: "PDF created · 5 pages · 96 KB",
    note: "Preview · page 1, rendered by the engine.",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose a non-empty .md, .markdown, .txt, .html or .htm file.", "Pasted text must be 1 MiB or smaller.", "Choose a .md, .txt or .html file, or paste text.", "Choose a Markdown, text or HTML file.", "The document is over the size limit: 4 MiB for a file or 1 MiB of text.", "The text uses characters the bundled font can't draw. Latin, Greek and Cyrillic are supported.", "The processed PDF exceeds the supported 64 MiB output limit.", "The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_odd_even_pages",
  src: "assets/officekit-slice-pdf-tools.js:23 (preset parity odd), 2000-2013, index.html:4874, app.py:1852",
  lede: "Save the odd pages of a PDF as one new PDF, in page order.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · 2–50 named groups · up to 2,000 selected pages · 64 MiB output cap.",
    sample: [{ name: "Duplex-scan.pdf", meta: "30 pages · 9.6 MB" }]
  },
  fields: [
    { id: "parity", label: "Split by", type: "seg", options: ["Page ranges", "Odd pages", "Even pages"], default: "Odd pages",
      help: "Every odd page of the file goes into one new PDF, in page order." }
  ],
  action: "Save odd pages",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Duplex-scan_odd-pages.pdf",
    meta: "Odd pages saved · In one new PDF, in page order. · 15 pages · 4.9 MB",
    copy: false, download: true, reveal: true
  },
  errors: [INVALID_PDF],
  custom: null
});

SPEC({
  id: "pdf_even_pages",
  src: "assets/officekit-slice-pdf-tools.js:28 (preset parity even), 2000-2013, index.html:4874, app.py:1852",
  lede: "Save the even pages of a PDF as one new PDF, in page order.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · 2–50 named groups · up to 2,000 selected pages · 64 MiB output cap.",
    sample: [{ name: "Duplex-scan.pdf", meta: "30 pages · 9.6 MB" }]
  },
  fields: [
    { id: "parity", label: "Split by", type: "seg", options: ["Page ranges", "Odd pages", "Even pages"], default: "Even pages",
      help: "Every even page of the file goes into one new PDF, in page order." }
  ],
  action: "Save even pages",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Duplex-scan_even-pages.pdf",
    meta: "Even pages saved · In one new PDF, in page order. · 15 pages · 4.7 MB",
    copy: false, download: true, reveal: true
  },
  errors: [INVALID_PDF],
  custom: null
});

SPEC({
  id: "pdf_delete_blank_pages",
  src: "assets/officekit-slice-pdf-tools.js:24 (preset deleteMode blank), 2015-2081, officekit/routes/pdf_layout.py:370, index.html:4881",
  lede: "Find blank pages, review them and delete them from a new copy.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 2,000 pages · at least one page must remain.",
    sample: [{ name: "Office-scan-batch.pdf", meta: "40 pages · 12.2 MB" }]
  },
  fields: [
    { id: "mode", label: "Delete", type: "seg", options: ["By number", "Blank pages"], default: "Blank pages" },
    { id: "blank", label: "Counts as blank", type: "select", options: ["Almost white (specks and scan noise allowed)", "Completely white"], default: "Almost white (specks and scan noise allowed)", showIf: { field: "mode", is: "Blank pages" },
      help: "4 blank pages found. Untick a page to keep it. (Page 6, Page 14, Page 22, Page 39)" }
  ],
  action: "Delete 4 pages",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Office-scan-batch_pages-removed.pdf",
    meta: "Pages deleted · 4 pages removed · 36 pages left. · 11.0 MB",
    note: "If every page looks blank the last one stays ticked off, so at least one page remains.",
    copy: false, download: true, reveal: true
  },
  errors: ["No blank pages found. Nothing will be deleted."],
  custom: null,
  customNotes: [
    "After a PDF is chosen it shows “Looking for blank pages…”, then the found pages as ticked chips (“Page 6”, “Page 14”…).",
    "Unticking a chip keeps that page; the button label follows the count (“Delete 3 pages”)."
  ]
});

SPEC({
  id: "pdf_reverse_pages",
  src: "assets/officekit-slice-pdf-tools.js:25 (preset reverse on-load), 1994-1998, 2083-2087, index.html:5266",
  lede: "Put the pages of a PDF in reverse order.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 2,000 pages · mixed page sizes are preserved.",
    sample: [{ name: "Feeder-scan-backwards.pdf", meta: "12 pages · 4.4 MB" }]
  },
  fields: [],
  action: "Create reordered PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Feeder-scan-backwards_reordered.pdf",
    meta: "Pages reordered · 12 pages in the new order. · 4.4 MB",
    copy: false, download: true, reveal: true
  },
  errors: ["The PDF page count changed while it was being previewed. Select it again."],
  custom: null,
  customNotes: [
    "Opens Reorder pages with the order already reversed on the first load: the thumbnail grid starts 12, 11, 10 … 1.",
    "Links “Reverse order” and “Reset” sit above the grid; cards keep ↑ / ↓, drag and Alt + arrow moves."
  ]
});

SPEC({
  id: "pdf_date_stamp",
  src: "assets/officekit-slice-pdf-tools.js:26 (preset stamp date), 1975-1978, 1417-1436, officekit/routes/pdf_layout.py:315",
  lede: "Stamp today's date in the header of each page, in the date format you choose.",
  layout: "form",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, min: 1, max: 1,
    zone: PDF_ZONE,
    hint: "Select one PDF · up to 64 MiB · Latin, Greek and Cyrillic text.",
    sample: [{ name: "Signed-quote.pdf", meta: "3 pages · 350 KB" }]
  },
  fields: [
    { id: "band", label: "Band", type: "seg", options: ["Header", "Footer"], default: "Header" },
    { id: "hLeft", label: "Left", type: "text", default: "", showIf: { field: "band", is: "Header" } },
    { id: "hCentre", label: "Centre", type: "text", default: "", showIf: { field: "band", is: "Header" } },
    { id: "hRight", label: "Right", type: "text", default: "{date}", showIf: { field: "band", is: "Header" },
      help: "Tokens: {n} page number · {total} page count · {date} today’s date · {file} file name." },
    { id: "fLeft", label: "Left", type: "text", default: "", showIf: { field: "band", is: "Footer" } },
    { id: "fCentre", label: "Centre", type: "text", default: "", showIf: { field: "band", is: "Footer" } },
    { id: "fRight", label: "Right", type: "text", default: "", showIf: { field: "band", is: "Footer" } },
    { id: "dateFormat", label: "Date format", type: "select", options: ["8 Dec 2026", "2026-12-08", "08/12/2026", "12/08/2026"], default: "8 Dec 2026" },
    { id: "range", label: "Pages", type: "select", options: ["All pages", "All pages, skip page 1", "Custom…"], default: "All pages" },
    { id: "pages", label: "Pages to stamp", type: "text", placeholder: "1-3, 5", showIf: { field: "range", is: "Custom…" } },
    { id: "fontSize", label: "Font size (6–36 pt)", type: "number", default: 10, min: 6, max: 36, unit: "pt", group: "Details" },
    { id: "color", label: "Colour (#RRGGBB)", type: "text", default: "#000000" },
    { id: "margin", label: "Margin (0–50 mm)", type: "number", default: 10, min: 0, max: 50, unit: "mm" }
  ],
  action: "Add header & footer",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Signed-quote-stamped.pdf",
    meta: "Header & footer added · 3 pages · 352 KB",
    note: "The date is read once from this Mac when the PDF is made: 18 Dec 2026 at the top right of each page.",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose a supported date format.", "This PDF has one page, so there is nothing left after skipping page 1."],
  custom: null
});
})();
