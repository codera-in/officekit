"""Watermarks (P12) and page numbers (P13) drawn as reportlab overlays, placed by page geometry.

Every stamp is drawn in displayed coordinates (after /Rotate) and placed into the unrotated page
through a counter-rotation matrix, so text reads upright as the viewer shows it. Previews render the
same stamped document that the output path produces (P-164).
"""

import contextlib
import csv
import dataclasses
import io
import math
import os
import unicodedata
import zipfile
from dataclasses import dataclass

import pikepdf
import pypdfium2 as pdfium
import pypdfium2.raw as pdfium_c
from PIL import Image

from officekit.engines import engine_work
from officekit.engines.engine_pdf_advanced import AdvancedPdfEngine
from officekit.engines.engine_pdf_security import BoundedPdfBuffer
from officekit.engines.engine_spreadsheet_safety import sanitize_spreadsheet_text
from officekit.engines.engine_pdf_tool_common import (  # noqa: F401 - format_ranges is re-exported for routes
    MM_TO_PT,
    PdfOptionError,
    bundled_font_path,
    display_matrix,
    display_size,
    format_ranges,
    open_source_pdf,
    page_xobjects,
    register_font,
    render_page_png,
    save_bounded,
    selected_indexes,
    transform_rect,
    wrap_page_content,
)

_HELVETICA = "Helvetica"


_ROMAN = (
    (1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"),
    (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I"),
)


class PdfStampInputError(ValueError):
    """A caller-visible input problem whose message is a fixed public copy."""


@dataclass(frozen=True)
class WatermarkSpec:
    kind: str
    text: str | None
    image: bytes | None
    font_size: int
    color: str
    opacity: int
    angle: int
    position: str
    page_ranges: str


@dataclass(frozen=True)
class PageNumberSpec:
    number_format: str
    template: str | None
    start: int
    position: str
    margin_mm: int
    font_size: int
    page_ranges: str
    count_skipped: bool


def _roman(value: int) -> str:
    if not 1 <= value <= 3999:
        raise PdfOptionError("Roman numerals need values between 1 and 3,999.")
    pieces = []
    remaining = value
    for amount, symbol in _ROMAN:
        while remaining >= amount:
            pieces.append(symbol)
            remaining -= amount
    return "".join(pieces)


class PdfStampEngine:
    MAX_OUTPUT_BYTES = AdvancedPdfEngine.MAX_OUTPUT_BYTES
    MAX_IMAGE_BYTES = 8 * 1024 * 1024
    MAX_IMAGE_PIXELS = 16_000_000
    MAX_TEXT_CHARS = 200
    MAX_TILES_PER_PAGE = 2_000
    MAX_OBJECTS_PER_PAGE = 10_000
    PREVIEW_EDGE_PX = 800
    PREVIEW_MAX_BYTES = 4 * 1024 * 1024
    MARGIN_PT = 36.0
    WATERMARK_POSITIONS = (
        "center", "tile", "top-left", "top-center", "top-right",
        "bottom-left", "bottom-center", "bottom-right",
    )
    NUMBER_POSITIONS = (
        "top-left", "top-center", "top-right", "bottom-left", "bottom-center", "bottom-right",
    )
    NUMBER_FORMATS = ("number", "page", "page-of-total", "roman-lower", "roman-upper", "custom")
    # Bundled Noto Sans covers Latin, Greek and Cyrillic. Tamil is not offered: its shaping
    # (conjuncts, vowel-sign reordering) needs HarfBuzz, which reportlab does not run here.
    # If the file is ever missing, the Helvetica built-in covers printable ASCII only.
    WATERMARK_FONT_PATH = bundled_font_path()
    UNSUPPORTED_GLYPH_MESSAGE = ("The watermark text uses characters the bundled font can't draw. "
                                 "Latin, Greek and Cyrillic are supported.")
    PREVIEW_FIRST_LANDSCAPE = 0
    UNSUPPORTED_NUMBER_TEXT_MESSAGE = "The page number text uses characters the bundled font can't draw."
    IMAGE_ERROR_MESSAGE = "The watermark image could not be read."

    # ------------------------------------------------------------------ fonts

    @classmethod
    def _font(cls):
        """Return (font name, coverage predicate). A bundled TrueType font wins when present."""
        path = cls.WATERMARK_FONT_PATH
        if os.path.isfile(path):
            from reportlab.pdfbase import pdfmetrics

            name = register_font(path)
            glyphs = pdfmetrics.getFont(name).face.charToGlyph
            return name, lambda character: ord(character) in glyphs
        return _HELVETICA, lambda character: 0x20 <= ord(character) <= 0x7E

    @classmethod
    def _check_text(cls, text: str, message: str) -> None:
        _, covers = cls._font()
        if not all(covers(character) for character in text):
            raise PdfStampInputError(message)

    # ------------------------------------------------------------ validation

    @classmethod
    def _validate_watermark(cls, spec: WatermarkSpec) -> None:
        if spec.kind not in ("text", "image"):
            raise PdfOptionError("Watermark kind must be text or image.")
        if not 8 <= spec.font_size <= 144:
            raise PdfOptionError("Watermark font size must be between 8 and 144.")
        if not isinstance(spec.color, str) or len(spec.color) != 7 or not spec.color.startswith("#"):
            raise PdfOptionError("Watermark color must be #RRGGBB.")
        if isinstance(spec.opacity, bool) or not 5 <= spec.opacity <= 100:
            raise PdfOptionError("Watermark opacity must be between 5 and 100.")
        if isinstance(spec.angle, bool) or not -90 <= spec.angle <= 90:
            raise PdfOptionError("Watermark angle must be between -90 and 90.")
        if spec.position not in cls.WATERMARK_POSITIONS:
            raise PdfOptionError("Unknown watermark position.")
        if spec.kind == "text":
            if spec.image is not None or spec.text is None:
                raise PdfOptionError("Text watermarks need text and no image.")
            text = unicodedata.normalize("NFC", spec.text)
            if not 1 <= len(text) <= cls.MAX_TEXT_CHARS:
                raise PdfOptionError("Watermark text must be 1 to 200 characters.")
            if any(unicodedata.category(character) == "Cc" for character in text):
                raise PdfOptionError("Watermark text cannot contain control characters.")
            cls._check_text(text, cls.UNSUPPORTED_GLYPH_MESSAGE)
        else:
            if spec.text is not None or spec.image is None:
                raise PdfOptionError("Image watermarks need an image and no text.")

    @classmethod
    def _image_reader(cls, data: bytes):
        """The image as a ReportLab ImageReader, and its pixel size."""
        from reportlab.lib.utils import ImageReader

        if not isinstance(data, bytes) or not 0 < len(data) <= cls.MAX_IMAGE_BYTES:
            raise PdfStampInputError(cls.IMAGE_ERROR_MESSAGE)
        try:
            with Image.open(io.BytesIO(data)) as header:
                if header.format not in ("PNG", "JPEG"):
                    raise PdfStampInputError(cls.IMAGE_ERROR_MESSAGE)
                if header.width * header.height > cls.MAX_IMAGE_PIXELS:
                    raise PdfStampInputError(cls.IMAGE_ERROR_MESSAGE)
                size = header.size
        except PdfStampInputError:
            raise
        except Exception as error:
            raise PdfStampInputError(cls.IMAGE_ERROR_MESSAGE) from error
        return ImageReader(io.BytesIO(data)), size

    @classmethod
    def _validate_numbers(cls, spec: PageNumberSpec) -> None:
        if spec.number_format not in cls.NUMBER_FORMATS:
            raise PdfOptionError("Unknown page number format.")
        if spec.number_format == "custom":
            if spec.template is None or len(spec.template) > 64:
                raise PdfOptionError("A custom template needs 1 to 64 characters.")
            remainder = spec.template.replace("{n}", "").replace("{total}", "")
            if "{" in remainder or "}" in remainder:
                raise PdfOptionError("Templates may only use the {n} and {total} tokens.")
        elif spec.template is not None:
            raise PdfOptionError("A template is only used with the custom format.")
        if spec.number_format.startswith("roman"):
            if not 1 <= spec.start <= 3999:
                raise PdfOptionError("Roman numbering starts between 1 and 3,999.")
        elif isinstance(spec.start, bool) or not 0 <= spec.start <= 9_999:
            raise PdfOptionError("Start must be between 0 and 9,999.")
        if spec.position not in cls.NUMBER_POSITIONS:
            raise PdfOptionError("Unknown page number position.")
        if isinstance(spec.margin_mm, bool) or not 0 <= spec.margin_mm <= 50:
            raise PdfOptionError("Margin must be between 0 and 50 mm.")
        if not 6 <= spec.font_size <= 36:
            raise PdfOptionError("Font size must be between 6 and 36.")
        if not isinstance(spec.count_skipped, bool):
            raise PdfOptionError("count_skipped must be true or false.")

    # ----------------------------------------------------------- geometry

    @staticmethod
    def _geometry(page) -> dict:
        return {"display": display_size(page), "matrix": display_matrix(page)}

    @staticmethod
    def _anchor(position: str, display_w: float, display_h: float, margin: float, text_w: float, size: float):
        vertical, horizontal = position.split("-")
        x = {"left": margin, "center": (display_w - text_w) / 2, "right": display_w - margin - text_w}[horizontal]
        y = {"top": display_h - margin - size, "bottom": margin}[vertical]
        return x, y

    # ------------------------------------------------------------ drawing

    @classmethod
    def _draw_watermark(cls, canvas, spec: WatermarkSpec, image, width: float, height: float):
        from reportlab.lib.colors import HexColor
        from reportlab.pdfbase import pdfmetrics

        font_name, _ = cls._font()
        canvas.saveState()
        canvas.setFillAlpha(spec.opacity / 100.0)
        canvas.setFillColor(HexColor(spec.color))
        if spec.kind == "text":
            text = spec.text
            text_w = pdfmetrics.stringWidth(text, font_name, spec.font_size)
            if spec.position == "tile":
                cls._draw_tiles(canvas, spec, font_name, text, text_w, width, height)
            elif spec.position == "center":
                canvas.saveState()
                canvas.translate(width / 2, height / 2)
                canvas.rotate(spec.angle)
                canvas.setFont(font_name, spec.font_size)
                canvas.drawString(-text_w / 2, -spec.font_size * 0.35, text)
                canvas.restoreState()
            else:
                x, y = cls._anchor(spec.position, width, height, cls.MARGIN_PT, text_w, spec.font_size)
                canvas.saveState()
                canvas.translate(x, y)
                canvas.rotate(spec.angle)
                canvas.setFont(font_name, spec.font_size)
                canvas.drawString(0, 0, text)
                canvas.restoreState()
        else:
            reader, (image_w, image_h) = image
            longest = min(width, height) * 0.4
            scale = longest / max(image_w, image_h)
            draw_w, draw_h = image_w * scale, image_h * scale
            canvas.saveState()
            canvas.translate(width / 2, height / 2)
            canvas.rotate(spec.angle)
            canvas.drawImage(reader, -draw_w / 2, -draw_h / 2, draw_w, draw_h, mask="auto")
            canvas.restoreState()
        canvas.restoreState()

    @classmethod
    def _draw_tiles(cls, canvas, spec, font_name, text, text_w, width, height):
        step_x = text_w + spec.font_size * 4
        step_y = spec.font_size * 4
        reach = math.hypot(width, height)
        columns = math.ceil(2 * reach / step_x) + 1
        rows = math.ceil(2 * reach / step_y) + 1
        if columns * rows > cls.MAX_TILES_PER_PAGE:
            raise PdfOptionError("The watermark tile pattern is too dense for this page.")
        canvas.translate(width / 2, height / 2)
        canvas.rotate(spec.angle)
        canvas.setFont(font_name, spec.font_size)
        for column in range(-columns // 2, columns // 2 + 1):
            for row in range(-rows // 2, rows // 2 + 1):
                canvas.drawString(column * step_x - text_w / 2, row * step_y, text)
        canvas.rotate(-spec.angle)
        canvas.translate(-width / 2, -height / 2)

    @classmethod
    def _draw_numbers(cls, canvas, spec: PageNumberSpec, label: str, width: float, height: float):
        from reportlab.lib.colors import HexColor
        from reportlab.pdfbase import pdfmetrics

        font_name, covers = cls._font()
        if not all(covers(character) for character in label):
            raise PdfStampInputError(cls.UNSUPPORTED_NUMBER_TEXT_MESSAGE)
        margin = spec.margin_mm * MM_TO_PT
        text_w = pdfmetrics.stringWidth(label, font_name, spec.font_size)
        x, y = cls._anchor(spec.position, width, height, margin, text_w, spec.font_size)
        canvas.saveState()
        canvas.setFillColor(HexColor("#000000"))
        canvas.setFont(font_name, spec.font_size)
        canvas.drawString(x, y, label)
        canvas.restoreState()
        return (x, y, x + text_w, y + spec.font_size)

    # --------------------------------------------------------- core stamp

    @classmethod
    def _stamp(cls, content: bytes, page_ranges: str, drawer, plan=None):
        """Stamp the selected pages. Returns (bytes, per-page boxes, stamped indexes, geometries).

        ``drawer(canvas, page index, display width, display height)`` draws one page's overlay and returns its
        label boxes. ``plan(selected indexes, page count)`` runs once the page count is known, before anything is
        drawn, and returns the indexes to stamp: a preview stamps just its page through this same path, so the
        preview matches the output.
        """
        with open_source_pdf(content) as pdf:
            page_count = len(pdf.pages)
            indexes = selected_indexes(page_ranges, page_count)
            if not indexes:
                raise PdfOptionError("Select at least one page or page range.")
            if plan is not None:
                indexes = plan(indexes, page_count)
            output, boxes_per_page, geometries = cls._stamp_pdf(pdf, indexes, drawer)
        return output, boxes_per_page, indexes, geometries

    @classmethod
    def _stamp_pdf(cls, pdf, indexes: list[int], drawer):
        """Draw one overlay per page in ``indexes`` on the open ``pdf``, place it and save.

        Returns (bytes, per-page boxes, geometries).
        """
        from reportlab.pdfgen import canvas as reportlab_canvas

        geometries = [cls._geometry(pdf.pages[index]) for index in indexes]
        boxes_per_page = []
        if indexes:
            overlay = io.BytesIO()
            canvas = reportlab_canvas.Canvas(overlay, pagesize=geometries[0]["display"])
            for index, geometry in zip(engine_work.track(indexes, "Drawing the new marks"), geometries):
                display_w, display_h = geometry["display"]
                canvas.setPageSize((display_w, display_h))
                boxes_per_page.append(drawer(canvas, index, display_w, display_h) or [])
                canvas.showPage()
            canvas.save()
            overlay_pdf = pikepdf.open(io.BytesIO(overlay.getvalue()))
            try:
                for position, (index, geometry) in enumerate(
                        zip(engine_work.track(indexes, "Adding them to pages"), geometries)):
                    cls._place(pdf, pdf.pages[index], overlay_pdf.pages[position], geometry, position)
            finally:
                overlay_pdf.close()
        return save_bounded(pdf, cls.MAX_OUTPUT_BYTES), boxes_per_page, geometries

    @staticmethod
    def _place(pdf, page, overlay_page, geometry, token: int) -> None:
        form = pdf.copy_foreign(overlay_page.as_form_xobject())
        name = f"/OfficeKitStamp{token}"
        page_xobjects(page)[name] = form
        a, b, c, d, e, f = geometry["matrix"]
        stamp = f"q {a:.6f} {b:.6f} {c:.6f} {d:.6f} {e:.6f} {f:.6f} cm {name} Do Q\n".encode("ascii")
        wrap_page_content(pdf, page, stamp)

    @classmethod
    def _overlap_pages(cls, content: bytes, indexes, geometries, boxes_per_page) -> list[int]:
        """1-based pages where a label box intersects a text or image object of the source page."""
        hits = []
        document = pdfium.PdfDocument(content)
        try:
            for index, geometry, boxes in zip(
                    engine_work.track(indexes, "Checking for overlaps"), geometries, boxes_per_page):
                if not boxes:
                    continue
                page = document[index]
                try:
                    objects = []
                    for obj in page.get_objects(filter=(pdfium_c.FPDF_PAGEOBJ_TEXT, pdfium_c.FPDF_PAGEOBJ_IMAGE)):
                        objects.append(obj)
                        if len(objects) > cls.MAX_OBJECTS_PER_PAGE:
                            break
                    if len(objects) > cls.MAX_OBJECTS_PER_PAGE:
                        hits.append(index + 1)
                        continue
                    stamp_boxes = [transform_rect(geometry["matrix"], *box) for box in boxes]
                    for obj in objects:
                        o_left, o_bottom, o_right, o_top = obj.get_bounds()
                        if any(o_left < s_right and o_right > s_left and o_bottom < s_top and o_top > s_bottom
                               for s_left, s_bottom, s_right, s_top in stamp_boxes):
                            hits.append(index + 1)
                            break
                finally:
                    page.close()
        finally:
            document.close()
        return sorted(set(hits))

    @classmethod
    def _preview_index(cls, document, preview_page: int) -> int:
        if isinstance(preview_page, bool):
            raise PdfOptionError("The preview page is outside this PDF.")
        if preview_page == cls.PREVIEW_FIRST_LANDSCAPE:
            for index in range(len(document)):
                page = document[index]
                try:
                    width, height = page.get_size()
                finally:
                    page.close()
                if width > height:
                    return index
            raise PdfOptionError("This PDF has no landscape page to preview.")
        if not 1 <= preview_page <= len(document):
            raise PdfOptionError("The preview page is outside this PDF.")
        return preview_page - 1

    @classmethod
    def _render_png(cls, content: bytes, preview_page: int) -> bytes:
        return render_page_png(content, lambda document: cls._preview_index(document, preview_page),
                               cls.PREVIEW_EDGE_PX, cls.PREVIEW_MAX_BYTES)

    @staticmethod
    def _preview_target(preview_page: int, page_count: int) -> int:
        """0-based index of a 1-based ``preview_page``; refused when it is outside the document."""
        if isinstance(preview_page, bool) or not 1 <= preview_page <= page_count:
            raise PdfOptionError("The preview page is outside this PDF.")
        return preview_page - 1

    # ------------------------------------------------------------ public

    @classmethod
    def watermark(cls, content: bytes, spec: WatermarkSpec) -> bytes:
        if spec.kind == "text" and isinstance(spec.text, str):
            spec = dataclasses.replace(spec, text=unicodedata.normalize("NFC", spec.text))
        cls._validate_watermark(spec)
        image = cls._image_reader(spec.image) if spec.kind == "image" else None

        def drawer(canvas, _index, width, height):
            cls._draw_watermark(canvas, spec, image, width, height)
            return None

        output, _, _, _ = cls._stamp(content, spec.page_ranges, drawer)
        return output

    @classmethod
    def watermark_preview(cls, content: bytes, spec: WatermarkSpec, preview_page: int) -> bytes:
        return cls._render_png(cls.watermark(content, spec), preview_page)

    @classmethod
    def page_numbers(cls, content: bytes, spec: PageNumberSpec) -> tuple[bytes, list[int]]:
        cls._validate_numbers(spec)
        with open_source_pdf(content) as source:
            page_count = len(source.pages)
        selected = selected_indexes(spec.page_ranges, page_count)
        if not selected:
            raise PdfOptionError("Select at least one page or page range.")
        ordered = sorted(selected)
        if spec.count_skipped:
            value_of = {index: spec.start + index for index in ordered}
            total = page_count
        else:
            value_of = {index: spec.start + rank for rank, index in enumerate(ordered)}
            total = len(ordered)
        if spec.number_format.startswith("roman") and max(value_of.values()) > 3999:
            raise PdfOptionError("Roman numbering stops at 3,999.")
        labels = {index: cls._label(spec, value_of[index], total) for index in ordered}

        def drawer(canvas, index, width, height):
            return [cls._draw_numbers(canvas, spec, labels[index], width, height)]

        output, boxes, indexes, geometries = cls._stamp(content, spec.page_ranges, drawer)
        overlaps = cls._overlap_pages(content, indexes, geometries, boxes)
        return output, overlaps

    @classmethod
    def page_numbers_preview(cls, content: bytes, spec: PageNumberSpec, preview_page: int):
        output, overlaps = cls.page_numbers(content, spec)
        return cls._render_png(output, preview_page), overlaps

    @staticmethod
    def _label(spec: PageNumberSpec, value: int, total: int) -> str:
        if spec.number_format == "number":
            return str(value)
        if spec.number_format == "page":
            return f"Page {value}"
        if spec.number_format == "page-of-total":
            return f"Page {value} of {total}"
        if spec.number_format == "roman-lower":
            return _roman(value).lower()
        if spec.number_format == "roman-upper":
            return _roman(value)
        return spec.template.replace("{n}", str(value)).replace("{total}", str(total))


# ----------------------------------------------------------------- header & footer, Bates (tools batch 1)

MAX_SLOT_CHARS = 128
MAX_BATES_FILES = 50
MAX_BATES_AFFIX_CHARS = 32
MAX_BATES_START = 999_999_999
MAX_BATES_DIGITS = 12
MAX_BATES_OUTPUT_BYTES = 128 * 1024 * 1024
MAX_FILE_TOKEN_CHARS = 128
HEADER_FOOTER_TOKENS = ("{n}", "{total}", "{date}", "{file}")
DATE_FORMATS = {
    "d_mon_yyyy": lambda day: f"{day.day} {day.strftime('%b')} {day.year}",
    "iso": lambda day: day.isoformat(),
    "dd_mm_yyyy": lambda day: day.strftime("%d/%m/%Y"),
    "mm_dd_yyyy": lambda day: day.strftime("%m/%d/%Y"),
}
BATES_POSITIONS = ("bottom_left", "bottom_centre", "bottom_right", "top_left", "top_centre", "top_right")
SLOTS = ("left", "centre", "right")
UNSUPPORTED_SCRIPT_MESSAGE = ("The text uses characters the bundled font can't draw. "
                              "Latin, Greek and Cyrillic are supported.")


class UnsupportedScriptError(PdfStampInputError):
    """Stamp text has a character outside the bundled font (stable code ``unsupported_script``)."""


class DigitsOverflowError(PdfOptionError):
    """The last Bates number needs more digits than chosen (stable code ``digits_overflow``)."""


@dataclass(frozen=True)
class Band:
    left: str = ""
    centre: str = ""
    right: str = ""


@dataclass(frozen=True)
class HeaderFooterSpec:
    header: Band | None
    footer: Band | None
    date_format: str
    font_size: int
    color: str
    margin_mm: int
    page_ranges: str = ""


@dataclass(frozen=True)
class BatesSpec:
    prefix: str
    suffix: str
    start: int
    digits: int
    position: str
    font_size: int
    margin_mm: int


def _plain_text(value: str) -> bool:
    return isinstance(value, str) and not any(unicodedata.category(character) in ("Cc", "Cf") for character in value)


def valid_slot(text: str) -> bool:
    """A slot is ≤ 128 characters with only the four tokens; any other brace content is refused, never rewritten."""
    if not _plain_text(text) or len(text) > MAX_SLOT_CHARS:
        return False
    remainder = text
    for token in HEADER_FOOTER_TOKENS:
        remainder = remainder.replace(token, "")
    return "{" not in remainder and "}" not in remainder


def _file_token(file_name: str) -> str:
    name = str(file_name or "").replace("\\", "/").rsplit("/", 1)[-1]
    name = "".join(character for character in name if unicodedata.category(character) not in ("Cc", "Cf"))
    return name[:MAX_FILE_TOKEN_CHARS] or "document.pdf"


def _draw_slot(canvas, font_name, text, slot, top, width, height, margin, size):
    from reportlab.pdfbase import pdfmetrics

    text_w = pdfmetrics.stringWidth(text, font_name, size)
    x = {"left": margin, "centre": (width - text_w) / 2, "right": width - margin - text_w}[slot]
    y = height - margin - size if top else margin
    canvas.drawString(x, y, text)
    return (x, y, x + text_w, y + size)


class PdfBandStampEngine:
    """Header/footer bands and Bates numbers, drawn through PdfStampEngine's overlay, so rotated pages read upright."""

    @staticmethod
    def _check_glyphs(texts) -> None:
        _, covers = PdfStampEngine._font()
        if not all(covers(character) for text in texts for character in text):
            raise UnsupportedScriptError(UNSUPPORTED_SCRIPT_MESSAGE)

    @staticmethod
    def _validate_common(font_size, color, margin_mm, size_range):
        low, high = size_range
        if isinstance(font_size, bool) or not low <= font_size <= high:
            raise PdfOptionError("Font size is out of range.")
        if not isinstance(color, str) or len(color) != 7 or not color.startswith("#"):
            raise PdfOptionError("Color must be #RRGGBB.")
        try:
            int(color[1:], 16)
        except ValueError as error:
            raise PdfOptionError("Color must be #RRGGBB.") from error
        if isinstance(margin_mm, bool) or not 0 <= margin_mm <= 50:
            raise PdfOptionError("Margin must be between 0 and 50 mm.")

    @classmethod
    def header_footer(cls, content: bytes, spec: HeaderFooterSpec, file_name: str, today) -> tuple[bytes, list[int]]:
        """Stamp the bands on the selected pages. Returns (bytes, 1-based pages where a band touches content)."""
        return cls._header_footer(content, spec, file_name, today)

    @classmethod
    def header_footer_preview(cls, content, spec, file_name, today, preview_page: int) -> tuple[bytes, list[int]]:
        """PNG of one page stamped through the output path (P-164), and whether that page's band touches content.

        ``preview_page`` 0 is the first page in the range. Only the previewed page is stamped and checked.
        """
        target = []

        def pick(indexes, page_count):
            target.append(indexes[0] if preview_page == 0 else PdfStampEngine._preview_target(preview_page, page_count))
            return [target[0]] if target[0] in indexes else []

        output, overlaps = cls._header_footer(content, spec, file_name, today, pick)
        return PdfStampEngine._render_png(output, target[0] + 1), overlaps

    @classmethod
    def _header_footer(cls, content: bytes, spec: HeaderFooterSpec, file_name: str, today, pick=None):
        if spec.date_format not in DATE_FORMATS:
            raise PdfOptionError("Unsupported date format.")
        cls._validate_common(spec.font_size, spec.color, spec.margin_mm, (6, 36))
        bands = [(top, band) for top, band in ((True, spec.header), (False, spec.footer)) if band is not None]
        slots = [(top, slot, getattr(band, slot)) for top, band in bands for slot in SLOTS]
        if not any(text for _, _, text in slots):
            raise PdfOptionError("Enter text in at least one header or footer field.")
        if not all(valid_slot(text) for _, _, text in slots):
            raise PdfOptionError("Header and footer fields allow {n}, {total}, {date} and {file} only.")
        values = {"{date}": DATE_FORMATS[spec.date_format](today), "{file}": _file_token(file_name)}
        texts = {}

        def plan(selected, total):
            # The page count comes from the stamping pass itself, so the PDF is opened once.
            stamped = selected if pick is None else pick(selected, total)

            def expand(text, page_number):
                for token, value in (("{n}", str(page_number)), ("{total}", str(total)), *values.items()):
                    text = text.replace(token, value)
                return text

            # Pages differ only in digits, so the first selected page stands in for an unstamped preview page.
            texts.update({index: [(top, slot, expand(text, index + 1)) for top, slot, text in slots if text]
                          for index in {*stamped, selected[0]}})
            cls._check_glyphs(text for entries in texts.values() for _, _, text in entries)
            return stamped

        font_name, _ = PdfStampEngine._font()
        margin = spec.margin_mm * MM_TO_PT

        from reportlab.lib.colors import HexColor

        def drawer(canvas, index, width, height):
            canvas.saveState()
            canvas.setFillColor(HexColor(spec.color))
            canvas.setFont(font_name, spec.font_size)
            boxes = [_draw_slot(canvas, font_name, text, slot, top, width, height, margin, spec.font_size)
                     for top, slot, text in texts[index]]
            canvas.restoreState()
            return boxes

        output, boxes, indexes, geometries = PdfStampEngine._stamp(content, spec.page_ranges, drawer, plan)
        return output, PdfStampEngine._overlap_pages(content, indexes, geometries, boxes)

    # ---------------------------------------------------------------- Bates

    @classmethod
    def _validate_bates(cls, spec: BatesSpec) -> None:
        for affix in (spec.prefix, spec.suffix):
            if not _plain_text(affix) or len(affix) > MAX_BATES_AFFIX_CHARS:
                raise PdfOptionError("Prefix and suffix allow up to 32 characters.")
        if isinstance(spec.start, bool) or not 0 <= spec.start <= MAX_BATES_START:
            raise PdfOptionError("Start is out of range.")
        if isinstance(spec.digits, bool) or not 1 <= spec.digits <= MAX_BATES_DIGITS:
            raise PdfOptionError("Digits must be between 1 and 12.")
        if spec.position not in BATES_POSITIONS:
            raise PdfOptionError("Unsupported position.")
        cls._validate_common(spec.font_size, "#000000", spec.margin_mm, (6, 24))
        cls._check_glyphs((spec.prefix, spec.suffix))

    @staticmethod
    def bates_label(spec: BatesSpec, number: int) -> str:
        return f"{spec.prefix}{number:0{spec.digits}d}{spec.suffix}"

    @classmethod
    def _bates_drawer(cls, spec: BatesSpec, first: int):
        """Draws ``first + page index`` at the chosen position; shared by the output and the preview (P-164)."""
        font_name, _ = PdfStampEngine._font()
        margin = spec.margin_mm * MM_TO_PT
        vertical, horizontal = spec.position.split("_")
        slot = {"left": "left", "centre": "centre", "right": "right"}[horizontal]

        from reportlab.lib.colors import HexColor

        def drawer(canvas, index, width, height):
            canvas.saveState()
            canvas.setFillColor(HexColor("#000000"))
            canvas.setFont(font_name, spec.font_size)
            box = _draw_slot(canvas, font_name, cls.bates_label(spec, first + index), slot, vertical == "top",
                             width, height, margin, spec.font_size)
            canvas.restoreState()
            return [box]

        return drawer

    @staticmethod
    def _check_digits(spec: BatesSpec, last: int) -> None:
        if len(str(last)) > spec.digits:
            raise DigitsOverflowError("The last number needs more digits than chosen.")

    @classmethod
    def bates(cls, files: list[tuple[str, bytes]], spec: BatesSpec) -> tuple[bytes, int]:
        """Number every page of every file with one running counter. Returns (ZIP bytes, last number)."""
        cls._validate_bates(spec)
        if not 1 <= len(files) <= MAX_BATES_FILES:
            raise PdfOptionError("Choose 1 to 50 PDF files.")
        with contextlib.ExitStack() as stack:
            # Each file is parsed once: the open document gives the page count and is then stamped.
            sources = [stack.enter_context(open_source_pdf(content)) for _, content in files]
            counts = [len(source.pages) for source in sources]
            last = spec.start + sum(counts) - 1
            cls._check_digits(spec, last)
            archive = BoundedPdfBuffer(MAX_BATES_OUTPUT_BYTES)
            rows = io.StringIO()
            writer = csv.writer(rows, lineterminator="\r\n")
            writer.writerow(["file", "first", "last", "pages"])
            names = _unique_names([name for name, _ in files])
            number = spec.start
            with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
                for source, name, pages in zip(engine_work.track(sources, "Numbering files", "file"), names, counts):
                    output, _, _ = PdfStampEngine._stamp_pdf(source, list(range(pages)),
                                                             cls._bates_drawer(spec, number))
                    bundle.writestr(name, output)
                    first, final = (cls.bates_label(spec, value) for value in (number, number + pages - 1))
                    writer.writerow([*map(sanitize_spreadsheet_text, (name, first, final)), pages])
                    number += pages
                bundle.writestr("bates-index.csv", rows.getvalue().encode("utf-8"))
        return archive.getvalue(), last

    @classmethod
    def bates_preview(cls, content: bytes, spec: BatesSpec, preview_page: int) -> bytes:
        """PNG of one page of the first file, numbered from ``start`` through the same drawing path (P-164).

        Only the previewed page is stamped; ``preview_page`` 0 is the first page.
        """
        cls._validate_bates(spec)
        target = []

        def plan(_indexes, page_count):
            cls._check_digits(spec, spec.start + page_count - 1)
            target.append(PdfStampEngine._preview_target(preview_page or 1, page_count))
            return target

        output, _, _, _ = PdfStampEngine._stamp(content, "", cls._bates_drawer(spec, spec.start), plan)
        return PdfStampEngine._render_png(output, target[0] + 1)


def _unique_names(names: list[str]) -> list[str]:
    """``<stem>-bates.pdf`` per input, path parts and control characters removed, made unique case-insensitively."""
    result, seen = [], set()
    for raw in names:
        base = _file_token(raw)
        stem = base[:-4] if base.lower().endswith(".pdf") else base
        stem = stem.strip(" .") or "document"
        candidate = f"{stem}-bates.pdf"
        counter = 2
        while candidate.casefold() in seen:
            candidate = f"{stem}-bates-{counter}.pdf"
            counter += 1
        seen.add(candidate.casefold())
        result.append(candidate)
    return result
