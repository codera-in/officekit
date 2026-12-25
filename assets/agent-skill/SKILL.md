---
name: officekit
description: Run OfficeKit's local tools for PDF, image, text, data-file, calculator, unit, network and PII tasks instead of computing or reading files into context. Use for PDF text/tables, merge/split/compress/protect, watermark/page numbers/compare, image resize/convert/edit, text diff/case/Markdown, CSV/Excel conversion, PII redaction, finance/date/statistics maths, unit/colour conversion, hash/encode/decode.
---

# OfficeKit

Runs on this machine; files never leave it. Use it instead of reading large files into the
conversation or doing arithmetic yourself.

```
{{OFFICEKIT_BIN}} call <group> <action> [--file PATH]... [--params 'JSON']
{{OFFICEKIT_BIN}} help <group>              # every action in the group, one line each
{{OFFICEKIT_BIN}} help <group> <action>     # exact parameters
```

Run `help <group> <action>` before an unfamiliar action. Use `--file` once per input (absolute
path), in the order help gives: `pdf merge` takes several; `pdf compare` takes the old PDF, then the new.
Options that are JSON objects (for example `options` of `pdf watermark`) go inside `--params` as objects.

## Actions

- `calc`: loan-emi, compound-interest, simple-interest, vat-sales-tax, freelance-rate, margin-markup, break-even, depreciation, roi, cagr, percent-of, percentage-change, discount, ages, date-difference, business-days, work-hours, time-zone-convert, time-zones, averages, statistics, fractions, gcd-lcm, quadratic, geometry, math-eval, units-convert, units-all, units-catalog, colors-convert, result-export
- `dev`: devtools, hashes, json-diff, text-diff, text-analysis, text-case, text-transform, line-operations, text-replace, text-extract, markdown-convert, markdown-render, markdown-toc, qr-code, uuids, timestamp-convert, time-zones, rename-plan, data-convert, data-sheets, data-uri-encode, data-uri-decode
- `pdf`: text, tables, tables-export, inspect, page-counts, password-check, merge, split, split-groups, delete-pages, reorder-pages, rotate-pages, resize-pages, images-to-pdf, document-to-pdf, watermark, page-numbers, headers-footers, bates, grayscale, flatten, n-up, booklet, content-boxes, margin-crop, blank-pages, interleave, compare, compare-report, compress, strip-metadata, protect, unlock, to-images, extract-statement, statement-csv, statement-xlsx, statement-xls
- `image`: convert, resize, resize-batch, rendition, rendition-batch, screenshot-edit, collage, contact-sheet, icon-pack, compare, palette, read-text, metadata-report, strip-metadata
- `privacy`: pii-scan, pii-redact
- `system`: info, resources, metrics, network-health, network-ping, network-dns, network-interfaces, startup-items, security-status

## Rules

- Pass **paths**, not contents. File results are saved to the output folder (default
  `~/OfficeKit Output`) and the saved path is printed; originals are never changed. Images a
  result carries (a QR code, a diff image) are saved there too.
- Long text results are saved to a file with a short preview. Read only the part you need.
- Inputs must be in the allowed folders (Documents, Downloads, Desktop, the working directory).
  If a path is refused, ask the user to add its folder in OfficeKit (Settings → AI agents →
  Read from → Change…); do not copy the file elsewhere.
- Redaction is two steps: `privacy pii-scan`, show the user the findings (type, location, masked
  hint), then `privacy pii-redact` with only the ids they approve. If the scan says
  `column_values_skipped: true`, tell the user that names in columns were not searched in a file
  this large, so they are not among the findings.
- Clipboard history, snippets, dictation and transcripts are never available; do not ask the
  user to paste them in.
- A password you pass to `protect`/`unlock` is visible to the model provider; ask first. So are
  photo locations (`image metadata-report` with `include_location`) and local network addresses.
- Paid tools run through the open OfficeKit app. If a call says the app could not be reached or
  a licence is required, ask the user to open OfficeKit (activated) and retry. Each call is
  logged to `~/Library/Logs/OfficeKit/agent.log`.

## Examples

```
{{OFFICEKIT_BIN}} call calc loan-emi --params '{"principal":4000000,"annual_interest_rate":8.5,"tenure_years":20}'
{{OFFICEKIT_BIN}} call pdf text --file ~/Downloads/report.pdf --params '{"page_ranges":"1-3"}'
{{OFFICEKIT_BIN}} call pdf merge --file a.pdf --file b.pdf
{{OFFICEKIT_BIN}} call pdf compare --file old.pdf --file new.pdf --params '{"options":{"whitespace":"ignore"}}'
```
