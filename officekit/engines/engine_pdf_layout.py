"""Page layout tools (tools batch 1, H§5.1): N-up, booklet, interleave, content boxes, margin crop, blank pages.

Placement uses each source page as a form XObject (``Page.as_form_xobject`` keeps /Rotate and /UserUnit in
its /Matrix), so rotated sources land upright. Every placed XObject is named ``/OkP<source page>`` so the
output's page order can be read back structurally (P-071). Content boxes and blank pages come from a
grayscale render at ``SCAN_DPI``; the pixel budget is checked from page sizes before anything renders (P-165).
"""

import io
import math
import zipfile
from dataclasses import dataclass

import pikepdf
import pypdfium2 as pdfium

from officekit.engines.engine_pdf_images import PdfImageExportEngine
from officekit.engines.engine_pdf_security import PdfOutputLimitError
from officekit.engines.engine_pdf_tool_common import (
    MM_TO_PT,
    PdfOptionError,
    open_source_pdf,
    page_rotation,
    save_bounded,
    selected_indexes,
)

SCAN_DPI = 36
WHITE_LEVEL = {"near_white": 245, "white": 254}
BLANK_INK_RATIO = {"near_white": 0.0015, "white": 0.0}
MIN_CROP_PT = 36
MAX_BOOKLET_PAGES = 1_000
SHEETS = {"a4": (595.28, 841.89), "letter": (612.0, 792.0)}
MAX_OUTPUT_BYTES = 64 * 1024 * 1024
MAX_ZIP_OUTPUT_BYTES = 2 * MAX_OUTPUT_BYTES
# One page is scanned at no more than the export engine's per-page budget (a huge page scans at a lower DPI);
# a whole scan may not exceed the total below, computed from the page sizes before the first render.
MAX_SCAN_PAGE_PIXELS = PdfImageExportEngine.MAX_PAGE_PIXELS
MAX_SCAN_TOTAL_PIXELS = PdfImageExportEngine.MAX_TOTAL_PIXELS * 3
NUP_GRIDS = {2: ((2, 1), (1, 2)), 4: ((2, 2), (2, 2)), 6: ((3, 2), (2, 3)), 9: ((3, 3), (3, 3))}
BORDER_WIDTH_PT = 0.5
MAX_GAP_MM = 20
MAX_KEEP_MARGIN_MM = 50
MAX_FIXED_MARGIN_MM = 200
XOBJECT_PREFIX = "/OkP"


class CropEmptyError(ValueError):
    """A crop box would be smaller than ``MIN_CROP_PT`` on a side."""


class TooManyPagesError(ValueError):
    """The document has more pages than the operation allows."""


@dataclass(frozen=True)
class NupSpec:
    per_sheet: int
    order: str
    sheet: str
    orientation: str
    gap_mm: float
    borders: bool
    page_ranges: str = ""


@dataclass(frozen=True)
class MarginCropSpec:
    mode: str
    keep_margin_mm: float
    fixed_mm: dict | None
    uniform: bool
    page_ranges: str = ""


# ----------------------------------------------------------------- geometry helpers


def _display_size(page) -> tuple[float, float]:
    x0, y0, x1, y1 = (float(value) for value in page.cropbox)
    width, height = x1 - x0, y1 - y0
    return (height, width) if page_rotation(page.obj) in (90, 270) else (width, height)


def _display_matrix(page):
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


def _apply(matrix, u: float, v: float) -> tuple[float, float]:
    a, b, c, d, e, f = matrix
    return a * u + c * v + e, b * u + d * v + f


def _display_rect_to_page(page, left: float, bottom: float, right: float, top: float) -> tuple:
    corners = [_apply(_display_matrix(page), u, v) for u, v in ((left, bottom), (right, bottom), (left, top), (right, top))]
    xs = [point[0] for point in corners]
    ys = [point[1] for point in corners]
    return (min(xs), min(ys), max(xs), max(ys))


def _form_extent(form) -> tuple[float, float, float, float]:
    """Extent of a form XObject's /BBox after its /Matrix, as (min x, min y, max x, max y)."""
    bx0, by0, bx1, by1 = (float(value) for value in form.BBox)
    matrix = tuple(float(value) for value in form.get("/Matrix", [1, 0, 0, 1, 0, 0]))
    corners = [_apply(matrix, u, v) for u, v in ((bx0, by0), (bx1, by0), (bx0, by1), (bx1, by1))]
    xs = [point[0] for point in corners]
    ys = [point[1] for point in corners]
    return min(xs), min(ys), max(xs), max(ys)


def _place(form, cell) -> tuple[str, tuple]:
    """Content that draws ``form`` scaled to fit ``cell`` (x, y, w, h), centred. Returns (operators, placed rect)."""
    min_x, min_y, max_x, max_y = _form_extent(form)
    width, height = max_x - min_x, max_y - min_y
    cell_x, cell_y, cell_w, cell_h = cell
    scale = min(cell_w / width, cell_h / height)
    placed_w, placed_h = width * scale, height * scale
    left = cell_x + (cell_w - placed_w) / 2
    bottom = cell_y + (cell_h - placed_h) / 2
    tx, ty = left - min_x * scale, bottom - min_y * scale
    return f"{scale:.6f} 0 0 {scale:.6f} {tx:.4f} {ty:.4f} cm", (left, bottom, placed_w, placed_h)


def _new_sheet(output: pikepdf.Pdf, size: tuple[float, float], placements: list, borders: bool) -> None:
    """Add one sheet that draws each (source page number, form, cell) placement."""
    page = output.add_blank_page(page_size=size)
    xobjects = pikepdf.Dictionary()
    operators = []
    for number, form, cell in placements:
        name = f"{XOBJECT_PREFIX}{number}"
        xobjects[name] = form
        transform, (left, bottom, width, height) = _place(form, cell)
        operators.append(f"q {transform} {name} Do Q")
        if borders:
            operators.append(f"q 0 G {BORDER_WIDTH_PT} w {left:.4f} {bottom:.4f} {width:.4f} {height:.4f} re S Q")
    page.obj.Resources = pikepdf.Dictionary(XObject=xobjects)
    page.obj.Contents = output.make_stream(("\n".join(operators) + "\n").encode("ascii"))


def placed_source_pages(content: bytes) -> list[list[int]]:
    """Source page numbers drawn on each output sheet, in drawing order (structure read-back for tests and checks)."""
    sheets = []
    with pikepdf.open(io.BytesIO(content)) as pdf:
        for page in pdf.pages:
            numbers = []
            for operands, operator in pikepdf.parse_content_stream(page):
                if str(operator) == "Do" and str(operands[0]).startswith(XOBJECT_PREFIX):
                    numbers.append(int(str(operands[0])[len(XOBJECT_PREFIX):]))
            sheets.append(numbers)
    return sheets


# ----------------------------------------------------------------- N-up


def _nup_sheet_size(spec: NupSpec, first_display: tuple[float, float]) -> tuple[float, float, tuple[int, int]]:
    base = SHEETS[spec.sheet] if spec.sheet in SHEETS else first_display
    portrait = (min(base), max(base))
    landscape = (max(base), min(base))
    landscape_grid, portrait_grid = NUP_GRIDS[spec.per_sheet]
    if spec.orientation == "portrait":
        return (*portrait, portrait_grid)
    if spec.orientation == "landscape":
        return (*landscape, landscape_grid)
    # auto: the orientation whose cells hold the first page larger (portrait wins a tie).
    gap = spec.gap_mm * MM_TO_PT

    def fit(size, grid):
        columns, rows = grid
        cell_w = (size[0] - gap * (columns + 1)) / columns
        cell_h = (size[1] - gap * (rows + 1)) / rows
        return min(cell_w / first_display[0], cell_h / first_display[1])

    if fit(landscape, landscape_grid) > fit(portrait, portrait_grid):
        return (*landscape, landscape_grid)
    return (*portrait, portrait_grid)


def _cells(width: float, height: float, grid: tuple[int, int], gap: float, order: str) -> list[tuple]:
    columns, rows = grid
    cell_w = (width - gap * (columns + 1)) / columns
    cell_h = (height - gap * (rows + 1)) / rows
    if cell_w <= 0 or cell_h <= 0:
        raise PdfOptionError("The gap leaves no room for pages on this sheet.")
    slots = []
    if order == "across":
        positions = [(column, row) for row in range(rows) for column in range(columns)]
    else:
        positions = [(column, row) for column in range(columns) for row in range(rows)]
    for column, row in positions:
        x = gap + column * (cell_w + gap)
        y = height - gap - (row + 1) * cell_h - row * gap
        slots.append((x, y, cell_w, cell_h))
    return slots


def n_up(content: bytes, spec: NupSpec) -> tuple[bytes, int]:
    """Place ``per_sheet`` source pages on each new sheet. Returns (PDF bytes, sheet count)."""
    if spec.per_sheet not in NUP_GRIDS or spec.order not in ("across", "down"):
        raise PdfOptionError("Unsupported N-up layout.")
    if spec.sheet not in (*SHEETS, "source") or spec.orientation not in ("auto", "portrait", "landscape"):
        raise PdfOptionError("Unsupported N-up sheet.")
    if not 0 <= spec.gap_mm <= MAX_GAP_MM:
        raise PdfOptionError("The gap must be between 0 and 20 mm.")
    with open_source_pdf(content) as source:
        indexes = selected_indexes(spec.page_ranges, len(source.pages))
        width, height, grid = _nup_sheet_size(spec, _display_size(source.pages[indexes[0]]))
        cells = _cells(width, height, grid, spec.gap_mm * MM_TO_PT, spec.order)
        output = pikepdf.new()
        try:
            for start in range(0, len(indexes), spec.per_sheet):
                chunk = indexes[start:start + spec.per_sheet]
                placements = [
                    (index + 1, output.copy_foreign(source.pages[index].as_form_xobject()), cell)
                    for index, cell in zip(chunk, cells)
                ]
                _new_sheet(output, (width, height), placements, spec.borders)
            sheets = len(output.pages)
            data = save_bounded(output, MAX_OUTPUT_BYTES)
        finally:
            output.close()
    if count_output_pages(data) != math.ceil(len(indexes) / spec.per_sheet):
        raise ValueError("The N-up output has an unexpected sheet count.")
    return data, sheets


def count_output_pages(content: bytes) -> int:
    with pikepdf.open(io.BytesIO(content)) as pdf:
        return len(pdf.pages)


# ----------------------------------------------------------------- booklet


def booklet_order(page_count: int, binding: str = "left") -> list[tuple[tuple, tuple]]:
    """Saddle-stitch imposition. Returns [(front (left, right), back (left, right))] of 1-based pages, None for blanks."""
    padded = math.ceil(page_count / 4) * 4
    real = lambda number: number if number <= page_count else None  # noqa: E731 - small local mapping
    sides = []
    for sheet in range(padded // 4):
        front = (real(padded - 2 * sheet), real(2 * sheet + 1))
        back = (real(2 * sheet + 2), real(padded - 2 * sheet - 1))
        if binding == "right":
            front, back = front[::-1], back[::-1]
        sides.append((front, back))
    return sides


def booklet(content: bytes, binding: str, sheet: str, printing: str) -> tuple[bytes, str, int]:
    """Impose a booklet. Returns (bytes, media type, blank pages added); fronts_then_backs is a ZIP of two PDFs."""
    if binding not in ("left", "right") or sheet not in SHEETS or printing not in ("duplex", "fronts_then_backs"):
        raise PdfOptionError("Unsupported booklet options.")
    with open_source_pdf(content) as source:
        page_count = len(source.pages)
        if page_count > MAX_BOOKLET_PAGES:
            raise TooManyPagesError("Booklets support up to 1,000 pages.")
        width, height = max(SHEETS[sheet]), min(SHEETS[sheet])
        cells = [(0.0, 0.0, width / 2, height), (width / 2, 0.0, width / 2, height)]
        order = booklet_order(page_count, binding)
        blanks = math.ceil(page_count / 4) * 4 - page_count

        def side(output, pages, forms):
            placements = [(number, forms[number], cell) for number, cell in zip(pages, cells) if number is not None]
            _new_sheet(output, (width, height), placements, False)

        def build(selector) -> bytes:
            output = pikepdf.new()
            try:
                forms = {number: output.copy_foreign(source.pages[number - 1].as_form_xobject())
                         for number in range(1, page_count + 1)}
                for front, back in order:
                    for pages in selector(front, back):
                        side(output, pages, forms)
                return save_bounded(output, MAX_OUTPUT_BYTES)
            finally:
                output.close()

        if printing == "duplex":
            return build(lambda front, back: (front, back)), "application/pdf", blanks
        fronts = build(lambda front, back: (front,))
        backs = build(lambda front, back: (back,))
    archive = _BoundedBytes(MAX_ZIP_OUTPUT_BYTES)
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as bundle:
        bundle.writestr("fronts.pdf", fronts)
        bundle.writestr("backs.pdf", backs)
    return archive.getvalue(), "application/zip", blanks


class _BoundedBytes(io.BytesIO):
    def __init__(self, max_bytes: int):
        super().__init__()
        self.max_bytes = max_bytes

    def write(self, data):
        if self.tell() + len(data) > self.max_bytes:
            raise PdfOutputLimitError()
        return super().write(data)


# ----------------------------------------------------------------- interleave


def interleave(content_a: bytes, content_b: bytes, reverse_b: bool, uneven: str) -> tuple[bytes, int]:
    """A1, B1, A2, B2, …; B reversed when asked; the longer tail appended or dropped. Returns (bytes, pages)."""
    if uneven not in ("append", "stop") or not isinstance(reverse_b, bool):
        raise PdfOptionError("Unsupported interleave options.")
    with open_source_pdf(content_a) as first, open_source_pdf(content_b) as second:
        a_pages = list(first.pages)
        b_pages = list(second.pages)
        if reverse_b:
            b_pages.reverse()
        order = []
        for index in range(max(len(a_pages), len(b_pages))):
            if uneven == "stop" and (index >= len(a_pages) or index >= len(b_pages)):
                break
            if index < len(a_pages):
                order.append(a_pages[index])
            if index < len(b_pages):
                order.append(b_pages[index])
        output = pikepdf.new()
        try:
            for page in order:
                output.pages.append(page)
            data = save_bounded(output, MAX_OUTPUT_BYTES)
            pages = len(output.pages)
        finally:
            output.close()
    return data, pages


# ----------------------------------------------------------------- scanning


def _scan_scale(width_pt: float, height_pt: float) -> float:
    scale = SCAN_DPI / 72
    pixels = width_pt * scale * height_pt * scale
    if pixels > MAX_SCAN_PAGE_PIXELS:
        scale *= math.sqrt(MAX_SCAN_PAGE_PIXELS / pixels)
    return scale


def _scan(content: bytes, indexes: list[int], blank: str):
    """Yield (index, ink bbox in displayed points or None, ink ratio) per page. Budget checked before rendering."""
    if blank not in WHITE_LEVEL:
        raise PdfOptionError("Unsupported blank level.")
    level = WHITE_LEVEL[blank]
    document = pdfium.PdfDocument(content)
    try:
        plans = []
        total = 0
        for index in indexes:
            page = document[index]
            try:
                width, height = page.get_size()
            finally:
                page.close()
            if not all(math.isfinite(value) and value > 0 for value in (width, height)):
                raise ValueError("PDF page dimensions are invalid")
            scale = _scan_scale(width, height)
            total += math.ceil(width * scale) * math.ceil(height * scale)
            if total > MAX_SCAN_TOTAL_PIXELS:
                raise PdfOptionError("The PDF is too large to scan for content.")
            plans.append((index, width, height, scale))
        for index, width, height, scale in plans:
            page = document[index]
            try:
                bitmap = page.render(scale=scale, grayscale=True, fill_color=(255, 255, 255, 255), draw_annots=True)
                try:
                    image = bitmap.to_pil().convert("L")
                finally:
                    bitmap.close()
            finally:
                page.close()
            mask = image.point(lambda value: 255 if value < level else 0)
            ink = mask.histogram()[255]
            ratio = ink / (image.width * image.height)
            box = mask.getbbox()
            if box is None:
                yield index, None, ratio
                continue
            left, top, right, bottom = box
            px_w = width / image.width
            px_h = height / image.height
            yield index, (left * px_w, height - bottom * px_h, right * px_w, height - top * px_h), ratio
    finally:
        document.close()


def blank_pages(content: bytes, blank: str) -> dict:
    with open_source_pdf(content) as pdf:
        page_count = len(pdf.pages)
    threshold = BLANK_INK_RATIO.get(blank)
    found = [
        {"page": index + 1, "ink_ratio": round(ratio, 6)}
        for index, _, ratio in _scan(content, list(range(page_count)), blank)
        if ratio <= threshold
    ]
    return {"page_count": page_count, "blank_pages": found}


def _round_box(box) -> dict:
    return {key: round(value, 2) for key, value in zip(("x0", "y0", "x1", "y1"), box)}


def _union(boxes):
    present = [box for box in boxes if box is not None]
    if not present:
        return None
    return (min(b[0] for b in present), min(b[1] for b in present), max(b[2] for b in present), max(b[3] for b in present))


def _content_boxes(content: bytes, page_ranges: str, blank: str) -> tuple[list[int], dict]:
    """Selected indexes and {index: content box in page space or None}."""
    with open_source_pdf(content) as pdf:
        indexes = selected_indexes(page_ranges, len(pdf.pages))
        displayed = {index: box for index, box, _ in _scan(content, indexes, blank)}
        boxes = {index: (_display_rect_to_page(pdf.pages[index], *box) if box is not None else None)
                 for index, box in displayed.items()}
    return indexes, boxes


def content_boxes(content: bytes, page_ranges: str, blank: str) -> dict:
    indexes, boxes = _content_boxes(content, page_ranges, blank)
    with open_source_pdf(content) as pdf:
        pages = [{
            "page": index + 1,
            "box": _round_box(boxes[index]) if boxes[index] is not None else None,
            "media_box": _round_box(tuple(float(value) for value in pdf.pages[index].mediabox)),
        } for index in indexes]
    union = _union(boxes[index] for index in indexes)
    return {"pages": pages, "union_box": _round_box(union) if union is not None else None}


def _clip(box, bounds):
    return (max(box[0], bounds[0]), max(box[1], bounds[1]), min(box[2], bounds[2]), min(box[3], bounds[3]))


def margin_crop(content: bytes, spec: MarginCropSpec) -> tuple[bytes, int]:
    """Set /CropBox and /TrimBox (content is not removed). Returns (bytes, affected pages); read back before return."""
    if spec.mode not in ("detect", "fixed") or not 0 <= spec.keep_margin_mm <= MAX_KEEP_MARGIN_MM:
        raise PdfOptionError("Unsupported crop options.")
    if (spec.mode == "fixed") != (spec.fixed_mm is not None):
        raise PdfOptionError("Fixed margins go with the fixed mode only.")
    keep = spec.keep_margin_mm * MM_TO_PT
    targets: dict[int, tuple] = {}
    with open_source_pdf(content) as pdf:
        if spec.mode == "detect":
            indexes, found = _content_boxes(content, spec.page_ranges, "near_white")
            if spec.uniform:
                union = _union(found[index] for index in indexes)
                found = {index: (union if found[index] is not None else None) for index in indexes}
            for index in indexes:
                if found[index] is None:
                    continue  # A blank page keeps its box.
                x0, y0, x1, y1 = found[index]
                bounds = tuple(float(value) for value in pdf.pages[index].cropbox)
                targets[index] = _clip((x0 - keep, y0 - keep, x1 + keep, y1 + keep), bounds)
        else:
            indexes = selected_indexes(spec.page_ranges, len(pdf.pages))
            margins = spec.fixed_mm
            for index in indexes:
                page = pdf.pages[index]
                width, height = _display_size(page)
                left = margins["left"] * MM_TO_PT
                bottom = margins["bottom"] * MM_TO_PT
                right = width - margins["right"] * MM_TO_PT
                top = height - margins["top"] * MM_TO_PT
                if right - left < MIN_CROP_PT or top - bottom < MIN_CROP_PT:
                    raise CropEmptyError("The margins leave too little of the page.")
                targets[index] = _display_rect_to_page(page, left, bottom, right, top)
        for index, box in targets.items():
            if box[2] - box[0] < MIN_CROP_PT or box[3] - box[1] < MIN_CROP_PT:
                raise CropEmptyError("The crop leaves too little of the page.")
            rounded = [round(value, 4) for value in box]
            pdf.pages[index].obj.CropBox = pikepdf.Array(rounded)
            pdf.pages[index].obj.TrimBox = pikepdf.Array(rounded)
        data = save_bounded(pdf, MAX_OUTPUT_BYTES)
    with pikepdf.open(io.BytesIO(data)) as check:
        for index, box in targets.items():
            written = [float(value) for value in check.pages[index].obj.CropBox]
            if any(abs(a - round(b, 4)) > 1e-3 for a, b in zip(written, box)):
                raise ValueError("The crop box was not written as computed.")
    return data, len(targets)
