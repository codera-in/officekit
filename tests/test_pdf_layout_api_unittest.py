"""Routes for the tools-batch-1 PDF tools (officekit/routes/pdf_layout.py): DTOs, caps, headers, codes, no echo."""

import io
import json
import unittest
import zipfile
from unittest import mock

import pikepdf
from fastapi import FastAPI
from fastapi.testclient import TestClient

from officekit.engines import engine_pdf_layout as layout
from officekit.engines.engine_pdf_security import PdfOutputLimitError
from officekit.engines.engine_uploads import RequestBodyLimitMiddleware
from officekit.routes import SLICES, pdf_layout, slice_body_limits, slice_expose_headers
from officekit.routes.pdf_layout import BODY_LIMITS, ERRORS, EXPOSE_HEADERS, router
from tests.pdf_tool_fixtures import make_pdf, make_reportlab_pdf, pdf_bytes, placed_source_pages

SECRET = "TopSecretPayload-42"


def client(limits=None):
    app = FastAPI()
    app.add_middleware(RequestBodyLimitMiddleware, path_limits=limits or BODY_LIMITS)
    app.include_router(router)
    return TestClient(app)


def doc(count=2, prefix="P"):
    return pdf_bytes(make_pdf([(612, 792)] * count, text_prefix=prefix))


def post(path, options, files=None, filename="report.pdf", content=None):
    files = files or {"file": (filename, content if content is not None else doc(), "application/pdf")}
    return client().post(path, files=files, data={"options": json.dumps(options)})


NUP = {"per_sheet": 2, "order": "across", "sheet": "a4", "orientation": "auto", "gap_mm": 5, "borders": False}
BOOKLET = {"binding": "left", "sheet": "a4", "printing": "duplex"}
CROP = {"mode": "detect", "keep_margin_mm": 2, "uniform": False}
HEADER = {"footer": {"centre": "Page {n} of {total}"}, "date_format": "iso", "font_size": 10, "color": "#000000",
          "margin_mm": 10}
BATES = {"prefix": "X-", "suffix": "", "start": 1, "digits": 4, "position": "bottom_right", "font_size": 9,
         "margin_mm": 8}

SINGLE_FILE_ROUTES = [
    ("/api/pdf/n-up-layouts", NUP),
    ("/api/pdf/booklets", BOOKLET),
    ("/api/pdf/content-boxes", {"blank": "near_white"}),
    ("/api/pdf/margin-crops", CROP),
    ("/api/pdf/blank-page-reports", {"blank": "white"}),
    ("/api/pdf/headers-footers", HEADER),
    ("/api/pdf/headers-footers/previews", dict(HEADER, preview_page=0)),
    ("/api/pdf/bates-numberings/previews", dict(BATES, preview_page=1)),
]


class RegistrationTests(unittest.TestCase):
    def test_router_is_a_registered_slice_with_caps_and_headers(self):
        self.assertIn(pdf_layout, SLICES)
        posts = {route.path for route in router.routes if "POST" in getattr(route, "methods", set())}
        self.assertEqual(posts, set(BODY_LIMITS))
        self.assertTrue(set(BODY_LIMITS) <= set(slice_body_limits()))
        for header in ("X-OfficeKit-Sheet-Count", "X-OfficeKit-Blank-Pages-Added", "X-OfficeKit-Last-Number"):
            self.assertIn(header, EXPOSE_HEADERS)
            self.assertIn(header, slice_expose_headers())

    def test_body_cap_is_enforced_before_parsing(self):
        limited = client({"/api/pdf/n-up-layouts": 1024})
        response = limited.post("/api/pdf/n-up-layouts", files={"file": ("a.pdf", b"x" * 4096, "application/pdf")},
                                data={"options": json.dumps(NUP)})
        self.assertEqual(response.status_code, 413)


class StrictOptionTests(unittest.TestCase):
    def test_unknown_keys_duplicate_keys_and_bad_values_are_422_with_a_fixed_code(self):
        for path, options in SINGLE_FILE_ROUTES:
            with self.subTest(path=path):
                response = post(path, dict(options, extra=SECRET))
                self.assertEqual(response.status_code, 422)
                self.assertEqual(response.json()["detail"], {"code": "invalid_options",
                                                             "message": ERRORS["invalid_options"]})
                self.assertNotIn(SECRET, response.text)
        duplicate = '{"blank": "white", "blank": "near_white"}'
        response = client().post("/api/pdf/blank-page-reports", files={"file": ("a.pdf", doc(), "application/pdf")},
                                 data={"options": duplicate})
        self.assertEqual(response.status_code, 422)
        for bad in ({**NUP, "per_sheet": 3}, {**NUP, "gap_mm": 21}, {**NUP, "borders": "yes"}):
            self.assertEqual(post("/api/pdf/n-up-layouts", bad).status_code, 422)
        self.assertEqual(post("/api/pdf/margin-crops", {**CROP, "fixed_mm": {"top": 1, "right": 1, "bottom": 1,
                                                                              "left": 1}}).status_code, 422)

    def test_invalid_pdf_is_a_fixed_message_without_echo(self):
        response = post("/api/pdf/n-up-layouts", NUP, content=SECRET.encode() * 10, filename=f"{SECRET}.pdf")
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["detail"]["code"], "invalid_pdf")
        self.assertNotIn(SECRET, response.text)


class SuccessTests(unittest.TestCase):
    def assert_refused(self, response, code):
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json()["detail"], {"code": code, "message": ERRORS[code]})


    def test_n_up_returns_sheets_with_header_and_safe_name(self):
        response = post("/api/pdf/n-up-layouts", NUP, filename="Quarterly «draft».pdf", content=doc(5))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["content-type"], "application/pdf")
        self.assertEqual(response.headers["x-officekit-sheet-count"], "3")
        self.assertIn("n-up.pdf", response.headers["content-disposition"])
        self.assertEqual(placed_source_pages(response.content), [[1, 2], [3, 4], [5]])

    def test_booklet_duplex_and_zip(self):
        response = post("/api/pdf/booklets", BOOKLET, content=doc(5))
        self.assertEqual(response.headers["x-officekit-blank-pages-added"], "3")
        self.assertEqual(response.headers["content-type"], "application/pdf")
        response = post("/api/pdf/booklets", dict(BOOKLET, printing="fronts_then_backs"), content=doc(4))
        self.assertEqual(response.headers["content-type"], "application/zip")
        self.assertIn("booklet.zip", response.headers["content-disposition"])
        with zipfile.ZipFile(io.BytesIO(response.content)) as bundle:
            self.assertEqual(sorted(bundle.namelist()), ["backs.pdf", "fronts.pdf"])

    def test_booklet_over_the_page_limit_has_its_code(self):
        with mock.patch.object(layout, "MAX_BOOKLET_PAGES", 1):
            response = post("/api/pdf/booklets", BOOKLET)
        self.assert_refused(response, "too_many_pages")

    def test_content_boxes_blank_report_and_crop(self):
        def draw(canvas):
            canvas.rect(50, 60, 200, 240, stroke=0, fill=1)

        boxed = make_reportlab_pdf(draw, 300, 400)
        report = post("/api/pdf/content-boxes", {"blank": "near_white", "page_ranges": "1"}, content=boxed).json()
        self.assertAlmostEqual(report["pages"][0]["box"]["x0"], 50, delta=3)
        self.assertIsNotNone(report["union_box"])
        blank = post("/api/pdf/blank-page-reports", {"blank": "near_white"},
                     content=pdf_bytes(make_pdf([(300, 400)] * 2))).json()
        self.assertEqual([entry["page"] for entry in blank["blank_pages"]], [1, 2])
        crop = post("/api/pdf/margin-crops", CROP, content=boxed)
        self.assertEqual(crop.headers["x-officekit-affected-pages"], "1")
        with pikepdf.open(io.BytesIO(crop.content)) as pdf:
            self.assertLess(float(pdf.pages[0].obj.CropBox[2]), 300)
        empty = post("/api/pdf/margin-crops", {"mode": "fixed", "keep_margin_mm": 0, "uniform": False,
                                               "fixed_mm": {"top": 140, "right": 0, "bottom": 135, "left": 0}})
        self.assert_refused(empty, "crop_empty")

    def test_interleave_two_files(self):
        files = {"file_a": ("a.pdf", doc(2, "A"), "application/pdf"), "file_b": ("b.pdf", doc(2, "B"), "application/pdf")}
        response = client().post("/api/pdf/interleavings", files=files,
                                 data={"options": json.dumps({"reverse_b": True, "uneven": "append"})})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["x-officekit-page-count"], "4")
        self.assertIn("interleaved.pdf", response.headers["content-disposition"])

    def test_header_footer_and_preview(self):
        response = post("/api/pdf/headers-footers", HEADER)
        self.assertEqual(response.status_code, 200)
        self.assertIn("stamped.pdf", response.headers["content-disposition"])
        self.assertIn("x-officekit-overlap-pages", response.headers)
        preview = post("/api/pdf/headers-footers/previews", dict(HEADER, preview_page=0))
        self.assertEqual(preview.headers["content-type"], "image/png")
        script = post("/api/pdf/headers-footers", {**HEADER, "footer": {"centre": "漢字"}})
        self.assert_refused(script, "unsupported_script")

    def test_bates_zip_and_overflow(self):
        files = [("files", ("one.pdf", doc(2), "application/pdf")), ("files", ("two.pdf", doc(1), "application/pdf"))]
        response = client().post("/api/pdf/bates-numberings", files=files, data={"options": json.dumps(BATES)})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["x-officekit-last-number"], "3")
        with zipfile.ZipFile(io.BytesIO(response.content)) as bundle:
            self.assertIn("bates-index.csv", bundle.namelist())
        overflow = client().post("/api/pdf/bates-numberings", files=files,
                                 data={"options": json.dumps(dict(BATES, digits=1, start=8))})
        self.assert_refused(overflow, "digits_overflow")

    def test_compare_json_image_and_report(self):
        def lines(text):
            return pdf_bytes(make_pdf([(612, 792)], content=lambda i, w, h: f"BT /F1 14 Tf 72 700 Td ({text}) Tj ET"))

        files = {"old": ("old.pdf", lines("Version one"), "application/pdf"),
                 "new": ("new.pdf", lines("Version two"), "application/pdf")}
        result = client().post("/api/pdf/comparisons", files=files, data={"options": json.dumps({"whitespace": "exact"})})
        self.assertEqual(result.status_code, 200)
        body = result.json()
        self.assertFalse(body["equal"])
        self.assertEqual(body["pages"][0]["status"], "changed")
        image = client().post("/api/pdf/comparisons/page-images", files=files,
                              data={"options": json.dumps({"old_page": 1, "new_page": 1, "dpi": 72})})
        self.assertEqual(image.headers["content-type"], "image/png")
        report = client().post("/api/pdf/comparison-reports", files=files,
                               data={"options": json.dumps({"whitespace": "ignore"})})
        self.assertEqual(report.headers["content-type"], "application/pdf")
        self.assertIn("comparison-report.pdf", report.headers["content-disposition"])
        blank = {"old": ("a.pdf", pdf_bytes(make_pdf([(612, 792)])), "application/pdf"),
                 "new": ("b.pdf", pdf_bytes(make_pdf([(612, 792)])), "application/pdf")}
        no_text = client().post("/api/pdf/comparisons", files=blank, data={"options": json.dumps({"whitespace": "exact"})})
        self.assert_refused(no_text, "no_text")

    def test_output_limit_is_413_with_its_code(self):
        with mock.patch.object(layout, "n_up", side_effect=PdfOutputLimitError()):
            response = post("/api/pdf/n-up-layouts", NUP)
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.json()["detail"]["code"], "pdf_output_limit")


if __name__ == "__main__":
    unittest.main()
