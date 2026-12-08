"""Documents to PDF routes (tools batch 1, TB-9; API contract 1.111.0).

``POST /api/pdf/document-pdfs`` and ``/previews`` take multipart either ``file`` (.md, .markdown,
.txt, .html, .htm up to 4 MiB) or ``text`` (up to 1 MiB of UTF-8) with ``source_format``, plus a JSON
``options`` field validated strictly. Every refusal is a fixed message with a stable ``code``; the
input, the file name and parser text are never echoed.
"""

import json
import os
from typing import Literal

from fastapi import APIRouter, File, Form, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool
from starlette.exceptions import HTTPException

from officekit.engines import engine_document_pdf
from officekit.engines.engine_document_pdf import DocumentOptions, DocumentPdfError
from officekit.engines.engine_file_responses import content_disposition_attachment
from officekit.engines.engine_uploads import UploadTooLargeError, read_bounded_upload
from officekit.routes.common import MAX_MULTIPART_OVERHEAD_BYTES

DOCUMENT_PDF_PATH = "/api/pdf/document-pdfs"
DOCUMENT_PREVIEW_PATH = "/api/pdf/document-pdfs/previews"
MAX_DOCUMENT_FILE_BYTES = 4 * 1024 * 1024
MAX_DOCUMENT_TEXT_BYTES = 1_048_576
MAX_OPTIONS_BYTES = 4096
MAX_TITLE_CHARS = 200
MIN_MARGIN_MM, MAX_MARGIN_MM = 10, 40
MIN_FONT_SIZE, MAX_FONT_SIZE = 9, 14
MAX_PREVIEW_PAGE = engine_document_pdf.MAX_DOCUMENT_PAGES
EXTENSION_FORMATS = {".md": "markdown", ".markdown": "markdown", ".txt": "text", ".html": "html", ".htm": "html"}
DEFAULT_STEM = "document"

BODY_LIMITS = {
    DOCUMENT_PDF_PATH: MAX_DOCUMENT_FILE_BYTES + MAX_MULTIPART_OVERHEAD_BYTES,
    DOCUMENT_PREVIEW_PATH: MAX_DOCUMENT_FILE_BYTES + MAX_MULTIPART_OVERHEAD_BYTES,
}
# X-OfficeKit-Page-Count is already exposed by the PDF tools slice.
EXPOSE_HEADERS = ()

INVALID_CODE = "document_invalid"
UNSUPPORTED_TYPE_CODE = "unsupported_type"
TOO_LARGE_CODE = "too_large"
UNSUPPORTED_TYPE_MESSAGE = "Choose a Markdown, text or HTML file."
TOO_LARGE_MESSAGE = "The document is over the size limit: 4 MiB for a file or 1 MiB of text."
_PART_TOO_LARGE_MARKER = "maximum size"


def _refusal(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"detail": message, "code": code})


def _invalid() -> JSONResponse:
    return _refusal(422, INVALID_CODE, engine_document_pdf.MESSAGES[INVALID_CODE])


class _Refused(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(code)
        self.response = _refusal(status, code, message)


class _DocumentRoute(APIRoute):
    """Fixed messages and codes for every refusal on these routes."""

    def get_route_handler(self):
        handler = super().get_route_handler()

        async def document_handler(request):
            try:
                return await handler(request)
            except _Refused as refused:
                return refused.response
            except DocumentPdfError as error:
                return _refusal(422, error.code, error.message)
            except RequestValidationError:
                return _invalid()
            except HTTPException as error:
                # Starlette refuses a multipart text field over 1 MiB before the handler runs.
                if error.status_code == 400 and _PART_TOO_LARGE_MARKER in str(error.detail):
                    return _refusal(413, TOO_LARGE_CODE, TOO_LARGE_MESSAGE)
                if error.status_code == 400:
                    return _invalid()
                raise

        return document_handler


class DocumentPdfOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    page: Literal["a4", "letter"]
    margin_mm: int = Field(ge=MIN_MARGIN_MM, le=MAX_MARGIN_MM)
    font_size: int = Field(ge=MIN_FONT_SIZE, le=MAX_FONT_SIZE)
    page_numbers: bool
    toc: bool
    title: str | None = Field(default=None, max_length=MAX_TITLE_CHARS)


class DocumentPreviewOptions(DocumentPdfOptions):
    preview_page: int = Field(ge=1, le=MAX_PREVIEW_PAGE)


def _options(raw: str, model) -> DocumentPdfOptions:
    if len(raw.encode("utf-8")) > MAX_OPTIONS_BYTES:
        raise _Refused(422, INVALID_CODE, engine_document_pdf.MESSAGES[INVALID_CODE])
    try:
        parsed = json.loads(raw)
        return model.model_validate(parsed, strict=True)
    except (ValueError, ValidationError) as error:
        raise _Refused(422, INVALID_CODE, engine_document_pdf.MESSAGES[INVALID_CODE]) from error


async def _source(file: UploadFile | None, text: str | None, source_format: str | None) -> tuple[str, str, str]:
    """(source text, source format, output stem) from exactly one of ``file`` or ``text``."""
    invalid = _Refused(422, INVALID_CODE, engine_document_pdf.MESSAGES[INVALID_CODE])
    if (file is None) == (text is None):
        raise invalid
    if text is not None:
        # The text cap is enforced while parsing: Starlette's per-field limit equals MAX_DOCUMENT_TEXT_BYTES.
        if source_format not in engine_document_pdf.SOURCE_FORMATS:
            raise invalid
        return text, source_format, DEFAULT_STEM
    if source_format is not None:
        raise invalid
    stem, extension = os.path.splitext(os.path.basename(file.filename or ""))
    detected = EXTENSION_FORMATS.get(extension.lower())
    if detected is None:
        raise _Refused(415, UNSUPPORTED_TYPE_CODE, UNSUPPORTED_TYPE_MESSAGE)
    try:
        content = await read_bounded_upload(file, MAX_DOCUMENT_FILE_BYTES)
    except UploadTooLargeError as error:
        raise _Refused(413, TOO_LARGE_CODE, TOO_LARGE_MESSAGE) from error
    try:
        decoded = content.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise invalid from error
    return decoded, detected, stem or DEFAULT_STEM


def _document_options(settings: DocumentPdfOptions) -> DocumentOptions:
    return DocumentOptions(
        page=settings.page, margin_mm=settings.margin_mm, font_size=settings.font_size,
        page_numbers=settings.page_numbers, toc=settings.toc, title=settings.title,
    )


_ERRORS = {
    413: {"description": "The file or text is over its size limit (`too_large`)."},
    415: {"description": "The file is not Markdown, text or HTML (`unsupported_type`)."},
    422: {"description": "Invalid input or options (`document_invalid`, `unsupported_script`, `too_many_pages`)."},
}

router = APIRouter(route_class=_DocumentRoute)


@router.post(DOCUMENT_PDF_PATH, responses={
    200: {"description": "The PDF.", "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}},
    **_ERRORS,
})
async def create_document_pdf(
    options: str = Form(..., max_length=MAX_OPTIONS_BYTES),
    file: UploadFile | None = File(None),
    text: str | None = Form(None),
    source_format: Literal["markdown", "text", "html"] | None = Form(None),
):
    settings = _options(options, DocumentPdfOptions)
    source, detected, stem = await _source(file, text, source_format)
    blocks = engine_document_pdf.source_blocks(source, detected)
    content, pages = await run_in_threadpool(engine_document_pdf.render_document_pdf, blocks, _document_options(settings))
    return Response(content=content, media_type="application/pdf", headers={
        "Content-Disposition": content_disposition_attachment(f"{stem}.pdf"),
        "X-OfficeKit-Page-Count": str(pages),
    })


@router.post(DOCUMENT_PREVIEW_PATH, responses={
    200: {"description": "PNG of one page, long edge 800 px.", "content": {"image/png": {"schema": {"type": "string", "format": "binary"}}}},
    **_ERRORS,
})
async def preview_document_pdf(
    options: str = Form(..., max_length=MAX_OPTIONS_BYTES),
    file: UploadFile | None = File(None),
    text: str | None = Form(None),
    source_format: Literal["markdown", "text", "html"] | None = Form(None),
):
    settings = _options(options, DocumentPreviewOptions)
    source, detected, _ = await _source(file, text, source_format)
    blocks = engine_document_pdf.source_blocks(source, detected)
    png, pages = await run_in_threadpool(engine_document_pdf.render_preview, blocks, _document_options(settings), settings.preview_page)
    return Response(content=png, media_type="image/png", headers={"X-OfficeKit-Page-Count": str(pages)})
