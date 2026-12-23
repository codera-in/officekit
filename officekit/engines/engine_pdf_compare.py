"""Compare PDFs (tools batch 1, H§5.3): page-aligned text diff, a visual page image and a highlighted report.

Pages are aligned with the shared Myers diff over page fingerprints (normalised text), so inserted and removed
pages show as ``added`` / ``removed``; paired pages with different text get a line diff from the developer
engine's row builder under one shared search budget and one shared inline-span budget for the whole request.
Renders check the pixel budget from page sizes first (P-165).
"""

import hashlib
import io
import math
from contextlib import ExitStack, contextmanager

import pikepdf
import pypdfium2 as pdfium
from PIL import Image, ImageChops

from officekit.engines import _myers, engine_work
from officekit.engines import engine_developer as developer
from officekit.engines.engine_pdf_images import PdfImageExportEngine
from officekit.engines.engine_pdf_stamp import PdfStampEngine
from officekit.engines.engine_pdf_tool_common import PdfOptionError, clamped_scale, open_source_pdf, save_bounded

MAX_COMPARE_PAGES = 2_000
DIFF_THRESHOLD = 32
TINT_RGBA = (220, 38, 38, 110)
MAX_PAGE_IMAGE_WIDTH = 2_400
PAGE_IMAGE_GAP_PX = 16
MAX_RENDER_PIXELS = PdfImageExportEngine.MAX_PAGE_PIXELS
MAX_PAGE_TEXT_CHARS = 200_000
MAX_TOTAL_TEXT_CHARS = 8_000_000
REPORT_SCAN_DPI = 50
REPORT_CELL_PX = 12
MAX_REPORT_BOXES_PER_PAGE = 200
MAX_OUTPUT_BYTES = 64 * 1024 * 1024
HIGHLIGHT_RGBA = (0.96, 0.62, 0.04, 0.35)
WHITESPACE_MODES = {"exact": "exact", "ignore": "ignore_all"}


class NoTextError(ValueError):
    """Neither PDF has selectable text (stable code ``no_text``): the Visual tab still works."""


class DiffBudgetError(ValueError):
    """The two PDFs differ by more than the diff budgets allow (stable code ``diff_budget``)."""


@contextmanager
def _documents(*contents: bytes):
    """Open each PDF once with pdfium, refusing a page count outside 1 to 2,000; all are closed on exit."""
    with ExitStack() as stack:
        documents = []
        for content in contents:
            document = pdfium.PdfDocument(content)
            stack.callback(document.close)
            if not 1 <= len(document) <= MAX_COMPARE_PAGES:
                raise ValueError("Compare supports 1 to 2,000 pages.")
            documents.append(document)
        yield documents


def _page_texts(document, step: str) -> list[str]:
    texts, total = [], 0
    for index in engine_work.track(range(len(document)), step):
        page = document[index]
        try:
            textpage = page.get_textpage()
            try:
                text = textpage.get_text_range()
            finally:
                textpage.close()
        finally:
            page.close()
        text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\x00", "").strip()
        if len(text) > MAX_PAGE_TEXT_CHARS:
            raise ValueError("A page has more text than compare supports.")
        total += len(text)
        if total > MAX_TOTAL_TEXT_CHARS:
            raise ValueError("The PDF has more text than compare supports.")
        texts.append(text)
    return texts


def _fingerprint(text: str, whitespace: str) -> str:
    key = "".join(text.split()) if whitespace == "ignore" else text
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def _line_rows(old_text, new_text, whitespace, search_budget, span_budget):
    lines_a = developer._split_lines(old_text)
    lines_b = developer._split_lines(new_text)
    mode = WHITESPACE_MODES[whitespace]
    keys_a = [developer._line_key(c, e, mode, False, "normalize") for c, e in lines_a]
    keys_b = [developer._line_key(c, e, mode, False, "normalize") for c, e in lines_b]
    try:
        ops = _myers.diff_ops(keys_a, keys_b, budget=search_budget)
    except _myers.EditDistanceExceeded as error:
        raise DiffBudgetError("The PDFs differ too much to compare line by line.") from error
    return developer._build_rows(lines_a, lines_b, ops, span_budget)


def compare(old: bytes, new: bytes, whitespace: str) -> dict:
    """Page-aligned comparison report (contract ``PdfComparison``)."""
    if whitespace not in WHITESPACE_MODES:
        raise PdfOptionError("Unsupported whitespace option.")
    with _documents(old, new) as (old_document, new_document):
        return _compare(old_document, new_document, whitespace)


def _compare(old_document, new_document, whitespace: str) -> dict:
    old_texts, new_texts = (_page_texts(old_document, "Reading the older PDF"),
                            _page_texts(new_document, "Reading the newer PDF"))
    if not any(old_texts) and not any(new_texts):
        raise NoTextError("These PDFs have no selectable text.")
    search_budget = _myers.WorkBudget(_myers.MAX_SEARCH_WORK)
    span_budget = _myers.WorkBudget(developer.MAX_INLINE_SPAN_WORK)
    try:
        page_ops = _myers.diff_ops([_fingerprint(t, whitespace) for t in old_texts],
                                   [_fingerprint(t, whitespace) for t in new_texts], budget=search_budget)
    except _myers.EditDistanceExceeded as error:
        raise DiffBudgetError("The PDFs differ too much to compare page by page.") from error

    pages = []
    removed, inserted = [], []

    def flush():
        for index in range(max(len(removed), len(inserted))):
            old_index = removed[index] if index < len(removed) else None
            new_index = inserted[index] if index < len(inserted) else None
            if old_index is not None and new_index is not None:
                engine_work.check()
                rows = _line_rows(old_texts[old_index], new_texts[new_index], whitespace, search_budget, span_budget)
                pages.append({"old_page": old_index + 1, "new_page": new_index + 1, "status": "changed", "rows": rows})
            elif old_index is not None:
                pages.append({"old_page": old_index + 1, "new_page": None, "status": "removed", "rows": []})
            else:
                pages.append({"old_page": None, "new_page": new_index + 1, "status": "added", "rows": []})
        removed.clear()
        inserted.clear()

    for kind, i, j in engine_work.track(page_ops, "Comparing pages"):
        if kind == _myers.DELETE:
            removed.append(i)
        elif kind == _myers.INSERT:
            inserted.append(j)
        else:
            flush()
            pages.append({"old_page": i + 1, "new_page": j + 1, "status": "same", "rows": []})
    flush()

    changed_rows = [row for page in pages for row in page["rows"]]
    return {
        "equal": all(page["status"] == "same" for page in pages),
        "old_pages": len(old_texts),
        "new_pages": len(new_texts),
        "pages": pages,
        "stats": {
            "changed_pages": sum(1 for page in pages if page["status"] != "same"),
            "lines_added": sum(1 for row in changed_rows if row["op"] in ("insert", "change")),
            "lines_removed": sum(1 for row in changed_rows if row["op"] in ("delete", "change")),
        },
        "spans_omitted": any(row["op"] == "change" and "left_spans" not in row for row in changed_rows),
    }


# ----------------------------------------------------------------- visual


def _render(document, page_number: int, dpi: int) -> Image.Image:
    """RGB render of one page (1-based) of an open pdfium document, within the per-page pixel budget."""
    if not 1 <= page_number <= len(document):
        raise PdfOptionError("The page is outside this PDF.")
    page = document[page_number - 1]
    try:
        width, height = page.get_size()
        if not all(math.isfinite(value) and value > 0 for value in (width, height)):
            raise ValueError("PDF page dimensions are invalid")
        scale = clamped_scale(dpi, width, height, MAX_RENDER_PIXELS)
        bitmap = page.render(scale=scale, fill_color=(255, 255, 255, 255), draw_annots=True)
        try:
            return bitmap.to_pil().convert("RGB")
        finally:
            bitmap.close()
    finally:
        page.close()


def _normalised_pair(old_image: Image.Image, new_image: Image.Image):
    width = max(old_image.width, new_image.width)
    height = max(old_image.height, new_image.height)

    def pad(image):
        canvas = Image.new("RGB", (width, height), (255, 255, 255))
        canvas.paste(image, (0, 0))
        return canvas

    return pad(old_image), pad(new_image)


def _diff_mask(old_image: Image.Image, new_image: Image.Image) -> Image.Image:
    difference = ImageChops.difference(old_image.convert("L"), new_image.convert("L"))
    return difference.point(lambda value: 255 if value >= DIFF_THRESHOLD else 0)


def page_image(old: bytes, new: bytes, old_page: int, new_page: int, dpi: int) -> bytes:
    """Side-by-side PNG (old | new) with changed pixels tinted, at most ``MAX_PAGE_IMAGE_WIDTH`` wide."""
    with open_source_pdf(old), open_source_pdf(new):
        pass  # Structure and page-count checks before rendering, as every other route does.
    with _documents(old, new) as (old_document, new_document):
        old_image, new_image = _normalised_pair(_render(old_document, old_page, dpi),
                                                _render(new_document, new_page, dpi))
    mask = _diff_mask(old_image, new_image)
    tint = Image.new("RGBA", old_image.size, TINT_RGBA)
    empty = Image.new("RGBA", old_image.size, (0, 0, 0, 0))
    overlay = Image.composite(tint, empty, mask)
    panels = [Image.alpha_composite(image.convert("RGBA"), overlay) for image in (old_image, new_image)]
    width = panels[0].width * 2 + PAGE_IMAGE_GAP_PX
    sheet = Image.new("RGBA", (width, panels[0].height), (255, 255, 255, 255))
    sheet.paste(panels[0], (0, 0))
    sheet.paste(panels[1], (panels[0].width + PAGE_IMAGE_GAP_PX, 0))
    if sheet.width > MAX_PAGE_IMAGE_WIDTH:
        ratio = MAX_PAGE_IMAGE_WIDTH / sheet.width
        sheet = sheet.resize((MAX_PAGE_IMAGE_WIDTH, max(1, round(sheet.height * ratio))))
    output = io.BytesIO()
    sheet.convert("RGB").save(output, format="PNG")
    return output.getvalue()


def changed_regions(old_image: Image.Image, new_image: Image.Image) -> list[tuple[int, int, int, int]]:
    """Bounding boxes (pixels: left, top, right, bottom) of connected clusters of changed grid cells."""
    mask = _diff_mask(*_normalised_pair(old_image, new_image))
    columns = math.ceil(mask.width / REPORT_CELL_PX)
    rows = math.ceil(mask.height / REPORT_CELL_PX)
    small = mask.resize((columns, rows), Image.Resampling.BOX)
    data = small.load()
    marked = {(x, y) for y in range(rows) for x in range(columns) if data[x, y] > 0}
    boxes = []
    while marked:
        stack = [marked.pop()]
        min_x = max_x = stack[0][0]
        min_y = max_y = stack[0][1]
        while stack:
            x, y = stack.pop()
            min_x, max_x, min_y, max_y = min(min_x, x), max(max_x, x), min(min_y, y), max(max_y, y)
            for neighbour in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                if neighbour in marked:
                    marked.remove(neighbour)
                    stack.append(neighbour)
        boxes.append((min_x * REPORT_CELL_PX, min_y * REPORT_CELL_PX,
                      min((max_x + 1) * REPORT_CELL_PX, mask.width), min((max_y + 1) * REPORT_CELL_PX, mask.height)))
        if len(boxes) > MAX_REPORT_BOXES_PER_PAGE:
            return [(0, 0, mask.width, mask.height)]
    return sorted(boxes)


def _summary_pages(result: dict) -> bytes:
    """Summary page(s): counts and one line per page pair. Only numbers and fixed words, never document text."""
    from reportlab.pdfgen import canvas as reportlab_canvas

    output = io.BytesIO()
    width, height = 595.28, 841.89
    canvas = reportlab_canvas.Canvas(output, pagesize=(width, height))
    canvas.setTitle("PDF comparison")
    y = height - 72

    def line(text, size=10):
        nonlocal y
        if y < 72:
            canvas.showPage()
            y = height - 72
        canvas.setFont("Helvetica", size)
        canvas.drawString(72, y, text)
        y -= size + 6

    stats = result["stats"]
    line("PDF comparison", 18)
    line(f"Old PDF: {result['old_pages']} pages. New PDF: {result['new_pages']} pages.")
    line(f"Pages with changes: {stats['changed_pages']}. Lines added: {stats['lines_added']}. "
         f"Lines removed: {stats['lines_removed']}.")
    line("Highlighted pages follow: each is the new page with changed areas marked." if not result["equal"]
         else "No text differences were found.")
    for page in result["pages"]:
        if page["status"] == "same":
            continue
        old_label = f"old page {page['old_page']}" if page["old_page"] else "not in old"
        new_label = f"new page {page['new_page']}" if page["new_page"] else "not in new"
        line(f"{page['status'].capitalize()}: {old_label}, {new_label}")
    canvas.showPage()
    canvas.save()
    return output.getvalue()


def _highlight_overlay(boxes_pt, display_w, display_h) -> bytes:
    from reportlab.lib.colors import Color
    from reportlab.pdfgen import canvas as reportlab_canvas

    output = io.BytesIO()
    canvas = reportlab_canvas.Canvas(output, pagesize=(display_w, display_h))
    red, green, blue, alpha = HIGHLIGHT_RGBA
    canvas.setFillColor(Color(red, green, blue, alpha=alpha))
    canvas.setStrokeColor(Color(red, green, blue, alpha=1))
    for left, bottom, right, top in boxes_pt:
        canvas.rect(left, bottom, right - left, top - bottom, stroke=1, fill=1)
    canvas.showPage()
    canvas.save()
    return output.getvalue()


def report(old: bytes, new: bytes, whitespace: str) -> tuple[bytes, int]:
    """Summary page(s), then each changed or added page of the new PDF with changed areas highlighted."""
    if whitespace not in WHITESPACE_MODES:
        raise PdfOptionError("Unsupported whitespace option.")
    with _documents(old, new) as (old_document, new_document):
        result = _compare(old_document, new_document, whitespace)
        return _report(result, old_document, new_document, new)


def _report(result: dict, old_document, new_document, new: bytes) -> tuple[bytes, int]:
    marked = [page for page in result["pages"] if page["status"] in ("changed", "added")]
    output = pikepdf.open(io.BytesIO(_summary_pages(result)))
    try:
        with open_source_pdf(new) as new_pdf:
            for token, page in enumerate(engine_work.track(marked, "Marking changes")):
                new_image = _render(new_document, page["new_page"], REPORT_SCAN_DPI)
                if page["status"] == "changed":
                    old_image = _render(old_document, page["old_page"], REPORT_SCAN_DPI)
                    pixel_boxes = changed_regions(old_image, new_image)
                else:
                    pixel_boxes = [(0, 0, new_image.width, new_image.height)]
                source_page = new_pdf.pages[page["new_page"] - 1]
                geometry = PdfStampEngine._geometry(source_page)
                display_w, display_h = geometry["display"]
                scale_x, scale_y = display_w / new_image.width, display_h / new_image.height
                boxes_pt = [(left * scale_x, display_h - bottom * scale_y, right * scale_x, display_h - top * scale_y)
                            for left, top, right, bottom in pixel_boxes]
                output.pages.append(source_page)
                placed = output.pages[-1]
                overlay = pikepdf.open(io.BytesIO(_highlight_overlay(boxes_pt, display_w, display_h)))
                try:
                    PdfStampEngine._place(output, placed, overlay.pages[0], geometry, token)
                finally:
                    overlay.close()
        data = save_bounded(output, MAX_OUTPUT_BYTES)
        page_count = len(output.pages)
    finally:
        output.close()
    return data, page_count
