"""ReportLab layout for documents to PDF: the block tree becomes flowables and pages.

Kept apart from ``engine_document_pdf`` so ReportLab loads when a document is rendered, not when the API starts.
"""

import io
import re
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, LETTER
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.platypus import Paragraph, Preformatted, Spacer, Table, TableStyle
from reportlab.platypus.doctemplate import BaseDocTemplate, PageTemplate
from reportlab.platypus.flowables import HRFlowable, PageBreak
from reportlab.platypus.frames import Frame
from reportlab.platypus.tableofcontents import TableOfContents

from officekit.engines import engine_document_pdf as document_pdf
from officekit.engines import engine_markdown as md
from officekit.engines.engine_document_pdf import DocumentOptions, DocumentPdfError
from officekit.engines.engine_pdf_tool_common import bundled_font

MM = 72 / 25.4
PAGE_SIZES = {"a4": A4, "letter": LETTER}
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
TABLE_PADDING_PT = 5
TABLE_MIN_COLUMN_PT = 36
# ponytail: ReportLab lays a table out row by row, slowly; a longer one stays text.
TABLE_MAX_ROWS = 2_000
LINK_COLOR = "#1f5fbf"
MUTED_COLOR = colors.HexColor("#5b6270")
CODE_BACKGROUND = colors.HexColor("#f2f4f7")
RULE_COLOR = colors.HexColor("#c9d0d8")


class _TooManyPages(Exception):
    pass


def _cells(line: str) -> list[str]:
    line = line.strip().removeprefix("|")
    if line.endswith("|") and not line.endswith(r"\|"):
        line = line[:-1]
    return [cell.strip().replace(r"\|", "|") for cell in re.split(r"(?<!\\)\|", line)]


def _table(text: str) -> tuple[list[list[str]], list[str]] | None:
    """The rows (heading first) and column alignments of a Markdown table, or None when the text is not one."""
    lines = text.split("\n")
    if len(lines) < 2 or len(lines) > TABLE_MAX_ROWS or not md._TABLE_DELIMITER_RE.match(lines[1]):
        return None
    head, marks = _cells(lines[0]), _cells(lines[1])
    if len(head) != len(marks):
        return None
    aligns = ["CENTER" if mark[0] == mark[-1] == ":" else "RIGHT" if mark[-1] == ":" else "LEFT" for mark in marks]
    rows = [_cells(line) for line in lines[2:]]
    return [head, *((row + [""] * len(head))[: len(head)] for row in rows)], aligns


def _latin1(text: str) -> bool:
    try:
        text.encode("latin-1")
    except UnicodeEncodeError:
        return False
    return True


class _Writer:
    """Turns blocks into ReportLab flowables, checking every character against the body font."""

    def __init__(self, options: DocumentOptions):
        self.font = bundled_font()
        self.glyphs = pdfmetrics.getFont(self.font).face.charToGlyph
        size = options.font_size
        self.size = size
        self.body = ParagraphStyle("body", fontName=self.font, fontSize=size, leading=size * LINE_HEIGHT, spaceAfter=size * 0.6)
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
        font = CODE_FONT if _latin1(text) else self.font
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

    def _table(self, text: str, indent: float) -> list | None:
        parsed = _table(text)
        if parsed is None:
            return None
        rows, aligns = parsed
        room = self.width - indent
        if room / len(aligns) < TABLE_MIN_COLUMN_PT:
            return None
        cells = [[md.parse_inline(cell) for cell in row] for row in rows]
        wide = [max(pdfmetrics.stringWidth(md.spans_text(row[column]), self.font, self.size) for row in cells) for column in range(len(aligns))]
        # The bold heading is a little wider than its text; a column never takes more than the room it needs.
        need = [max(TABLE_MIN_COLUMN_PT, width * 1.12 + 2 * TABLE_PADDING_PT + 2) for width in wide]
        if sum(need) > room:
            spare = room - TABLE_MIN_COLUMN_PT * len(need)
            extra = sum(need) - TABLE_MIN_COLUMN_PT * len(need)
            need = [TABLE_MIN_COLUMN_PT + (width - TABLE_MIN_COLUMN_PT) * spare / extra for width in need]
        styles = [ParagraphStyle(f"cell-{align}", parent=self.body, spaceAfter=0, alignment={"LEFT": 0, "CENTER": 1, "RIGHT": 2}[align]) for align in aligns]
        data = [[Paragraph(self.markup(cell, None if index else BOLD_FONT), styles[column]) for column, cell in enumerate(row)] for index, row in enumerate(cells)]
        look = TableStyle([
            ("GRID", (0, 0), (-1, -1), 0.5, RULE_COLOR), ("BACKGROUND", (0, 0), (-1, 0), CODE_BACKGROUND), ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), TABLE_PADDING_PT), ("RIGHTPADDING", (0, 0), (-1, -1), TABLE_PADDING_PT),
            ("TOPPADDING", (0, 0), (-1, -1), 3), ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ])
        table = Table([["", *row] for row in data] if indent else data, colWidths=[indent, *need] if indent else need, repeatRows=1, splitInRow=1, hAlign="LEFT", spaceBefore=2, spaceAfter=self.size * 0.8)
        if indent:
            look = TableStyle([(name, (1, first[1]), last, *rest) for name, first, last, *rest in look.getCommands()])
        table.setStyle(look)
        return [table]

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
                out.extend(self._table(block.text, indent) or [Paragraph(self._font_text(block.text, None), self._style(self.body, indent))])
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
    def __init__(self, buffer, options: DocumentOptions, title: str, font: str):
        size = PAGE_SIZES[options.page]
        self.font = font
        margin = options.margin_mm * MM
        super().__init__(
            buffer, pagesize=size, leftMargin=margin, rightMargin=margin, topMargin=margin, bottomMargin=margin,
            title=title, invariant=1, author="", creator="OfficeKit",
        )
        self.options = options
        frame = Frame(margin, margin, size[0] - 2 * margin, size[1] - 2 * margin, id="body", leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        self.addPageTemplates([PageTemplate(id="page", frames=[frame], onPage=self._page)])

    def _page(self, canvas, document):
        if document.page > document_pdf.MAX_DOCUMENT_PAGES:
            raise _TooManyPages()
        if self.options.page_numbers:
            canvas.saveState()
            canvas.setFont(self.font, self.options.font_size * FOOTER_SCALE)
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
    document = _Document(buffer, options, title, writer.font)
    try:
        if options.toc:
            document.multiBuild(story)
        else:
            document.build(story)
    except _TooManyPages:
        raise DocumentPdfError("too_many_pages") from None
    return buffer.getvalue(), document.page
