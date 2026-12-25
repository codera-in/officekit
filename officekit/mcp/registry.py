"""Action registry mapping grouped MCP tools onto the shipped OfficeKit API routes.

Every action calls an existing route in-process, so the release profile, request
validation and size limits stay the single source of truth.

This file is the one list every agent consumer reads: the MCP server's tools, the CLI the
skill runs, the agent token's route allow-list (`session.AGENT_ROUTES`), the skill text and
the docs. Every API route must be either an action here or listed in `NOT_FOR_AGENTS` with a
reason; `tests/mcp_tool_coverage_unittest.py` fails until a new route is one or the other.
The default for a new tool is to expose it (AGENTS.md, "AI agent tools").
"""

from dataclasses import dataclass, replace
from fnmatch import fnmatchcase


@dataclass(frozen=True)
class Action:
    method: str
    path: str
    kind: str  # "json" | "query" | "none" | "form"
    # Multipart uploads: "file" (one), "files" (several, in order), or a tuple of named one-file
    # slots filled from the agent's files in order; a slot ending in "?" is optional.
    files: str | tuple[str, ...] | None = None
    hint: str = ""  # extra guidance shown by officekit_help
    mask_matches: bool = False  # replace each match's raw `value` with a partial hint
    summary: str = ""  # one line, listed by `help <group>` and in the skill
    # Form fields that carry JSON, with the model that validates it: "module:Class" when the field is
    # the whole object, "module:Class.field" when it is only that field's value (e.g. a bare list).
    # Imported only when help is asked for.
    options: tuple[tuple[str, str], ...] = ()
    keep_encoded: bool = False  # the encoded data is the result; do not move it to a file

    @property
    def file_slots(self) -> tuple[str, ...]:
        if isinstance(self.files, tuple):
            return self.files
        return (self.files,) if self.files else ()


def _calc(name, summary):
    return Action("POST", f"/api/calculator/{name}", "json", summary=summary)


def _json(path, summary, **extra):
    return Action("POST", path, "json", summary=summary, **extra)


def _get(path, summary):
    return Action("GET", path, "none", summary=summary)


def _form(path, summary, files="file", hint="", **extra):
    return Action("POST", path, "form", files, hint, summary=summary, **extra)


_PDF_TOOLS = "officekit.routes.pdf_tools"
_PDF_LAYOUT = "officekit.routes.pdf_layout"
_IMAGE = "officekit.routes.image"

# Data that may hold secrets the user never handed to an agent: never exposed over MCP.
SENSITIVE_PATH_MARKERS = ("clipboard", "snippet", "history", "transcript", "dictate", "dictation", "recents")


def assert_no_sensitive_actions(groups=None):
    for group_name, group in (GROUPS if groups is None else groups).items():
        for name, action in group["actions"].items():
            if any(marker in action.path.lower() for marker in SENSITIVE_PATH_MARKERS):
                raise ValueError(f"MCP must not expose sensitive data: {group_name}/{name}")


GROUPS = {
    "calc": {
        "description": "Exact calculators (finance, percentages, dates, time zones, statistics, geometry), "
                       "math, unit and colour conversion.",
        "actions": {
            "loan-emi": _calc("loan-emi", "Loan EMI, total interest and schedule"),
            "compound-interest": _calc("compound-interest", "Compound interest growth"),
            "simple-interest": _calc("simple-interest", "Simple interest"),
            "vat-sales-tax": _calc("vat-sales-tax", "Add or remove VAT / sales tax"),
            "freelance-rate": _calc("freelance-rate", "Hourly rate from income goals"),
            "margin-markup": _calc("margin-markup", "Margin and markup"),
            "break-even": _calc("break-even", "Break-even units and revenue"),
            "depreciation": _calc("depreciation", "Asset depreciation schedule"),
            "roi": _calc("roi", "Return on investment"),
            "cagr": _calc("cagr", "Compound annual growth rate"),
            "percent-of": _calc("percent-of", "X percent of Y"),
            "percentage-change": _calc("percentage-change", "Percentage change between values"),
            "discount": _calc("discount", "Price after discount"),
            "ages": _calc("ages", "Age from a date of birth"),
            "date-difference": Action("POST", "/api/calculator/date-differences", "json",
                                      summary="Time between two dates"),
            "business-days": _calc("business-days", "Business days between dates"),
            "work-hours": _calc("work-hours", "Total hours worked from time entries"),
            "time-zone-convert": Action("POST", "/api/calculator/time-zone-conversions", "json",
                                        summary="Convert a date and time between time zones"),
            "time-zones": _get("/api/calculator/time-zones", "List time zone names"),
            "averages": _calc("averages", "Mean, median and other averages"),
            "statistics": _calc("statistics", "Descriptive statistics of numbers"),
            "fractions": _calc("fractions", "Fraction arithmetic"),
            "gcd-lcm": _calc("gcd-lcm", "Greatest common divisor and least common multiple"),
            "quadratic": Action("POST", "/api/calculator/quadratics", "json", summary="Solve a quadratic equation"),
            "geometry": _calc("geometry", "Area, perimeter and volume of shapes"),
            "math-eval": _json("/api/math/eval", "Evaluate a math expression exactly"),
            "units-convert": _json("/api/units/convert", "Convert a value between units"),
            "units-all": _json("/api/units/conversions", "Convert a phrase like '5 km' to every related unit"),
            "units-catalog": _get("/api/units/catalog", "List unit categories and units"),
            "colors-convert": _json("/api/colors/convert", "Convert colours between formats"),
            "result-export": _json("/api/export/result", "Export a calculator result to a file"),
        },
    },
    "dev": {
        "description": "Text, JSON, Markdown, QR, UUID, timestamp, hash and data-file tools.",
        "actions": {
            "devtools": _json("/api/devtools/process", "JSON/YAML format and convert, Base64, URL encode, JWT decode"),
            "hashes": _json("/api/crypto/hashes", "Hashes of text"),
            # No password/passphrase generators: a generated secret would land in the chat transcript.
            "json-diff": _json("/api/developer/json-diffs", "Differences between two JSON documents"),
            "text-diff": _json("/api/developer/text-diffs", "Differences between two texts"),
            "text-analysis": _json("/api/developer/text-analyses", "Word, character and reading-time counts"),
            "text-case": _json("/api/developer/text-case-conversions", "Change text case"),
            "text-transform": _json("/api/developer/text-transformations", "Trim, sort, dedupe and other transforms"),
            "line-operations": _json("/api/developer/line-operations", "Sort, number, dedupe and filter lines"),
            "text-replace": _json("/api/developer/text-replacements", "Find and replace, optionally with regex"),
            "text-extract": _json("/api/developer/text-extractions", "Extract emails, URLs, numbers and more"),
            "markdown-convert": _json("/api/developer/markdown-conversions", "Convert between Markdown and HTML"),
            "markdown-render": _json("/api/developer/markdown-renderings", "Render Markdown to safe HTML"),
            "markdown-toc": _json("/api/developer/markdown-tocs", "Table of contents for Markdown"),
            "qr-code": _json("/api/developer/qr-codes", "QR code image (saved to the output folder)"),
            "uuids": _json("/api/developer/uuids", "Generate UUIDs"),
            "timestamp-convert": _json("/api/developer/timestamp-conversions", "Convert Unix and ISO timestamps"),
            "time-zones": _get("/api/developer/time-zones", "Time zones for timestamp conversion"),
            "rename-plan": _json("/api/files/rename-plan", "Plan new file names (changes no files)"),
            "data-convert": _form("/api/convert/data", "Convert CSV, Excel, JSON and other table files",
                                  hint="params: target_format (required, e.g. csv, xlsx, json), sheet_name, null_token"),
            "data-sheets": _form("/api/convert/data/sheets", "List the sheets of a spreadsheet"),
            "data-uri-encode": _form("/api/data-uris", "File to a data URI", keep_encoded=True),
            "data-uri-decode": _json("/api/data-uri-images", "Data URI to an image file"),
        },
    },
    "pdf": {
        "description": "Read, edit, stamp, compare, lay out and secure PDFs; outputs are written to the output folder.",
        "actions": {
            "text": _form("/api/pdf/text", "Extract text", hint="params: page_ranges (e.g. 1-3,5), format txt|md"),
            "tables": _form("/api/pdf/tables", "List the tables on each page"),
            "tables-export": _form("/api/pdf/tables/export", "Export one table",
                                   hint="params: page_number 1-50, table_number 1-40, format csv|xls|xlsx"),
            "inspect": _form("/api/pdf/inspections", "Pages, sizes, fonts and properties"),
            "page-counts": _form("/api/pdf/page-counts", "Page count of each PDF", "files", "files: 1-20 PDFs"),
            "password-check": _form("/api/pdf/password-checks", "Whether a PDF is password protected"),
            "merge": _form("/api/pdf/merge", "Merge PDFs in order", "files", "files: 2-20 PDFs in order"),
            "split": _form("/api/pdf/split", "Split by page ranges",
                           hint="params: page_ranges (e.g. 1-3,4-6), parity all|odd|even"),
            "split-groups": _form("/api/pdf/split/groups", "Split into groups of pages",
                                  hint="params: groups (JSON string of page-range groups)"),
            "delete-pages": _form("/api/pdf/pages/delete", "Delete pages", hint="params: page_ranges"),
            "reorder-pages": _form("/api/pdf/pages/reorder", "Reorder pages, and turn or leave out some in the same pass",
                                   hint="params: page_order (e.g. 3,1-2), removed (page ranges left out), rotations "
                                        "(JSON object of page number to 90, 180 or 270)"),
            "rotate-pages": _form("/api/pdf/page-rotations", "Rotate pages",
                                  options=(("options", f"{_PDF_TOOLS}:RotationOptions"),)),
            "resize-pages": _form("/api/pdf/page-sizes", "Resize pages to A4, Letter or a custom size",
                                  options=(("options", f"{_PDF_TOOLS}:ResizeOptions"),)),
            "images-to-pdf": _form("/api/pdf/image-pdfs", "One PDF page per image", "files",
                                   options=(("options", f"{_PDF_TOOLS}:ImagesOptions"),)),
            "document-to-pdf": _form("/api/pdf/document-pdfs", "Markdown or text to PDF", ("file?",),
                                     hint="Pass a .md or .txt file, or params text and source_format instead.",
                                     options=(("options", "officekit.routes.document_pdfs:DocumentPdfOptions"),)),
            "watermark": _form("/api/pdf/watermarks", "Text or image watermark", ("file", "image?"),
                               hint="files: the PDF, then optionally a watermark image.",
                               options=(("options", f"{_PDF_TOOLS}:WatermarkOptions"),)),
            "page-numbers": _form("/api/pdf/page-numbers", "Add page numbers",
                                  options=(("options", f"{_PDF_TOOLS}:PageNumberOptions"),)),
            "headers-footers": _form("/api/pdf/headers-footers", "Add headers and footers",
                                     options=(("options", f"{_PDF_LAYOUT}:HeaderFooterOptions"),)),
            "bates": _form("/api/pdf/bates-numberings", "Bates numbering across PDFs (ZIP with an index)", "files",
                           options=(("options", f"{_PDF_LAYOUT}:BatesOptions"),)),
            "grayscale": _form("/api/pdf/grayscale-conversions", "Convert to grayscale",
                               options=(("options", f"{_PDF_TOOLS}:GrayscaleOptions"),)),
            "flatten": _form("/api/pdf/flattenings", "Flatten form fields and annotations",
                             options=(("options", f"{_PDF_TOOLS}:FlattenOptions"),)),
            "n-up": _form("/api/pdf/n-up-layouts", "Several pages per sheet",
                          options=(("options", f"{_PDF_LAYOUT}:NupOptions"),)),
            "booklet": _form("/api/pdf/booklets", "Booklet imposition for printing",
                             options=(("options", f"{_PDF_LAYOUT}:BookletOptions"),)),
            "content-boxes": _form("/api/pdf/content-boxes", "Report the content area of each page",
                                   options=(("options", f"{_PDF_LAYOUT}:ContentBoxOptions"),)),
            "margin-crop": _form("/api/pdf/margin-crops", "Crop page margins",
                                 options=(("options", f"{_PDF_LAYOUT}:MarginCropOptions"),)),
            "blank-pages": _form("/api/pdf/blank-page-reports", "Find blank pages",
                                 options=(("options", f"{_PDF_LAYOUT}:BlankPageOptions"),)),
            "interleave": _form("/api/pdf/interleavings", "Alternate the pages of two PDFs", ("file_a", "file_b"),
                                hint="files: PDF A, then PDF B.",
                                options=(("options", f"{_PDF_LAYOUT}:InterleaveOptions"),)),
            "compare": _form("/api/pdf/comparisons", "Text differences between two PDFs", ("old", "new"),
                             hint="files: the old PDF, then the new PDF.",
                             options=(("options", f"{_PDF_LAYOUT}:CompareOptions"),)),
            "compare-report": _form("/api/pdf/comparison-reports", "PDF report of the differences", ("old", "new"),
                                    hint="files: the old PDF, then the new PDF.",
                                    options=(("options", f"{_PDF_LAYOUT}:CompareOptions"),)),
            "compress": _form("/api/pdf/compress", "Reduce file size", hint="params: preset (default balanced)"),
            "strip-metadata": _form("/api/pdf/metadata", "Remove document metadata"),
            "protect": _form("/api/pdf/protect", "Add a password", hint="params: password (required)"),
            "unlock": _form("/api/pdf/unlock", "Remove a known password", hint="params: password"),
            "to-images": _form("/api/pdf/images", "Pages to PNG or JPG images",
                               hint="params: target_format png|jpg, dpi, quality 1-100"),
            "extract-statement": _form("/api/extract/statement", "Transactions from a bank statement",
                                       hint="bank statement PDF/image; params: number_locale, date_order, column_mapping"),
            "statement-csv": _json("/api/export/csv", "Statement transactions to CSV"),
            "statement-xlsx": _json("/api/export/excel", "Statement transactions to Excel"),
            "statement-xls": _json("/api/export/xls", "Statement transactions to legacy Excel"),
        },
    },
    "image": {
        "description": "Convert, resize, edit, compare and compose images; outputs are written to the output folder.",
        "actions": {
            "convert": _form("/api/convert/image", "Convert format",
                             hint="params: target_format (required), quality 1-100"),
            "resize": _form("/api/image/resize", "Resize one image",
                            hint="params: max_width, max_height (required, 1-10000)"),
            "resize-batch": _form("/api/images/resize", "Resize up to 50 images (ZIP)", "files",
                                  hint="params: max_width, max_height (required, 1-10000)"),
            "rendition": _form("/api/image-renditions", "Rotate, flip, grayscale, adjust, border and set density in one step",
                               options=(("operations", f"{_IMAGE}:RenditionRequest"),)),
            "rendition-batch": _form("/api/image-rendition-batches", "The same rendition for many images (ZIP)", "files",
                                     options=(("operations", f"{_IMAGE}:RenditionRequest"),)),
            "screenshot-edit": _form("/api/screenshot/edit", "Annotate, stamp, crop, blur, mask and frame an image",
                                     hint="params: operations (the list of operations), format png|jpeg|webp",
                                     options=(("operations", "app:ScreenshotEditRequest.operations"),)),
            "collage": _form("/api/image-collages", "Collage of several images", "files",
                             options=(("layout", f"{_IMAGE}:CollageRequest"),)),
            "contact-sheet": _form("/api/contact-sheets", "Contact sheet of many images", "files",
                                   options=(("sheet", f"{_IMAGE}:ContactSheetRequest"),)),
            "icon-pack": _form("/api/icon-packs", "App icon sizes (ZIP)",
                               hint="params: platforms (comma list of web, windows, macos), fit pad|crop"),
            "compare": _form("/api/image-comparisons", "Pixel differences between two images", ("image_a", "image_b"),
                             hint="files: image A, then image B; params: alignment, threshold"),
            "palette": _form("/api/image-palettes", "Dominant colours", hint="params: count, alpha_threshold"),
            "read-text": _form("/api/image-texts", "Read the text in an image (OCR, on this Mac)",
                               hint="returns text, lines with pixel boxes, language"),
            "metadata-report": _form("/api/image-metadata-reports", "Camera, date and other metadata",
                                     hint="params: include_location (GPS reaches the model provider; ask first)"),
            "strip-metadata": _form("/api/image/metadata", "Remove metadata"),
        },
    },
    "privacy": {
        "description": "Find and redact personal information in documents, locally.",
        "actions": {
            "pii-scan": _form("/api/privacy/pii/scan", "Find personal information",
                              hint="no params; returns findings (type, location, masked hint) with ids",
                              mask_matches=True),
            "pii-redact": _form("/api/privacy/pii/redact", "Mask or redact chosen findings",
                                hint="params: selected_ids (JSON list string from pii-scan), mode mask|redact"),
        },
    },
    "system": {
        "description": "Machine information and network diagnostics (read-only).",
        "actions": {
            "info": _get("/api/system/info", "OS, hardware and app version"),
            "resources": _get("/api/system/resources", "CPU, memory and disk use"),
            "metrics": _get("/api/system/metrics", "Live system metrics"),
            "network-health": _json("/api/network/health", "Internet connection check"),
            "network-ping": _json("/api/network/ping", "Ping a host"),
            "network-dns": _json("/api/network/dns", "DNS lookup"),
            "network-interfaces": _json("/api/network/interfaces", "Network interfaces and local addresses"),
            "startup-items": _get("/api/startup-items", "Login and background items, and whether each is on"),
            "security-status": _get("/api/security-status",
                                    "Firewall, FileVault, Gatekeeper, SIP, XProtect and automatic security updates"),
        },
    },
}

# Text tools return what the user typed or asked to encode: a long base64 string there is the result,
# not an image to move to a file. Only the dev tools that make images keep that extraction.
_DEV_IMAGE_RESULTS = {"qr-code", "data-uri-decode"}
GROUPS["dev"]["actions"] = {name: action if name in _DEV_IMAGE_RESULTS else replace(action, keep_encoded=True)
                            for name, action in GROUPS["dev"]["actions"].items()}

# Every API route that is not an action above, with the reason agents do not get it.
# Patterns use `*` (fnmatch); the method is "*" for every method. Keep reasons specific:
# "not exposed" alone is not a reason. Review this list when a stateful family gains an
# agent adapter.
_SENSITIVE = "Can hold passwords and other secrets the user never gave an agent (enforced in code)."
_SECRET_GENERATOR = "A generated secret would be written into the agent's conversation; users generate secrets in the app."
_APP_PLUMBING = "App plumbing, not a tool."
_PREVIEW = "Live preview for the app's screen; the matching action returns the real result."
_FOLDER_TOOLS = ("Folder tools run on native file grants and stateful workspaces; not adapted for agents yet "
                 "(phase 2: duplicate finder, folder compare, hash and file-type reports).")
NOT_FOR_AGENTS = (
    ("*", "/", _APP_PLUMBING),
    ("*", "/api/health", _APP_PLUMBING),
    ("*", "/api/release", _APP_PLUMBING),
    ("*", "/api/runtime-holds", _APP_PLUMBING),
    ("*", "/api/runtime-shutdowns", _APP_PLUMBING),
    ("*", "/api/running-work/*", "Progress and Cancel for a request the app itself is waiting on."),
    ("*", "/api/communications/*", _APP_PLUMBING),
    ("*", "/api/system/check-update", "Update checks belong to the app."),
    ("*", "/api/tools/search", "The app's own tool search; agents list actions with `help <group>`."),
    ("*", "/api/clipboard/*", _SENSITIVE),
    ("*", "/api/dictate/*", _SENSITIVE),
    ("*", "/api/crypto/password", _SECRET_GENERATOR),
    ("*", "/api/crypto/passphrase", _SECRET_GENERATOR),
    ("*", "/api/license/*", "Licence activation and removal belong to the user in the app."),
    ("*", "/api/support/*", "Support tickets are sent by the user from the app."),
    ("*", "/api/system/processes*", "Process control is never given to agents."),
    ("*", "/api/storage-*", "Storage cleanup deletes caches and moves files to the Trash; it needs the user's review in the app."),
    ("*", "/api/application-*", "Removing apps moves them and their data to the Trash; it needs the user's review in the app."),
    ("*", "/api/startup-item-changes", "Turning startup items on or off changes what runs on this Mac; the user does it in the app."),
    ("*", "/api/trash-*", "Restores files from the Trash; needs the user's review in the app."),
    ("*", "/api/file-selections*", _FOLDER_TOOLS),
    ("*", "/api/file-jobs*", _FOLDER_TOOLS),
    ("*", "/api/file-output-grants", _FOLDER_TOOLS),
    ("*", "/api/workspaces*", _FOLDER_TOOLS),
    ("*", "/api/archive-formats", _FOLDER_TOOLS),
    ("*", "/api/media-*", "Media Toolkit jobs, pipelines and folder automations are stateful and use native file grants."),
    ("*", "/api/invoice-*", "Invoice libraries are the user's business records: stateful and writable."),
    ("*", "/api/data-tables*", "Data tables are stateful sessions (upload once, then views by id)."),
    ("*", "/api/pdf-documents*", "The PDF editor and signing are stateful sessions; signing uses the user's keys."),
    ("*", "/api/pdf-signing-providers*", "Signing providers load the user's certificates and keys."),
    ("*", "/api/pdf-workspace-*", "The PDF editor and signing are stateful sessions; signing uses the user's keys."),
    ("*", "/api/pdf/*/previews", _PREVIEW),
    ("*", "/api/pdf/page-thumbnails", _PREVIEW),
    ("*", "/api/privacy/pii/review", "Holds the document's full text for the app's own review page; agents use pii-scan, which returns masked hints."),
    ("*", "/api/pdf/comparisons/page-images", _PREVIEW),
)


def exclusion_reason(method: str, path: str) -> str | None:
    """Why a route is not offered to agents, or None when nothing excludes it."""
    for pattern_method, pattern, reason in NOT_FOR_AGENTS:
        if pattern_method in ("*", method) and fnmatchcase(path, pattern):
            return reason
    return None
