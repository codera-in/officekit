"""Changed routes in tools batch 1: Split parity and Protect modes with permissions. Old callers stay unchanged."""

import io
import unittest

import pikepdf
from fastapi.testclient import TestClient

from app import app
from officekit.engines.engine_pdf_advanced import AdvancedPdfEngine
from officekit.engines.engine_pdf_security import PdfSecurityEngine
from tests.pdf_tool_fixtures import make_pdf, pdf_bytes

SECRET = "UserSecret-91"


def doc(count=6):
    return pdf_bytes(make_pdf([(612, 792)] * count, text_prefix="P"))


def labels(content, password=""):
    with pikepdf.open(io.BytesIO(content), password=password) as pdf:
        return [page.Contents.read_bytes().decode("latin-1").split("(")[1].split(")")[0] for page in pdf.pages]


class SplitParityTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def split(self, data):
        return self.client.post("/api/pdf/split", files={"file": ("a.pdf", doc(), "application/pdf")}, data=data)

    def test_engine_filters_the_selected_pages_by_source_page_number(self):
        self.assertEqual(labels(AdvancedPdfEngine.split_by_ranges(doc(), "1-6", "odd")), ["P1", "P3", "P5"])
        self.assertEqual(labels(AdvancedPdfEngine.split_by_ranges(doc(), "2-5", "even")), ["P2", "P4"])
        self.assertEqual(labels(AdvancedPdfEngine.split_by_ranges(doc(), "3, 1")), ["P3", "P1"], "order kept for all")
        with self.assertRaises(ValueError):
            AdvancedPdfEngine.split_by_ranges(doc(), "2", "odd")
        with self.assertRaises(ValueError):
            AdvancedPdfEngine.split_by_ranges(doc(), "1", "every")

    def test_route_defaults_to_all_and_accepts_parity(self):
        self.assertEqual(labels(self.split({"page_ranges": "1-3"}).content), ["P1", "P2", "P3"])
        self.assertEqual(labels(self.split({"page_ranges": "1-6", "parity": "even"}).content), ["P2", "P4", "P6"])
        self.assertEqual(self.split({"page_ranges": "2", "parity": "odd"}).status_code, 422)
        self.assertEqual(self.split({"page_ranges": "1-6", "parity": "prime"}).status_code, 422)

    def test_blank_ranges_with_a_parity_mean_every_page(self):
        response = self.split({"page_ranges": "", "parity": "odd"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(labels(response.content), ["P1", "P3", "P5"])
        self.assertEqual(self.split({"page_ranges": ""}).status_code, 422, "blank stays invalid without a parity")


class ProtectModeTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)

    def protect(self, data):
        return self.client.post("/api/pdf/protect", files={"file": ("a.pdf", doc(2), "application/pdf")}, data=data)

    def test_old_callers_still_get_an_open_password_with_full_permissions(self):
        response = self.protect({"password": SECRET})
        self.assertEqual(response.status_code, 200)
        with self.assertRaises(pikepdf.PasswordError):
            pikepdf.open(io.BytesIO(response.content))
        with pikepdf.open(io.BytesIO(response.content), password=SECRET) as pdf:
            self.assertTrue(pdf.allow.print_highres and pdf.allow.extract and pdf.allow.modify_other)

    def test_restrict_only_opens_without_a_password_and_reads_back_permission_bits(self):
        response = self.protect({"mode": "restrict", "owner_password": "Owner-77", "permissions": '["print"]'})
        self.assertEqual(response.status_code, 200)
        with pikepdf.open(io.BytesIO(response.content)) as pdf:
            self.assertTrue(pdf.is_encrypted)
            self.assertTrue(pdf.allow.print_highres)
            self.assertFalse(pdf.allow.extract)
            self.assertFalse(pdf.allow.modify_other)
            self.assertFalse(pdf.allow.modify_annotation)
        self.assert_owner_lifts_restrictions(response.content, print_highres=True, extract=False)

    def assert_owner_lifts_restrictions(self, content, **declared):
        """The chosen owner password is the file's owner password, and unlocking with it lifts every restriction.

        ``allow`` reports the bits written in the file whichever password opened it, so those stay as chosen.
        """
        with pikepdf.open(io.BytesIO(content), password="Owner-77") as pdf:
            self.assertTrue(pdf.owner_password_matched)
            self.assertEqual({name: getattr(pdf.allow, name) for name in declared}, declared)
        unlocked, ok, _ = PdfSecurityEngine.remove_password(content, "Owner-77")
        self.assertTrue(ok)
        with pikepdf.open(io.BytesIO(unlocked)) as pdf:
            self.assertFalse(pdf.is_encrypted)
            self.assertTrue(pdf.allow.extract and pdf.allow.modify_other and pdf.allow.print_highres)

    def test_both_needs_two_different_passwords(self):
        ok = self.protect({"mode": "both", "password": SECRET, "owner_password": "Owner-77",
                           "permissions": '["copy", "annotate"]'})
        self.assertEqual(ok.status_code, 200)
        with pikepdf.open(io.BytesIO(ok.content), password=SECRET) as pdf:
            self.assertFalse(pdf.owner_password_matched)
            self.assertTrue(pdf.allow.extract)
            self.assertTrue(pdf.allow.modify_annotation)
            self.assertFalse(pdf.allow.print_highres)
        self.assert_owner_lifts_restrictions(ok.content, print_highres=False, extract=True)
        same = self.protect({"mode": "both", "password": SECRET, "owner_password": SECRET, "permissions": "[]"})
        self.assertEqual(same.status_code, 422)
        self.assertEqual(same.json()["detail"]["code"], "password_rules")
        self.assertNotIn(SECRET, same.text)

    def test_mode_rules_are_enforced(self):
        cases = [
            {"mode": "open"},
            {"mode": "restrict", "password": SECRET, "owner_password": "Owner-77"},
            {"mode": "restrict"},
            {"mode": "both", "password": SECRET},
            {"mode": "restrict", "owner_password": "Owner-77", "permissions": '["print", "fly"]'},
            {"mode": "restrict", "owner_password": "Owner-77", "permissions": '{"print": true}'},
            {"mode": "restrict", "owner_password": "Owner-77", "permissions": '["print", "print"]'},
            {"mode": "open", "password": SECRET, "permissions": '["print"]'},
            {"mode": "lock", "password": SECRET},
        ]
        for data in cases:
            with self.subTest(data=data):
                response = self.protect(data)
                self.assertEqual(response.status_code, 422)
                self.assertNotIn(SECRET, response.text)

    def test_engine_builds_permissions(self):
        output, ok, _ = PdfSecurityEngine.protect_pdf(doc(1), "", "Owner-77", allow=frozenset({"edit"}))
        self.assertTrue(ok)
        with pikepdf.open(io.BytesIO(output)) as pdf:
            self.assertTrue(pdf.allow.modify_other)
            self.assertTrue(pdf.allow.modify_assembly)
            self.assertFalse(pdf.allow.print_lowres)
        _, refused, _ = PdfSecurityEngine.protect_pdf(doc(1), "", None)
        self.assertFalse(refused, "an empty open password still needs an owner password")


if __name__ == "__main__":
    unittest.main()
