"""Header & footer bands (tools batch 1): tokens, page ranges, rotated pages, glyph coverage and preview parity."""

import datetime
import io
import unittest

import pypdfium2 as pdfium
from PIL import Image

from officekit.engines.engine_pdf_stamp import (
    Band,
    HeaderFooterSpec,
    PdfBandStampEngine,
    PdfStampEngine,
    UnsupportedScriptError,
    valid_slot,
)
from officekit.engines.engine_pdf_tool_common import PdfOptionError
from tests.pdf_tool_fixtures import make_pdf, pdf_bytes

TODAY = datetime.date(2026, 12, 8)


def spec(**overrides):
    values = dict(header=None, footer=Band(left="{file}", centre="Page {n} of {total}", right="{date}"),
                  date_format="d_mon_yyyy", font_size=10, color="#1F2937", margin_mm=10, page_ranges="")
    values.update(overrides)
    return HeaderFooterSpec(**values)


def page_texts(data):
    document = pdfium.PdfDocument(data)
    try:
        texts = []
        for index in range(len(document)):
            page = document[index]
            textpage = page.get_textpage()
            texts.append(textpage.get_text_range())
            textpage.close()
            page.close()
        return texts
    finally:
        document.close()


def source(count=3, rotate=None):
    return pdf_bytes(make_pdf([(612, 792)] * count, rotate=rotate))


class HeaderFooterTests(unittest.TestCase):
    def test_tokens_expand_per_page_and_stamp_text_is_extractable(self):
        output, _ = PdfBandStampEngine.header_footer(source(), spec(), "board/pack.pdf", TODAY)
        texts = page_texts(output)
        self.assertEqual(len(texts), 3)
        for number, text in enumerate(texts, start=1):
            self.assertIn(f"Page {number} of 3", text)
            self.assertIn("pack.pdf", text)
            self.assertNotIn("board/", text, "the file token never carries a folder")
            self.assertIn("8 Dec 2026", text)

    def test_date_formats(self):
        for name, expected in (("iso", "2026-12-08"), ("dd_mm_yyyy", "08/12/2026"), ("mm_dd_yyyy", "12/08/2026")):
            with self.subTest(name=name):
                output, _ = PdfBandStampEngine.header_footer(
                    source(1), spec(footer=Band(right="{date}"), date_format=name), "a.pdf", TODAY)
                self.assertIn(expected, page_texts(output)[0])

    def test_page_range_skips_page_one(self):
        output, _ = PdfBandStampEngine.header_footer(source(), spec(header=Band(centre="Draft"), footer=None,
                                                                    page_ranges="2-3"), "a.pdf", TODAY)
        texts = page_texts(output)
        self.assertNotIn("Draft", texts[0])
        self.assertIn("Draft", texts[1])
        self.assertIn("Draft", texts[2])

    def test_rotated_pages_read_upright(self):
        output, _ = PdfBandStampEngine.header_footer(source(1, rotate=90), spec(footer=Band(centre="UPRIGHT")),
                                                     "a.pdf", TODAY)
        document = pdfium.PdfDocument(output)
        try:
            page = document[0]
            textpage = page.get_textpage()
            index = textpage.get_text_range().index("UPRIGHT")
            first = textpage.get_charbox(index)
            last = textpage.get_charbox(index + 6)
            width, height = page.get_size()
            textpage.close()
            page.close()
        finally:
            document.close()
        # Displayed page is landscape (792 x 612). In page space, reading upright on a 90° page runs along +y.
        self.assertEqual((round(width), round(height)), (792, 612))
        self.assertGreater(last[1], first[1])

    def test_slot_validation_and_at_least_one_field(self):
        self.assertTrue(valid_slot("Page {n} of {total} · {date} · {file}"))
        for bad in ("{page}", "Total {", "x" * 129, "line\nbreak"):
            with self.subTest(bad=bad):
                self.assertFalse(valid_slot(bad))
                with self.assertRaises(PdfOptionError):
                    PdfBandStampEngine.header_footer(source(1), spec(footer=Band(left=bad)), "a.pdf", TODAY)
        with self.assertRaises(PdfOptionError):
            PdfBandStampEngine.header_footer(source(1), spec(header=Band(), footer=Band()), "a.pdf", TODAY)
        for bad in (dict(font_size=5), dict(color="red"), dict(margin_mm=51), dict(date_format="long")):
            with self.subTest(bad=bad), self.assertRaises(PdfOptionError):
                PdfBandStampEngine.header_footer(source(1), spec(**bad), "a.pdf", TODAY)

    def test_unsupported_script_is_refused(self):
        with self.assertRaises(UnsupportedScriptError):
            PdfBandStampEngine.header_footer(source(1), spec(footer=Band(centre="漢字")), "a.pdf", TODAY)
        with self.assertRaises(UnsupportedScriptError):
            PdfBandStampEngine.header_footer(source(1), spec(footer=Band(centre="{file}")), "漢字.pdf", TODAY)

    def test_overlap_pages_are_reported(self):
        def content(index, width, height):
            return f"BT /F1 24 Tf 280 {20 if index == 1 else 400} Td (BODY) Tj ET"

        pdf = pdf_bytes(make_pdf([(612, 792)] * 2, content=content))
        _, overlaps = PdfBandStampEngine.header_footer(pdf, spec(footer=Band(centre="Page {n}"), margin_mm=5),
                                                       "a.pdf", TODAY)
        self.assertEqual(overlaps, [2])

    def test_preview_renders_the_stamped_output(self):
        png, _ = PdfBandStampEngine.header_footer_preview(source(), spec(page_ranges="2-3"), "a.pdf", TODAY, 0)
        image = Image.open(io.BytesIO(png))
        self.assertEqual(image.format, "PNG")
        self.assertLessEqual(max(image.size), 800)
        with self.assertRaises(PdfOptionError):
            PdfBandStampEngine.header_footer_preview(source(), spec(), "a.pdf", TODAY, 9)

    def test_preview_stamps_only_its_page_with_output_parity(self):
        def content(index, width, height):
            return f"BT /F1 24 Tf 280 {20 if index != 1 else 400} Td (BODY) Tj ET"

        pdf = pdf_bytes(make_pdf([(612, 792)] * 3, content=content))
        band = spec(footer=Band(centre="Page {n} of {total}"), margin_mm=5)
        output, overlaps = PdfBandStampEngine.header_footer(pdf, band, "a.pdf", TODAY)
        self.assertEqual(overlaps, [1, 3])
        for page in (1, 2, 3):
            with self.subTest(page=page):
                png, preview_overlaps = PdfBandStampEngine.header_footer_preview(pdf, band, "a.pdf", TODAY, page)
                # Same pixels as that page of the full output; the overlap check covers the previewed page only.
                self.assertEqual(png, PdfStampEngine._render_png(output, page))
                self.assertEqual(preview_overlaps, [page] if page != 2 else [])
        # A preview page outside the range shows the page unstamped.
        png, preview_overlaps = PdfBandStampEngine.header_footer_preview(
            pdf, spec(page_ranges="1", footer=Band(centre="Page {n}"), margin_mm=5), "a.pdf", TODAY, 3)
        self.assertEqual(png, PdfStampEngine._render_png(pdf, 3))
        self.assertEqual(preview_overlaps, [])


if __name__ == "__main__":
    unittest.main()
