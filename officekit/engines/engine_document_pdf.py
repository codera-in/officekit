"""Documents to PDF (tools batch 1, TB-9, HLD 5.4).

Markdown, plain text and HTML become one PDF through the same block tree the Markdown view shows
(``engine_markdown``). Body text uses the bundled Noto Sans; bold and italic Latin-1 text and Latin-1
code use the PDF standard fonts so emphasis stays visible. Any character the bundled font cannot draw
is refused with ``unsupported_script`` instead of disappearing. Images are never loaded: they appear
as a labelled placeholder. The preview renders a page of the very same PDF bytes.
"""

from dataclasses import dataclass

from officekit.engines import engine_markdown as md
from officekit.engines.engine_pdf_tool_common import render_page_png

MAX_DOCUMENT_PAGES = 2_000
PREVIEW_LONG_EDGE = 800
PREVIEW_MAX_BYTES = 4 * 1024 * 1024
SOURCE_FORMATS = ("markdown", "text", "html")

MESSAGES = {
    "unsupported_script": "The document uses characters the bundled font can't draw.",
    "too_many_pages": "The document is longer than 2,000 pages. Split it and try again.",
    "document_invalid": "The document is empty, unreadable or over the supported limits.",
}


class DocumentPdfError(ValueError):
    """A refusal with a stable code and fixed public copy (never the input)."""

    def __init__(self, code: str):
        super().__init__(MESSAGES[code])
        self.code = code
        self.message = MESSAGES[code]


@dataclass(frozen=True)
class DocumentOptions:
    page: str
    margin_mm: int
    font_size: int
    page_numbers: bool
    toc: bool
    title: str | None


def source_blocks(source: str, source_format: str) -> list:
    """The block tree for a document in one of the supported source formats."""
    if source_format not in SOURCE_FORMATS:
        raise DocumentPdfError("document_invalid")
    try:
        if source_format == "markdown":
            return md.parse_markdown(source)
        if source_format == "html":
            return md.parse_html(source)[0]
        text = md._check_size(source)
    except md.MarkdownInputError as error:
        raise DocumentPdfError("document_invalid") from error
    paragraphs = [part.strip("\n") for part in text.replace("\r\n", "\n").split("\n\n")]
    return [md.Paragraph((md.Text(part),)) for part in paragraphs if part.strip()]


def render_document_pdf(blocks, options: DocumentOptions) -> tuple[bytes, int]:
    """The PDF bytes and page count for the blocks."""
    from officekit.engines import engine_document_pdf_layout

    return engine_document_pdf_layout.render_document_pdf(blocks, options)


def page_png(content: bytes, page: int) -> bytes:
    """PNG of one page (1-based) with its long edge at ``PREVIEW_LONG_EDGE`` pixels."""
    return render_page_png(content, page - 1, PREVIEW_LONG_EDGE, PREVIEW_MAX_BYTES)


def render_preview(blocks, options: DocumentOptions, page: int) -> tuple[bytes, int]:
    """PNG of one page of the same PDF the download produces; past the end shows the last page."""
    content, pages = render_document_pdf(blocks, options)
    return page_png(content, min(max(page, 1), pages)), pages
