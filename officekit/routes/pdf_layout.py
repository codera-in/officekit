"""PDF page layout, stamp and compare routes (tools batch 1, API-CONTRACT "Endpoints — PDF").

Every route is multipart POST with an ``options`` JSON field (<= 4,096 bytes, duplicate keys rejected, strict DTO
with ``extra="forbid"``). Refusals are ``{"detail": {"code", "message"}}`` with fixed copy per code; nothing from
the upload or the options is echoed (P-013/P-016). Download names go through ``content_disposition_attachment``.
"""

import datetime
from typing import Literal

import pikepdf
import pypdfium2 as pdfium
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, ConfigDict, Field, model_validator

from officekit.engines import engine_pdf_compare as compare_engine
from officekit.engines import engine_pdf_layout as layout
from officekit.engines import engine_pdf_stamp as stamp
from officekit.engines.engine_pdf_security import PDF_OUTPUT_LIMIT_ERROR, PdfOutputLimitError
from officekit.engines.engine_pdf_stamp import (
    Band,
    BatesSpec,
    DigitsOverflowError,
    HeaderFooterSpec,
    PdfBandStampEngine,
    PdfStampInputError,
    UnsupportedScriptError,
    format_ranges,
)
from officekit.engines.engine_pdf_tool_common import PdfOptionError
from officekit.engines.engine_work import run_pdf
from officekit.routes import common
from officekit.routes.common import (
    MAX_API_UPLOAD_BYTES,
    MAX_MULTIPART_OVERHEAD_BYTES,
    MAX_OPTIONS_BYTES,
    PDF_INPUT_ERROR_MESSAGE,
    attachment,
    mapped_errors,
    png_response,
    read_api_upload,
    stem_of,
)

router = APIRouter()

MAX_BATES_UPLOAD_BYTES = 128 * 1024 * 1024
MAX_PREVIEW_PAGE = 2_000

_STANDARD_BODY = MAX_API_UPLOAD_BYTES + MAX_MULTIPART_OVERHEAD_BYTES
_TWO_FILE_BODY = 2 * MAX_API_UPLOAD_BYTES + MAX_MULTIPART_OVERHEAD_BYTES
_BATES_BODY = MAX_BATES_UPLOAD_BYTES + MAX_MULTIPART_OVERHEAD_BYTES

BODY_LIMITS = {
    "/api/pdf/n-up-layouts": _STANDARD_BODY,
    "/api/pdf/booklets": _STANDARD_BODY,
    "/api/pdf/content-boxes": _STANDARD_BODY,
    "/api/pdf/margin-crops": _STANDARD_BODY,
    "/api/pdf/blank-page-reports": _STANDARD_BODY,
    "/api/pdf/interleavings": _STANDARD_BODY,
    "/api/pdf/headers-footers": _STANDARD_BODY,
    "/api/pdf/headers-footers/previews": _STANDARD_BODY,
    "/api/pdf/bates-numberings": _BATES_BODY,
    "/api/pdf/bates-numberings/previews": _STANDARD_BODY,
    "/api/pdf/comparisons": _TWO_FILE_BODY,
    "/api/pdf/comparisons/page-images": _TWO_FILE_BODY,
    "/api/pdf/comparison-reports": _TWO_FILE_BODY,
}

EXPOSE_HEADERS = (
    "X-OfficeKit-Sheet-Count",
    "X-OfficeKit-Blank-Pages-Added",
    "X-OfficeKit-Last-Number",
)

# Fixed public copy per stable code. Nothing else is ever put in a refusal body.
ERRORS = {
    "invalid_options": "Request contains invalid or unsupported values.",
    "invalid_pdf": PDF_INPUT_ERROR_MESSAGE,
    "pdf_output_limit": PDF_OUTPUT_LIMIT_ERROR,
    "upload_limit": "The files exceed the processing limit.",
    "too_many_pages": "Booklets support up to 1,000 pages.",
    "crop_empty": "The crop would leave less than half an inch of the page. Use smaller margins.",
    "unsupported_script": ("The text uses characters the bundled font can't draw. "
                           "Latin, Greek and Cyrillic are supported."),
    "digits_overflow": "The last number needs more digits than chosen. Increase the digits.",
    "no_text": "These PDFs have no selectable text to compare. Use the Visual tab instead.",
    "diff_budget": "The PDFs differ too much to compare line by line. Use the Visual tab instead.",
}


def refusal(status: int, code: str) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": ERRORS[code]})


_STRICT = ConfigDict(extra="forbid", strict=True)
PageRanges = Field("", max_length=4096)


class NupOptions(BaseModel):
    model_config = _STRICT
    per_sheet: Literal[2, 4, 6, 9]
    order: Literal["across", "down"]
    sheet: Literal["a4", "letter", "source"]
    orientation: Literal["auto", "portrait", "landscape"]
    gap_mm: float = Field(ge=0, le=layout.MAX_GAP_MM)
    borders: bool
    page_ranges: str = PageRanges


class BookletOptions(BaseModel):
    model_config = _STRICT
    binding: Literal["left", "right"]
    sheet: Literal["a4", "letter"]
    printing: Literal["duplex", "fronts_then_backs"]


class ContentBoxOptions(BaseModel):
    model_config = _STRICT
    page_ranges: str = PageRanges
    blank: Literal["near_white", "white"]


class FixedMargins(BaseModel):
    model_config = _STRICT
    top: float = Field(ge=0, le=layout.MAX_FIXED_MARGIN_MM)
    right: float = Field(ge=0, le=layout.MAX_FIXED_MARGIN_MM)
    bottom: float = Field(ge=0, le=layout.MAX_FIXED_MARGIN_MM)
    left: float = Field(ge=0, le=layout.MAX_FIXED_MARGIN_MM)


class MarginCropOptions(BaseModel):
    model_config = _STRICT
    mode: Literal["detect", "fixed"]
    keep_margin_mm: float = Field(ge=0, le=layout.MAX_KEEP_MARGIN_MM)
    fixed_mm: FixedMargins | None = None
    uniform: bool
    page_ranges: str = PageRanges

    @model_validator(mode="after")
    def _fixed_goes_with_fixed_mode(self):
        if (self.mode == "fixed") != (self.fixed_mm is not None):
            raise ValueError("Fixed margins go with the fixed mode only.")
        return self


class BlankPageOptions(BaseModel):
    model_config = _STRICT
    blank: Literal["near_white", "white"]


class InterleaveOptions(BaseModel):
    model_config = _STRICT
    reverse_b: bool
    uneven: Literal["append", "stop"]


class BandOptions(BaseModel):
    model_config = _STRICT
    left: str = Field("", max_length=stamp.MAX_SLOT_CHARS)
    centre: str = Field("", max_length=stamp.MAX_SLOT_CHARS)
    right: str = Field("", max_length=stamp.MAX_SLOT_CHARS)


class HeaderFooterOptions(BaseModel):
    model_config = _STRICT
    header: BandOptions | None = None
    footer: BandOptions | None = None
    date_format: Literal["d_mon_yyyy", "iso", "dd_mm_yyyy", "mm_dd_yyyy"]
    font_size: int = Field(ge=6, le=36)
    color: str = Field(pattern=r"^#[0-9A-Fa-f]{6}$")
    margin_mm: int = Field(ge=0, le=50)
    page_ranges: str = PageRanges


class HeaderFooterPreviewOptions(HeaderFooterOptions):
    preview_page: int = Field(ge=0, le=MAX_PREVIEW_PAGE)


class BatesOptions(BaseModel):
    model_config = _STRICT
    prefix: str = Field("", max_length=stamp.MAX_BATES_AFFIX_CHARS)
    suffix: str = Field("", max_length=stamp.MAX_BATES_AFFIX_CHARS)
    start: int = Field(ge=0, le=stamp.MAX_BATES_START)
    digits: int = Field(ge=1, le=stamp.MAX_BATES_DIGITS)
    position: Literal["bottom_left", "bottom_centre", "bottom_right", "top_left", "top_centre", "top_right"]
    font_size: int = Field(ge=6, le=24)
    margin_mm: int = Field(ge=0, le=50)


class BatesPreviewOptions(BatesOptions):
    preview_page: int = Field(ge=0, le=MAX_PREVIEW_PAGE)


class CompareOptions(BaseModel):
    model_config = _STRICT
    whitespace: Literal["exact", "ignore"]


class PageImageOptions(BaseModel):
    model_config = _STRICT
    old_page: int = Field(ge=1, le=compare_engine.MAX_COMPARE_PAGES)
    new_page: int = Field(ge=1, le=compare_engine.MAX_COMPARE_PAGES)
    dpi: int = Field(ge=72, le=150)


class Box(BaseModel):
    x0: float
    y0: float
    x1: float
    y1: float


class ContentBoxPage(BaseModel):
    page: int
    box: Box | None
    media_box: Box


class ContentBoxReport(BaseModel):
    pages: list[ContentBoxPage]
    union_box: Box | None


class BlankPage(BaseModel):
    page: int
    ink_ratio: float


class BlankPageReport(BaseModel):
    page_count: int
    blank_pages: list[BlankPage]


class ComparedPage(BaseModel):
    old_page: int | None
    new_page: int | None
    status: Literal["same", "changed", "added", "removed"]
    rows: list[dict]


class ComparisonStats(BaseModel):
    changed_pages: int
    lines_added: int
    lines_removed: int


class PdfComparison(BaseModel):
    equal: bool
    old_pages: int
    new_pages: int
    pages: list[ComparedPage]
    stats: ComparisonStats
    spans_omitted: bool


# ----------------------------------------------------------------- helpers


def parse_options(raw: str, model):
    """Strict JSON options (shared parser); refusals carry this router's ``{code, message}`` body."""
    return common.parse_options(raw, model, lambda: refusal(422, "invalid_options"))


def _code(status: int, code: str):
    return lambda _: refusal(status, code)


# Typed engine refusals to their stable codes, first match wins; anything unexpected reaches the 500 boundary.
_PDF_ERROR_RULES = [
    (PdfOutputLimitError, _code(413, "pdf_output_limit")),
    (layout.TooManyPagesError, _code(422, "too_many_pages")),
    (layout.CropEmptyError, _code(422, "crop_empty")),
    (UnsupportedScriptError, _code(422, "unsupported_script")),
    (DigitsOverflowError, _code(422, "digits_overflow")),
    (compare_engine.NoTextError, _code(422, "no_text")),
    (compare_engine.DiffBudgetError, _code(422, "diff_budget")),
    ((PdfOptionError, PdfStampInputError), _code(422, "invalid_options")),
    ((ValueError, OSError, pikepdf.PdfError, pikepdf.PasswordError, pdfium.PdfiumError), _code(422, "invalid_pdf")),
]


def pdf_errors():
    return mapped_errors(_PDF_ERROR_RULES)


async def run_engine(function, *args):
    """Run a CPU-heavy engine call off the event loop, one PDF at a time, mapping its refusals to stable codes."""
    with pdf_errors():
        return await run_pdf(function, *args)


async def read_pair(first: UploadFile, second: UploadFile, total_cap: int | None) -> tuple[bytes, bytes]:
    a = await read_api_upload(first)
    b = await read_api_upload(second)
    if total_cap is not None and len(a) + len(b) > total_cap:
        raise refusal(413, "upload_limit")
    return a, b


def _band(options: BandOptions | None) -> Band | None:
    return None if options is None else Band(**options.model_dump())


def _header_footer_spec(options: HeaderFooterOptions) -> HeaderFooterSpec:
    return HeaderFooterSpec(**options.model_dump(exclude={"header", "footer", "preview_page"}),
                            header=_band(options.header), footer=_band(options.footer))


def _bates_spec(options: BatesOptions) -> BatesSpec:
    return BatesSpec(**options.model_dump(exclude={"preview_page"}))


def today() -> datetime.date:
    """The local date, read once per request for the {date} token."""
    return datetime.date.today()


ERROR_RESPONSES = {
    413: {"description": "The input or output exceeds the processing limit. Body: {code, message}."},
    422: {"description": "Invalid input or options. Body: {code, message} with fixed copy."},
}


def binary(media: str, description: str) -> dict:
    return common.binary_responses(media, description, ERROR_RESPONSES)


# ------------------------------------------------------------------ routes


@router.post("/api/pdf/n-up-layouts", responses=binary("application/pdf", "Sheets with several pages each."))
async def api_n_up(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, NupOptions)
    output, sheets = await run_engine(layout.n_up, content, layout.NupSpec(**settings.model_dump()))
    return attachment(output, "application/pdf", f"{stem_of(file)}-n-up.pdf", {"X-OfficeKit-Sheet-Count": str(sheets)})


@router.post("/api/pdf/booklets", responses=binary("application/pdf", "Booklet PDF, or a ZIP of fronts and backs."))
async def api_booklet(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, BookletOptions)
    output, media, blanks = await run_engine(layout.booklet, content, settings.binding, settings.sheet,
                                             settings.printing)
    extension = "pdf" if media == "application/pdf" else "zip"
    return attachment(output, media, f"{stem_of(file)}-booklet.{extension}",
                      {"X-OfficeKit-Blank-Pages-Added": str(blanks)})


@router.post("/api/pdf/content-boxes", response_model=ContentBoxReport, responses=ERROR_RESPONSES)
async def api_content_boxes(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, ContentBoxOptions)
    return await run_engine(layout.content_boxes, content, settings.page_ranges, settings.blank)


@router.post("/api/pdf/margin-crops", responses=binary("application/pdf", "The PDF with new crop boxes."))
async def api_margin_crop(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, MarginCropOptions)
    fixed = settings.fixed_mm.model_dump() if settings.fixed_mm is not None else None
    spec = layout.MarginCropSpec(mode=settings.mode, keep_margin_mm=settings.keep_margin_mm, fixed_mm=fixed,
                                 uniform=settings.uniform, page_ranges=settings.page_ranges)
    output, affected = await run_engine(layout.margin_crop, content, spec)
    return attachment(output, "application/pdf", f"{stem_of(file)}-cropped.pdf",
                      {"X-OfficeKit-Affected-Pages": str(affected)})


@router.post("/api/pdf/blank-page-reports", response_model=BlankPageReport, responses=ERROR_RESPONSES)
async def api_blank_pages(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, BlankPageOptions)
    return await run_engine(layout.blank_pages, content, settings.blank)


@router.post("/api/pdf/interleavings", responses=binary("application/pdf", "A and B pages alternated."))
async def api_interleave(
    file_a: UploadFile = File(...),
    file_b: UploadFile = File(...),
    options: str = Form(..., max_length=MAX_OPTIONS_BYTES),
):
    a, b = await read_pair(file_a, file_b, MAX_API_UPLOAD_BYTES)
    settings = parse_options(options, InterleaveOptions)
    output, pages = await run_engine(layout.interleave, a, b, settings.reverse_b, settings.uneven)
    return attachment(output, "application/pdf", "interleaved.pdf", {"X-OfficeKit-Page-Count": str(pages)})


@router.post("/api/pdf/headers-footers", responses=binary("application/pdf", "The stamped PDF."))
async def api_header_footer(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, HeaderFooterOptions)
    output, overlaps = await run_engine(PdfBandStampEngine.header_footer, content, _header_footer_spec(settings),
                                        file.filename or "document.pdf", today())
    return attachment(output, "application/pdf", f"{stem_of(file)}-stamped.pdf",
                      {"X-OfficeKit-Overlap-Pages": format_ranges(overlaps)})


@router.post("/api/pdf/headers-footers/previews", responses=binary("image/png", "PNG of one stamped page."))
async def api_header_footer_preview(file: UploadFile = File(...),
                                    options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, HeaderFooterPreviewOptions)
    image, overlaps = await run_engine(
        PdfBandStampEngine.header_footer_preview,
        content, _header_footer_spec(settings), file.filename or "document.pdf", today(), settings.preview_page)
    return png_response(image, {"X-OfficeKit-Overlap-Pages": format_ranges(overlaps)})


@router.post("/api/pdf/bates-numberings", responses=binary("application/zip", "Numbered PDFs and bates-index.csv."))
async def api_bates(files: list[UploadFile] = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    settings = parse_options(options, BatesOptions)
    if not 1 <= len(files) <= stamp.MAX_BATES_FILES:
        raise refusal(422, "invalid_options")
    inputs, total = [], 0
    for upload in files:
        data = await read_api_upload(upload)
        total += len(data)
        if total > MAX_BATES_UPLOAD_BYTES:
            raise refusal(413, "upload_limit")
        inputs.append((upload.filename or "document.pdf", data))
    output, last = await run_engine(PdfBandStampEngine.bates, inputs, _bates_spec(settings))
    return attachment(output, "application/zip", "bates-numbered.zip", {"X-OfficeKit-Last-Number": str(last)})


@router.post("/api/pdf/bates-numberings/previews", responses=binary("image/png", "PNG of one numbered page."))
async def api_bates_preview(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, BatesPreviewOptions)
    image = await run_engine(PdfBandStampEngine.bates_preview, content, _bates_spec(settings), settings.preview_page)
    return png_response(image)


@router.post("/api/pdf/comparisons", response_model=PdfComparison, responses=ERROR_RESPONSES)
async def api_compare(old: UploadFile = File(...), new: UploadFile = File(...),
                      options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    old_content, new_content = await read_pair(old, new, None)
    settings = parse_options(options, CompareOptions)
    return await run_engine(compare_engine.compare, old_content, new_content, settings.whitespace)


@router.post("/api/pdf/comparisons/page-images", responses=binary("image/png", "Old and new page side by side."))
async def api_compare_page_image(old: UploadFile = File(...), new: UploadFile = File(...),
                                 options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    old_content, new_content = await read_pair(old, new, None)
    settings = parse_options(options, PageImageOptions)
    image = await run_engine(compare_engine.page_image, old_content, new_content, settings.old_page,
                             settings.new_page, settings.dpi)
    return png_response(image)


@router.post("/api/pdf/comparison-reports", responses=binary("application/pdf", "Summary and highlighted pages."))
async def api_compare_report(old: UploadFile = File(...), new: UploadFile = File(...),
                             options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    old_content, new_content = await read_pair(old, new, None)
    settings = parse_options(options, CompareOptions)
    output, pages = await run_engine(compare_engine.report, old_content, new_content, settings.whitespace)
    return attachment(output, "application/pdf", "comparison-report.pdf", {"X-OfficeKit-Page-Count": str(pages)})
