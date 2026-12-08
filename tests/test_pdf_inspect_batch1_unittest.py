"""Inspect PDF additions (tools batch 1): fonts, attachments (never opened), JavaScript and permissions."""

import io
import json
import unittest
from unittest import mock

import pikepdf
from fastapi import FastAPI
from fastapi.testclient import TestClient

from officekit.engines.engine_pdf_inspect import PdfInspectEngine
from officekit.engines.engine_pdf_security import PdfSecurityEngine
from officekit.routes.pdf_tools import router
from tests.pdf_tool_fixtures import make_pdf, make_reportlab_pdf, pdf_bytes


def with_fonts():
    pdf = make_pdf([(300, 300)] * 3, text_prefix="P")
    subset = pdf.make_indirect(pikepdf.Dictionary(
        Type=pikepdf.Name.Font, Subtype=pikepdf.Name.TrueType, BaseFont=pikepdf.Name("/ABCDEF+Noto"),
        FontDescriptor=pikepdf.Dictionary(FontFile2=pdf.make_stream(b"font"))))
    pdf.pages[2].obj.Resources.Font.F2 = subset
    return pdf_bytes(pdf)


def with_attachments_and_script(open_action=False):
    pdf = make_pdf([(300, 300)])
    pdf.attachments["notes.txt"] = pikepdf.AttachedFileSpec(pdf, b"x" * 1234, filename="notes.txt")
    if open_action:
        pdf.Root.OpenAction = pikepdf.Dictionary(S=pikepdf.Name.JavaScript, JS=pikepdf.String("app.alert(1)"))
    else:
        pdf.Root.Names.JavaScript = pikepdf.Dictionary(Names=pikepdf.Array([]))
    return pdf_bytes(pdf)


class InspectAdditionsTests(unittest.TestCase):
    def test_fonts_list_embedding_subset_and_pages(self):
        report = PdfInspectEngine.inspect(with_fonts())
        fonts = {font["name"]: font for font in report["fonts"]}
        self.assertEqual(fonts["Helvetica"], {"name": "Helvetica", "subtype": "Type1", "embedded": False,
                                              "subset": False, "pages": "1-3"})
        self.assertEqual(fonts["ABCDEF+Noto"]["pages"], "3")
        self.assertTrue(fonts["ABCDEF+Noto"]["embedded"])
        self.assertTrue(fonts["ABCDEF+Noto"]["subset"])
        self.assertFalse(report["fonts_truncated"])

    def test_embedded_fonts_from_reportlab_are_detected(self):
        def draw(canvas):
            from officekit.engines.engine_pdf_stamp import PdfStampEngine
            name, _ = PdfStampEngine._font()
            canvas.setFont(name, 12)
            canvas.drawString(20, 20, "Hello")
        report = PdfInspectEngine.inspect(make_reportlab_pdf(draw))
        self.assertTrue(any(font["embedded"] and font["subset"] for font in report["fonts"]))

    def test_font_cap_sets_truncated(self):
        with mock.patch.object(PdfInspectEngine, "MAX_FONTS", 1):
            report = PdfInspectEngine.inspect(with_fonts())
        self.assertEqual(len(report["fonts"]), 1)
        self.assertTrue(report["fonts_truncated"])

    def test_attachments_are_listed_by_name_and_size_and_javascript_is_flagged(self):
        report = PdfInspectEngine.inspect(with_attachments_and_script())
        self.assertEqual(report["attachments"], [{"name": "notes.txt", "size": 1234}])
        self.assertTrue(report["javascript"])
        self.assertTrue(PdfInspectEngine.inspect(with_attachments_and_script(open_action=True))["javascript"])
        plain = PdfInspectEngine.inspect(pdf_bytes(make_pdf([(300, 300)])))
        self.assertEqual((plain["attachments"], plain["javascript"], plain["permissions"]), ([], False, None))

    def test_permissions_are_read_from_a_restricted_file(self):
        restricted, ok, _ = PdfSecurityEngine.protect_pdf(pdf_bytes(make_pdf([(300, 300)])), "", "Owner-1",
                                                          allow=frozenset({"print", "annotate"}))
        self.assertTrue(ok)
        report = PdfInspectEngine.inspect(restricted)
        self.assertEqual(report["permissions"], {"print": True, "copy": False, "edit": False, "annotate": True})

    def test_route_returns_the_new_fields(self):
        app = FastAPI()
        app.include_router(router)
        response = TestClient(app).post("/api/pdf/inspections",
                                        files={"file": ("a.pdf", with_attachments_and_script(), "application/pdf")})
        self.assertEqual(response.status_code, 200)
        body = response.json()
        for key in ("fonts", "fonts_truncated", "attachments", "javascript", "permissions"):
            self.assertIn(key, body)
        self.assertEqual(body["attachments"][0]["size"], 1234)
        json.dumps(body)
        restricted, _, _ = PdfSecurityEngine.protect_pdf(pdf_bytes(make_pdf([(300, 300)])), "", "Owner-1",
                                                         allow=frozenset({"copy"}))
        response = TestClient(app).post("/api/pdf/inspections", files={"file": ("r.pdf", restricted, "application/pdf")})
        self.assertEqual(response.json()["permissions"], {"print": False, "copy": True, "edit": False, "annotate": False})


if __name__ == "__main__":
    unittest.main()
