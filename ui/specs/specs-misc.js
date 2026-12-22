// Per-tool specs: Finance & Documents, Privacy & Security, Ergonomics, System, Audio & Dictation.
// Read from the OfficeKit repo (index.html, assets/*.js, app.py, officekit/engines, officekit/invoices).
// Layout note: assets/officekit-tool-layout.js returns "work" | "calc" | "form" | "wide". Every tab that is not
// pdf-editor/screenshot (work), calculators (calc) or converter/unlocker/dictate (form) is "wide"; that value is used here.

// ---------------------------------------------------------------- Finance & Documents

SPEC({
  id: "bank_statement",
  src: "index.html:2308-2458 (tab-statement), index.html:11240-11380 (renderStatementResults), app.py:410 (/api/extract/statement)",
  lede: "Extract rows from supported bank statement layouts, check the balance movements, then copy or download CSV, XLS or XLSX.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".pdf", ".png", ".jpg", ".jpeg", ".webp", ".csv", ".tsv"],
    multiple: false, max: 1,
    zone: "Choose or drop a supported statement file",
    hint: "PDF (including scans), PNG, JPG, WebP, CSV, TSV · Layout coverage varies · up to 64 MiB",
    sample: [{ name: "Statement-Nov-2026.pdf", meta: "3 pages · 412 KB" }]
  },
  fields: [
    { id: "number_locale", label: "Number format", type: "select", options: ["Automatic", "United States · 1,234.56", "India · 12,34,567.89", "Germany · 1.234,56", "France · 1 234,56"], default: "Automatic" },
    { id: "date_order", label: "Date order", type: "select", options: ["Automatic", "Day / Month / Year", "Month / Day / Year", "Year / Month / Day"], default: "Automatic", help: "Automatic keeps ambiguous amounts unverified and leaves ambiguous dates as written. Choose a format only when you know the statement’s conventions." }
  ],
  action: null,
  live: false,
  compute: null,
  result: {
    kind: "table",
    title: "8 transactions · balance check passed",
    meta: "All balance movements matched · 7 movements checked · 0 rows unchecked · 0 mismatches",
    columns: ["#", "Date", "Description", "Debit (Out)", "Credit (In)", "Balance", "Status"],
    rows: [
      ["1", "01/11/2026", "Opening balance", "", "", "2,450.00", "Starting balance"],
      ["2", "03/11/2026", "Card payment TESCO STORES 3021", "23.10", "", "2,426.90", "Balance matched"],
      ["3", "04/11/2026", "Salary ACME LTD", "", "2,850.00", "5,276.90", "Balance matched"],
      ["4", "05/11/2026", "Direct debit THAMES WATER", "38.50", "", "5,238.40", "Balance matched"],
      ["5", "08/11/2026", "Transfer to savings", "500.00", "", "4,738.40", "Balance matched"],
      ["6", "11/11/2026", "Card payment AMAZON MKTPLACE", "64.99", "", "4,673.41", "Balance matched"],
      ["7", "14/11/2026", "Refund AMAZON MKTPLACE", "", "12.49", "4,685.90", "Balance matched"],
      ["8", "18/11/2026", "Standing order RENT", "1,250.00", "", "3,435.90", "Balance matched"]
    ],
    note: "Amounts have no currency symbol because the source currency is not inferred or converted. A balance check confirms arithmetic only.",
    copy: true, download: true, reveal: false
  },
  errors: [
    "The PDF could not be read. If it is password-protected, unlock it first.",
    "Statement column mapping is invalid."
  ],
  custom: "bank-statement",
  customNotes: [
    "Top of page: Number format and Date order selects (both default Automatic) above the drop zone; the zone has its own \"Choose statement file…\" link. Extraction starts as soon as a file is chosen (no Run button); while it works: \"Analyzing tables, extracting rows & verifying balance checksums...\".",
    "Done card headline: \"{n} transactions · {balance check passed | balance partly checked | balance check found differences | balance not checked}\" with \"Review the table, then copy it or download CSV, XLS or XLSX.\" and a \"Choose another statement\" link.",
    "Reconciliation banner, one of four states: green \"All balance movements matched\", amber \"Some balance rows could not be checked\", red \"A balance mismatch needs review\", grey \"Balance math could not be verified\"; under it three counts: movements checked · rows unchecked · mismatches.",
    "Table columns: #, Date, Description, Debit (Out), Credit (In), Balance, Status. Status pill per row: Starting balance (grey), Balance matched (green), Mismatch (red row), Not checked / Amount not detected (amber row).",
    "If rows with more than one date were dropped, an amber note \"These source rows were not counted as transactions…\" with a \"Review excluded rows\" disclosure.",
    "Action bar (3 buttons): \"Review & correct\", Copy, Download (format menu CSV / XLS / XLSX). Review & correct opens \"Correct extracted transactions\": editable rows, \"Add transaction\", a \"Map source columns\" disclosure (Date, Description, Debit, Credit, Amount, Balance → \"Re-read & recalculate\"), then Cancel / \"Recheck and apply\".",
    "Footnote: long dates and descriptions show a two-line preview and expand; exports keep complete values."
  ]
});

SPEC({
  id: "invoice_manager",
  src: "assets/officekit-slice-invoices.js:1-140 (KINDS, NEW_MENU, PRESETS), :583-670 (home), :790-830 (editor), :1130-1160 (issued), officekit/invoices/domain.py:85 (calculate_totals)",
  lede: "Invoices, quotes, receipts, credit notes, purchase orders, packing slips and expense reports from your business profile, with a live PDF preview.",
  layout: "wide",
  tabs: ["Documents", "Contacts", "Items", "Recurring", "Reports"],
  input: { kind: "form" },
  fields: [
    { id: "kind", label: "Document type", type: "select", options: ["Invoice", "Quote", "Proforma invoice", "Receipt", "Credit note", "Purchase order", "Packing slip", "Expense report"], default: "Invoice" },
    { id: "client", label: "Bill to", type: "text", placeholder: "Choose a client", default: "Harbour & Finch Ltd" },
    { id: "due", label: "Due", type: "select", options: ["On receipt", "In 7 days", "In 14 days", "In 30 days", "On a date…"], default: "In 14 days" },
    { id: "currency", label: "Currency", type: "select", options: ["USD — US dollar", "EUR — Euro", "GBP — British pound", "JPY — Japanese yen", "INR — Indian rupee", "CAD — Canadian dollar", "AUD — Australian dollar", "CHF — Swiss franc", "AED — UAE dirham", "SGD — Singapore dollar", "CNY — Chinese yuan", "KWD — Kuwaiti dinar"], default: "USD — US dollar" },
    { id: "notes", label: "Notes", type: "textarea" },
    { id: "terms", label: "Payment terms", type: "textarea" }
  ],
  action: "Issue invoice",
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "Draft invoice · Harbour & Finch Ltd",
    items: [["Total USD", "$5,064.00"], ["Subtotal", "$4,220.00"], ["VAT 20%", "$844.00"], ["Website design — phase 2", "1 × $3,200.00"], ["Content editing", "12 × $85.00"]],
    note: "Draft · numbered when issued. Issued invoices can't be edited; void and duplicate to change them.",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose who to bill to save this draft.", "The discount exceeds the invoice subtotal."],
  custom: "invoices",
  customNotes: [
    "Home (Documents tab): header \"Invoices\" with the business-profile switch; four tiles: Outstanding ($8,420.00 · 3 invoices), Overdue ($1,250.00 · 1 · oldest 12 days, red), \"Paid in December\" ($5,300.00 · Payments received), \"Drafts to review\" (2 · 1 from recurring). A tile click filters the list.",
    "Filter chips All, Drafts, Unpaid, Overdue, Paid, Quotes, Credits, Purchasing + search \"Number, client or amount\"; table columns Number, Type, Client, Issued, Due, Amount, Balance, Status (Draft, Issued, Partially paid, Paid, Credited, Overdue, Void, Accepted, Declined, Expired).",
    "Footer: \"Saved in the {library} folder\" and one primary button \"New document ▾\" — menu groups Sell (Invoice, Quote, Proforma invoice, Receipt — cash sale, Credit note), Buy & ship (Purchase order, Packing slip), Spend (Expense report). ⌘N starts an invoice.",
    "Editor: split view, form left and live PDF preview right (\"● Live\"; empty text \"The PDF preview appears here once the draft has a client and a line.\"). Type menu in the head; Bill to + Due (On receipt / In 7 / 14 / 30 days / On a date…); lines table Item, Qty, Rate (+ Unit, Date columns by design); \"+ Discount\" (No discount / Percent / Fixed amount); totals Subtotal, Discount, each tax, \"Total USD\".",
    "Meta line links: \"Issued 18 Dec · {tax profile} · USD · Classic layout · Notes, terms & payment details\" open Issue date, Tax, Currency, Design, Notes, Payment terms. Footer buttons: Download PDF, Issue {type}. Draft autosaves after 400 ms.",
    "Issued document: status chip, timeline, tiles Total / Paid / Balance (Credited when credited), payment form (Bank transfer, Card, Cash, Cheque, UPI, Other) and list; head links Repeat monthly…, Credit note…, Duplicate, Void…; footer Download PDF, Email…, Record $X.",
    "Other tabs: Contacts (client / supplier / both), Items (catalogue), Recurring (Every week / month / quarter / year), Reports (This month / quarter / year / Last year / Custom…; tiles Invoiced, Received, Outstanding, Overdue). Settings sections: Business details, Invoice design, Taxes, Currencies, Numbering, Payment details, Workspace & backup.",
    "Totals maths is the backend's (calculate_totals): line = qty × rate rounded half-up to the currency precision; discount allocated across lines; exclusive, inclusive and compound tax rows."
  ]
});

SPEC({
  id: "invoice_proforma",
  src: "assets/officekit-slice-invoices.js:6, :47 (proforma rule), :59 (PRO- prefix), :1151 (Convert to invoice)",
  lede: "Start a proforma invoice in Invoices, numbered PRO- and convertible to an invoice once issued.",
  layout: "wide",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "kind", label: "Document type", type: "select", options: ["Invoice", "Quote", "Proforma invoice", "Receipt", "Credit note", "Purchase order", "Packing slip", "Expense report"], default: "Proforma invoice" },
    { id: "client", label: "Bill to", type: "text", placeholder: "Choose a client", default: "Lumen Analytics" },
    { id: "valid", label: "Valid until", type: "select", options: ["Today", "In 7 days", "In 14 days", "In 30 days", "On a date…"], default: "In 30 days" }
  ],
  action: "Issue proforma invoice",
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "PRO-0007 · Lumen Analytics",
    items: [["Total USD", "$2,400.00"], ["Valid until", "17 Jan 2027"], ["Annual analytics licence", "1 × $2,400.00"]],
    note: "After it is issued, Convert to invoice drafts the invoice: \"Invoice drafted from the proforma invoice.\"",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose who to bill to save this draft."],
  custom: "invoices",
  customNotes: [
    "Opens the Invoices editor with the type already set to Proforma invoice (same editor as Invoices: Bill to, lines, totals, live PDF preview).",
    "Second date is \"Valid until\" (defaults to 30 days after the issue date) instead of Due.",
    "Numbered with the Proforma prefix, default PRO-, when issued (draft shows \"Draft · numbered when issued\").",
    "Issued proforma footer: Download PDF, Email…, \"Convert to invoice\" (primary). A quote can also be converted to a proforma from its head link \"Proforma invoice\".",
    "Footer of the draft: Download PDF, Issue proforma invoice."
  ]
});

SPEC({
  id: "invoice_receipt",
  src: "assets/officekit-slice-invoices.js:7, :48 (receipt rule), :847 (receiptFields), :1204-1206 (receipt from a payment)",
  lede: "Start a cash-sale receipt in Invoices, or make one from a payment recorded on an invoice.",
  layout: "wide",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "kind", label: "Document type", type: "select", options: ["Invoice", "Quote", "Proforma invoice", "Receipt", "Credit note", "Purchase order", "Packing slip", "Expense report"], default: "Receipt" },
    { id: "client", label: "Received from", type: "text", placeholder: "Choose a client", default: "Corner Café" },
    { id: "paid_on", label: "Paid on", type: "date" },
    { id: "method", label: "Payment method", type: "select", options: ["Not stated", "Bank transfer", "Card", "Cash", "Cheque", "UPI", "Other"], default: "Not stated" }
  ],
  action: "Issue receipt",
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "REC-0019 · Corner Café",
    items: [["Total USD", "$180.00"], ["Paid on", "18 Dec"], ["Payment method", "Cash"], ["Coffee beans 1 kg", "6 × $30.00"]],
    note: "A receipt made from a payment is linked to it: the payment row then shows \"Receipt REC-0019\".",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose who to bill to save this draft."],
  custom: "invoices",
  customNotes: [
    "Opens the Invoices editor with type Receipt: the party field reads \"Received from\", the second date is \"Paid on\", plus a \"Payment method\" select (Not stated, Bank transfer, Card, Cash, Cheque, UPI, Other).",
    "Numbered with the Receipt prefix, default REC-.",
    "From an issued invoice: each recorded payment row has a \"Receipt\" link that drafts a receipt for that payment (message \"Receipt REC-… for the payment.\"); once made the link reads \"Receipt REC-…\" and opens it. One receipt per payment.",
    "Receipts count in the Paid group on the home list.",
    "Footer: Download PDF, Issue receipt."
  ]
});

SPEC({
  id: "invoice_credit_note",
  src: "assets/officekit-slice-invoices.js:8, :49 (credit_note rule), :830-846 (creditSource, creditFields), officekit/invoices/domain.py:368-371",
  lede: "Credit part or all of an issued invoice, capped at its balance, with a printed reason.",
  layout: "wide",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "kind", label: "Document type", type: "select", options: ["Invoice", "Quote", "Proforma invoice", "Receipt", "Credit note", "Purchase order", "Packing slip", "Expense report"], default: "Credit note" },
    { id: "source", label: "For invoice", type: "select", options: ["Choose an issued invoice…", "INV-0041 · Harbour & Finch Ltd · $1,250.00 due", "INV-0039 · Lumen Analytics · $3,870.00 due"], default: "INV-0041 · Harbour & Finch Ltd · $1,250.00 due", help: "Up to $1,250.00, the balance of INV-0041." },
    { id: "reason", label: "Reason (printed)", type: "text", placeholder: "Returned goods, price correction…" }
  ],
  action: "Issue credit note",
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "CN-0004 · Credit for INV-0041",
    items: [["Total USD", "$250.00"], ["INV-0041 balance after credit", "$1,000.00"], ["Reason", "Price correction"]],
    note: "The invoice's balance is its total minus issued credit notes minus payments.",
    copy: false, download: true, reveal: false
  },
  errors: ["The credit note exceeds the invoice balance.", "Choose the issued invoice this credit note is for."],
  custom: "invoices",
  customNotes: [
    "Opens the Invoices editor with type Credit note: instead of Bill to, a \"For invoice\" select lists issued invoices as \"INV-… · client · $balance due\".",
    "Under it: \"Up to $X, the balance of INV-…\" and a \"Reason (printed)\" field (max 280 characters, placeholder \"Returned goods, price correction…\").",
    "Also reachable from an issued invoice with a balance via the head link \"Credit note…\".",
    "Numbered CN- by default. The issued credit note shows \"Credit for INV-… · reason\"; the invoice then shows a Credited tile and status Credited when fully credited.",
    "Voiding an invoice with credit notes is refused: \"Void the credit notes for this invoice before voiding it.\""
  ]
});

SPEC({
  id: "invoice_purchase_order",
  src: "assets/officekit-slice-invoices.js:9, :50 (purchase_order rule), :1152 (Create packing slip)",
  lede: "Start a purchase order to a supplier in Invoices, numbered PO-.",
  layout: "wide",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "kind", label: "Document type", type: "select", options: ["Invoice", "Quote", "Proforma invoice", "Receipt", "Credit note", "Purchase order", "Packing slip", "Expense report"], default: "Purchase order" },
    { id: "supplier", label: "Supplier", type: "text", placeholder: "Choose a supplier", default: "Paperline Supplies" },
    { id: "deliver_by", label: "Deliver by", type: "date", help: "Defaults to 14 days after the issue date" }
  ],
  action: "Issue purchase order",
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "PO-0012 · Paperline Supplies",
    items: [["Total USD", "$636.00"], ["Deliver by", "1 Jan 2027"], ["A4 copy paper, box of 5 reams", "12 × $38.00"], ["Toner cartridge, black", "2 × $90.00"]],
    note: "Once issued, Create packing slip drafts a packing slip from it.",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose a supplier to save this draft."],
  custom: "invoices",
  customNotes: [
    "Opens the Invoices editor with type Purchase order: party field \"Supplier\" (contacts with role Supplier or Client and supplier), second date \"Deliver by\" (default +14 days).",
    "Lines and totals as an invoice (Item, Qty, Rate), live PDF preview.",
    "Numbered PO- by default; listed under the Purchasing chip.",
    "Issued purchase order footer: Download PDF, Email…, \"Create packing slip\" (primary) → \"Packing slip drafted from the purchase order.\""
  ]
});

SPEC({
  id: "invoice_packing_slip",
  src: "assets/officekit-slice-invoices.js:10, :51 (packing_slip rule: no prices), :850-866 (slipFields, copyLines)",
  lede: "Start a packing slip with ordered and shipped quantities and no prices.",
  layout: "wide",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "kind", label: "Document type", type: "select", options: ["Invoice", "Quote", "Proforma invoice", "Receipt", "Credit note", "Purchase order", "Packing slip", "Expense report"], default: "Packing slip" },
    { id: "customer", label: "Customer", type: "text", placeholder: "Choose the customer", default: "Harbour & Finch Ltd" },
    { id: "ship_date", label: "Ship date", type: "date" },
    { id: "ship_to", label: "Ship to", type: "textarea", help: "Up to 500 characters" }
  ],
  action: "Issue packing slip",
  live: true,
  compute: null,
  result: {
    kind: "table",
    title: "PS-0006 · Harbour & Finch Ltd",
    columns: ["Item", "Ordered", "In this box"],
    rows: [["A4 copy paper, box of 5 reams", "12", "8"], ["Toner cartridge, black", "2", "2"]],
    note: "A packing slip carries quantities only: no prices and no totals block.",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose the customer to save this draft."],
  custom: "invoices",
  customNotes: [
    "Opens the Invoices editor with type Packing slip: party \"Customer\", second date \"Ship date\", a \"Ship to\" textarea.",
    "Line columns are Item, Ordered, \"In this box\" — no Rate, no Amount, no totals block.",
    "Link \"Copy lines from an invoice or purchase order…\" lists issued invoices and purchase orders (\"No issued invoices or purchase orders yet.\" when none); picking one copies descriptions with Ordered = In this box = the source quantity.",
    "Numbered PS- by default."
  ]
});

SPEC({
  id: "invoice_expense_report",
  src: "assets/officekit-slice-invoices.js:11, :52 (expense_report rule), :867 (Reimbursed), :875-878 (Period from/to), :1058 (category subtotals)",
  lede: "Start an expense report for a period with dated, categorised lines and subtotals.",
  layout: "wide",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "kind", label: "Document type", type: "select", options: ["Invoice", "Quote", "Proforma invoice", "Receipt", "Credit note", "Purchase order", "Packing slip", "Expense report"], default: "Expense report" },
    { id: "to", label: "Submitted to", type: "text", placeholder: "Choose who the report is for", default: "Northwind Studio" },
    { id: "period_start", label: "Period from", type: "date" },
    { id: "period_end", label: "Period to", type: "date" },
    { id: "reimbursed", label: "Reimbursed", type: "toggle", default: false }
  ],
  action: "Issue expense report",
  live: true,
  compute: null,
  result: {
    kind: "table",
    title: "EXP-0003 · 1 Dec – 15 Dec",
    columns: ["Description", "Date", "Category", "Amount"],
    rows: [["Train to client site", "02 Dec", "Travel", "$84.00"], ["Hotel, 1 night", "02 Dec", "Travel", "$162.00"], ["Team lunch", "09 Dec", "Meals", "$96.50"], ["Travel subtotal", "", "", "$246.00"], ["Meals subtotal", "", "", "$96.50"], ["Total USD", "", "", "$342.50"]],
    note: "Each line is one amount (no quantity column). Subtotals per category print above the total.",
    copy: false, download: true, reveal: false
  },
  errors: ["Choose who the report is for to save this draft."],
  custom: "invoices",
  customNotes: [
    "Opens the Invoices editor with type Expense report: party \"Submitted to\", two dates \"Period from\" and \"Period to\", a \"Reimbursed\" checkbox.",
    "Line columns: Description, Date, Category (max 40 characters), Amount; quantity is fixed at 1.",
    "Totals block lists a subtotal per category in line order, then the total; printed the same way on the PDF.",
    "Numbered EXP- by default; listed under its own Expense group."
  ]
});

SPEC({
  id: "invoice_amount_in_words",
  src: "assets/officekit-slice-invoices.js:12, :57 (WORDINGS), :1597-1601 (Settings › Invoice design), officekit/invoices/words.py",
  lede: "Print the invoice total in words under the totals, in million and billion or lakh and crore.",
  layout: "wide",
  tabs: null,
  input: { kind: "form" },
  fields: [
    { id: "wording", label: "Amount in words", type: "select", options: ["Off", "Follow the currency", "Million and billion", "Lakh and crore"], default: "Off", help: "Prints after the totals; English only" },
    { id: "currency", label: "Currency", type: "select", options: ["USD", "EUR", "GBP", "JPY", "INR", "CAD", "AUD", "CHF", "AED", "SGD", "CNY", "KWD"], default: "INR" },
    { id: "total", label: "Invoice total", type: "text", default: "12540000.50", help: "Sample total from the open draft" }
  ],
  action: null,
  live: true,
  compute: function (values) {
    // Port of officekit/invoices/words.py amount_in_words.
    const ONES = ["Zero","One","Two","Three","Four","Five","Six","Seven","Eight","Nine","Ten","Eleven","Twelve","Thirteen","Fourteen","Fifteen","Sixteen","Seventeen","Eighteen","Nineteen"];
    const TENS = ["","","Twenty","Thirty","Forty","Fifty","Sixty","Seventy","Eighty","Ninety"];
    const WEST = [[1e12,"Trillion"],[1e9,"Billion"],[1e6,"Million"],[1e3,"Thousand"]], IND = [[1e7,"Crore"],[1e5,"Lakh"],[1e3,"Thousand"]];
    const MAJOR = {USD:["Dollar","Dollars"],CAD:["Dollar","Dollars"],AUD:["Dollar","Dollars"],SGD:["Dollar","Dollars"],EUR:["Euro","Euros"],GBP:["Pound","Pounds"],JPY:["Yen","Yen"],INR:["Rupee","Rupees"],CHF:["Franc","Francs"],AED:["Dirham","Dirhams"],CNY:["Yuan","Yuan"],KWD:["Dinar","Dinars"]};
    const MINOR = {USD:["Cent","Cents"],CAD:["Cent","Cents"],AUD:["Cent","Cents"],SGD:["Cent","Cents"],EUR:["Cent","Cents"],GBP:["Penny","Pence"],INR:["Paisa","Paise"],CHF:["Centime","Centimes"],AED:["Fils","Fils"],CNY:["Fen","Fen"],KWD:["Fils","Fils"]};
    const PREC = {JPY:0,KWD:3}, SYM = {USD:"$",EUR:"€",GBP:"£",JPY:"¥",INR:"₹",CAD:"CA$",AUD:"A$",CHF:"CHF",AED:"AED",SGD:"S$",CNY:"CN¥",KWD:"KWD"};
    const code = values.currency || "INR", p = PREC[code] ?? 2, wording = values.wording || "Off";
    const below = n => { const w = []; if (n >= 100) { w.push(ONES[Math.floor(n / 100)], "Hundred"); n %= 100; } if (n >= 20) { w.push(TENS[Math.floor(n / 10)]); n %= 10; } if (n || !w.length) w.push(ONES[n]); return w; };
    const words = (n, scales) => { let w = []; for (const [size, name] of scales) if (n >= size) { w = w.concat(words(Math.floor(n / size), scales), [name]); n %= size; } if (n || !w.length) w = w.concat(below(n)); return w; };
    const raw = String(values.total ?? "").trim();
    if (!/^\d{1,16}(\.\d+)?$/.test(raw)) return { kind: "kv", items: [["Amount in words", "Enter an amount such as 1250.00"]] };
    const [ip, fp = ""] = raw.split(".");
    let whole = Number(ip), minor = Number((fp + "0".repeat(p + 1)).slice(0, p) || "0");
    if (Number(fp[p] || "0") >= 5) { minor += 1; if (minor >= 10 ** p) { minor = 0; whole += 1; } } // ROUND_HALF_UP
    if (whole > 1e15 || (whole === 1e15 && minor)) return { kind: "kv", items: [["Amount in words", "The amount is outside the supported range."]] };
    const indian = wording === "Follow the currency" ? code === "INR" : wording === "Lakh and crore";
    const scales = indian ? IND : WEST, unit = (names, c) => (c === 1 ? names[0] : names[1]);
    let text = words(whole, scales).concat([unit(MAJOR[code] || [code, code], whole)]).join(" ");
    if (minor) text += " and " + words(minor, scales).concat([unit(MINOR[code] || ["Cent", "Cents"], minor)]).join(" ");
    text += " Only";
    const group = s => indian && s.length > 3 ? s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",") + "," + s.slice(-3) : s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    const shown = SYM[code] + group(String(whole)) + (p ? "." + String(minor).padStart(p, "0") : "");
    return { kind: "kv", items: [["Printed under the total", wording === "Off" ? "Not printed (Amount in words is off)" : text], ["Invoice total", shown]] };
  },
  result: {
    kind: "kv",
    items: [["Printed under the total", "One Crore Twenty Five Lakh Forty Thousand Rupees and Fifty Paise Only"], ["Invoice total", "₹1,25,40,000.50"]],
    note: "Off by default. Follow the currency uses lakh and crore for currencies grouped the Indian way (INR), million and billion otherwise.",
    copy: false, download: false, reveal: false
  },
  errors: ["The amount is outside the supported range."],
  custom: "invoices",
  customNotes: [
    "Not a separate page: opens Invoices › Settings › Invoice design with focus on the \"Amount in words\" select (Off, Follow the currency, Million and billion, Lakh and crore). Saved per design; off by default.",
    "When on, the PDF prints the total in words after the totals, e.g. \"One Thousand Two Hundred Fifty Dollars Only\"; English only.",
    "Unit names per currency: Dollar/Cent, Euro/Cent, Pound/Penny–Pence, Yen, Rupee/Paisa–Paise, Franc/Centime, Dirham/Fils, Yuan/Fen, Dinar/Fils; other codes print the code and Cents.",
    "Rounds half-up to the currency precision (JPY 0, KWD 3, others 2) before spelling; limit 10^15."
  ]
});

// ---------------------------------------------------------------- Privacy & Security

SPEC({
  id: "pdf_metadata_strip",
  src: "index.html:4684 (PDF_TOOL_COPY.metadata), index.html:4886 (done card), app.py:1975 (/api/pdf/metadata)",
  lede: "Remove standard document information and root XMP metadata from a new copy of a PDF.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files", accept: [".pdf"], multiple: false, max: 1,
    zone: "Drop a PDF here",
    hint: "Select one PDF · up to 64 MiB.",
    sample: [{ name: "Lease-agreement.pdf", meta: "12 pages · 2.4 MB" }]
  },
  fields: [],
  action: "Create cleaned PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Lease-agreement_metadata_removed.pdf",
    meta: "12 pages · 2.4 MB",
    note: "Document information and XMP metadata are gone. Some embedded identifiers may remain.",
    copy: false, download: true, reveal: false
  },
  errors: ["The PDF output exceeds the supported size limit."],
  custom: null
});

SPEC({
  id: "image_exif_strip",
  src: "index.html:15424 (destination image-batch batch:strip), assets/officekit-image-batch.js:17-47 (strip step), :171 (Save N photos), :400 (status); beta/web fallback index.html:16038 → converter image_metadata, app.py:674",
  lede: "Save copies of photos without GPS location, camera and phone details; the originals are never changed.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif", ".heic", ".heif"],
    multiple: true, max: 500,
    zone: "Drop photos or a folder here, or choose them",
    hint: "HEIC photos are opened on a Mac. Copies go into a new folder next to the originals.",
    sample: [
      { name: "IMG_0412.HEIC", meta: "4032×3024 · 2.1 MB" },
      { name: "IMG_0413.HEIC", meta: "4032×3024 · 2.3 MB" },
      { name: "IMG_0420.jpg", meta: "4000×3000 · 3.6 MB" }
    ]
  },
  fields: [],
  action: "Save 3 photos",
  live: false,
  compute: null,
  result: {
    kind: "list",
    title: "Saved 3 photos · 8.0 MB → 7.9 MB in “Photos (cleaned)”. Originals unchanged.",
    items: [
      { t: "IMG_0412.HEIC → IMG_0412.HEIC", s: "location & camera info removed" },
      { t: "IMG_0413.HEIC → IMG_0413.HEIC", s: "location & camera info removed" },
      { t: "IMG_0420.jpg → IMG_0420.jpg", s: "location & camera info removed" }
    ],
    note: "GPS location, camera and phone details are left out of the copies.",
    copy: false, download: false, reveal: true
  },
  errors: ["Choosing photos requires the OfficeKit desktop app. No files have been copied."],
  custom: null
});

SPEC({
  id: "pii_redaction",
  src: "index.html:1630-1650 (tab-pii), officekit/engines/engine_pii_redaction.py:30-60 (_PATTERNS), :141-166 (_luhn, _valid_iban), :308-337 (_mask_value, _replace_matches), officekit/engines/pii_span_resolver.py",
  lede: "Review likely personal information in one local file, choose what to hide, then create a separate masked copy.",
  layout: "wide",
  tabs: null,
  input: {
    kind: "files",
    accept: [".txt", ".md", ".csv", ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp", ".gif", ".docx", ".xlsx", ".pptx"],
    multiple: false, max: 1,
    zone: "Choose a file",
    hint: "TXT, MD, CSV, PDF, PNG, JPG/JPEG, WebP, TIFF/TIF, BMP, GIF, DOCX, XLSX and PPTX · up to 64 MiB. English only for now.",
    sample: [{ name: "customer-notes.txt", meta: "7 lines · 246 B" }],
    sampleText: "Customer: Jordan Ellis\nEmail: jordan.ellis@northwind.example\nPhone: +44 20 7946 0958\nCard: 4539 1488 0323 4821\nDate of birth: 14/03/1988\nAddress: 42 Harbour Lane, Bristol BS1 4QA\nNotes: Call back after 3 PM about order 7781."
  },
  fields: [
    { id: "high", label: "Select all detected items", type: "toggle", default: true },
    { id: "possible", label: "Select all possible values", type: "toggle", default: false },
    { id: "mode", label: "How should selected values be hidden?", type: "seg", options: ["Mask · keep a little visible", "Redact · remove completely"], default: "Mask · keep a little visible", help: "Mask: m••••@example.com · default. Redact: replace the selected value with [REDACTED]." }
  ],
  action: "Create masked copy",
  live: false,
  compute: function (values, text) {
    // Port of the regex baseline (_PATTERNS + Luhn/IBAN checks + span resolver + _mask_value). The app also runs an
    // English name/entity detector on top; that part is not ported.
    const P = [
      ["email", "Email address", "high", /(?<![\w.+-])[A-Z0-9.!#$%&'*+\/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+/gid],
      ["ssn", "Social Security number", "high", /(?<!\d)(?!000|666|9\d\d)\d{3}[- ]?(?!00)\d{2}[- ]?(?!0000)\d{4}(?!\d)/gd],
      ["card", "Payment card number", "high", /(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/gd],
      ["iban", "IBAN", "high", /(?<![A-Z0-9])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}(?![A-Z0-9])/gid],
      ["phone", "Phone number", "high", /(?<!\w)\+?\d[\d(). -]{7,}\d(?!\w)/gd],
      ["passport", "Passport number", "high", /\bpassport(?:\s*(?:no\.?|number|#))?\s*[:#-]?\s*([A-Z0-9][A-Z0-9 -]{4,15})/gid],
      ["tax_id", "Tax identifier", "high", /\b(?:tax\s*id|ein|national\s*id|identity\s*(?:no\.?|number))\s*[:#-]?\s*([A-Z0-9][A-Z0-9 -]{4,19})/gid],
      ["person", "Person name", "possible", /\b(?:name|contact|employee|patient|customer|recipient)\s*[:#-]\s*([A-Z][\w'’-]*(?:[ -][A-Z][\w'’-]*){0,3})/gid],
      ["address", "Street address", "possible", /\b(?:home\s+address|mailing\s+address|street\s+address|address)\s*[:#-]\s*([^\r\n]{5,120})/gid],
      ["dob", "Date of birth", "possible", /\b(?:date\s+of\s+birth|birth\s+date|dob)\s*[:#-]?\s*((?:\d{1,4}[\/-]){1,2}\d{1,4}|[A-Z][a-z]+\s+\d{1,2},?\s+\d{4})/gid],
      ["date", "Date · possible birth date", "possible", /(?<!\w)(?:\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}|\d{4}-\d{1,2}-\d{1,2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{4})?)(?!\w)/gid]
    ];
    const luhn = v => { const d = [...v].filter(c => /\d/.test(c)).map(Number); if (d.length < 13 || d.length > 19) return false; let t = 0; const par = d.length % 2; d.forEach((x, i) => { if (i % 2 === par) { x *= 2; if (x > 9) x -= 9; } t += x; }); return t % 10 === 0; };
    const iban = v => { const c = v.replace(/\s/g, "").toUpperCase(); if (c.length < 15 || c.length > 34 || !/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(c)) return false; let r = 0; for (const ch of c.slice(4) + c.slice(0, 4)) for (const dg of (/[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch)) r = (r * 10 + Number(dg)) % 97; return r === 1; };
    const SPEC_RANK = { address: 1, date: 2, dob: 3, person: 3, card: 4, email: 4, iban: 4, passport: 4, phone: 4, ssn: 4, tax_id: 4 };
    const src = String(text || ""), found = [], seen = new Set();
    for (const [type, label, confidence, re] of P) for (const m of src.matchAll(re)) {
      let [s, e] = ["passport", "tax_id", "person", "address", "dob"].includes(type) && m.indices[1] ? m.indices[1] : m.indices[0];
      while (s < e && /\s/.test(src[s])) s++; while (e > s && /\s/.test(src[e - 1])) e--;
      const v = src.slice(s, e), digits = v.replace(/\D/g, "");
      if (!v || v.length > 160 || (type === "card" && !luhn(v)) || (type === "iban" && !iban(v)) || (type === "phone" && (digits.length < 9 || digits.length > 15)) || (type === "ssn" && digits.length !== 9) || seen.has(s + ":" + e)) continue;
      seen.add(s + ":" + e); found.push({ type, label, confidence, s, e, rank: type === "card" || type === "iban" ? 3 : 2 });
    }
    found.sort((a, b) => a.s - b.s || a.e - b.e);
    const groups = []; // pii_span_resolver: overlapping findings become one span labelled by the strongest finding
    for (const f of found) { const g = groups[groups.length - 1]; if (g && f.s < g.e) { g.items.push(f); g.e = Math.max(g.e, f.e); } else groups.push({ s: f.s, e: f.e, items: [f] }); }
    const hits = groups.map(g => { const p = g.items.slice().sort((a, b) => b.rank - a.rank || (SPEC_RANK[b.type] || 0) - (SPEC_RANK[a.type] || 0) || (b.e - b.s) - (a.e - a.s))[0]; return { ...p, s: g.s, e: g.e, value: src.slice(g.s, g.e) }; });
    const mask = (v, k) => {
      if (k === "email" && v.includes("@")) { const i = v.lastIndexOf("@"), l = v.slice(0, i); return l.slice(0, 1) + "•".repeat(Math.max(3, l.length - 1)) + v.slice(i); }
      if (k === "person") return v.replace(/[A-Za-z][A-Za-z'’-]*/g, w => w[0] + "•".repeat(Math.max(2, w.length - 1)));
      if (["phone", "card", "ssn", "iban", "passport", "tax_id"].includes(k)) { const c = [...v], idx = c.map((ch, i) => (/[\p{L}\p{N}]/u.test(ch) ? i : -1)).filter(i => i >= 0); idx.slice(0, -4).forEach(i => { c[i] = "•"; }); return c.join(""); }
      if (k === "dob" || k === "date") return v.length > 4 ? v.slice(0, -4).replace(/\d/g, "•") + v.slice(-4) : "•".repeat(v.length);
      return v.length < 2 ? "" : v[0] + v.slice(1).replace(/\S/g, "•");
    };
    const redact = String(values.mode || "").startsWith("Redact");
    const chosen = hits.filter(h => (h.confidence === "high" ? values.high !== false : values.possible === true));
    let out = src; for (const h of chosen.slice().reverse()) out = out.slice(0, h.s) + (redact ? "[REDACTED]" : mask(h.value, h.type)) + out.slice(h.e);
    const row = h => ({ t: h.label, s: h.value, selected: chosen.includes(h), confidence: h.confidence });
    return { kind: "text", title: "customer-notes-" + (redact ? "redacted" : "masked") + ".txt", meta: `${chosen.length} of ${hits.length} values ${redact ? "redacted" : "masked"}`, text: out,
      detected: hits.filter(h => h.confidence === "high").map(row), possible: hits.filter(h => h.confidence !== "high").map(row) };
  },
  result: {
    kind: "text",
    title: "customer-notes-masked.txt",
    meta: "3 of 6 values masked",
    text: "Customer: Jordan Ellis\nEmail: j•••••••••••@northwind.example\nPhone: +•• •• •••• 0958\nCard: •••• •••• •••• 4821\nDate of birth: 14/03/1988\nAddress: 42 Harbour Lane, Bristol BS1 4QA\nNotes: Call back after 3 PM about order 7781.",
    note: "PDFs are flattened to remove hidden text. Images are saved as PNG. The new file does not change the original.",
    copy: false, download: true, reveal: true
  },
  errors: [
    "Select at least one detected item before creating the redacted copy.",
    "The selected file is empty or exceeds the 64 MiB limit."
  ],
  custom: "pii",
  customNotes: [
    "Import panel: a \"Choose a file\" button, the file summary (\"No file selected\"), and \"Scan for personal information\"; supported-types line and the English-only, heuristic warning.",
    "Review panel, left: \"Selected file\" preview with highlights — solid = Detected · selected by default, dashed = Possible · not selected.",
    "Review panel, right: \"Review detected information\" with a count; checkboxes \"Select all detected items\" (on) and \"Select all possible values\" (off); list \"Detected — High confidence · selected by default\" (email, phone, card, SSN, IBAN, passport, tax ID) and \"Possible matches — Not selected · review before masking\" (person name, street address, date of birth, dates). Each row has its own checkbox, label and value.",
    "Radio \"How should selected values be hidden?\": Mask · keep a little visible (default; card → •••• •••• •••• 4821, name → J••••• E••••, email → j•••@domain, dates keep the year) or Redact · remove completely ([REDACTED]). Link \"Choose another file\".",
    "Action bar: one primary \"Create masked copy\" with the status line (starts \"Choose one file to begin.\").",
    "Output panel: \"Masked copy created\" · file name {stem}-masked.{ext} ({stem}-redacted for Redact; images become .png) · Ready; Download/Show in Finder actions and \"Annotate or mask manually\" (opens the PDF/Screenshot editor).",
    "compute ports only the regex baseline; the real scan also adds English name/entity findings, so the app may list more Possible matches."
  ]
});

SPEC({
  id: "crypto_hashes",
  src: "index.html:2725-2745 (developer tools panel), index.html:12259-12290 (officekitProcessHashes), app.py:2840-2865, officekit/engines/engine_devtools.py:373 + generate_hashes",
  lede: "Calculate MD5, SHA-1, SHA-256, SHA-512 and CRC32 of text, plus HMAC-SHA256 when you give a key.",
  layout: "form",
  tabs: null,
  input: {
    kind: "text",
    placeholder: "Paste text or structured data",
    hint: "Maximum input: 1 MiB UTF-8. Content is not saved or sent to a remote service.",
    sample: "Invoice INV-0042 approved for payment on 12 Dec 2026."
  },
  fields: [
    { id: "operation", label: "Tool and operation", type: "select", options: ["Calculate hashes"], default: "Calculate hashes", help: "The same page also formats JSON/YAML, Base64 and JWT" },
    { id: "secret", label: "HMAC key (optional)", type: "password", placeholder: "Used transiently; never saved", help: "Up to 4,096 UTF-8 bytes" }
  ],
  action: "Calculate hashes",
  live: false,
  compute: null,
  result: {
    kind: "text",
    title: "Result",
    text: "{\n  \"md5\": \"a97d3120bc58bff47931d6bbe3d57259\",\n  \"sha1\": \"0e22ba522a01911a0ed4a3df52d4a25c696b11d5\",\n  \"sha256\": \"bdd78a7ab50daa5a7f9a260a6926318fc3cb249ab7cae317fcf1063206f137eb\",\n  \"sha512\": \"23eb6e95d45f37cf7b8cbd722eb572a3c887badc81fd76b004b8cf317d8ca6e86ea0babe3450c2153ef004a7bc19eebf83d66532207cca627ed44d3a1f7c0c14\",\n  \"crc32\": \"5fb80abe\",\n  \"hmac_sha256\": \"ea5812b767a15c7e98bf3798df342a4b93b7272fdf9a7c29a0c1d59946bbb5dc\"\n}",
    note: "Complete. Input and result remain transient. (Sample HMAC key: team-secret.)",
    copy: true, download: true, reveal: false
  },
  errors: [
    "Text must not exceed 1 MiB UTF-8.",
    "Shorten the HMAC key to 4,096 UTF-8 bytes or fewer, then try again."
  ],
  custom: null
});

SPEC({
  id: "password_generator",
  src: "index.html:1853-1880 (tab-password), index.html:7440-7480 (generate/copy), app.py:2868-2900, officekit/engines/engine_devtools.py:370-530",
  lede: "Create a random password or an easier-to-remember passphrase. Nothing is generated until you ask.",
  layout: "wide",
  tabs: ["Password", "Passphrase"],
  input: { kind: "none" },
  fields: [
    { id: "mode", label: "Secret type", type: "seg", options: ["Password", "Passphrase"], default: "Password" },
    { id: "length", label: "Length", type: "range", min: 12, max: 256, default: 20, help: "Choose 12–256 characters. Lowercase, uppercase and digits are always included.", showIf: { field: "mode", is: "Password" } },
    { id: "symbols", label: "Include symbols", type: "toggle", default: true, help: "Adds common special characters such as ! @ # and %.", showIf: { field: "mode", is: "Password" } },
    { id: "words", label: "Number of words", type: "select", options: ["6 words", "7 words", "8 words", "9 words", "10 words", "11 words", "12 words"], default: "6 words", showIf: { field: "mode", is: "Passphrase" } },
    { id: "separator", label: "Word separator", type: "select", options: ["Space", "Period", "Underscore"], default: "Space", showIf: { field: "mode", is: "Passphrase" } }
  ],
  action: "Generate password",
  live: false,
  compute: function (values) {
    // Same generator and exact entropy as PrivacySecurityEngine (uniform choice, every class present; EFF list for words).
    const rand = n => { const lim = Math.floor(0x100000000 / n) * n, b = new Uint32Array(1); for (;;) { crypto.getRandomValues(b); if (b[0] < lim) return b[0] % n; } };
    const log2Big = n => { const s = n.toString(2).length; return s <= 53 ? Math.log2(Number(n)) : (s - 53) + Math.log2(Number(n >> BigInt(s - 53))); };
    if (values.mode === "Passphrase") {
      // ponytail: a 60-word sample of the bundled EFF large list; the app draws from all 7,776 words.
      const W = "agreeably angelic arguable avenge banknote blurred brink cache carried character clad collar connected cradle crushing dash deflector detector discuss doornail duly eggbeater encrust ergonomic expansion fedora flatness freebee gauging gloss greyhound handcart headband hurler jolliness kosher levitate lyrically marvelous moonshine nutlike overheat panther payphone platypus postal prism rack recliner relearn revolving satchel scrutiny shampoo starlit stowaway subscript swapping tingling trivial vascular".split(" ");
      const count = parseInt(values.words, 10) || 6, sep = { Space: " ", Period: ".", Underscore: "_" }[values.separator] ?? " ";
      const phrase = Array.from({ length: count }, () => W[rand(W.length)]).join(sep);
      return { kind: "kv", items: [["Generated passphrase", phrase], ["Theoretical search space", (count * Math.log2(7776)).toFixed(1) + " bits"]] };
    }
    const length = Math.min(256, Math.max(12, Math.round(Number(values.length) || 20)));
    const classes = ["abcdefghijklmnopqrstuvwxyz", "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "0123456789"];
    if (values.symbols !== false) classes.push("!@#$%^&*()-_=+[]{}<>?");
    const alphabet = classes.join("");
    let pw;
    do { pw = Array.from({ length }, () => alphabet[rand(alphabet.length)]).join(""); } while (!classes.every(c => [...pw].some(ch => c.includes(ch))));
    let valid = 0n; // inclusion-exclusion over missing classes, as password_search_space_bits
    for (let mask = 0; mask < 1 << classes.length; mask++) {
      const excluded = classes.reduce((sum, c, i) => sum + (mask & (1 << i) ? c.length : 0), 0);
      const bits = classes.reduce((n, _, i) => n + (mask >> i & 1), 0);
      valid += (bits % 2 ? -1n : 1n) * BigInt(alphabet.length - excluded) ** BigInt(length);
    }
    return { kind: "kv", items: [["Generated password", pw], ["Theoretical search space", log2Big(valid).toFixed(1) + " bits"]] };
  },
  result: {
    kind: "kv",
    items: [["Generated password", "tV7#qL]m2e{Hx9@pRw4s"], ["Theoretical search space", "127.4 bits"]],
    note: "Generated on this device. It has not been saved.",
    copy: true, download: false, reveal: false
  },
  errors: ["Could not access the clipboard. Check clipboard permission and try again."],
  custom: "password",
  customNotes: [
    "Card \"Create a secret\" with two tabs: Password and Passphrase. The action label follows the tab: \"Generate password\" / \"Generate passphrase\".",
    "Password tab: Length slider + number box (12–256, default 20) and \"Include symbols\" checkbox (on). Symbols are !@#$%^&*()-_=+[]{}<>?.",
    "Passphrase tab: \"Number of words\" (6–12, default 6) and \"Word separator\" (Space, Period, Underscore); note \"Uses the bundled EFF long wordlist (7,776 words). It works offline and never downloads a wordlist.\"",
    "Output box \"Generated password\" / \"Generated passphrase\" with its own Copy and Clear buttons (disabled until something is generated). Copy only when pressed: \"Copied to clipboard. OfficeKit did not save it.\"",
    "Side card \"Theoretical search space — N bits\": estimates possible outputs for the settings; does not measure reuse or exposure. Second card \"Private by default\": secrets never go to recents, favorites, bookmarks or telemetry; clearing the screen does not clear the clipboard.",
    "compute's passphrase draws from a 60-word sample of the EFF list; the bits figure uses the real 7,776-word size."
  ]
});

SPEC({
  id: "pdf_metadata_view",
  src: "index.html:4687 (PDF_TOOL_COPY['metadata-view']), assets/officekit-slice-pdf-tools.js:1498-1660 (INSPECT_TABS, renderJsonReport), :766 (reportStatus), officekit/engines/engine_pdf_inspect.py",
  lede: "Read document properties, pages, fonts, attachments and security settings. Nothing is changed or saved.",
  layout: "wide",
  tabs: ["Document", "Pages", "Fonts", "Attachments", "Security"],
  input: {
    kind: "files", accept: [".pdf"], multiple: false, max: 1,
    zone: "Drop a PDF here",
    hint: "Select one PDF · up to 64 MiB. Values longer than 2,000 characters are shortened. Attachments are listed, never opened.",
    sample: [{ name: "Quarterly-report-Q3.pdf", meta: "24 pages · 5.8 MB" }]
  },
  fields: [],
  action: "Inspect PDF",
  live: false,
  compute: null,
  result: {
    kind: "report",
    title: "PDF inspected",
    meta: "6 of 9 standard fields read · 3 not set",
    sections: [
      { h: "Document information", items: [["Title", "Quarterly report Q3 2026"], ["Author", "Finance team"], ["Subject", "Not set"], ["Keywords", "Not set"], ["Creator", "Microsoft Word"], ["Producer", "macOS Quartz PDFContext"], ["CreationDate", "2026-10-04 09:12"], ["ModDate", "2026-10-06 16:40"], ["Trapped", "Not set"]] },
      { h: "Pages and structure", items: [["Pages", "24"], ["PDF version", "1.7"], ["Page sizes", "24 × 210 × 297 mm"], ["Form fields", "0"], ["Annotations", "3"], ["XFA forms", "No"], ["Encrypted", "No"]] },
      { h: "Fonts", items: [["Helvetica", "Type1 · not embedded · pages 1-24"], ["Calibri", "TrueType · embedded subset · pages 1-24"]] },
      { h: "Attachments", items: [["Q3-figures.xlsx", "48 KB"]] },
      { h: "Security", items: [["Encrypted", "No"], ["Restrictions", "none (not encrypted)"], ["JavaScript present", "No"]] }
    ],
    note: "Attached files are listed by name and size only. OfficeKit never opens them. Nothing is changed or saved.",
    copy: true, download: false, reveal: false
  },
  errors: ["The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

SPEC({
  id: "pdf_restrict_permissions",
  src: "assets/officekit-slice-pdf-tools.js:27 (preset protectMode restrict), :79 (PROTECT_PERMISSIONS), :1946 (default allow print), :2088-2142 (renderProtectMode/Restrictions, protectProblem), index.html:4458-4570, index.html:4869 (done card), app.py:1762",
  lede: "Allow or block printing, copying, editing and comments in a new copy, locked with an owner password.",
  layout: "wide",
  tabs: ["Password to open", "Restrict only", "Both"],
  input: {
    kind: "files", accept: [".pdf"], multiple: false, max: 1,
    zone: "Drop a PDF here",
    hint: "Select one PDF · choose a password you can safely retain.",
    sample: [{ name: "Price-list-2027.pdf", meta: "6 pages · 1.1 MB" }]
  },
  fields: [
    { id: "protection", label: "Protection", type: "seg", options: ["Password to open", "Restrict only", "Both"], default: "Restrict only" },
    { id: "owner", label: "Owner password (needed to change the restrictions)", type: "password" },
    { id: "owner_confirm", label: "Confirm owner password", type: "password" },
    { id: "allow_print", label: "Allow · Printing", type: "toggle", default: true },
    { id: "allow_copy", label: "Allow · Copying text", type: "toggle", default: false },
    { id: "allow_edit", label: "Allow · Editing", type: "toggle", default: false },
    { id: "allow_annotate", label: "Allow · Comments & forms", type: "toggle", default: false }
  ],
  action: "Protect PDF",
  live: false,
  compute: null,
  result: {
    kind: "file",
    title: "Price-list-2027_protected.pdf",
    meta: "6 pages · 1.1 MB",
    note: "It opens without a password; the restrictions need the owner password to change. Restrictions alone are not strong protection: many PDF apps ignore them, and anyone can open the file.",
    copy: false, download: true, reveal: false
  },
  errors: ["Owner passwords do not match.", "Use a different owner password from the password to open."],
  custom: null
});

SPEC({
  id: "pdf_inspect",
  src: "assets/officekit-slice-pdf-tools.js:29 (preset inspectTab fonts), :1499 (INSPECT_TABS), :1646-1660 (Fonts, Attachments, Security), :761 (permissionLines)",
  lede: "List the fonts, attached files, permissions and JavaScript in a PDF without opening attachments.",
  layout: "wide",
  tabs: ["Document", "Pages", "Fonts", "Attachments", "Security"],
  input: {
    kind: "files", accept: [".pdf"], multiple: false, max: 1,
    zone: "Drop a PDF here",
    hint: "Select one PDF · up to 64 MiB. Attachments are listed, never opened.",
    sample: [{ name: "Supplier-contract-signed.pdf", meta: "9 pages · 1.6 MB" }]
  },
  fields: [],
  action: "Inspect PDF",
  live: false,
  compute: null,
  result: {
    kind: "report",
    title: "PDF inspected",
    meta: "Opens on the Fonts tab",
    sections: [
      { h: "Fonts", items: [["ArialMT", "TrueType · embedded subset · pages 1-9"], ["Arial-BoldMT", "TrueType · embedded subset · pages 1, 9"], ["ZapfDingbats", "Type1 · not embedded · pages 9"]] },
      { h: "Attachments", items: [["Schedule-A.docx", "62 KB"], ["signature-log.txt", "2 KB"]] },
      { h: "Security", items: [["Encrypted", "Yes"], ["Printing", "allowed"], ["Copying text", "not allowed"], ["Editing", "not allowed"], ["Comments & forms", "allowed"], ["JavaScript present", "Yes"]] }
    ],
    note: "This PDF contains JavaScript. OfficeKit never runs it. Attached files are listed by name and size only. OfficeKit never opens them.",
    copy: true, download: false, reveal: false
  },
  errors: ["The PDF task could not be completed. Check the file and settings, then try again."],
  custom: null
});

// ---------------------------------------------------------------- System

SPEC({
  id: "system_info",
  src: "index.html:1725-1747 (tab-system), assets/officekit-system-overview.js:136-150 (thisMacRows), :186-195 (summaryText)",
  lede: "See this Mac's model, chip, memory, storage, macOS and uptime; no serial number or user name.",
  layout: "wide",
  tabs: null,
  input: { kind: "live" },
  fields: [],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "This Mac",
    items: [["Model", "MacBook Pro"], ["Chip", "Apple M3 Pro · 12 CPU · 18 GPU cores"], ["Memory", "18 GB"], ["Storage", "494 GB · 176 GB free"], ["macOS", "15.2"], ["Up for", "3 days 4 h"]],
    note: "No serial number, user name or network details are shown or copied.",
    copy: true, download: false, reveal: false
  },
  errors: [],
  custom: "system-monitor",
  customNotes: [
    "Same page as CPU & Memory Overview: \"System overview\" with ⓘ \"Read from this Mac only, while this page is open. Nothing is sent anywhere or kept.\" and \"Live · updates every 2 s while open\". Loads on open; no Load or Refresh button.",
    "Right column card \"This Mac\": Model, Chip (name · N CPU · N GPU cores), Memory, Storage (total · free), macOS, Up for (\"3 days 4 h\", \"5 h 12 min\", \"7 min\"). Footnote: no serial number, user name or network details.",
    "Card \"For this Mac\" · N suggestions / all good: warnings first with one fix-it link, then ticks — e.g. \"Disk has room\", \"No app is using more than a quarter of memory\", \"Ready for on-device dictation\", \"All OfficeKit tools are supported (macOS 15.2 · Apple silicon)\".",
    "One button: \"Copy summary\" — text \"This Mac\" + the rows, then CPU, Memory, Disk, Battery lines; never app names, serials, user names or addresses. Status line \"Read from this Mac · nothing sent\".",
    "Left column holds the four tiles and the app table (see CPU & Memory Overview)."
  ]
});

SPEC({
  id: "system_resources",
  src: "index.html:1725-1747 (tab-system), assets/officekit-system-overview.js:12-19 (TABLE_ROWS 8, DISK_FULL 90%, SORTS), :73-128 (buildTiles), :320-345 (app table, Quit)",
  lede: "Live CPU, memory, disk and battery, with what is using your Mac.",
  layout: "wide",
  tabs: null,
  input: { kind: "live" },
  fields: [],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "stats",
    title: "System overview",
    items: [["CPU", "23% · 48 °C · load 3.2"], ["Memory", "11.4 of 18 GB · Normal pressure · swap 412 MB"], ["Disk", "176 GB free · 64% full"], ["Battery", "82% · On battery · health 94% · 212 cycles"]],
    note: "Live · updates every 2 s while open.",
    copy: true, download: false, reveal: false
  },
  errors: [],
  custom: "system-monitor",
  customNotes: [
    "Four tiles with sparkline/bar: CPU (\"23%\", detail \"48 °C · load 3.2\"), Memory (\"11.4 of 18 GB\", pressure Normal/Warning/Critical · swap), Disk (\"176 GB free\", \"64% full · Free up space\" link to Storage; warns over 90%), Battery (\"82%\", Charging / On power / On battery · health · cycles; hidden on a Mac without one, warns at 15% or less).",
    "\"What's using your Mac\" table, top 8 apps: App (with process count), CPU (mini bar + %), Memory; sort tabs CPU / Memory / Energy. Apps that can be quit show a row action \"Quit\" that confirms \"Quit {app}? Any unsaved changes in {app} may be lost.\"",
    "Sample rows: Safari 7 · 18% · 2.4 GB; Xcode · 11% · 3.1 GB; Slack 4 · 4% · 980 MB; Music · 2% · 310 MB.",
    "Right column: \"For this Mac\" suggestions (e.g. \"Safari is using 4.9 GB of memory\" when one app holds more than a quarter of memory) and the \"This Mac\" card.",
    "One button: \"Copy summary\"; status \"Read from this Mac · nothing sent\"."
  ]
});

SPEC({
  id: "startup_items",
  src: "assets/officekit-startup.js (whole file), assets/officekit-slice-files.js:22, app.py:3313-3322",
  lede: "Background helpers that start when you log in; switch one off or back on without deleting it.",
  layout: "wide",
  tabs: null,
  input: { kind: "none" },
  fields: [],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "list",
    title: "6 items · 4 on",
    items: [
      { t: "Your login" },
      { t: "Dropbox Update · on", s: "com.dropbox.dropboxupdater · Dropbox, Inc." },
      { t: "Zoom Updater · off", s: "us.zoom.updater · Zoom Video Communications" },
      { t: "Adobe Creative Cloud · on", s: "com.adobe.ccxprocess · Adobe Inc." },
      { t: "All users · asks for your password" },
      { t: "Google Updater · on", s: "com.google.GoogleUpdater.wake · Google LLC" },
      { t: "Logitech Options · on", s: "com.logi.optionsplus.updater · Logitech" },
      { t: "Old VPN Helper · off", s: "Its program is missing · Broken" }
    ],
    note: "Switch changes apply at once. Apps that add themselves to Login Items are managed by macOS.",
    copy: false, download: false, reveal: false
  },
  errors: ["The startup items could not be read. Try again."],
  custom: "startup",
  customNotes: [
    "Loads on open (\"Reading startup items…\"); header count \"{n} items · {m} on\". No Load/Refresh and no counted buttons.",
    "Two sections: \"Your login\" (~/Library/LaunchAgents) and \"All users · asks for your password\" (/Library/LaunchAgents). Up to 500 items.",
    "Each row: coloured letter icon, name, sub-line \"label · publisher\" (or \"Its program is missing · Broken\" tag; \" · can’t be switched here\" when not switchable), and a switch \"{name} starts at login\".",
    "The switch moves at once and goes back if macOS refuses; status \"{name} is on/off.\" or \"{name} could not be switched off.\" Nothing is deleted.",
    "Footer hint: \"Apps that add themselves to Login Items are managed by macOS.\" + in-text link \"Open Login Items in System Settings\". Status line default: \"Switch changes apply at once.\"",
    "Empty state: \"No startup items were found. Nothing starts in the background when you log in, apart from macOS itself.\""
  ]
});

SPEC({
  id: "security_check",
  src: "assets/officekit-security.js (whole file), officekit/engines/engine_security_check.py:1-60, app.py:3330",
  lede: "Checks that the protection built into macOS is on and up to date. It doesn’t replace antivirus and changes nothing on its own.",
  layout: "wide",
  tabs: null,
  input: { kind: "none" },
  fields: [],
  action: null,
  live: false,
  compute: null,
  result: {
    kind: "report",
    title: "5 of 6 protections are on. 1 needs attention.",
    meta: "Checked just now · Check again",
    sections: [
      { h: "Protections", items: [
        ["Firewall", "Off · Open Settings"],
        ["FileVault", "On · FileVault is On."],
        ["Gatekeeper", "On · assessments enabled"],
        ["System Integrity Protection", "On"],
        ["XProtect", "Current · version 5287"],
        ["Automatic security updates", "On"]
      ] }
    ],
    note: "Nothing was changed. Reads the protection settings on this Mac; nothing goes over the network.",
    copy: false, download: false, reveal: false
  },
  errors: ["The security status could not be read. Try again."],
  custom: null
});

// ---------------------------------------------------------------- Ergonomics (Settings › Ergonomics, one autosaving page)

SPEC({
  id: "ergonomics_break",
  src: "index.html:15469 (opens Settings › Ergonomics #ergonomics-row-break), assets/officekit-ergonomics.js:8-16 (defaults), :59-66 (STEPS), :141-185 (markup), assets/ergonomics-companion.js:17-60, :195-201",
  lede: "A movement break every so often, with a stretch routine from the animated companion; snooze and quiet hours included.",
  layout: "wide",
  tabs: null,
  input: { kind: "none" },
  fields: [
    { id: "enabled", label: "Move & stretch", type: "toggle", default: false },
    { id: "interval", label: "Every", type: "select", options: ["25 min", "30 min", "45 min", "50 min", "1 hour", "1 h 30 min", "2 hours", "3 hours"], default: "50 min" },
    { id: "duration", label: "Break length", type: "select", options: ["30 s", "1 min", "2 min", "3 min", "5 min", "10 min", "15 min"], default: "2 min" },
    { id: "quiet", label: "Quiet hours", type: "toggle", default: true, help: "From 10:00 PM to 8:00 AM (30-minute steps)" }
  ],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "On · Move & stretch in 37 min · active time only",
    items: [["Companion card", "A little stretch? — Step away and move comfortably for a moment."], ["Buttons", "Start break · Snooze · 5 min"], ["During the break", "Follow me! Reach up high → Lean to the left → Lean to the right → Roll your shoulders (20 s each)"]],
    note: "Snooze is on the reminder itself. Reminders need OfficeKit running.",
    copy: false, download: false, reveal: false
  },
  errors: [],
  custom: "ergonomics-timer",
  customNotes: [
    "Opens Settings › Ergonomics and highlights the row \"Move & stretch\": switch + sentence \"Every [50 min ▾], a [2 min ▾] break with a stretch to follow\". Autosaves; no Save button.",
    "Status line at top: \"On · Rest your eyes in 12 min · Move & stretch in 37 min · active time only\" (or \"Off · switch on a reminder below\"), with text links \"Pause ▾\" (For 1 hour / Until tomorrow / Until I turn it back on) and \"Try one now\".",
    "Minutes are active minutes (keyboard, mouse, trackpad or dictation); while away they hold still. Row \"When I’m away\" is fixed: Always.",
    "Quiet hours row: switch (on) \"From 10:00 PM to 8:00 AM\" with 30-minute step menus. Companion section: corner picker (default Bottom-right) and \"Reduce motion\" switch.",
    "Desktop companion card: title \"A little stretch?\", primary \"Start break\", \"Snooze · 5 min\", ⋯ menu (Pause all · 1 hour). Active break runs \"Follow me!\" steps, 20 s each, with \"m:ss remaining · step n of 4\"."
  ]
});

SPEC({
  id: "ergonomics_eyes",
  src: "index.html:15470 (#ergonomics-row-eyes), assets/officekit-ergonomics.js:10, :59-60 (eyes steps), :163, assets/ergonomics-companion.js:19, :54-58",
  lede: "A look-away reminder at the interval you choose, following the 20-20-20 rule, with a guided eye rest from the companion.",
  layout: "wide",
  tabs: null,
  input: { kind: "none" },
  fields: [
    { id: "enabled", label: "Rest your eyes", type: "toggle", default: false },
    { id: "interval", label: "Every", type: "select", options: ["10 min", "15 min", "20 min", "30 min", "45 min", "1 hour", "1 h 30 min", "2 hours"], default: "20 min" },
    { id: "duration", label: "Look away for", type: "select", options: ["10 s", "20 s", "30 s", "45 s", "1 min", "1 min 30 s", "2 min"], default: "20 s" },
    { id: "quiet", label: "Quiet hours", type: "toggle", default: true, help: "From 10:00 PM to 8:00 AM" }
  ],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "On · Rest your eyes in 12 min · active time only",
    items: [["Companion card", "Give your eyes a little rest? — Look away from your screen into the distance."], ["Buttons", "Start eye rest · Snooze · 5 min"], ["During the rest", "Look far away → Blink slowly → Look side to side"]],
    note: "Snooze is on the reminder itself. Reminders need OfficeKit running.",
    copy: false, download: false, reveal: false
  },
  errors: [],
  custom: "ergonomics-timer",
  customNotes: [
    "Opens Settings › Ergonomics on the row \"Rest your eyes\": switch + \"Every [20 min ▾], look away for [20 s ▾] · the 20-20-20 rule\". Autosaves.",
    "Shares the page's status line (next reminder times), Pause ▾ / Try one now links, Quiet hours, When I’m away (Always) and Companion (corner, Reduce motion).",
    "Companion card: \"Give your eyes a little rest?\" with \"Start eye rest\" and \"Snooze · 5 min\". The rest walks through three steps — Look far away (about 20 feet / 6 m), Blink slowly, Look side to side — each a third of the rest length, 5–10 s.",
    "\"Try one now\" shows a preview (\"Preview · no reminder schedule is changed.\") of the first enabled reminder, eyes by default."
  ]
});

SPEC({
  id: "ergonomics_water",
  src: "index.html:15471 (#ergonomics-row-water), assets/officekit-ergonomics.js:12, :65 (water steps), :165, assets/ergonomics-companion.js:17",
  lede: "A water reminder at the interval you choose, with a bottle-opening companion and snooze.",
  layout: "wide",
  tabs: null,
  input: { kind: "none" },
  fields: [
    { id: "enabled", label: "Have some water", type: "toggle", default: false },
    { id: "interval", label: "Every", type: "select", options: ["30 min", "45 min", "1 hour", "1 h 30 min", "2 hours", "3 hours", "4 hours"], default: "1 hour" },
    { id: "quiet", label: "Quiet hours", type: "toggle", default: true, help: "From 10:00 PM to 8:00 AM" }
  ],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "On · Have some water in 41 min · active time only",
    items: [["Companion card", "Time for a sip? — Have some water when it suits you."], ["Buttons", "Done · Snooze · 5 min"], ["Animation", "Companion opens a large water bottle, drinks, and replaces the cap."]],
    note: "Snooze is on the reminder itself. Reminders need OfficeKit running.",
    copy: false, download: false, reveal: false
  },
  errors: [],
  custom: "ergonomics-timer",
  customNotes: [
    "Opens Settings › Ergonomics on the row \"Have some water\": switch + \"Every [1 hour ▾]\" (30 min to 4 hours). No duration: it is a one-tap reminder.",
    "Companion card: \"Time for a sip?\" / \"Have some water when it suits you.\", primary \"Done\", \"Snooze · 5 min\", ⋯ (Pause all · 1 hour).",
    "Shared page parts: status line, Pause ▾, Try one now, Quiet hours, When I’m away, Companion corner and Reduce motion."
  ]
});

SPEC({
  id: "ergonomics_posture",
  src: "index.html:15473 (#ergonomics-row-posture), assets/officekit-ergonomics.js:13 (posture defaults), :33-38 (motionText), :64 (dwell steps), :166, :296 (Recalibrate), :381",
  lede: "An optional nudge when your head stays tilted down, measured from calibrated AirPods Pro motion on supported Macs.",
  layout: "wide",
  tabs: null,
  input: { kind: "none" },
  fields: [
    { id: "enabled", label: "Head angle (AirPods Pro)", type: "toggle", default: false, help: "Turning on asks you to sit comfortably for a few seconds while your baseline is measured." },
    { id: "dwell", label: "Tilted down for", type: "select", options: ["10 s", "20 s", "30 s", "45 s", "1 min", "1 min 30 s", "2 min"], default: "20 s" }
  ],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "On · Head angle on",
    items: [["Motion status", "Calibrated · Recalibrate"], ["Companion card", "A comfortable reset? — Your head has stayed tilted from your comfortable baseline."], ["Buttons", "Done · Snooze · 5 min"]],
    note: "Calendar and motion data stay on this Mac.",
    copy: false, download: false, reveal: false
  },
  errors: ["Needs AirPods Pro. Compatible AirPods motion is unavailable on this Mac.", "Motion access was denied. Allow OfficeKit motion access in System Settings, then try again."],
  custom: "ergonomics-timer",
  customNotes: [
    "Opens Settings › Ergonomics on the row \"Head angle (AirPods Pro)\": switch + \"A nudge when your head stays tilted down for [20 s ▾].\"",
    "Under the sentence a motion status: permission needed / calibrating (\"Sit comfortably while your baseline is measured.\") / \"Calibrated ·\" with a \"Recalibrate\" link / disconnected / stale / unavailable (\"Needs AirPods Pro…\").",
    "The 5-minute cooldown between nudges exists in settings but has no control on this page.",
    "Companion card: \"A comfortable reset?\" with Done and Snooze · 5 min. Status line shows \"Head angle on\"."
  ]
});

SPEC({
  id: "meeting_countdown",
  src: "index.html:15472 (#ergonomics-row-meeting), assets/officekit-ergonomics.js:14 (meetings defaults), :167, :232-260 (calendarStatus), assets/ergonomics-companion.js:21-22, :185-212",
  lede: "A 30-minute countdown before meetings in your local macOS calendars, with a watch-checking companion.",
  layout: "wide",
  tabs: null,
  input: { kind: "none" },
  fields: [
    { id: "enabled", label: "Meeting countdown", type: "toggle", default: false },
    { id: "scope", label: "Calendars", type: "select", options: ["All calendars", "Chosen calendars"], default: "All calendars" },
    { id: "record", label: "Offer to record calls", type: "toggle", default: false }
  ],
  action: null,
  live: true,
  compute: null,
  result: {
    kind: "kv",
    title: "On · Meeting countdown on",
    items: [["Your next meeting", "Design review · 14:30"], ["Countdown", "12:48 to start"], ["Buttons", "Open Calendar · Hide this meeting"], ["When it starts", "Now · Join (approved video link) or Record this meeting"]],
    note: "Calendar data stays on this Mac.",
    copy: false, download: false, reveal: false
  },
  errors: ["Calendar access is off.", "Meeting countdowns are supported on macOS only."],
  custom: "ergonomics-timer",
  customNotes: [
    "Opens Settings › Ergonomics on the row \"Meeting countdown\": switch + \"A countdown 30 min before meetings in [All calendars ▾ | Chosen calendars] · ☐ offer to record calls\".",
    "Status under it: \"Calendar access allowed.\", \"No meeting in the next 30 minutes.\", \"Calendar access is needed to see upcoming meetings.\" with link \"Allow calendar access\", or \"Calendar access is off.\" with \"Open Privacy settings\".",
    "Chosen calendars shows \"Loading your calendars…\" then a \"Calendars\" checklist with a count.",
    "Companion card: \"Your next meeting\", meeting title, countdown m:ss with \"to start\" (\"Now\" / \"starting\" at the start); primary Open Calendar, or Join when the event has an approved video link, or \"Record this meeting\" when offering to record; quiet link \"Hide this meeting\". No snooze.",
    "With offer to record on, the card can offer \"Coach me\" (Speech Coach live workspace, records nothing)."
  ]
});

// ---------------------------------------------------------------- Audio & Dictation (one page shell, three tools)

SPEC({
  id: "voice_transcription",
  src: "index.html:3086-3150 (tab-dictate), assets/officekit-audio-tools.js:10-25 (VIEWS), :365-440 (recorder, result), index.html:10670-10690 (file transcription), index.html:1328 (Transcript output setting)",
  lede: "Turn speech into text on this Mac, live or from an audio file. Audio is never uploaded.",
  layout: "form",
  tabs: ["Record", "Transcribe a file", "History"],
  input: {
    kind: "record",
    accept: [".wav", ".mp3", ".m4a"],
    hint: "Transcribe a file: WAV, MP3 or M4A · up to 64 MB and five minutes"
  },
  fields: [],
  action: "Start recording",
  live: false,
  compute: null,
  result: {
    kind: "text",
    title: "Transcript",
    meta: "1 min 42 s · 214 words · Saved to History",
    text: "Quick note for the Lisbon trip. Book the hotel near the conference centre for the fourteenth to the seventeenth, check whether the client dinner is on Tuesday or Wednesday, and send Priya the updated slide deck before Friday so she can review the pricing section.",
    note: "English translation appears as a second tab when Transcript output is set to English in Settings › Dictation (Whisper Medium or Large v3).",
    copy: true, download: true, reveal: false
  },
  errors: ["No speech was recognized in this audio file.", "Audio-file transcription is available in the macOS desktop app."],
  custom: "dictation",
  customNotes: [
    "Status line at top: \"Checking speech setup…\" → ready / needs setup, with link \"Dictation settings\". If not ready, \"Steps before you can record\": 1 Download a speech model [Download] with progress, 2 Allow the microphone [Allow] (\"macOS asks once\").",
    "Record tab: big mic tile \"Start recording\" with hint \"Or hold {hotkey} in any app to dictate where you type\" (or a link to turn on \"Hold a key to dictate\"). Recording shows timer 00:00, level bars, \"Live transcript\" (\"Waiting for speech…\"); the bar button becomes \"Stop\" (red).",
    "Transcribe a file tab: \"Transcribe a recording on this Mac.\" with an in-text \"Choose file…\"; \"WAV, MP3 or M4A · up to 64 MB and five minutes\"; plus \"A recorded meeting? Make meeting notes from it in Meeting Notes\".",
    "History tab: list of recent transcripts (recordings, files, dictation from other apps); \"{n} transcripts · stored on this Mac · Kept until you remove them · Change in Settings · Clear all\".",
    "Result: tabs Transcript / English translation (only when a translation came back); editable textarea; meta line \"length · N words · Saved to History\" with links Edit, \"Start a new recording\" (\"Transcribe another file\" for files), Delete; bar buttons Copy and \"Download .txt\".",
    "Related line at the bottom links Meeting Notes (\"record a call and get decisions and action items\") and Speech Coach (\"see how you’re pacing\")."
  ]
});

SPEC({
  id: "meeting_notes",
  src: "assets/officekit-audio-tools.js:16-20 (meeting view), :383-395 (micHint), :400-432 (result tabs), index.html:3101-3105 (What to record), officekit/engines/engine_dictate.py:150-225 (format_meeting_notes), assets/meeting-result.js:24-64",
  lede: "Record or import a meeting and get the transcript, decisions and action items. Nothing leaves this Mac.",
  layout: "form",
  tabs: ["Record", "Import a recording", "Saved meetings"],
  input: {
    kind: "record",
    accept: [".wav", ".mp3", ".m4a"],
    hint: "Import a recording: WAV, MP3 or M4A · up to 64 MB and five minutes"
  },
  fields: [
    { id: "source", label: "What to record", type: "seg", options: ["Microphone + this Mac’s audio", "Microphone only"], default: "Microphone + this Mac’s audio", help: "For calls in Zoom, Meet, Teams… / For a meeting in the room" }
  ],
  action: "Start recording",
  live: false,
  compute: null,
  result: {
    kind: "text",
    title: "Notes",
    meta: "24 min · Saved to Saved meetings",
    text: "# Meeting Notes & Transcript\n**Processed by:** OfficeKit Dictate & Meeting Transcriber\n\n## 📌 Key Discussion Points\n- The beta had 140 sign-ups in the first week.\n- Most support questions were about importing CSV files.\n\n## ✅ Action Items & Next Steps\n- [ ] Dana will draft the onboarding email by Thursday.\n- [ ] Sam needs to fix the CSV import error before the release.\n\n## 🎯 Key Decisions\n- **Decision:** We agreed to move the launch to 12 January.\n\n## 🎙️ Full Transcript\n\n```text\nThe beta had 140 sign-ups in the first week. Most support questions were about importing CSV files. We agreed to move the launch to 12 January. Dana will draft the onboarding email by Thursday. Sam needs to fix the CSV import error before the release.\n```",
    note: "Decisions and action items are picked out of the transcript by keyword rules, not AI.",
    copy: true, download: true, reveal: false
  },
  errors: ["Transcript text cannot be empty.", "No speech was heard"],
  custom: "meeting-notes",
  customNotes: [
    "Record tab: \"What to record\" radio — Microphone + this Mac’s audio (For calls in Zoom, Meet, Teams…; default) / Microphone only (For a meeting in the room). Setup may add step 3 \"Allow this Mac’s audio\" (Screen & System Audio Recording).",
    "Mic tile \"Start the meeting recording\"; hint \"Notes are made when you stop. Decisions and action items are picked out of the transcript.\" or, with a calendar event, \"Your calendar meeting: {title} at 14:30. Its title is used as the note’s name.\" Recording: timer, live transcript, button \"Stop\".",
    "Import a recording tab: same \"Choose file…\" area as Voice Transcription; after transcribing, \"Audio transcribed on this Mac. Making the notes…\".",
    "Saved meetings tab: list of saved notes; empty \"No saved meetings yet. Notes are saved here as soon as a recording stops.\"",
    "Result: tabs Notes / Transcript / Coaching (only for a coached meeting: Pace words/min, Filler words, Corrections table You said / Better / Why). Notes is editable Markdown with sections Key Discussion Points, Action Items & Next Steps (- [ ] items), Key Decisions, Full Transcript. Bar: Copy, \"Download .md\" (\"Download .txt\" on Transcript); links Edit notes, Record another, Delete.",
    "After Stop, a small desktop card tracks steps: Recording saved → Transcript saved (in History) → Writing the notes (about N s), then \"{title} notes saved · 24 min · 2 action items · Saved meetings\" with Open notes / Copy notes; or \"No speech was heard\"."
  ]
});

SPEC({
  id: "speech_coach",
  src: "assets/officekit-audio-tools.js:21-25 (coach view), :40 (COACH_CONTEXTS), :177-195 (paceNote, sessionRow), :823-880 (practice, renderCoach), index.html:3200-3222, index.html:8033-8220, assets/coach-workspace.html",
  lede: "Pace and filler-word cues while you speak, and how you are improving, measured on this Mac.",
  layout: "form",
  tabs: ["Overview", "Sessions"],
  input: { kind: "live" },
  fields: [],
  action: "Start a practice session",
  live: false,
  compute: null,
  result: {
    kind: "stats",
    title: "Overview",
    items: [["Pace", "142 words/min · In range (110–160)"], ["Filler words", "3.1 per 100 words · ↓ 0.8 since the sessions before"], ["Sessions", "9 · Pitch median 168 Hz"]],
    note: "Kept on this Mac: the numbers and a coached meeting's corrections, never the audio.",
    copy: false, download: false, reveal: false
  },
  errors: ["Live pace cues need a prepared local speech model. Download one in Settings › Dictation; microphone audio stays on this Mac."],
  custom: "speech-coach",
  customNotes: [
    "Overview tab: three tiles — Pace (median of last 5 sessions, words/min, note \"In range (110–160)\" / \"Outside your range\" / \"Your range: 110–160\"), Filler words (per 100 words, last 5 sessions; \"Lower is better\" or \"↓ 0.8 since the sessions before\"), Sessions (count, \"Pitch median 168 Hz\").",
    "Trend line \"Filler words per 100 words, last 10 sessions\". Below: status and a retrospective (\"Progress will appear after four comparable sessions…\") and pattern cards, e.g. \"Filler words (um, uh, erm) appeared 14 times in this context. Try a short pause when you notice one.\" with feedback checkboxes.",
    "One button: \"Start a practice session\" ↔ \"Stop practice session\"; status \"Practice session started. The coach window shows your cues; it is not saved as a transcript.\"",
    "Sessions tab: rows with a badge (PRACTICE, MEETING, DICTATION, PRESENTATION, INTERVIEW, CASUAL), title, \"18 Dec, 10:42 · 6 min · 138 wpm · 2.4 fillers per 100 words\"; coached meetings fold \"N corrections\" (said → better). Footer \"Kept on this Mac… never the audio · Clear coach history\".",
    "Live Workspace window (practice): \"Listening · speak naturally\", \"Pace 142 WPM\", Corrections / Transcript, filler row \"um, uh ×N · Filler words · 3.1 per 100 words\", \"Not a mistake\", auto-clear menu (Clear now / After 2, 5, 10 min / Off), Done, Copy corrected.",
    "Grammar and vocabulary suggestions need Apple’s on-device language model (macOS 26); pace and pitch work without it."
  ]
});
