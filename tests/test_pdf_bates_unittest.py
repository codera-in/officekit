"""Bates numbering (tools batch 1): one running counter across files, overflow, index CSV safety, extractable text."""

import csv
import io
import unittest
import zipfile

import pypdfium2 as pdfium

from officekit.engines.engine_pdf_stamp import (
    BatesSpec,
    DigitsOverflowError,
    PdfBandStampEngine,
    PdfStampEngine,
    UnsupportedScriptError,
)
from officekit.engines.engine_pdf_tool_common import PdfOptionError
from tests.pdf_tool_fixtures import make_pdf, pdf_bytes


def spec(**overrides):
    values = dict(prefix="ACME-", suffix="", start=1, digits=6, position="bottom_right", font_size=9, margin_mm=8)
    values.update(overrides)
    return BatesSpec(**values)


def doc(count, rotate=None):
    return pdf_bytes(make_pdf([(612, 792)] * count, rotate=rotate))


def text_of(data):
    document = pdfium.PdfDocument(data)
    try:
        result = []
        for index in range(len(document)):
            page = document[index]
            textpage = page.get_textpage()
            result.append(textpage.get_text_range())
            textpage.close()
            page.close()
        return result
    finally:
        document.close()


class BatesTests(unittest.TestCase):
    def test_numbers_run_across_files_in_order_with_an_index(self):
        data, last = PdfBandStampEngine.bates([("first.pdf", doc(2)), ("second.pdf", doc(3, rotate=90))], spec())
        self.assertEqual(last, 5)
        with zipfile.ZipFile(io.BytesIO(data)) as bundle:
            self.assertEqual(bundle.namelist(), ["first-bates.pdf", "second-bates.pdf", "bates-index.csv"])
            first = text_of(bundle.read("first-bates.pdf"))
            second = text_of(bundle.read("second-bates.pdf"))
            rows = list(csv.reader(io.StringIO(bundle.read("bates-index.csv").decode("utf-8"))))
        self.assertEqual((len(first), len(second)), (2, 3))
        self.assertEqual([("ACME-00000" + str(n)) in text for n, text in zip((1, 2), first)], [True, True])
        self.assertTrue(all(f"ACME-00000{n}" in text for n, text in zip((3, 4, 5), second)))
        self.assertEqual(rows, [["file", "first", "last", "pages"],
                                ["first-bates.pdf", "ACME-000001", "ACME-000002", "2"],
                                ["second-bates.pdf", "ACME-000003", "ACME-000005", "3"]])

    def test_digits_overflow_is_checked_before_stamping(self):
        with self.assertRaises(DigitsOverflowError):
            PdfBandStampEngine.bates([("a.pdf", doc(3))], spec(start=98, digits=2))
        data, last = PdfBandStampEngine.bates([("a.pdf", doc(2))], spec(start=98, digits=2))
        self.assertEqual(last, 99)

    def test_index_csv_neutralises_formulas_and_names_are_unique_and_pathless(self):
        data, _ = PdfBandStampEngine.bates([("=cmd|calc.pdf", doc(1)), ("../x/=cmd|calc.PDF", doc(1))], spec())
        with zipfile.ZipFile(io.BytesIO(data)) as bundle:
            names = bundle.namelist()
            rows = list(csv.reader(io.StringIO(bundle.read("bates-index.csv").decode("utf-8"))))
        self.assertEqual(names[:2], ["=cmd|calc-bates.pdf", "=cmd|calc-bates-2.pdf"])
        self.assertTrue(all(not name.startswith(("/", "..")) for name in names))
        self.assertEqual(rows[1][0], "'=cmd|calc-bates.pdf")

    def test_index_csv_neutralises_formula_leading_labels(self):
        for marker in ("=", "+", "-", "@"):
            with self.subTest(marker=marker):
                data, _ = PdfBandStampEngine.bates([("a.pdf", doc(2))], spec(prefix=marker + "A", digits=2))
                with zipfile.ZipFile(io.BytesIO(data)) as bundle:
                    rows = list(csv.reader(io.StringIO(bundle.read("bates-index.csv").decode("utf-8"))))
                    stamped = text_of(bundle.read("a-bates.pdf"))
                self.assertEqual(rows[1][1:3], [f"'{marker}A01", f"'{marker}A02"])
                self.assertEqual(len(stamped), 2)
                self.assertIn(f"{marker}A01", stamped[0])
                self.assertNotIn("'", stamped[0], "only the CSV is guarded, not the page")

    def test_options_are_validated(self):
        for bad in (dict(prefix="x" * 33), dict(digits=13), dict(start=-1), dict(position="middle"),
                    dict(font_size=25), dict(margin_mm=51), dict(suffix="a\nb")):
            with self.subTest(bad=bad), self.assertRaises(PdfOptionError):
                PdfBandStampEngine.bates([("a.pdf", doc(1))], spec(**bad))
        with self.assertRaises(UnsupportedScriptError):
            PdfBandStampEngine.bates([("a.pdf", doc(1))], spec(prefix="漢"))
        with self.assertRaises(PdfOptionError):
            PdfBandStampEngine.bates([], spec())

    def test_preview_numbers_from_start(self):
        png = PdfBandStampEngine.bates_preview(doc(2), spec(start=7), 2)
        self.assertTrue(png.startswith(b"\x89PNG"))
        # Only the previewed page is stamped, yet it matches that page of the real output (P-164).
        archive, _ = PdfBandStampEngine.bates([("a.pdf", doc(2))], spec(start=7))
        with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
            numbered = bundle.read("a-bates.pdf")
        self.assertEqual(png, PdfStampEngine._render_png(numbered, 2))
        self.assertEqual(PdfBandStampEngine.bates_preview(doc(2), spec(start=7), 0),
                         PdfStampEngine._render_png(numbered, 1))
        with self.assertRaises(PdfOptionError):
            PdfBandStampEngine.bates_preview(doc(2), spec(start=7), 3)
        with self.assertRaises(DigitsOverflowError):
            PdfBandStampEngine.bates_preview(doc(2), spec(start=9, digits=1), 1)


if __name__ == "__main__":
    unittest.main()
