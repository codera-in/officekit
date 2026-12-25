"""The review screen of Hide personal details: every find has its place, what it turns into, and people can add their own."""

import io
import json
import zipfile
from datetime import date

import pytest
from PIL import Image
from fastapi.testclient import TestClient
from reportlab.pdfgen import canvas

from app import app
from officekit.engines.engine_pii_redaction import PiiRedactionEngine, PiiRedactionError
from officekit.engines.pii_english_entities import PiiEnglishEntityDetector

MAIL = "maya.lopez@example.com"


def pdf(crop=None, rotate=0):
    out = io.BytesIO()
    page = canvas.Canvas(out, pagesize=(400, 300))
    if crop:
        page.setCropBox(crop)
    if rotate:
        page.setPageRotation(rotate)
        page.translate(*((300, 0) if rotate == 90 else (400, 300)))
        page.rotate(rotate)
    page.setFont("Helvetica", 14)
    page.drawString(120, 200 if not rotate else 100, MAIL)
    page.showPage()
    page.save()
    return out.getvalue()


def dark_share(image, box):
    region = image.convert("L").crop([round(box[0] * image.width), round(box[1] * image.height), round(box[2] * image.width), round(box[3] * image.height)])
    pixels = region.tobytes()
    return sum(value < 60 for value in pixels) / len(pixels)


def rendered(content):
    import pypdfium2
    return pypdfium2.PdfDocument(content)[0].render(scale=2).to_pil().convert("RGB")


@pytest.mark.parametrize("crop, rotate", [(None, 0), ((60, 40, 380, 280), 0), (None, 90), ((60, 60, 260, 290), 90), ((60, 60, 260, 290), 180), ((-20, -10, 380, 280), 0)])
def test_a_pdf_find_is_placed_on_its_page_and_the_copy_is_black_exactly_there(crop, rotate):
    content = pdf(crop, rotate)
    report = PiiRedactionEngine.review("letter.pdf", content)
    [found] = [match for match in report["matches"] if match["type"] == "email"]
    assert found["page"] == 1 and found["value"] == MAIL and found["hidden"].startswith("m•")
    assert len(report["pages"]) == 1 and report["blocks"] is None
    before = rendered(content)
    assert 0.02 < dark_share(before, found["box"]) < 0.6, "the box sits on the words"
    copy, _, _ = PiiRedactionEngine.redact("letter.pdf", content, [found["id"]], mode="redact")
    assert dark_share(rendered(copy), found["box"]) > 0.99


def test_a_place_the_scan_missed_can_be_hidden_too_on_a_pdf_and_a_picture():
    copy, name, _ = PiiRedactionEngine.redact("letter.pdf", pdf(), [], mode="mask", extra=[{"page": 1, "box": [0.1, 0.7, 0.4, 0.8]}])
    assert name == "letter-masked.pdf" and dark_share(rendered(copy), [0.11, 0.71, 0.39, 0.79]) > 0.99
    picture = io.BytesIO()
    Image.new("RGB", (200, 100), "white").save(picture, "PNG")
    copy, _, kind = PiiRedactionEngine.redact("photo.png", picture.getvalue(), [], ocr_observations=[], extra=[{"page": 1, "box": [0, 0, 0.5, 0.5]}])
    image = Image.open(io.BytesIO(copy))
    assert kind == "image/png" and image.getpixel((40, 20)) == (0, 0, 0) and image.getpixel((150, 80)) == (255, 255, 255)


def test_text_finds_point_into_the_text_and_own_picks_are_hidden():
    text = f"Hi 👋 Maya\nWrite to {MAIL} or ask Sam."
    report = PiiRedactionEngine.review("note.txt", text.encode())
    [block] = report["blocks"]
    [found] = [match for match in report["matches"] if match["type"] == "email"]
    assert block["text"] == text and text[found["start"]:found["end"]] == MAIL and found["block"] == block["id"]
    at = text.index("Sam")
    copy, _, _ = PiiRedactionEngine.redact("note.txt", text.encode(), [found["id"]], mode="redact", extra=[{"block": block["id"], "start": at, "end": at + 3}])
    assert copy.decode() == "Hi 👋 Maya\nWrite to [REDACTED] or ask [REDACTED]."


@pytest.mark.parametrize("mode", ["mask", "redact"])
def test_a_place_marked_by_hand_is_hidden_whole_in_text_and_word_files_however_the_rest_is_hidden(mode):
    # The scan did not know what this is, so no part of it is a safe hint: not the first letter, not its length.
    text = f"PIN 4921. Password: Hunter2 secret. Write to {MAIL}."
    [mail] = [match for match in PiiRedactionEngine.review("note.txt", text.encode())["matches"] if match["type"] == "email"]
    places = [{"start": text.index(word), "end": text.index(word) + len(word)} for word in ("4921", "Hunter2 secret")]
    copy, _, _ = PiiRedactionEngine.redact("note.txt", text.encode(), [mail["id"]], mode=mode, extra=[{"block": "text", **place} for place in places])
    kept = "m" + "•" * 9 + "@example.com" if mode == "mask" else "[REDACTED]"
    assert copy.decode() == f"PIN [REDACTED]. Password: [REDACTED]. Write to {kept}."
    content = docx("PIN 4921", "Password: Hunter2 secret")
    first, second = [block["id"] for block in PiiRedactionEngine.review("letter.docx", content)["blocks"] if block["where"] == "Text"]
    copy, _, _ = PiiRedactionEngine.redact("letter.docx", content, [], mode=mode, extra=[{"block": first, "start": 4, "end": 8}, {"block": second, "start": 10, "end": 24}])
    body = zipfile.ZipFile(io.BytesIO(copy)).read("word/document.xml").decode()
    assert ">PIN [REDACTED]<" in body and ">Password: [REDACTED]<" in body and "•" not in body


def docx(*paragraphs):
    out = io.BytesIO()
    body = "".join(f"<w:p><w:r><w:t>{text}</w:t></w:r></w:p>" for text in paragraphs)
    with zipfile.ZipFile(out, "w") as archive:
        archive.writestr("word/document.xml", f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>')
        archive.writestr("docProps/core.xml", f"<c><creator>{MAIL}</creator></c>")
    return out.getvalue()


def test_a_word_file_reads_as_paragraphs_and_hidden_details_in_the_file_info_are_said():
    content = docx("Dear team,", f"Reach me at {MAIL}.", "Thanks, Sam")
    report = PiiRedactionEngine.review("letter.docx", content)
    assert [block["text"] for block in report["blocks"] if block["where"] == "Text"] == ["Dear team,", f"Reach me at {MAIL}.", "Thanks, Sam"]
    assert [block["text"] for block in report["blocks"] if block["where"] == "File info"] == [MAIL]
    last = report["blocks"][2]
    copy, _, _ = PiiRedactionEngine.redact("letter.docx", content, [match["id"] for match in report["matches"]], mode="redact",
                                           extra=[{"block": last["id"], "start": 8, "end": 11}])
    everything = b"".join(zipfile.ZipFile(io.BytesIO(copy)).read(name) for name in ("word/document.xml", "docProps/core.xml")).decode()
    assert MAIL not in everything and "Thanks, [REDACTED]" in everything


@pytest.mark.parametrize("extra", [
    "x", [1], [{"page": 2, "box": [0, 0, 1, 1]}], [{"page": 1, "box": [0.5, 0, 0.5, 1]}], [{"page": 1, "box": [0, 0, 2, 1]}],
    [{"page": 1, "box": [0, 0, float("nan"), 1]}], [{"block": "nope", "start": 0, "end": 1}], [{"page": True, "box": [0, 0, 1, 1]}],
])
def test_a_place_that_does_not_exist_is_refused_and_nothing_is_made(extra):
    with pytest.raises(PiiRedactionError):
        PiiRedactionEngine.redact("letter.pdf", pdf(), [], extra=extra)


def test_a_text_place_past_the_end_is_refused():
    with pytest.raises(PiiRedactionError):
        PiiRedactionEngine.redact("note.txt", b"short", [], extra=[{"block": "text", "start": 0, "end": 99}])


@pytest.mark.parametrize("line, name", [
    ("apps, agentic AI payments and enterprise treasury. These are options on Nimbus Pte. Ltd.", "Nimbus Pte. Ltd."),
    ("I studied at Northstar School of Engineering in 2019", "Northstar School of Engineering"),
    ("the kids go to school by bus", None),
])
def test_an_organization_is_its_name_not_the_sentence_around_it(line, name):
    found = [item["value"] for item in PiiEnglishEntityDetector().detect(line) if item["type"] == "organization"]
    assert found == ([name] if name else [])


def test_a_date_from_this_year_on_is_not_offered_as_a_birth_date():
    year = date.today().year
    text = f"Printed Nov 10, {year}. Review on 2/3/{year + 1}. Born 4 kids: Mar 3, 1984."
    values = [match["value"] for match in PiiRedactionEngine.scan("a.txt", text.encode())["matches"] if match["type"] == "date"]
    assert values == ["Mar 3, 1984"]
    assert [match["type"] for match in PiiRedactionEngine.scan("b.txt", f"Date of birth: 02/03/{year}".encode())["matches"]] == ["dob"]


def test_the_review_and_own_places_go_through_the_api():
    with TestClient(app) as client:
        headers = {"authorization": f"Bearer {app.state.api_token}"} if getattr(app.state, "api_token", None) else {}
        report = client.post("/api/privacy/pii/review", files={"file": ("n.txt", b"Write to a.b@example.com", "text/plain")}, headers=headers)
        assert report.status_code == 200, report.text
        assert report.json()["blocks"][0]["text"] == "Write to a.b@example.com"
        made = client.post("/api/privacy/pii/redact", headers=headers, files={"file": ("n.txt", b"Ask Sam", "text/plain")},
                           data={"selected_ids": "[]", "mode": "redact", "extra": json.dumps([{"block": "text", "start": 4, "end": 7}])})
        assert made.status_code == 200 and made.content == b"Ask [REDACTED]"
        assert client.post("/api/privacy/pii/redact", headers=headers, files={"file": ("n.txt", b"Ask Sam", "text/plain")},
                           data={"selected_ids": "[]", "extra": "{"}).status_code == 422
        page = client.post("/api/pdf/page-thumbnails", headers=headers, files={"file": ("l.pdf", pdf(), "application/pdf")}, data={"page_numbers": "1", "max_edge": "800"})
        assert page.status_code == 200
        import base64
        assert max(Image.open(io.BytesIO(base64.b64decode(page.json()["pages"][0]["data_base64"]))).size) == 800


def test_a_name_given_once_is_hidden_everywhere_in_the_file(monkeypatch):
    monkeypatch.setattr(PiiRedactionEngine, "_read_names", staticmethod(lambda text: [("person", "Priya Raman"), ("person", "Bath"), ("address", "18 Quay Street,\nBristol BS1 5HF"), ("address", "Bristol")]))
    content = docx("Customer: Jordan Ellis", "Ring Jordan Ellis, or Priya Raman. Not Priya Ramanujan.", "18 Quay Street,", "Bristol BS1 5HF", "Ask Jordan in Bath, Bristol.")
    report = PiiRedactionEngine.review("letter.docx", content)
    found = [(match["value"], match["suggested"]) for match in report["matches"] if match["type"] != "email"]
    assert found == [("Jordan Ellis", True), ("Jordan Ellis", True), ("Priya Raman", True), ("Priya", False),
                     ("18 Quay Street", True), ("Bristol BS1 5HF", True), ("Jordan", False)]
    copy, _, _ = PiiRedactionEngine.redact("letter.docx", content, [match["id"] for match in report["matches"]], mode="redact")
    body = zipfile.ZipFile(io.BytesIO(copy)).read("word/document.xml").decode()
    assert "Ellis" not in body and "Quay" not in body and "Not [REDACTED] Ramanujan." in body


def test_an_iban_ends_where_the_number_ends():
    text = "Pay to IBAN GB82 WEST 1234 5698 7654 32 within 30 days"
    match, = PiiRedactionEngine.review("pay.txt", text.encode())["matches"]
    assert (match["type"], match["value"]) == ("iban", "GB82 WEST 1234 5698 7654 32")


def test_a_workbook_is_reviewed_as_its_sheets_and_its_name_column_is_people(monkeypatch):
    openpyxl = pytest.importorskip("openpyxl")
    monkeypatch.setattr(PiiRedactionEngine, "_read_names", staticmethod(lambda text: []))
    book = openpyxl.Workbook()
    book.active.title = "Customers"
    for row in (["Name", "Email", "Since"], ["Jordan Ellis", MAIL, date(2024, 5, 1)], ["Mateo Cruz", None, None]):
        book.active.append(row)
    book.create_sheet("Notes")["B3"] = "Refund Jordan Ellis"
    out = io.BytesIO()
    book.save(out)
    report = PiiRedactionEngine.review("customers.xlsx", out.getvalue())
    words = {block["id"]: block["text"] for block in report["blocks"]}
    shown = [[sheet["name"], [[row["row"], [cell and (words.get(cell.get("block")) or cell.get("text")) for cell in row["cells"]]] for row in sheet["rows"]]] for sheet in report["sheets"]]
    assert shown == [["Customers", [[1, ["Name", "Email", "Since"]], [2, ["Jordan Ellis", MAIL, "2024-05-01"]], [3, ["Mateo Cruz"]]]], ["Notes", [[3, [None, "Refund Jordan Ellis"]]]]]
    assert [match["value"] for match in report["matches"]] == ["Jordan Ellis", MAIL, "Mateo Cruz", "Jordan Ellis"]
    products = PiiRedactionEngine.review("stock.csv", b"Name,Price\nBlue Widget,4\n")
    people = PiiRedactionEngine.review("people.csv", b"name;email\nAda Byron;x\n")
    assert products["matches"] == [] and [match["value"] for match in people["matches"]] == ["Ada Byron"]


def test_a_workbook_whose_cells_do_not_say_where_they_are_is_reviewed_as_a_list_of_its_texts(monkeypatch):
    # The cell reference is optional in a sheet; small writers leave it out.
    import re
    openpyxl = pytest.importorskip("openpyxl")
    monkeypatch.setattr(PiiRedactionEngine, "_read_names", staticmethod(lambda text: []))
    book = openpyxl.Workbook()
    for row in (["Name", "Email"], ["Jordan Ellis", MAIL]):
        book.active.append(row)
    saved, out = io.BytesIO(), io.BytesIO()
    book.save(saved)
    with zipfile.ZipFile(saved) as source, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for info in source.infolist():
            data = source.read(info)
            if info.filename.startswith("xl/worksheets/"):
                data, stripped = re.subn(rb'(<c) r="[A-Z]+\d+"', rb"\1", data)
                assert stripped == 4
            target.writestr(info.filename, data)
    content = out.getvalue()
    found = PiiRedactionEngine.scan("customers.xlsx", content)["matches"]
    assert [match["value"] for match in found] == [MAIL]
    report = PiiRedactionEngine.review("customers.xlsx", content)
    assert report["sheets"] is None and [match["value"] for match in report["matches"]] == [MAIL]
    assert {"Name", "Email", "Jordan Ellis", MAIL} <= {block["text"] for block in report["blocks"]}
    copy, name, _ = PiiRedactionEngine.redact("customers.xlsx", content, [found[0]["id"]], mode="redact")
    words = zipfile.ZipFile(io.BytesIO(copy)).read("xl/worksheets/sheet1.xml").decode()
    assert name == "customers-redacted.xlsx" and MAIL not in words and "[REDACTED]" in words and "Jordan Ellis" in words
    with TestClient(app) as client:
        headers = {"authorization": f"Bearer {app.state.api_token}"} if getattr(app.state, "api_token", None) else {}
        for route in ("scan", "review"):
            assert client.post(f"/api/privacy/pii/{route}", files={"file": ("customers.xlsx", content)}, headers=headers).status_code == 200
        made = client.post("/api/privacy/pii/redact", files={"file": ("customers.xlsx", content)}, headers=headers,
                           data={"selected_ids": json.dumps([found[0]["id"]])})
        assert made.status_code == 200


def customers(rows, mails=50):
    """A customer list: a name in every row (600 different people), an email in the first few."""
    first = ["Jordan", "Priya", "Mateo", "Ingrid", "Tomas", "Aiko", "Farah", "Lucas", "Nadia", "Oscar", "Wanjiru", "Elena", "Kofi", "Sofia", "Dmitri", "Amara", "Henrik", "Leila", "Marco", "Yuki"]
    last = ["Ellis", "Raman", "Cruz", "Nilsson", "Novak", "Tanaka", "Haddad", "Moreau", "Petrov", "Okafor", "Kamau", "Rossi", "Mensah", "Silva", "Volkov",
            "Bianchi", "Larsen", "Karimi", "Conti", "Sato", "Brandt", "Keller", "Dubois", "Ortega", "Jensen", "Kowalski", "Marin", "Fischer", "Lindqvist", "Abara"]
    return [["id", "name", "email", "city", "plan"]] + [
        [str(index + 1), f"{first[index % 20]} {last[index // 20 % 30]}", f"c{index}@example.com" if index < mails else "", "Leeds", "Basic"] for index in range(rows)]


def as_csv(rows):
    return "\n".join(",".join(row) for row in rows).encode()


def test_a_large_file_with_a_name_column_is_scanned_without_its_column_names_and_says_so(monkeypatch):
    # Its 3,000 names are over the limit of 2,000 finds; the file is not refused for what only this search adds.
    monkeypatch.setattr(PiiRedactionEngine, "_read_names", staticmethod(lambda text: []))
    content = as_csv(customers(3000))
    report = PiiRedactionEngine.scan("customers.csv", content)
    assert report["column_values_skipped"] is True
    assert [match["value"] for match in report["matches"]] == [f"c{index}@example.com" for index in range(50)]
    review = PiiRedactionEngine.review("customers.csv", content)
    ids = [match["id"] for match in report["matches"]]
    assert review["column_values_skipped"] is True and [match["id"] for match in review["matches"]] == ids
    for mode in ("mask", "redact"):
        copy, _, _ = PiiRedactionEngine.redact("customers.csv", content, ids, mode=mode)
        assert b"c0@example.com" not in copy and b"c49@example.com" not in copy and copy.count(b"Jordan Ellis") == 5
    with TestClient(app) as client:
        headers = {"authorization": f"Bearer {app.state.api_token}"} if getattr(app.state, "api_token", None) else {}
        for route in ("scan", "review"):
            answer = client.post(f"/api/privacy/pii/{route}", files={"file": ("customers.csv", content)}, headers=headers)
            assert answer.status_code == 200 and answer.json()["column_values_skipped"] is True and len(answer.json()["matches"]) == 50
        made = client.post("/api/privacy/pii/redact", files={"file": ("customers.csv", content)}, headers=headers, data={"selected_ids": json.dumps(ids)})
        assert made.status_code == 200 and b"c0@example.com" not in made.content


def test_a_file_within_the_limit_keeps_its_column_names_and_a_file_over_it_on_patterns_alone_is_still_refused(monkeypatch):
    monkeypatch.setattr(PiiRedactionEngine, "_read_names", staticmethod(lambda text: []))
    content = as_csv(customers(1500))
    for report in (PiiRedactionEngine.scan("customers.csv", content), PiiRedactionEngine.review("customers.csv", content)):
        labels = [match["label"] for match in report["matches"]]
        assert report["column_values_skipped"] is False and labels.count("Person name") == 1500 and labels.count("Email address") == 50
    assert PiiRedactionEngine.scan("note.txt", f"Write to {MAIL}".encode())["column_values_skipped"] is False
    # Exactly at the limit nothing is dropped: 1,950 names and 50 emails.
    assert len(PiiRedactionEngine.scan("customers.csv", as_csv(customers(1950)))["matches"]) == 2000
    too_many = as_csv(customers(2001, mails=2001))
    for read in (PiiRedactionEngine.scan, PiiRedactionEngine.review):
        with pytest.raises(PiiRedactionError, match="too many possible matches"):
            read("customers.csv", too_many)
    with pytest.raises(PiiRedactionError, match="too many possible matches"):
        PiiRedactionEngine.redact("customers.csv", too_many, [])
    with TestClient(app) as client:
        headers = {"authorization": f"Bearer {app.state.api_token}"} if getattr(app.state, "api_token", None) else {}
        assert client.post("/api/privacy/pii/scan", files={"file": ("customers.csv", too_many)}, headers=headers).status_code == 422


def test_a_large_workbook_and_a_large_picture_fall_back_the_same_way_and_their_copies_are_made(monkeypatch):
    openpyxl = pytest.importorskip("openpyxl")
    monkeypatch.setattr(PiiRedactionEngine, "_read_names", staticmethod(lambda text: []))
    book, out = openpyxl.Workbook(), io.BytesIO()
    for row in customers(2100, mails=3):
        book.active.append(row)
    book.save(out)
    report = PiiRedactionEngine.scan("customers.xlsx", out.getvalue())
    assert report["column_values_skipped"] is True and [match["value"] for match in report["matches"]] == ["c0@example.com", "c1@example.com", "c2@example.com"]
    review = PiiRedactionEngine.review("customers.xlsx", out.getvalue())
    ids = [match["id"] for match in report["matches"]]
    assert review["column_values_skipped"] is True and [match["id"] for match in review["matches"]] == ids
    assert {match["block"] for match in review["matches"]} <= {block["id"] for block in review["blocks"]}
    copy, _, _ = PiiRedactionEngine.redact("customers.xlsx", out.getvalue(), ids, mode="redact")
    cells = zipfile.ZipFile(io.BytesIO(copy)).read("xl/worksheets/sheet1.xml").decode()
    assert "c0@example.com" not in cells and cells.count("[REDACTED]") == 3 and "Jordan Ellis" in cells
    # A picture: a name given once by its label, then said on 2,100 more lines.
    word = lambda text, x, line: {"text": text, "x": x, "width": 60, "center_y": 10 + 20 * line, "height": 12}
    lines = [[word("Customer:", 0, 0), word("Jordan", 70, 0), word("Ellis", 140, 0)]] + [[word("Jordan", 0, line), word("Ellis", 70, line)] for line in range(1, 2101)]
    picture = io.BytesIO()
    Image.new("RGB", (220, 300), "white").save(picture, "PNG")
    seen = [item for line in lines for item in line]
    report = PiiRedactionEngine.scan("list.png", picture.getvalue(), ocr_observations=seen)
    assert report["column_values_skipped"] is True and [match["value"] for match in report["matches"]] == ["Jordan Ellis"]
    copy, _, _ = PiiRedactionEngine.redact("list.png", picture.getvalue(), [report["matches"][0]["id"]], ocr_observations=seen, mode="redact")
    assert Image.open(io.BytesIO(copy)).getpixel((100, 10)) == (0, 0, 0)
    few = [item for line in lines[:40] for item in line]
    report = PiiRedactionEngine.scan("list.png", picture.getvalue(), ocr_observations=few)
    assert report["column_values_skipped"] is False and len(report["matches"]) == 40


def test_the_name_reader_is_checked_and_can_be_missing():
    from types import SimpleNamespace
    from officekit.engines.engine_macos_ocr import VisionOcrError, VisionOcrUnavailable, read_names
    answer = lambda body, code=0: (lambda arguments, **options: SimpleNamespace(returncode=code, stdout=body))
    assert read_names("Ask Ada Byron", "/helper", answer(b'{"names":[{"kind":"person","text":"Ada Byron"}]}')) == [("person", "Ada Byron")]
    for body in (b"no", b"[]", b'{"names":[{"kind":"pet","text":"Rex"}]}', b'{"names":[{"kind":"person","text":" "}]}'):
        with pytest.raises(VisionOcrError):
            read_names("Ask Ada Byron", "/helper", answer(body))
    with pytest.raises(VisionOcrUnavailable):
        read_names("Ask Ada Byron", helper_lookup=lambda: None)
