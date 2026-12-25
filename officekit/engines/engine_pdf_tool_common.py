"""Shared source handling for the PDF tool slice engines (P06, P08, P10, P12-P17)."""

import hashlib
import io
import math
import os
import sys
from collections.abc import Callable

import pikepdf
import pypdfium2 as pdfium

from officekit.engines.engine_pdf_advanced import AdvancedPdfEngine
from officekit.engines.engine_pdf_ranges import parse_page_ranges
from officekit.engines.engine_pdf_security import BoundedPdfBuffer, save_pdf

MAX_TOOL_PAGES = AdvancedPdfEngine.MAX_PAGE_MANAGEMENT_PAGES
BUNDLED_FONT_FILE = "NotoSans-Regular.ttf"
_REPO_FONT_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "assets", "fonts")
_FONT_NAME_PREFIX = "OfficeKitSans"


class PdfOptionError(ValueError):
    """A bad option or page selection (the caller's request), not a bad PDF. Gets the options copy (422)."""


MM_TO_PT = 72.0 / 25.4
PAGE_PRESETS_PT = {
    "a4": (595.2756, 841.8898), "a5": (419.5276, 595.2756), "letter": (612.0, 792.0),
    "legal": (612.0, 1008.0), "tabloid": (792.0, 1224.0),
}
_UNIT_TO_POINTS = {"pt": 1.0, "mm": MM_TO_PT, "in": 72.0}


_MALFORMED_PAGE_MESSAGE = "The PDF page structure is invalid."


def _check_page_structure(page) -> None:
    """Reject geometry, rotation and annotation shapes the engines cannot process (CR-2).

    Each failure is a ValueError, so the route returns the fixed PDF copy (422) rather than the 500 boundary.
    """
    for box in (page.obj.get("/MediaBox"), page.obj.get("/CropBox")):
        if box is None:
            continue
        try:
            coordinates = [float(value) for value in box]
        except (TypeError, ValueError) as error:
            raise ValueError(_MALFORMED_PAGE_MESSAGE) from error
        if len(coordinates) != 4 or not all(math.isfinite(value) for value in coordinates):
            raise ValueError(_MALFORMED_PAGE_MESSAGE)
        if coordinates[2] <= coordinates[0] or coordinates[3] <= coordinates[1]:
            raise ValueError(_MALFORMED_PAGE_MESSAGE)
    page_rotation(page.obj)
    annotations = page.obj.get("/Annots")
    if annotations is None:
        return
    if not isinstance(annotations, pikepdf.Array):
        raise ValueError(_MALFORMED_PAGE_MESSAGE)
    for annotation in annotations:
        if not isinstance(annotation, pikepdf.Dictionary):
            raise ValueError(_MALFORMED_PAGE_MESSAGE)
        appearance = annotation.get("/AP")
        if appearance is not None and not isinstance(appearance, pikepdf.Dictionary):
            raise ValueError(_MALFORMED_PAGE_MESSAGE)


def open_source_pdf(content: bytes) -> pikepdf.Pdf:
    """Open an upload read-only. Caller closes the returned document."""
    if not isinstance(content, bytes) or not content:
        raise ValueError("PDF input must be non-empty bytes")
    pdf = pikepdf.open(io.BytesIO(content))
    try:
        page_count = len(pdf.pages)
        if not 1 <= page_count <= MAX_TOOL_PAGES:
            raise ValueError("The PDF must contain between 1 and 2,000 pages.")
        for page in pdf.pages:
            _check_page_structure(page)
    except Exception:
        pdf.close()
        raise
    return pdf


def count_pages(content: bytes) -> int:
    with open_source_pdf(content) as pdf:
        return len(pdf.pages)


def selected_indexes(page_ranges: str, page_count: int) -> list[int]:
    """Empty selection means every page; any other value uses the strict range grammar."""
    if not isinstance(page_ranges, str):
        raise PdfOptionError("Page ranges must be text.")
    if not page_ranges.strip():
        return list(range(page_count))
    try:
        return parse_page_ranges(page_ranges, page_count, MAX_TOOL_PAGES)
    except ValueError as error:
        raise PdfOptionError(str(error)) from error


def inherited_value(node, key: str):
    """First non-null value of ``key`` on ``node`` or its /Parent chain (bounded depth)."""
    current = node
    depth = 0
    while current is not None and depth < 64:
        value = current.get(key)
        if value is not None:
            return value
        current = current.get("/Parent")
        depth += 1
    return None


def page_xobjects(page) -> pikepdf.Dictionary:
    """The page's /XObject dictionary, creating /Resources (copied from inherited ones) when absent."""
    resources = page.obj.get("/Resources")
    if resources is None:
        resources = pikepdf.Dictionary()
        inherited = inherited_value(page.obj, "/Resources")
        if inherited is not None:
            for key in inherited.keys():
                resources[key] = inherited[key]
        page.obj["/Resources"] = resources
    xobjects = resources.get("/XObject")
    if xobjects is None:
        xobjects = pikepdf.Dictionary()
        resources["/XObject"] = xobjects
    return xobjects


def wrap_page_content(pdf: pikepdf.Pdf, page, body: bytes) -> None:
    """Bracket the page's existing content in q/Q, then append ``body`` (which must be self-balanced)."""
    page.contents_add(pdf.make_stream(b"q\n"), prepend=True)
    page.contents_add(pdf.make_stream(b"Q\n" + body))


def page_rotation(node) -> int:
    """Effective /Rotate, resolved through /Parent because the value is inheritable."""
    current = node
    while current is not None:
        value = current.get("/Rotate")
        if value is not None:
            try:
                rotation = int(value) % 360
            except (TypeError, ValueError) as error:
                raise ValueError("Unsupported page rotation.") from error
            if rotation % 90:
                raise ValueError("Unsupported page rotation.")
            return rotation
        current = current.get("/Parent")
    return 0


def save_bounded(pdf: pikepdf.Pdf, max_bytes: int, **options) -> bytes:
    """Serialise through the bounded writer so the output cap stops work before it is exceeded."""
    output = BoundedPdfBuffer(max_bytes)
    save_pdf(pdf, output, **options)
    return output.getvalue()


def to_points(value, unit: str) -> float:
    if unit not in _UNIT_TO_POINTS:
        raise PdfOptionError("Units must be mm, in or pt.")
    if isinstance(value, bool) or value is None:
        raise PdfOptionError("Page size values must be numbers.")
    return float(value) * _UNIT_TO_POINTS[unit]


# ----------------------------------------------------------------- displayed-page geometry


def display_size(page) -> tuple[float, float]:
    """Crop box size as the viewer shows it (width and height swap at 90 and 270 degrees)."""
    x0, y0, x1, y1 = (float(value) for value in page.cropbox)
    width, height = x1 - x0, y1 - y0
    return (height, width) if page_rotation(page.obj) in (90, 270) else (width, height)


def display_matrix(page) -> tuple:
    """Map displayed coordinates (after /Rotate, origin at the crop box's displayed lower left) to page space."""
    x0, y0, x1, y1 = (float(value) for value in page.cropbox)
    width, height = x1 - x0, y1 - y0
    rotation = page_rotation(page.obj)
    if rotation == 0:
        return (1.0, 0.0, 0.0, 1.0, x0, y0)
    if rotation == 90:
        return (0.0, 1.0, -1.0, 0.0, width + x0, y0)
    if rotation == 180:
        return (-1.0, 0.0, 0.0, -1.0, width + x0, height + y0)
    return (0.0, -1.0, 1.0, 0.0, x0, height + y0)


def apply_matrix(matrix, u: float, v: float) -> tuple[float, float]:
    a, b, c, d, e, f = matrix
    return a * u + c * v + e, b * u + d * v + f


def transform_rect(matrix, left: float, bottom: float, right: float, top: float) -> tuple:
    """Bounding box (min x, min y, max x, max y) of a rectangle after ``matrix``."""
    corners = [apply_matrix(matrix, u, v) for u, v in ((left, bottom), (right, bottom), (left, top), (right, top))]
    xs = [point[0] for point in corners]
    ys = [point[1] for point in corners]
    return min(xs), min(ys), max(xs), max(ys)


# ----------------------------------------------------------------- rendering


def clamped_scale(dpi: float, width_pt: float, height_pt: float, max_pixels: int) -> float:
    """Render scale for ``dpi``, lowered so one page stays within ``max_pixels``."""
    scale = dpi / 72
    pixels = width_pt * scale * height_pt * scale
    if pixels > max_pixels:
        scale *= math.sqrt(max_pixels / pixels)
    return scale


def render_page_png(content: bytes, choose_index: int | Callable, long_edge_px: int, max_bytes: int) -> bytes:
    """PNG of one page with its long edge at ``long_edge_px``; page and bitmap handles are always closed.

    ``choose_index`` is a 0-based page index or a function of the open pdfium document that returns one.
    Raises ValueError when the PNG is larger than ``max_bytes``.
    """
    document = pdfium.PdfDocument(content)
    try:
        index = choose_index(document) if callable(choose_index) else choose_index
        page = document[index]
        try:
            width, height = page.get_size()
            bitmap = page.render(scale=long_edge_px / max(width, height))
            try:
                image = bitmap.to_pil()
            finally:
                bitmap.close()
            output = io.BytesIO()
            image.save(output, format="PNG")
        finally:
            page.close()
    finally:
        document.close()
    data = output.getvalue()
    if len(data) > max_bytes:
        raise ValueError("The preview image exceeds the preview size limit.")
    return data


# ----------------------------------------------------------------- report text


def format_ranges(pages: list[int], limit: int = 256) -> str:
    """Compact 1-based ranges such as ``1-3,5``; cut with an ellipsis at ``limit`` characters."""
    if not pages:
        return ""
    ordered = sorted(set(pages))
    parts = []
    start = previous = ordered[0]
    for number in ordered[1:] + [None]:
        if number is not None and number == previous + 1:
            previous = number
            continue
        parts.append(str(start) if start == previous else f"{start}-{previous}")
        if number is not None:
            start = previous = number
    text = ",".join(parts)
    if len(text) > limit:
        text = text[: limit - 1].rstrip(",") + "…"
    return text


# ----------------------------------------------------------------- bundled font


def bundled_font_path(filename: str = BUNDLED_FONT_FILE) -> str:
    """Packaged sidecar copy first (PyInstaller puts assets under fonts/), then the repo copy."""
    candidates = []
    if getattr(sys, "_MEIPASS", None):
        candidates.append(os.path.join(sys._MEIPASS, "fonts", filename))
    candidates.append(os.path.join(_REPO_FONT_DIR, filename))
    return next((path for path in candidates if os.path.isfile(path)), candidates[-1])


def register_font(path: str) -> str:
    """Register the TrueType font at ``path`` once and return its name.

    The name is keyed by the file's absolute path, so a different font file never reuses another file's
    registration. Every style of the family maps to the same face, so emphasis markup never fails.
    """
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    name = f"{_FONT_NAME_PREFIX}-{hashlib.sha256(os.path.abspath(path).encode('utf-8')).hexdigest()[:12]}"
    if name not in pdfmetrics.getRegisteredFontNames():
        pdfmetrics.registerFont(TTFont(name, path))
        pdfmetrics.registerFontFamily(name, normal=name, bold=name, italic=name, boldItalic=name)
    return name


def bundled_font() -> str:
    """The registered name of the bundled Noto Sans (Latin, Greek and Cyrillic)."""
    return register_font(bundled_font_path())
