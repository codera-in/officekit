"""Documents to PDF (tools batch 1, TB-9, HLD 5.4).

Markdown, plain text and HTML become one PDF through the same block tree the Markdown view shows
(``engine_markdown``). Body text uses the bundled Noto Sans; bold and italic Latin-1 text and Latin-1
code use the PDF standard fonts so emphasis stays visible. Any character the bundled font cannot draw
is refused with ``unsupported_script`` instead of disappearing. Images are never loaded: they appear
as a labelled placeholder. The preview renders a page of the very same PDF bytes.
"""

import io
from dataclasses import dataclass
from xml.sax.saxutils import escape

import pypdfium2
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, LETTER
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, Preformatted, Spacer
from reportlab.platypus.doctemplate import BaseDocTemplate, PageTemplate
from reportlab.platypus.flowables import HRFlowable, PageBreak
from reportlab.platypus.frames import Frame
from reportlab.platypus.tableofcontents import TableOfContents

from officekit.engines import engine_markdown as md
from officekit.engines.engine_pdf_stamp import _bundled_font_path

MAX_DOCUMENT_PAGES = 2_000
PREVIEW_LONG_EDGE = 800
MM = 72 / 25.4
PAGE_SIZES = {"a4": A4, "letter": LETTER}
SOURCE_FORMATS = ("markdown", "text", "html")
BODY_FONT = "OfficeKitDocumentSans"
BODY_FONT_FILE = "NotoSans-Regular.ttf"
CODE_FONT = "Courier"
BOLD_FONT = "Helvetica-Bold"
ITALIC_FONT = "Helvetica-Oblique"
HEADING_SCALE = {1: 1.9, 2: 1.5, 3: 1.25, 4: 1.1, 5: 1.0, 6: 0.95}
TOC_MAX_LEVEL = 3
LIST_INDENT_PT = 18
QUOTE_INDENT_PT = 14
CODE_SCALE = 0.9
LINE_HEIGHT = 1.35
FOOTER_SCALE = 0.8
LINK_COLOR = "#1f5fbf"
MUTED_COLOR = colors.HexColor("#5b6270")
CODE_BACKGROUND = colors.HexColor("#f2f4f7")
RULE_COLOR = colors.HexColor("#c9d0d8")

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


class _TooManyPages(Exception):
    pass


@dataclass(frozen=True)
class DocumentOptions:
    page: str
    margin_mm: int
    font_size: int
    page_numbers: bool
    toc: bool
    title: str | None


def _body_glyphs():
    if BODY_FONT not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont(BODY_FONT, _bundled_font_path(BODY_FONT_FILE)))
        pdfmetrics.registerFontFamily(BODY_FONT, normal=BODY_FONT, bold=BODY_FONT, italic=BODY_FONT, boldItalic=BODY_FONT)
    return pdfmetrics.getFont(BODY_FONT).face.charToGlyph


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
    return [md.Plain(part) for part in paragraphs if part.strip()]


def _latin1(text: str) -> bool:
    try:
        text.encode("latin-1")
    except UnicodeEncodeError:
        return False
    return True


class _Writer:
    """Turns blocks into ReportLab flowables, checking every character against the body font."""

    def __init__(self, options: DocumentOptions):
        self.glyphs = _body_glyphs()
        size = options.font_size
        self.size = size
        self.body = ParagraphStyle("body", fontName=BODY_FONT, fontSize=size, leading=size * LINE_HEIGHT, spaceAfter=size * 0.6)
        self.code_size = size * CODE_SCALE
        self.headings = {
            level: ParagraphStyle(
                f"h{level}", parent=self.body, fontSize=size * scale, leading=size * scale * 1.25,
                spaceBefore=size * 0.8, spaceAfter=size * 0.5,
            )
            for level, scale in HEADING_SCALE.items()
        }
        self.width = 0.0

    def check(self, text: str) -> None:
        for character in text:
            if character not in "\n\t" and ord(character) not in self.glyphs:
                raise DocumentPdfError("unsupported_script")

    def _font_text(self, text: str, standard_font: str | None) -> str:
        self.check(text)
        escaped = escape(text).replace("\n", "<br/>")
        if standard_font and _latin1(text):
            return f'<font name="{standard_font}">{escaped}</font>'
        return escaped

    def markup(self, spans, emphasis: str | None = None) -> str:
        out = []
        for span in spans:
            if isinstance(span, md.Text):
                out.append(self._font_text(span.text, emphasis))
            elif isinstance(span, md.Code):
                out.append(self._font_text(span.text, CODE_FONT))
            elif isinstance(span, md.Strong):
                out.append(self.markup(span.children, BOLD_FONT))
            elif isinstance(span, md.Em):
                out.append(self.markup(span.children, ITALIC_FONT if emphasis is None else emphasis))
            elif span.href and not span.href.startswith("#"):
                out.append(f'<a href="{escape(span.href, {chr(34): "&quot;"})}" color="{LINK_COLOR}">{self.markup(span.children, emphasis)}</a>')
            else:
                out.append(self.markup(span.children, emphasis))
        return "".join(out)

    def _style(self, base: ParagraphStyle, indent: float, **changes) -> ParagraphStyle:
        return ParagraphStyle(f"{base.name}-{indent}", parent=base, leftIndent=indent, bulletIndent=max(0.0, indent - LIST_INDENT_PT), **changes)

    def _code(self, text: str, indent: float) -> list:
        font = CODE_FONT if _latin1(text) else BODY_FONT
        self.check(text)
        width = self.width - indent - 8
        lines = []
        for line in text.split("\n"):
            current = ""
            for character in line.replace("\t", "    "):
                if current and pdfmetrics.stringWidth(current + character, font, self.code_size) > width:
                    lines.append(current)
                    current = ""
                current += character
            lines.append(current)
        style = ParagraphStyle(
            f"code-{indent}", fontName=font, fontSize=self.code_size, leading=self.code_size * LINE_HEIGHT,
            leftIndent=indent, backColor=CODE_BACKGROUND, borderPadding=4, spaceBefore=4, spaceAfter=self.size * 0.8,
        )
        return [Preformatted("\n".join(lines), style)]

    def flow(self, blocks, indent: float = 0.0, muted: bool = False) -> list:
        out = []
        for block in blocks:
            if isinstance(block, md.Heading):
                style = self._style(self.headings[block.level], indent, textColor=MUTED_COLOR if muted else colors.black)
                paragraph = Paragraph(self.markup(block.spans, BOLD_FONT), style)
                paragraph.toc_entry = (block.level, md.spans_text(block.spans)) if indent == 0 and not muted else None
                out.append(paragraph)
            elif isinstance(block, md.Paragraph):
                out.append(Paragraph(self.markup(block.spans), self._style(self.body, indent, textColor=MUTED_COLOR if muted else colors.black)))
            elif isinstance(block, md.Plain):
                out.append(Paragraph(self._font_text(block.text, None), self._style(self.body, indent)))
            elif isinstance(block, md.CodeBlock):
                out.extend(self._code(block.text, indent))
            elif isinstance(block, md.Quote):
                out.extend(self.flow(block.blocks, indent + QUOTE_INDENT_PT, True))
            elif isinstance(block, md.Rule):
                out.append(HRFlowable(width="100%", thickness=0.6, color=RULE_COLOR, spaceBefore=4, spaceAfter=8))
            elif isinstance(block, md.Image):
                self.check(block.alt)
                label = escape(md._image_label(block.alt))
                out.append(Paragraph(label, self._style(self.body, indent, textColor=MUTED_COLOR)))
            else:
                out.extend(self._list(block, indent, muted))
        return out

    def _list(self, block: md.ListBlock, indent: float, muted: bool) -> list:
        out = []
        inner = indent + LIST_INDENT_PT
        for offset, item in enumerate(block.items):
            marker = f"{block.start + offset}." if block.ordered else "•"
            if item.checked is not None:
                marker = "[x]" if item.checked else "[ ]"
            children = list(item.blocks)
            style = self._style(self.body, inner, textColor=MUTED_COLOR if muted else colors.black, spaceAfter=self.size * 0.25)
            if children and isinstance(children[0], md.Paragraph):
                first = children.pop(0)
                out.append(Paragraph(self.markup(first.spans), style, bulletText=marker))
            else:
                out.append(Paragraph("&#160;", style, bulletText=marker))
            out.extend(self.flow(children, inner, muted))
        return out


class _Document(BaseDocTemplate):
    def __init__(self, buffer, options: DocumentOptions, title: str):
        size = PAGE_SIZES[options.page]
        margin = options.margin_mm * MM
        super().__init__(
            buffer, pagesize=size, leftMargin=margin, rightMargin=margin, topMargin=margin, bottomMargin=margin,
            title=title, invariant=1, author="", creator="OfficeKit",
        )
        self.options = options
        frame = Frame(margin, margin, size[0] - 2 * margin, size[1] - 2 * margin, id="body", leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        self.addPageTemplates([PageTemplate(id="page", frames=[frame], onPage=self._page)])

    def _page(self, canvas, document):
        if document.page > MAX_DOCUMENT_PAGES:
            raise _TooManyPages()
        if self.options.page_numbers:
            canvas.saveState()
            canvas.setFont(BODY_FONT, self.options.font_size * FOOTER_SCALE)
            canvas.setFillColor(MUTED_COLOR)
            canvas.drawCentredString(self.pagesize[0] / 2, self.options.margin_mm * MM / 2, str(document.page))
            canvas.restoreState()

    def afterFlowable(self, flowable):
        entry = getattr(flowable, "toc_entry", None)
        if entry and entry[0] <= TOC_MAX_LEVEL:
            self.notify("TOCEntry", (entry[0] - 1, escape(entry[1]), self.page))


def render_document_pdf(blocks, options: DocumentOptions) -> tuple[bytes, int]:
    """The PDF bytes and page count for the blocks."""
    if not blocks:
        raise DocumentPdfError("document_invalid")
    writer = _Writer(options)
    size = PAGE_SIZES[options.page]
    writer.width = size[0] - 2 * options.margin_mm * MM
    story = writer.flow(blocks)
    title = options.title or next((md.spans_text(block.spans) for block in blocks if isinstance(block, md.Heading)), "") or "Document"
    writer.check(title)
    if options.toc:
        toc = TableOfContents()
        toc.levelStyles = [
            ParagraphStyle(f"toc{level}", parent=writer.body, leftIndent=level * LIST_INDENT_PT, firstLineIndent=0, spaceAfter=2)
            for level in range(TOC_MAX_LEVEL)
        ]
        heading = Paragraph("Contents", writer.headings[2])
        story = [heading, toc, PageBreak(), *story]
    buffer = io.BytesIO()
    document = _Document(buffer, options, title)
    try:
        if options.toc:
            document.multiBuild(story)
        else:
            document.build(story)
    except _TooManyPages:
        raise DocumentPdfError("too_many_pages") from None
    return buffer.getvalue(), document.page


def page_png(content: bytes, page: int) -> bytes:
    """PNG of one page (1-based) with its long edge at ``PREVIEW_LONG_EDGE`` pixels."""
    pdf = pypdfium2.PdfDocument(content)
    try:
        target = pdf[page - 1]
        width, height = target.get_size()
        bitmap = target.render(scale=PREVIEW_LONG_EDGE / max(width, height))
        out = io.BytesIO()
        bitmap.to_pil().save(out, format="PNG")
        return out.getvalue()
    finally:
        pdf.close()


def render_preview(blocks, options: DocumentOptions, page: int) -> tuple[bytes, int]:
    """PNG of one page of the same PDF the download produces; past the end shows the last page."""
    content, pages = render_document_pdf(blocks, options)
    return page_png(content, min(max(page, 1), pages)), pages
