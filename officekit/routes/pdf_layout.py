"""PDF page layout, stamp and compare routes (tools batch 1, API-CONTRACT "Endpoints — PDF").

Every route is multipart POST with an ``options`` JSON field (<= 4,096 bytes, duplicate keys rejected, strict DTO
with ``extra="forbid"``). Refusals are ``{"detail": {"code", "message"}}`` with fixed copy per code; nothing from
the upload or the options is echoed (P-013/P-016). Download names go through ``content_disposition_attachment``.
"""

import datetime
from contextlib import contextmanager
from typing import Literal

import pikepdf
import pypdfium2 as pdfium
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from officekit.engines import engine_pdf_compare as compare_engine
from officekit.engines import engine_pdf_layout as layout
from officekit.engines.engine_devtools import DevToolsEngine
from officekit.engines.engine_file_responses import content_disposition_attachment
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
from officekit.routes.common import (
    MAX_API_UPLOAD_BYTES,
    MAX_MULTIPART_OVERHEAD_BYTES,
    PDF_INPUT_ERROR_MESSAGE,
    read_api_upload,
)

router = APIRouter()

MAX_OPTIONS_BYTES = 4096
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
    left: str = Field("", max_length=128)
    centre: str = Field("", max_length=128)
    right: str = Field("", max_length=128)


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
    prefix: str = Field("", max_length=32)
    suffix: str = Field("", max_length=32)
    start: int = Field(ge=0, le=999_999_999)
    digits: int = Field(ge=1, le=12)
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
    if not isinstance(raw, str) or len(raw.encode("utf-8")) > MAX_OPTIONS_BYTES:
        raise refusal(422, "invalid_options")
    try:
        parsed = DevToolsEngine._parse_json(raw)
    except (ValueError, TypeError):
        raise refusal(422, "invalid_options") from None
    if not isinstance(parsed, dict):
        raise refusal(422, "invalid_options")
    try:
        return model.model_validate(parsed, strict=True)
    except ValidationError:
        raise refusal(422, "invalid_options") from None


@contextmanager
def pdf_errors():
    """Map typed engine refusals to their stable codes; anything unexpected reaches the 500 boundary."""
    try:
        yield
    except PdfOutputLimitError:
        raise refusal(413, "pdf_output_limit") from None
    except layout.TooManyPagesError:
        raise refusal(422, "too_many_pages") from None
    except layout.CropEmptyError:
        raise refusal(422, "crop_empty") from None
    except UnsupportedScriptError:
        raise refusal(422, "unsupported_script") from None
    except DigitsOverflowError:
        raise refusal(422, "digits_overflow") from None
    except compare_engine.NoTextError:
        raise refusal(422, "no_text") from None
    except compare_engine.DiffBudgetError:
        raise refusal(422, "diff_budget") from None
    except (PdfOptionError, PdfStampInputError):
        raise refusal(422, "invalid_options") from None
    except (ValueError, OSError, pikepdf.PdfError, pikepdf.PasswordError, pdfium.PdfiumError):
        raise refusal(422, "invalid_pdf") from None


def stem_of(upload: UploadFile) -> str:
    name = (upload.filename or "document.pdf").replace("\\", "/").rsplit("/", 1)[-1]
    return (name.rsplit(".", 1)[0] if "." in name else name) or "document"


def attachment(content: bytes, media_type: str, filename: str, headers: dict | None = None) -> Response:
    return Response(content=content, media_type=media_type, headers={
        "Content-Disposition": content_disposition_attachment(filename), **(headers or {})})


def png(content: bytes, headers: dict | None = None) -> Response:
    return Response(content=content, media_type="image/png", headers=dict(headers or {}))


async def read_pair(first: UploadFile, second: UploadFile, total_cap: int | None) -> tuple[bytes, bytes]:
    a = await read_api_upload(first)
    b = await read_api_upload(second)
    if total_cap is not None and len(a) + len(b) > total_cap:
        raise refusal(413, "upload_limit")
    return a, b


def _band(options: BandOptions | None) -> Band | None:
    return None if options is None else Band(left=options.left, centre=options.centre, right=options.right)


def _header_footer_spec(options: HeaderFooterOptions) -> HeaderFooterSpec:
    return HeaderFooterSpec(
        header=_band(options.header), footer=_band(options.footer), date_format=options.date_format,
        font_size=options.font_size, color=options.color, margin_mm=options.margin_mm,
        page_ranges=options.page_ranges,
    )


def _bates_spec(options: BatesOptions) -> BatesSpec:
    return BatesSpec(prefix=options.prefix, suffix=options.suffix, start=options.start, digits=options.digits,
                     position=options.position, font_size=options.font_size, margin_mm=options.margin_mm)


def today() -> datetime.date:
    """The local date, read once per request for the {date} token."""
    return datetime.date.today()


ERROR_RESPONSES = {
    413: {"description": "The input or output exceeds the processing limit. Body: {code, message}."},
    422: {"description": "Invalid input or options. Body: {code, message} with fixed copy."},
}


def binary(media: str, description: str) -> dict:
    return {200: {"description": description, "content": {media: {"schema": {"type": "string", "format": "binary"}}}},
            **ERROR_RESPONSES}


# ------------------------------------------------------------------ routes


@router.post("/api/pdf/n-up-layouts", responses=binary("application/pdf", "Sheets with several pages each."))
async def api_n_up(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, NupOptions)
    with pdf_errors():
        output, sheets = layout.n_up(content, layout.NupSpec(**settings.model_dump()))
    return attachment(output, "application/pdf", f"{stem_of(file)}-n-up.pdf", {"X-OfficeKit-Sheet-Count": str(sheets)})


@router.post("/api/pdf/booklets", responses=binary("application/pdf", "Booklet PDF, or a ZIP of fronts and backs."))
async def api_booklet(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, BookletOptions)
    with pdf_errors():
        output, media, blanks = layout.booklet(content, settings.binding, settings.sheet, settings.printing)
    extension = "pdf" if media == "application/pdf" else "zip"
    return attachment(output, media, f"{stem_of(file)}-booklet.{extension}",
                      {"X-OfficeKit-Blank-Pages-Added": str(blanks)})


@router.post("/api/pdf/content-boxes", response_model=ContentBoxReport, responses=ERROR_RESPONSES)
async def api_content_boxes(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, ContentBoxOptions)
    with pdf_errors():
        return layout.content_boxes(content, settings.page_ranges, settings.blank)


@router.post("/api/pdf/margin-crops", responses=binary("application/pdf", "The PDF with new crop boxes."))
async def api_margin_crop(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, MarginCropOptions)
    fixed = settings.fixed_mm.model_dump() if settings.fixed_mm is not None else None
    spec = layout.MarginCropSpec(mode=settings.mode, keep_margin_mm=settings.keep_margin_mm, fixed_mm=fixed,
                                 uniform=settings.uniform, page_ranges=settings.page_ranges)
    with pdf_errors():
        output, affected = layout.margin_crop(content, spec)
    return attachment(output, "application/pdf", f"{stem_of(file)}-cropped.pdf",
                      {"X-OfficeKit-Affected-Pages": str(affected)})


@router.post("/api/pdf/blank-page-reports", response_model=BlankPageReport, responses=ERROR_RESPONSES)
async def api_blank_pages(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, BlankPageOptions)
    with pdf_errors():
        return layout.blank_pages(content, settings.blank)


@router.post("/api/pdf/interleavings", responses=binary("application/pdf", "A and B pages alternated."))
async def api_interleave(
    file_a: UploadFile = File(...),
    file_b: UploadFile = File(...),
    options: str = Form(..., max_length=MAX_OPTIONS_BYTES),
):
    a, b = await read_pair(file_a, file_b, MAX_API_UPLOAD_BYTES)
    settings = parse_options(options, InterleaveOptions)
    with pdf_errors():
        output, pages = layout.interleave(a, b, settings.reverse_b, settings.uneven)
    return attachment(output, "application/pdf", "interleaved.pdf", {"X-OfficeKit-Page-Count": str(pages)})


@router.post("/api/pdf/headers-footers", responses=binary("application/pdf", "The stamped PDF."))
async def api_header_footer(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, HeaderFooterOptions)
    with pdf_errors():
        output, overlaps = PdfBandStampEngine.header_footer(content, _header_footer_spec(settings),
                                                            file.filename or "document.pdf", today())
    return attachment(output, "application/pdf", f"{stem_of(file)}-stamped.pdf",
                      {"X-OfficeKit-Overlap-Pages": format_ranges(overlaps)})


@router.post("/api/pdf/headers-footers/previews", responses=binary("image/png", "PNG of one stamped page."))
async def api_header_footer_preview(file: UploadFile = File(...),
                                    options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, HeaderFooterPreviewOptions)
    with pdf_errors():
        image, overlaps = PdfBandStampEngine.header_footer_preview(
            content, _header_footer_spec(settings), file.filename or "document.pdf", today(), settings.preview_page)
    return png(image, {"X-OfficeKit-Overlap-Pages": format_ranges(overlaps)})


@router.post("/api/pdf/bates-numberings", responses=binary("application/zip", "Numbered PDFs and bates-index.csv."))
async def api_bates(files: list[UploadFile] = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    settings = parse_options(options, BatesOptions)
    if not 1 <= len(files) <= 50:
        raise refusal(422, "invalid_options")
    inputs, total = [], 0
    for upload in files:
        data = await read_api_upload(upload)
        total += len(data)
        if total > MAX_BATES_UPLOAD_BYTES:
            raise refusal(413, "upload_limit")
        inputs.append((upload.filename or "document.pdf", data))
    with pdf_errors():
        output, last = PdfBandStampEngine.bates(inputs, _bates_spec(settings))
    return attachment(output, "application/zip", "bates-numbered.zip", {"X-OfficeKit-Last-Number": str(last)})


@router.post("/api/pdf/bates-numberings/previews", responses=binary("image/png", "PNG of one numbered page."))
async def api_bates_preview(file: UploadFile = File(...), options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    content = await read_api_upload(file)
    settings = parse_options(options, BatesPreviewOptions)
    with pdf_errors():
        image = PdfBandStampEngine.bates_preview(content, _bates_spec(settings), settings.preview_page)
    return png(image)


@router.post("/api/pdf/comparisons", response_model=PdfComparison, responses=ERROR_RESPONSES)
async def api_compare(old: UploadFile = File(...), new: UploadFile = File(...),
                      options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    old_content, new_content = await read_pair(old, new, None)
    settings = parse_options(options, CompareOptions)
    with pdf_errors():
        return compare_engine.compare(old_content, new_content, settings.whitespace)


@router.post("/api/pdf/comparisons/page-images", responses=binary("image/png", "Old and new page side by side."))
async def api_compare_page_image(old: UploadFile = File(...), new: UploadFile = File(...),
                                 options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    old_content, new_content = await read_pair(old, new, None)
    settings = parse_options(options, PageImageOptions)
    with pdf_errors():
        image = compare_engine.page_image(old_content, new_content, settings.old_page, settings.new_page, settings.dpi)
    return png(image)


@router.post("/api/pdf/comparison-reports", responses=binary("application/pdf", "Summary and highlighted pages."))
async def api_compare_report(old: UploadFile = File(...), new: UploadFile = File(...),
                             options: str = Form(..., max_length=MAX_OPTIONS_BYTES)):
    old_content, new_content = await read_pair(old, new, None)
    settings = parse_options(options, CompareOptions)
    with pdf_errors():
        output, pages = compare_engine.report(old_content, new_content, settings.whitespace)
    return attachment(output, "application/pdf", "comparison-report.pdf", {"X-OfficeKit-Page-Count": str(pages)})
