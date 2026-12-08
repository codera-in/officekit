"""Compare PDFs (tools batch 1): page alignment, line rows, image-only refusal, budgets, visual image and report."""

import io
import unittest
from unittest import mock

import pikepdf
from PIL import Image

from officekit.engines import _myers
from officekit.engines import engine_pdf_compare as compare_engine
from officekit.engines.engine_pdf_compare import DiffBudgetError, NoTextError, compare, page_image, report
from officekit.engines.engine_pdf_tool_common import PdfOptionError
from tests.pdf_tool_fixtures import make_pdf, pdf_bytes


def text_pdf(pages):
    """One page per entry; each entry is a list of lines drawn top to bottom."""
    def content(index, width, height):
        parts = []
        for number, line in enumerate(pages[index]):
            parts.append(f"BT /F1 14 Tf 72 {height - 96 - number * 24} Td ({line}) Tj ET")
        return "\n".join(parts)
    return pdf_bytes(make_pdf([(612, 792)] * len(pages), content=content))


OLD = [["Title page"], ["Alpha one", "Alpha two", "Alpha three"], ["Closing words"]]


class CompareTests(unittest.TestCase):
    def test_identical_pdfs_are_equal(self):
        result = compare(text_pdf(OLD), text_pdf(OLD), "exact")
        self.assertTrue(result["equal"])
        self.assertEqual([page["status"] for page in result["pages"]], ["same"] * 3)
        self.assertEqual(result["stats"], {"changed_pages": 0, "lines_added": 0, "lines_removed": 0})

    def test_a_changed_line_gives_a_change_row_with_spans(self):
        new = [OLD[0], ["Alpha one", "Alpha 2", "Alpha three"], OLD[2]]
        result = compare(text_pdf(OLD), text_pdf(new), "exact")
        self.assertFalse(result["equal"])
        changed = [page for page in result["pages"] if page["status"] == "changed"]
        self.assertEqual(len(changed), 1)
        self.assertEqual((changed[0]["old_page"], changed[0]["new_page"]), (2, 2))
        ops = [row["op"] for row in changed[0]["rows"]]
        self.assertIn("change", ops)
        row = next(row for row in changed[0]["rows"] if row["op"] == "change")
        self.assertEqual((row["left"], row["right"]), ("Alpha two", "Alpha 2"))
        self.assertIn("left_spans", row)
        self.assertEqual(result["stats"], {"changed_pages": 1, "lines_added": 1, "lines_removed": 1})

    def test_inserted_and_removed_pages_are_aligned(self):
        inserted = [OLD[0], ["Brand new page"], OLD[1], OLD[2]]
        result = compare(text_pdf(OLD), text_pdf(inserted), "exact")
        statuses = [(page["status"], page["old_page"], page["new_page"]) for page in result["pages"]]
        self.assertEqual(statuses, [("same", 1, 1), ("added", None, 2), ("same", 2, 3), ("same", 3, 4)])
        removed = compare(text_pdf(OLD), text_pdf([OLD[0], OLD[2]]), "exact")
        self.assertIn(("removed", 2, None), [(p["status"], p["old_page"], p["new_page"]) for p in removed["pages"]])

    def test_whitespace_ignore(self):
        spaced = [OLD[0], ["Alphaone", "Alpha two", "Alpha three"], OLD[2]]
        self.assertFalse(compare(text_pdf(OLD), text_pdf(spaced), "exact")["equal"])
        self.assertTrue(compare(text_pdf(OLD), text_pdf(spaced), "ignore")["equal"])
        with self.assertRaises(PdfOptionError):
            compare(text_pdf(OLD), text_pdf(OLD), "trailing")

    def test_image_only_pdfs_are_refused_with_no_text(self):
        blank = pdf_bytes(make_pdf([(612, 792)] * 2))
        with self.assertRaises(NoTextError):
            compare(blank, blank, "exact")

    def test_diff_budget_is_shared_and_enforced(self):
        new = [OLD[0], ["Alpha one", "Alpha 2", "Alpha three"], OLD[2]]
        with mock.patch.object(_myers, "MAX_SEARCH_WORK", 1), self.assertRaises(DiffBudgetError):
            compare(text_pdf(OLD), text_pdf(new), "exact")

    def test_page_image_is_side_by_side_tinted_and_bounded(self):
        new = [OLD[0], ["Alpha one", "Alpha 2", "Alpha three"], OLD[2]]
        png = page_image(text_pdf(OLD), text_pdf(new), 2, 2, 72)
        image = Image.open(io.BytesIO(png)).convert("RGB")
        self.assertEqual(image.size, (612 * 2 + compare_engine.PAGE_IMAGE_GAP_PX, 792))
        reds = sum(1 for pixel in image.get_flattened_data() if pixel[0] > 200 and pixel[1] < 170 and pixel[2] < 170)
        self.assertGreater(reds, 0, "changed pixels are tinted")
        wide = page_image(text_pdf(OLD), text_pdf(new), 1, 1, 150)
        self.assertLessEqual(Image.open(io.BytesIO(wide)).width, compare_engine.MAX_PAGE_IMAGE_WIDTH)
        with self.assertRaises(PdfOptionError):
            page_image(text_pdf(OLD), text_pdf(new), 9, 1, 72)

    def test_render_budget_lowers_the_scale_before_rendering(self):
        with mock.patch.object(compare_engine, "MAX_RENDER_PIXELS", 10_000):
            png = page_image(text_pdf(OLD), text_pdf(OLD), 1, 1, 150)
        image = Image.open(io.BytesIO(png))
        self.assertLessEqual(image.height * (image.width - compare_engine.PAGE_IMAGE_GAP_PX) // 2, 10_000 + 200)

    def test_report_has_a_summary_then_each_changed_or_added_page_highlighted(self):
        new = [OLD[0], ["Brand new page"], ["Alpha one", "Alpha 2", "Alpha three"], OLD[2]]
        data, pages = report(text_pdf(OLD), text_pdf(new), "exact")
        with pikepdf.open(io.BytesIO(data)) as pdf:
            self.assertEqual(len(pdf.pages), pages)
            self.assertEqual(pages, 3, "one summary page plus the added and the changed page")
            for page in pdf.pages[1:]:
                self.assertTrue(any(str(name).startswith("/OfficeKitStamp") for name in page.Resources.XObject.keys()))
        same, pages = report(text_pdf(OLD), text_pdf(OLD), "exact")
        self.assertEqual(pages, 1)

    def test_changed_regions_cluster_nearby_pixels(self):
        old = Image.new("RGB", (120, 120), (255, 255, 255))
        new = old.copy()
        for x in range(10, 20):
            for y in range(10, 20):
                new.putpixel((x, y), (0, 0, 0))
        new.putpixel((100, 100), (0, 0, 0))
        boxes = compare_engine.changed_regions(old, new)
        self.assertEqual(len(boxes), 2)


if __name__ == "__main__":
    unittest.main()
