# Phase D6b: Invoices — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The 8 Invoices entries (Invoices, Proforma invoice, Receipt, Credit note, Purchase order, Packing slip, Expense report, Amount in words) run on 1.0.190's invoice workbench and its `/api/invoice-libraries*` routes, unchanged, so a folder made by 1.0.190 opens as it did. All 8 inventory entries end `real`.

**Architecture:**
- **1.0.190 code, whole, in a private scope** (`scripts/build-app-ui.mjs` `invoiceCodeSource`): `assets/officekit-slice-invoices.js` is the whole workbench: workspace folders (choose, reconnect, restore from backup), the business-profile wizard, documents (eight kinds, drafts with autosave and local draft recovery, issue, void, duplicate, convert, credit notes, receipts from payments), payments and corrections, contacts, items, recurring schedules, reports and CSV, settings (business, design, taxes, currencies, numbering, payment details, workspace & backup) and the live PDF preview. Its view and its flows are one closure (`create(deps)`), so it runs whole, as `invoices-ui.test.mjs` already runs it on a stand-in DOM. The build runs the file and asks its helpers what 1.0.190 answered (money format, status labels, kinds and presets, launcher destinations); a change stops the build by name (`tests/app-invoices.test.mjs`).
- **Its look** (`assets/officekit-slice-invoices.css` + `ui/invoices.css`): the 1.0.190 stylesheet, with its `--ok-*` tokens and the shared classes it relied on (`btn-primary`, `input`, `select`, `textarea`, `modal`) mapped onto the prototype's tokens, so the page reads as the prototype's (cards, chips, 34 px buttons, the accent) in light and dark. The prototype's sample Invoices markup is not used in the real source (it stays in fixture mode for the parity test).
- **`ui/data/invoices.js`** (pure): the deps the workbench is created with (fetch through `OfficeKitApi.url`, the shell's `invoke`, `resultSave` for Download PDF/CSV/backup, localStorage, timers) and the launcher preset for each entry, read from 1.0.190's own `destinations`.
- **`ui/wire/invoices.js`** (real source only): `BESPOKE.invoices` mounts the workbench's screen in the tool page and opens it on entry (not on a re-render, so an edit is never thrown away by a theme change). The entry's preset follows (a new proforma, receipt, credit note, purchase order, packing slip, expense report; Amount in words opens Settings › Invoice design). The page's bar is the workbench's own (Saved in…, New document ▾ / Download PDF + Issue …); the prototype bar is hidden.
- **Licence:** every Invoices entry is paid. A locked or checking Mac shows the lock line and one Activate button and sends nothing: no `/api/invoice-*` request, no `file_selection_open`, no `invoice_library_reconnect`. Activating opens the workbench.
- **Privacy:** invoice records are never logged, toasted or listed on Home/Activity (they are the user's private records; the MCP registry already excludes `/api/invoice-*`).

## Tasks
### D6b-1 Build: 1.0.190's workbench in a private scope
- [ ] `tests/app-invoices.test.mjs` red: the file is used whole; a changed rule (money format, a kind's prefix, a launcher destination, the export) stops the build by name.
- [ ] `invoiceCodeSource(source)` + bundle closure `OfficeKitInvoiceCode` (create, helpers, destinations); `ui/invoices.css` + the 1.0.190 stylesheet in the CSS bundle.
### D6b-2 Pages
- [ ] `ui/data/invoices.js` + Node test (presets per entry, deps shape: fetch URL, download through the save hook, invoke refusal without the shell).
- [ ] `ui/wire/invoices.js`: mount, open on entry, presets, locked/checking gating, ⌘N only on the page.
- [ ] `ui-tests/invoices-real.spec.mjs` (stubbed API + shell): opens empty (no sample), Choose a folder → wizard → documents; locked and checking send nothing; presets per entry; API down shows the error; long names; ≤3 buttons on start, documents, editor; leaving the page and coming back keeps the folder; a theme re-render keeps an open draft.
- [ ] `ui-tests/invoices-backend.spec.mjs` (real API, temp folder registered as a native selection; the API's data dir is the test server's temp `OFFICEKIT_DATA_DIR`): business profile, a client, an invoice with two lines; totals checked; PDF downloaded (bytes start `%PDF`); edited (line changed, total updated, saved to the folder); issued; voided (1.0.190 has no delete: void is how a document is withdrawn); the folder's store holds the record.
### D6b-3 Close
- [ ] Inventory 8 → real, README counts; ledger; morning decisions; progress; parity + motion; `npm test`.
