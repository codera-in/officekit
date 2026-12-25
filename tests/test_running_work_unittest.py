"""Progress and Cancel for a request the app is waiting on: real counts, a real stop, nothing left behind."""

import io
import json
import tempfile
import threading
import uuid

import pikepdf
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from reportlab.pdfgen import canvas

from app import app
from officekit.engines import engine_work
from officekit.engines.engine_pdf_advanced import AdvancedPdfEngine



def words_pdf(pages, start=1):
    output = io.BytesIO()
    page = canvas.Canvas(output, pagesize=(300, 400))
    for number in range(start, start + pages):
        page.drawString(40, 300, f"Invented page {number}")
        page.showPage()
    page.save()
    return output.getvalue()


def picture():
    output = io.BytesIO()
    Image.new("RGB", (60, 40), "teal").save(output, "PNG")
    return output.getvalue()


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as opened:  # One event loop for every request, as in the app.
        yield opened


def pdf(name="file", pages=6):
    return (name, ("invented.pdf", words_pdf(pages), "application/pdf"))


def options(**values):
    return {"options": json.dumps(values)}


WATERMARK = options(kind="text", text="Draft", font_size=40, color="#4f46e5", opacity=30, angle=45, position="center")
NUMBERS = options(format="number", position="bottom-center", margin_mm=10, font_size=10)
# Every job that can take a while: route, files, fields, and the step counted in pages, sheets, files or images.
JOBS = {
    "merge": ("/api/pdf/merge", [pdf("files", 3), pdf("files", 3)], {}, ("Joining the files", 2, "file")),
    "split": ("/api/pdf/split", [pdf()], {"page_ranges": "1-5"}, ("Taking the pages", 5, "page")),
    "groups": ("/api/pdf/split/groups", [pdf()], {"groups": json.dumps([
        {"name": "a.pdf", "page_ranges": "1-3"}, {"name": "b.pdf", "page_ranges": "4-6"}])},
        ("Writing the new files", 2, "file")),
    "delete": ("/api/pdf/pages/delete", [pdf()], {"page_ranges": "2-3"}, ("Removing pages", 2, "page")),
    "reorder": ("/api/pdf/pages/reorder", [pdf()], {"page_order": "6,1-5"}, ("Moving pages", 6, "page")),
    "compress": ("/api/pdf/compress", [pdf()], {"preset": "balanced"}, ("Compressing", 100, "percent")),
    "protect": ("/api/pdf/protect", [pdf()], {"password": "invented"}, ("Adding the password", 100, "percent")),
    "metadata": ("/api/pdf/metadata", [pdf()], {}, ("Writing the new PDF", 100, "percent")),
    "images": ("/api/pdf/images", [pdf()], {"target_format": "png", "dpi": "72"}, ("Making page images", 6, "page")),
    "text": ("/api/pdf/text", [pdf()], {}, ("Reading text", 6, "page")),
    "tables": ("/api/pdf/tables", [pdf()], {}, ("Looking for tables", 6, "page")),
    "watermark": ("/api/pdf/watermarks", [pdf()], WATERMARK, ("Adding them to pages", 6, "page")),
    "numbers": ("/api/pdf/page-numbers", [pdf()], NUMBERS, ("Checking for overlaps", 6, "page")),
    "from-images": ("/api/pdf/image-pdfs", [("files", (f"{i}.png", picture(), "image/png")) for i in range(3)],
                    options(page_size="a4", orientation="auto", fit="contain", margin_mm=10),
                    ("Placing images", 3, "image")),
    "rotate": ("/api/pdf/page-rotations", [pdf()], options(angle=90), ("Turning pages", 6, "page")),
    "resize": ("/api/pdf/page-sizes", [pdf()], options(preset="a5", mode="scale"), ("Resizing pages", 6, "page")),
    "grayscale": ("/api/pdf/grayscale-conversions", [pdf()], options(method="vector"), ("Removing colour", 6, "page")),
    "flatten": ("/api/pdf/flattenings", [pdf()], options(scope="all"), ("Flattening pages", 6, "page")),
    "n-up": ("/api/pdf/n-up-layouts", [pdf()], options(per_sheet=2, order="across", sheet="a4", orientation="auto",
                                                     gap_mm=0, borders=False), ("Arranging sheets", 3, "sheet")),
    "blank": ("/api/pdf/blank-page-reports", [pdf()], options(blank="white"), ("Looking at pages", 6, "page")),
    "bates": ("/api/pdf/bates-numberings", [pdf("files", 2), pdf("files", 2)],
              options(start=1, digits=6, position="bottom_right", font_size=10, margin_mm=10),
              ("Numbering files", 2, "file")),
    "compare": ("/api/pdf/comparisons", [pdf("old", 3), pdf("new", 4)], options(whitespace="exact"),
                ("Reading the newer PDF", 4, "page")),
}


def reports(monkeypatch):
    """Every (step, done, total, unit) a request really published."""
    seen, publish = [], engine_work._set

    def spy(*values):
        publish(*values)
        work = engine_work._current.get()
        if work is not None:
            seen.append(work.at)

    monkeypatch.setattr(engine_work, "_set", spy)
    return seen


@pytest.mark.parametrize("job", JOBS)
def test_each_pdf_job_reports_what_it_really_finished(client, monkeypatch, job):
    path, files, fields, (step, total, unit) = JOBS[job]
    seen = reports(monkeypatch)
    response = client.post(path, files=files, data=fields, headers={"X-OfficeKit-Work": str(uuid.uuid4())})
    assert response.status_code == 200, response.text
    counted = [done for name, done, whole, kind in seen if (name, whole, kind) == (step, total, unit)]
    assert counted == sorted(counted) and counted[0] == 0 and counted[-1] == total
    assert not engine_work._works


@pytest.mark.parametrize("job", JOBS)
def test_cancel_stops_each_pdf_job_part_way_and_leaves_nothing(client, monkeypatch, job, tmp_path):
    path, files, fields, (step, total, unit) = JOBS[job]
    monkeypatch.setattr(tempfile, "tempdir", str(tmp_path))
    key, publish, after = str(uuid.uuid4()), engine_work._set, []

    def stop_in_the_middle(*values):
        work = engine_work._current.get()
        if work is not None and work.stop.is_set():
            after.append(values)
        elif values[0] == step and values[1]:
            answer = client.post(f"/api/running-work/{key}/cancellations")
            assert answer.status_code == 202 and answer.json()["state"] == "stopping"
        publish(*values)

    monkeypatch.setattr(engine_work, "_set", stop_in_the_middle)
    response = client.post(path, files=files, data=fields, headers={"X-OfficeKit-Work": key})
    assert response.status_code == 409
    assert response.json() == {"detail": {"code": "cancelled", "message": "Stopped. Nothing was saved."}}
    assert "content-disposition" not in response.headers
    assert after == []  # Not one more step ran.
    assert list(tmp_path.iterdir()) == []
    assert not engine_work._works


def test_progress_is_answered_while_the_engine_is_still_working(client, monkeypatch):
    reached, go_on, key = threading.Event(), threading.Event(), str(uuid.uuid4())
    real = engine_work._set

    def pause(*values):
        real(*values)
        if values[:2] == ("Reading text", 3):
            reached.set()
            assert go_on.wait(10)

    monkeypatch.setattr(engine_work, "_set", pause)
    answers = []
    request = threading.Thread(target=lambda: answers.append(client.post(
        "/api/pdf/text", files=[pdf()], headers={"X-OfficeKit-Work": key})))
    request.start()
    try:
        assert reached.wait(10)
        assert client.get(f"/api/running-work/{key}").json() == {
            "id": key, "state": "running", "step": "Reading text", "done": 3, "total": 6, "unit": "page"}
    finally:
        go_on.set()
        request.join()
    assert answers[0].status_code == 200
    assert client.get(f"/api/running-work/{key}").status_code == 404


def test_a_waiting_job_can_be_cancelled_before_its_turn():
    work, outcome = engine_work.Work("x"), []

    def wait_for_a_turn():
        engine_work._current.set(work)
        try:
            with engine_work.PDF_LOCK:
                outcome.append("ran")
        except engine_work.WorkCancelled:
            outcome.append("cancelled")

    with engine_work.PDF_LOCK:
        waiting = threading.Thread(target=wait_for_a_turn)
        waiting.start()
        work.stop.set()
        waiting.join(5)
    assert outcome == ["cancelled"]


def test_a_long_job_gives_way_to_a_page_picture_between_pages():
    drawn, done = threading.Event(), []

    def picture_request():
        with engine_work.PDF_LOCK:
            drawn.set()

    with engine_work.PDF_LOCK:
        waiting = threading.Thread(target=picture_request)
        waiting.start()
        for page in engine_work.track(range(2_000), "Long job"):
            if drawn.is_set():
                done.append(page)
                break
            threading.Event().wait(0.001)
    waiting.join()
    assert done and done[0] < 1_999


@pytest.mark.parametrize("header", ["", "nope", "../../x", "A" * 36])
def test_an_id_that_is_not_one_of_ours_is_ignored(client, header):
    response = client.post("/api/pdf/metadata", files=[pdf()], headers={"X-OfficeKit-Work": header})
    assert response.status_code == 200
    assert client.post(f"/api/running-work/{uuid.uuid4()}/cancellations").status_code == 404


# ------------------------------------------------------------ page board: order, turns and removed pages together


def texts(content):
    import pypdfium2

    document = pypdfium2.PdfDocument(content)
    try:
        return [(page.get_textpage().get_text_range().strip(), page.get_rotation()) for page in document]
    finally:
        document.close()


def test_pages_move_turn_and_go_in_one_pass(client):
    response = client.post("/api/pdf/pages/reorder", files=[pdf(pages=5)], data={
        "page_order": "5,1,3-4", "removed": "2", "rotations": json.dumps({"1": 90, "4": 270})})
    assert response.status_code == 200
    assert texts(response.content) == [
        ("Invented page 5", 0), ("Invented page 1", 90), ("Invented page 3", 0), ("Invented page 4", 270)]


@pytest.mark.parametrize("fields", [
    {"page_order": "1-5", "removed": "2"},  # A page both kept and removed.
    {"page_order": "1,3-4", "removed": "2"},  # A page neither kept nor removed.
    {"page_order": "1-5", "rotations": '{"6":90}'},
    {"page_order": "1-5", "rotations": '{"1":45}'},
    {"page_order": "1-5", "rotations": '{"1":true}'},
    {"page_order": "1-5", "rotations": "[1]"},
    {"page_order": "1-5", "rotations": "{"},
])
def test_unclear_page_changes_are_refused(client, fields):
    assert client.post("/api/pdf/pages/reorder", files=[pdf(pages=5)], data=fields).status_code == 422


def test_two_thousand_pages_can_be_reversed():
    source = pikepdf.new()
    for number in range(2_000):
        source.add_blank_page(page_size=(100, 100 + number % 50))
    content = io.BytesIO()
    source.save(content)
    order = ",".join(str(number) for number in range(2_000, 0, -1))
    with pikepdf.open(io.BytesIO(AdvancedPdfEngine.reorder_pages(content.getvalue(), order))) as result:
        assert len(result.pages) == 2_000 and float(result.pages[0].mediabox[3]) == 149


def test_a_request_without_an_id_never_inherits_the_last_ones_cancel():
    """A kept-alive connection hands the next request the context its reader was resumed in."""
    import asyncio

    async def app(scope, receive, send):
        engine_work.check()
        await send({"type": "http.response.start", "status": 200, "headers": []})

    async def scenario():
        stopped = engine_work.Work("left over")
        stopped.stop.set()
        engine_work._current.set(stopped)
        sent = []

        async def send(message):
            sent.append(message["status"])

        await engine_work.WorkMiddleware(app)({"type": "http", "headers": []}, None, send)
        return sent

    assert asyncio.run(scenario()) == [200]
