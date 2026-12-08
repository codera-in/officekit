"""Page layout engine (tools batch 1, Step 4): N-up, booklet, interleave, content boxes, margin crop, blank pages.

Every check reads the output structure back: sheet counts, the source page drawn in each slot, CropBox values
and blank-page numbers, not just that a file came out (P-071).
"""

import io
import math
import unittest
import zipfile
from unittest import mock

import pikepdf

from officekit.engines import engine_pdf_layout as layout
from officekit.engines.engine_pdf_layout import (
    CropEmptyError,
    MarginCropSpec,
    NupSpec,
    TooManyPagesError,
    blank_pages,
    booklet,
    booklet_order,
    content_boxes,
    interleave,
    margin_crop,
    n_up,
    placed_source_pages,
)
from officekit.engines.engine_pdf_tool_common import PdfOptionError
from tests.pdf_tool_fixtures import make_pdf, make_reportlab_pdf, pdf_bytes

A4 = (595.28, 841.89)


def numbered(count, size=(612, 792), rotate=None):
    return pdf_bytes(make_pdf([size] * count, text_prefix="P", rotate=rotate))


def nup(**overrides):
    values = dict(per_sheet=4, order="across", sheet="a4", orientation="auto", gap_mm=5, borders=False, page_ranges="")
    values.update(overrides)
    return NupSpec(**values)


def page_count(data):
    with pikepdf.open(io.BytesIO(data)) as pdf:
        return len(pdf.pages)


def boxed_page(box, size=(300, 400), gray=0.0):
    def draw(canvas):
        canvas.setFillGray(gray)
        x0, y0, x1, y1 = box
        canvas.rect(x0, y0, x1 - x0, y1 - y0, stroke=0, fill=1)
    return make_reportlab_pdf(draw, *size)


def multi_page(drawers, size=(300, 400)):
    from reportlab.pdfgen import canvas as reportlab_canvas
    output = io.BytesIO()
    canvas = reportlab_canvas.Canvas(output, pagesize=size)
    for draw in drawers:
        draw(canvas)
        canvas.showPage()
    canvas.save()
    return output.getvalue()


class NupTests(unittest.TestCase):
    def test_sheet_count_and_slot_order_for_every_per_sheet(self):
        source = numbered(10)
        for per_sheet in (2, 4, 6, 9):
            with self.subTest(per_sheet=per_sheet):
                data, sheets = n_up(source, nup(per_sheet=per_sheet))
                self.assertEqual(sheets, math.ceil(10 / per_sheet))
                self.assertEqual(page_count(data), sheets)
                placed = placed_source_pages(data)
                self.assertEqual([number for sheet in placed for number in sheet], list(range(1, 11)))
                self.assertTrue(all(len(sheet) <= per_sheet for sheet in placed))

    def test_down_order_places_columns_first(self):
        data, _ = n_up(numbered(4), nup(per_sheet=4, order="down", borders=True))
        with pikepdf.open(io.BytesIO(data)) as pdf:
            stream = pdf.pages[0].Contents.read_bytes().decode("ascii")
        # Down then across: page 2 sits below page 1 (same x, lower y), page 3 starts the next column.
        cms = [line.split(" cm")[0].split()[-2:] for line in stream.splitlines() if "Do Q" in line]
        x1, y1 = map(float, cms[0])
        x2, y2 = map(float, cms[1])
        x3, _ = map(float, cms[2])
        self.assertAlmostEqual(x1, x2, places=2)
        self.assertLess(y2, y1)
        self.assertGreater(x3, x1)
        self.assertIn(" re S", stream, "borders draw a rectangle per page")

    def test_orientation_and_sheet_size(self):
        data, _ = n_up(numbered(2), nup(per_sheet=2, orientation="auto"))
        with pikepdf.open(io.BytesIO(data)) as pdf:
            width, height = (float(v) for v in pdf.pages[0].mediabox[2:])
        self.assertGreater(width, height, "two portrait pages fit best on a landscape sheet")
        data, _ = n_up(numbered(2), nup(per_sheet=2, orientation="portrait", sheet="letter"))
        with pikepdf.open(io.BytesIO(data)) as pdf:
            self.assertEqual([float(v) for v in pdf.pages[0].mediabox[2:]], [612.0, 792.0])
        data, _ = n_up(numbered(2, size=(300, 200)), nup(per_sheet=4, sheet="source", orientation="landscape"))
        with pikepdf.open(io.BytesIO(data)) as pdf:
            self.assertEqual([float(v) for v in pdf.pages[0].mediabox[2:]], [300.0, 200.0])

    def test_rotated_sources_keep_their_rotation_in_the_form_matrix(self):
        data, _ = n_up(numbered(2, rotate=90), nup(per_sheet=2))
        with pikepdf.open(io.BytesIO(data)) as pdf:
            form = pdf.pages[0].Resources.XObject["/OkP1"]
            self.assertIn("/Matrix", form)
            self.assertNotEqual([float(v) for v in form.Matrix], [1, 0, 0, 1, 0, 0])
            self.assertNotIn("/Rotate", pdf.pages[0].obj)

    def test_page_ranges_and_invalid_options(self):
        data, sheets = n_up(numbered(6), nup(per_sheet=2, page_ranges="2-5"))
        self.assertEqual(placed_source_pages(data), [[2, 3], [4, 5]])
        self.assertEqual(sheets, 2)
        for bad in (nup(per_sheet=3), nup(order="zigzag"), nup(sheet="legal"), nup(gap_mm=21), nup(page_ranges="5-1")):
            with self.subTest(bad=bad), self.assertRaises(PdfOptionError):
                n_up(numbered(6), bad)


class BookletTests(unittest.TestCase):
    def test_saddle_stitch_order_with_padding(self):
        self.assertEqual(booklet_order(4), [((4, 1), (2, 3))])
        self.assertEqual(booklet_order(1), [((None, 1), (None, None))])
        self.assertEqual(booklet_order(5), [((None, 1), (2, None)), ((None, 3), (4, 5))])
        ten = booklet_order(10)
        self.assertEqual(len(ten), 3)
        self.assertEqual(ten[0], ((None, 1), (2, None)))
        self.assertEqual(ten[2], ((8, 5), (6, 7)))
        self.assertEqual(booklet_order(4, "right"), [((1, 4), (3, 2))])

    def test_duplex_output_reads_back_in_imposition_order(self):
        data, media, blanks = booklet(numbered(5), "left", "a4", "duplex")
        self.assertEqual(media, "application/pdf")
        self.assertEqual(blanks, 3)
        self.assertEqual(placed_source_pages(data), [[1], [2], [3], [4, 5]])
        with pikepdf.open(io.BytesIO(data)) as pdf:
            width, height = (float(v) for v in pdf.pages[0].mediabox[2:])
        self.assertGreater(width, height)

    def test_fronts_then_backs_is_a_zip_of_two_pdfs(self):
        data, media, blanks = booklet(numbered(8), "right", "letter", "fronts_then_backs")
        self.assertEqual((media, blanks), ("application/zip", 0))
        with zipfile.ZipFile(io.BytesIO(data)) as bundle:
            self.assertEqual(sorted(bundle.namelist()), ["backs.pdf", "fronts.pdf"])
            fronts = placed_source_pages(bundle.read("fronts.pdf"))
            backs = placed_source_pages(bundle.read("backs.pdf"))
        self.assertEqual(fronts, [[1, 8], [3, 6]])
        self.assertEqual(backs, [[7, 2], [5, 4]])

    def test_more_than_1000_pages_is_refused_and_options_are_checked(self):
        with mock.patch.object(layout, "MAX_BOOKLET_PAGES", 3), self.assertRaises(TooManyPagesError):
            booklet(numbered(4), "left", "a4", "duplex")
        with self.assertRaises(PdfOptionError):
            booklet(numbered(4), "top", "a4", "duplex")


class InterleaveTests(unittest.TestCase):
    @staticmethod
    def labels(data):
        from tests.pdf_tool_fixtures import render_page  # noqa: F401 - text read back below instead
        with pikepdf.open(io.BytesIO(data)) as pdf:
            return [page.Contents.read_bytes().decode("latin-1").split("(")[1].split(")")[0] for page in pdf.pages]

    def test_alternates_and_handles_reverse_and_uneven(self):
        a = pdf_bytes(make_pdf([(612, 792)] * 3, text_prefix="A"))
        b = pdf_bytes(make_pdf([(612, 792)] * 2, text_prefix="B"))
        data, pages = interleave(a, b, False, "append")
        self.assertEqual(self.labels(data), ["A1", "B1", "A2", "B2", "A3"])
        self.assertEqual(pages, 5)
        data, _ = interleave(a, b, True, "append")
        self.assertEqual(self.labels(data), ["A1", "B2", "A2", "B1", "A3"])
        data, pages = interleave(a, b, False, "stop")
        self.assertEqual(self.labels(data), ["A1", "B1", "A2", "B2"])
        self.assertEqual(pages, 4)
        with self.assertRaises(PdfOptionError):
            interleave(a, b, False, "drop")


class ScanTests(unittest.TestCase):
    def test_content_box_matches_the_drawn_area(self):
        report = content_boxes(boxed_page((50, 60, 250, 300)), "", "near_white")
        box = report["pages"][0]["box"]
        for key, expected in (("x0", 50), ("y0", 60), ("x1", 250), ("y1", 300)):
            self.assertAlmostEqual(box[key], expected, delta=3, msg=key)
        self.assertEqual(report["pages"][0]["media_box"], {"x0": 0, "y0": 0, "x1": 300, "y1": 400})
        self.assertEqual(report["union_box"], box)

    def test_content_box_on_a_rotated_page_is_in_page_space(self):
        pdf = pikepdf.open(io.BytesIO(boxed_page((50, 60, 120, 300))))
        pdf.pages[0].obj.Rotate = 90
        rotated = pdf_bytes(pdf)
        box = content_boxes(rotated, "", "near_white")["pages"][0]["box"]
        self.assertAlmostEqual(box["x0"], 50, delta=3)
        self.assertAlmostEqual(box["y1"], 300, delta=3)

    def test_blank_detection_ignores_scan_noise_but_keeps_a_faint_header(self):
        def noisy(canvas):
            canvas.setFillGray(0.985)  # paper tint, lighter than the near-white level
            canvas.rect(0, 0, 300, 400, stroke=0, fill=1)
            canvas.setFillGray(0)
            for x, y in ((20, 30), (150, 200), (270, 380)):
                canvas.circle(x, y, 0.6, stroke=0, fill=1)

        def header(canvas):
            canvas.setFillGray(0.7)
            canvas.setFont("Helvetica", 11)
            canvas.drawString(20, 370, "Quarterly report - confidential draft")

        def empty(canvas):
            pass

        report = blank_pages(multi_page([noisy, header, empty]), "near_white")
        self.assertEqual(report["page_count"], 3)
        self.assertEqual([entry["page"] for entry in report["blank_pages"]], [1, 3])
        strict = blank_pages(multi_page([noisy, header, empty]), "white")
        self.assertEqual([entry["page"] for entry in strict["blank_pages"]], [3])

    def test_pixel_budget_is_checked_before_any_render(self):
        with mock.patch.object(layout, "MAX_SCAN_TOTAL_PIXELS", 10), \
                mock.patch.object(layout.pdfium.PdfPage, "render") as render, self.assertRaises(PdfOptionError):
            blank_pages(numbered(2), "near_white")
        render.assert_not_called()


class MarginCropTests(unittest.TestCase):
    @staticmethod
    def crop_boxes(data):
        with pikepdf.open(io.BytesIO(data)) as pdf:
            return [[round(float(v), 1) for v in page.obj.get("/CropBox", page.mediabox)] for page in pdf.pages]

    def test_detect_sets_crop_and_trim_box_with_keep_margin(self):
        data, affected = margin_crop(boxed_page((50, 60, 250, 300)), MarginCropSpec("detect", 0, None, False))
        self.assertEqual(affected, 1)
        box = self.crop_boxes(data)[0]
        for got, expected in zip(box, (50, 60, 250, 300)):
            self.assertAlmostEqual(got, expected, delta=3)
        with pikepdf.open(io.BytesIO(data)) as pdf:
            self.assertEqual(list(pdf.pages[0].obj.TrimBox), list(pdf.pages[0].obj.CropBox))
        data, _ = margin_crop(boxed_page((50, 60, 250, 300)), MarginCropSpec("detect", 10, None, False))
        self.assertAlmostEqual(self.crop_boxes(data)[0][0], 50 - 10 * 72 / 25.4, delta=3)

    def test_uniform_uses_one_box_and_blank_pages_are_left_alone(self):
        def small(canvas):
            canvas.rect(100, 100, 50, 50, stroke=0, fill=1)

        def wide(canvas):
            canvas.rect(40, 200, 200, 100, stroke=0, fill=1)

        source = multi_page([small, wide, lambda canvas: None])
        data, affected = margin_crop(source, MarginCropSpec("detect", 0, None, True))
        boxes = self.crop_boxes(data)
        self.assertEqual(affected, 2)
        self.assertEqual(boxes[0], boxes[1])
        self.assertEqual(boxes[2], [0, 0, 300, 400])

    def test_fixed_margins_follow_the_displayed_page(self):
        data, affected = margin_crop(numbered(2, size=(300, 400)),
                                     MarginCropSpec("fixed", 0, {"top": 10, "right": 0, "bottom": 0, "left": 0}, False, "2"))
        self.assertEqual(affected, 1)
        boxes = self.crop_boxes(data)
        self.assertEqual(boxes[0], [0, 0, 300, 400])
        self.assertAlmostEqual(boxes[1][3], 400 - 10 * 72 / 25.4, delta=0.1)

    def test_a_crop_under_36_points_is_refused(self):
        with self.assertRaises(CropEmptyError):
            margin_crop(numbered(1, size=(300, 400)),
                        MarginCropSpec("fixed", 0, {"top": 0, "right": 100, "bottom": 0, "left": 0}, False))
        with self.assertRaises(CropEmptyError):
            margin_crop(boxed_page((100, 100, 110, 110)), MarginCropSpec("detect", 0, None, False))
        with self.assertRaises(PdfOptionError):
            margin_crop(numbered(1), MarginCropSpec("fixed", 0, None, False))


if __name__ == "__main__":
    unittest.main()
