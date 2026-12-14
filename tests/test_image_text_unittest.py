"""Copy text (OCR): the engine's fallback chain, line grouping and caps; the helper's --text parser; the route."""

import io
import json
import os
import subprocess
import sys
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError

from officekit.engines import engine_image_text, engine_macos_ocr
from officekit.engines.engine_image_text import group_words_into_lines, read_image_text
from officekit.engines.engine_macos_ocr import VisionOcrError, VisionOcrUnavailable, parse_text_output
from officekit.engines.engine_ocr import ImageTextRecognitionError, ImageTextRecognitionUnavailable
from officekit.engines.engine_uploads import RequestBodyLimitMiddleware
from officekit.routes import image as image_routes


def png(size=(200, 100), colour="white", exif_orientation=None):
    buffer = io.BytesIO()
    image = Image.new("RGB", size, colour)
    if exif_orientation is None:
        image.save(buffer, format="PNG")
    else:
        exif = Image.Exif()
        exif[274] = exif_orientation
        image.save(buffer, format="JPEG", exif=exif)
    return buffer.getvalue()


def line(text, x=10, y=10, width=80, height=12):
    return {"text": text, "x": x, "y": y, "width": width, "height": height}


def fixed(lines, language="en", engine="vision"):
    return lambda image: {"lines": lines, "language": language, "engine": engine}


def unavailable(image):
    raise ImageTextRecognitionUnavailable()


# ---- engine ----

def test_lines_come_back_joined_in_order_with_whole_pixel_boxes_inside_the_image():
    result = read_image_text(png(), [fixed([line("Re: Invoice", 10.4, 5.6, 60.2, 11.1), line("Due  by   Friday", 10, 30)])])
    assert result["text"] == "Re: Invoice\nDue by Friday"
    assert result["lines"][0] == {"text": "Re: Invoice", "x": 10, "y": 5, "width": 61, "height": 12}
    assert (result["width"], result["height"], result["language"], result["engine"]) == (200, 100, "en", "vision")


def test_a_box_past_the_edge_is_clamped_to_the_image():
    result = read_image_text(png((50, 40)), [fixed([line("edge", x=30, y=35, width=40, height=20)])])
    assert result["lines"][0] == {"text": "edge", "x": 30, "y": 35, "width": 20, "height": 5}


def test_an_unavailable_reader_passes_to_the_next_and_none_left_is_unavailable():
    result = read_image_text(png(), [unavailable, fixed([line("from RapidOCR")], None, "rapidocr")])
    assert (result["text"], result["engine"], result["language"]) == ("from RapidOCR", "rapidocr", None)
    with pytest.raises(ImageTextRecognitionUnavailable):
        read_image_text(png(), [unavailable, unavailable])
    with pytest.raises(ImageTextRecognitionUnavailable):
        read_image_text(png(), [])


def test_a_reader_that_fails_on_the_image_stops_the_chain_as_an_error():
    calls = []

    def broken(image):
        raise ImageTextRecognitionError()

    def crashing(image):
        raise RuntimeError("boom")

    with pytest.raises(ImageTextRecognitionError):
        read_image_text(png(), [broken, lambda image: calls.append(1)])
    assert calls == [], "a bad image is not retried with a weaker reader"
    with pytest.raises(ImageTextRecognitionError):
        read_image_text(png(), [crashing])


def test_no_text_is_an_empty_result_without_a_language():
    result = read_image_text(png(), [fixed([line("   ")], language="en")])
    assert (result["text"], result["lines"], result["language"]) == ("", [], None)


def test_bad_and_oversized_images_are_refused_before_reading(monkeypatch):
    reader = fixed([line("x")])
    for content in (b"", b"not an image", bytearray()):
        with pytest.raises(ImageTextRecognitionError):
            read_image_text(content, [reader])
    monkeypatch.setattr(engine_image_text, "MAX_IMAGE_PIXELS", 200 * 100 - 1)
    with pytest.raises(ImageTextRecognitionError):
        read_image_text(png((200, 100)), [reader])


def test_the_line_count_line_length_and_text_size_are_capped(monkeypatch):
    with pytest.raises(ImageTextRecognitionError):
        read_image_text(png(), [fixed([line("x" * 4097)])])
    monkeypatch.setattr(engine_image_text, "MAX_LINES", 2)
    with pytest.raises(ImageTextRecognitionError):
        read_image_text(png(), [fixed([line("a"), line("b"), line("c")])])
    monkeypatch.setattr(engine_image_text, "MAX_LINES", 10_000)
    monkeypatch.setattr(engine_image_text, "MAX_TEXT_BYTES", 5)
    with pytest.raises(ImageTextRecognitionError):
        read_image_text(png(), [fixed([line("abc"), line("def")])])
    assert read_image_text(png(), [fixed([line("ab"), line("cd")])])["text"] == "ab\ncd", "exactly at the cap fits"


def test_the_image_is_read_upright_after_its_exif_rotation():
    seen = []
    read_image_text(png((200, 100), exif_orientation=6), [lambda image: seen.append(image.size) or fixed([])(image)])
    assert seen == [(100, 200)]


def test_words_group_into_lines_top_to_bottom_and_left_to_right():
    words = [
        {"text": "world", "x": 60, "y": 11, "width": 40, "height": 10},
        {"text": "Second", "x": 10, "y": 40, "width": 50, "height": 10},
        {"text": "Hello", "x": 10, "y": 10, "width": 40, "height": 12},
        {"text": "line", "x": 65, "y": 41, "width": 30, "height": 9},
    ]
    assert group_words_into_lines(words) == [
        {"text": "Hello world", "x": 10, "y": 10, "width": 90, "height": 12},
        {"text": "Second line", "x": 10, "y": 40, "width": 85, "height": 10},
    ]
    # Overlapping less than half the shorter word: separate lines.
    apart = [{"text": "a", "x": 0, "y": 0, "width": 5, "height": 10}, {"text": "b", "x": 9, "y": 6, "width": 5, "height": 10}]
    assert [item["text"] for item in group_words_into_lines(apart)] == ["a", "b"]
    assert group_words_into_lines([]) == []


def test_the_default_chain_puts_vision_first_only_where_it_can_run(monkeypatch):
    monkeypatch.setattr(engine_image_text.sys, "platform", "darwin")
    monkeypatch.setattr(engine_macos_ocr, "is_available", lambda: True)
    assert engine_image_text.default_recognizers()[0] is engine_image_text._vision
    monkeypatch.setattr(engine_macos_ocr, "is_available", lambda: False)
    assert engine_image_text.default_recognizers() == [engine_image_text._rapidocr, engine_image_text._tesseract]
    monkeypatch.setattr(engine_image_text.sys, "platform", "linux")
    monkeypatch.setattr(engine_macos_ocr, "is_available", lambda: True)
    assert engine_image_text._vision not in engine_image_text.default_recognizers()


def test_vision_answers_with_its_engine_and_language_and_passes_on_when_the_helper_cannot_run(monkeypatch):
    monkeypatch.setattr(engine_macos_ocr, "recognize_text", lambda _image: {
        "lines": [{"text": "Bonjour", "x": 1, "y": 2, "width": 30, "height": 8}], "language": "fr"})
    result = read_image_text(png(), [engine_image_text._vision])
    assert (result["engine"], result["language"], result["text"]) == ("vision", "fr", "Bonjour")

    def helper_cannot_run(_image):
        raise VisionOcrUnavailable()

    monkeypatch.setattr(engine_macos_ocr, "recognize_text", helper_cannot_run)
    fallback = {"lines": [{"text": "Hello", "x": 1, "y": 2, "width": 30, "height": 8}], "language": None, "engine": "rapidocr"}
    result = read_image_text(png(), [engine_image_text._vision, lambda _image: fallback])
    assert result["engine"] == "rapidocr" and result["text"] == "Hello"


def test_rapidocr_reports_unavailable_without_its_models_and_groups_its_words(monkeypatch):
    image = Image.new("RGB", (100, 50))
    monkeypatch.setattr(engine_image_text.engine_rapidocr, "is_available", lambda: False)
    with pytest.raises(ImageTextRecognitionUnavailable):
        engine_image_text._rapidocr(image)
    monkeypatch.setattr(engine_image_text.engine_rapidocr, "is_available", lambda: True)
    # RapidOCR's own shape: a word's vertical centre (`center_y`), not its top edge.
    monkeypatch.setattr(engine_image_text.engine_rapidocr, "recognize_observations", lambda image: [
        {"text": "b", "x": 30.0, "center_y": 10.0, "width": 10.0, "height": 10.0},
        {"text": "a", "x": 5.0, "center_y": 10.0, "width": 10.0, "height": 10.0},
        {"text": "c", "x": 5.0, "center_y": 35.0, "width": 10.0, "height": 10.0},
    ])
    result = engine_image_text._rapidocr(image)
    assert ([item["text"] for item in result["lines"]], result["engine"], result["language"]) == (["a b", "c"], "rapidocr", None)
    assert (result["lines"][0]["y"], result["lines"][0]["height"], result["lines"][1]["y"]) == (5.0, 10.0, 30.0)


def test_tesseract_reports_a_missing_binary_as_unavailable_and_groups_its_words(monkeypatch):
    class NotFound(Exception):
        pass

    def data(*args, **kwargs):
        return {"text": ["", "Hi", "there"], "left": [0, 2, 30], "top": [0, 4, 5], "width": [0, 20, 30], "height": [0, 10, 9]}

    fake = SimpleNamespace(TesseractNotFoundError=NotFound, Output=SimpleNamespace(DICT="dict"), image_to_data=data)
    monkeypatch.setitem(__import__("sys").modules, "pytesseract", fake)
    result = engine_image_text._tesseract(Image.new("L", (80, 20)))
    assert ([item["text"] for item in result["lines"]], result["engine"]) == (["Hi there"], "tesseract")

    def missing(*args, **kwargs):
        raise NotFound()

    fake.image_to_data = missing
    with pytest.raises(ImageTextRecognitionUnavailable):
        engine_image_text._tesseract(Image.new("L", (80, 20)))

    def broken(*args, **kwargs):
        raise RuntimeError("bad")

    fake.image_to_data = broken
    with pytest.raises(ImageTextRecognitionError):
        engine_image_text._tesseract(Image.new("L", (80, 20)))


# ---- the helper's --text output ----

def text_output(**overrides):
    body = {"width": 200, "height": 100, "lines": [line("Hello")], "language": "en"}
    body.update(overrides)
    return json.dumps(body).encode()


def test_the_text_output_parses_with_exact_keys_and_boxes_inside_the_image():
    parsed = parse_text_output(text_output(), 200, 100)
    assert parsed == {"width": 200, "height": 100, "lines": [{"x": 10.0, "y": 10.0, "width": 80.0, "height": 12.0, "text": "Hello"}], "language": "en"}
    assert parse_text_output(text_output(language=None, lines=[]), 200, 100)["language"] is None
    assert parse_text_output(text_output(language="zh-Hans"), 200, 100)["language"] == "zh-Hans"


@pytest.mark.parametrize("raw", [
    b"not json",
    b"[1]",
    json.dumps({"width": 200, "height": 100, "lines": []}).encode(),
    text_output(extra=1),
    text_output(width=201),
    text_output(height=True),
    text_output(language="english!"),
    text_output(language=5),
    text_output(lines={}),
    text_output(lines=[line("x", x=150, width=60)]),
    text_output(lines=[line("")]),
    text_output(lines=[{**line("x"), "confidence": 1}]),
    text_output(lines=[line("x", width=float("nan"))]).replace(b"NaN", b"NaN"),
    b"x" * (4 * 1024 * 1024 + 1),
])
def test_text_output_that_breaks_the_contract_is_refused(raw):
    with pytest.raises(VisionOcrError):
        parse_text_output(raw, 200, 100)


def test_recognize_text_sends_png_bytes_with_the_fixed_flag_and_maps_exit_codes():
    seen = {}

    def runner(arguments, **kwargs):
        seen["arguments"], seen["input"] = arguments, kwargs["input"]
        return subprocess.CompletedProcess(arguments, 0, stdout=text_output(width=20, height=10, lines=[line("Hi", 1, 1, 8, 6)]), stderr=b"")

    image = Image.new("RGB", (20, 10))
    result = engine_macos_ocr.recognize_text(image, helper_path="/opt/helper", runner=runner)
    assert seen["arguments"] == ["/opt/helper", "--text"]
    assert seen["input"].startswith(b"\x89PNG")
    assert result["language"] == "en"
    with pytest.raises(VisionOcrUnavailable):
        engine_macos_ocr.recognize_text(image, helper_lookup=lambda: None)
    with pytest.raises(VisionOcrUnavailable):
        engine_macos_ocr.recognize_text(image, helper_path="/opt/helper",
                                        runner=lambda *a, **k: subprocess.CompletedProcess(a, 69, b"", b""))
    with pytest.raises(VisionOcrError):
        engine_macos_ocr.recognize_text(image, helper_path="/opt/helper",
                                        runner=lambda *a, **k: subprocess.CompletedProcess(a, 65, b"", b""))
    with pytest.raises(VisionOcrError):
        engine_macos_ocr.recognize_text(image, helper_path="/opt/helper", runner=runner, timeout_seconds=31)


@pytest.mark.parametrize("mode", ["CMYK", "F", "YCbCr", "LAB"])
def test_recognize_text_sends_images_png_cannot_hold_as_rgb(mode):
    seen = {}

    def runner(arguments, **kwargs):
        seen["input"] = kwargs["input"]
        return subprocess.CompletedProcess(arguments, 0, stdout=text_output(width=20, height=10, lines=[]), stderr=b"")

    engine_macos_ocr.recognize_text(Image.new(mode, (20, 10)), helper_path="/opt/helper", runner=runner)
    sent = Image.open(io.BytesIO(seen["input"]))
    assert sent.format == "PNG" and sent.mode == "RGB" and sent.size == (20, 10)


def test_an_image_over_the_helpers_budget_passes_to_the_next_reader(monkeypatch):
    monkeypatch.setattr(engine_macos_ocr, "MAX_IMAGE_BYTES", 10)
    ran = []
    with pytest.raises(VisionOcrUnavailable):
        engine_macos_ocr.recognize_text(Image.new("RGB", (20, 10)), helper_path="/opt/helper",
                                        runner=lambda *a, **k: ran.append(a))
    assert ran == [], "the helper never runs on an image it cannot take"


BUILT_HELPER = __import__("pathlib").Path(__file__).resolve().parents[1] / ".build" / "tests" / "officekit-vision-ocr"


@pytest.mark.skipif(
    not (__import__("sys").platform == "darwin" and BUILT_HELPER.is_file()),
    reason="needs macOS and the helper from scripts/run-macos-vision-ocr-tests.mjs",
)
def test_the_real_helper_reads_rendered_text_in_order_with_its_language():
    from PIL import ImageDraw, ImageFont

    image = Image.new("RGB", (1400, 260), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=48)
    draw.text((40, 30), "Payment reference: 7731-0092-AX", fill="black", font=font)
    draw.text((40, 140), "Due by 20 December 2026", fill="black", font=font)

    result = engine_macos_ocr.recognize_text(image, helper_path=BUILT_HELPER)

    texts = [item["text"] for item in result["lines"]]
    assert len(texts) == 2, texts
    assert "7731-0092-AX" in texts[0] and "December" in texts[1], texts
    assert result["lines"][0]["y"] < result["lines"][1]["y"]
    assert result["language"] == "en"


# ---- route ----

def client():
    app = FastAPI()
    app.add_middleware(RequestBodyLimitMiddleware, path_limits=image_routes.BODY_LIMITS)
    app.include_router(image_routes.router)
    return TestClient(app)


def post(content=None, name="shot.png"):
    return client().post("/api/image-texts", files={"file": (name, png() if content is None else content, "image/png")})


def test_the_route_returns_the_text_lines_and_reader(monkeypatch):
    monkeypatch.setattr(image_routes, "read_image_text", lambda content: read_image_text(content, [fixed([line("Pay by Friday")])]))
    response = post()
    assert response.status_code == 200
    assert response.json() == {
        "text": "Pay by Friday", "lines": [{"text": "Pay by Friday", "x": 10, "y": 10, "width": 80, "height": 12}],
        "width": 200, "height": 100, "language": "en", "engine": "vision",
    }


def test_the_route_returns_an_empty_result_when_there_is_no_text(monkeypatch):
    monkeypatch.setattr(image_routes, "read_image_text", lambda content: read_image_text(content, [fixed([])]))
    body = post().json()
    assert (body["text"], body["lines"], body["language"]) == ("", [], None)


def test_the_route_says_when_text_reading_is_unavailable_or_the_image_is_bad(monkeypatch):
    monkeypatch.setattr(image_routes, "read_image_text", lambda content: read_image_text(content, [unavailable]))
    response = post()
    assert (response.status_code, response.json()) == (503, {"detail": "Text reading isn't available on this Mac.", "code": "TEXT_READING_UNAVAILABLE"})
    monkeypatch.setattr(image_routes, "read_image_text", lambda content: read_image_text(content, [fixed([])]))
    response = post(b"not an image")
    assert (response.status_code, response.json()["code"]) == (422, "INVALID_IMAGE")
    assert "not an image" not in response.text


def test_the_route_refuses_other_file_types_and_oversized_bodies(monkeypatch):
    monkeypatch.setattr(image_routes, "read_image_text", lambda content: pytest.fail("must not read"))
    response = post(name="notes.txt")
    assert (response.status_code, response.json()["code"]) == (415, "UNSUPPORTED_MEDIA")
    monkeypatch.setitem(image_routes.BODY_LIMITS, "/api/image-texts", 100)
    assert post().status_code == 413


def test_the_response_model_holds_its_bounds():
    good = {"text": "a", "lines": [{"text": "a", "x": 0, "y": 0, "width": 1, "height": 1}], "width": 1, "height": 1,
            "language": "en", "engine": "vision"}
    assert image_routes.ImageText.model_validate(good).engine == "vision"
    for change in ({"engine": "cloud"}, {"language": "English"}, {"width": 0},
                   {"lines": [{"text": "", "x": 0, "y": 0, "width": 1, "height": 1}]},
                   {"lines": [{"text": "a", "x": -1, "y": 0, "width": 1, "height": 1}]}):
        with pytest.raises(ValidationError):
            image_routes.ImageText.model_validate({**good, **change})


def test_the_route_converts_a_heic_photo_before_reading(monkeypatch):
    seen = []
    monkeypatch.setattr(image_routes, "readable_bytes", lambda name, content: seen.append(name) or png())
    monkeypatch.setattr(image_routes, "read_image_text", lambda content: read_image_text(content, [fixed([line("From a phone")])]))
    response = post(b"heic bytes", name="IMG_1.HEIC")
    assert (response.status_code, response.json()["text"], seen) == (200, "From a phone", ["IMG_1.HEIC"])


def test_the_route_says_why_a_heic_photo_did_not_open(monkeypatch):
    def refuse(name, content):
        raise ValueError("This photo could not be opened.")

    monkeypatch.setattr(image_routes, "readable_bytes", refuse)
    monkeypatch.setattr(image_routes, "read_image_text", lambda content: pytest.fail("must not read"))
    response = post(b"broken", name="IMG_1.heic")
    assert (response.status_code, response.json()) == (422, {"detail": "This photo could not be opened.", "code": "INVALID_IMAGE"})


@pytest.mark.skipif(sys.platform != "darwin" or not os.path.exists("/usr/bin/sips"), reason="needs the macOS HEIC codec")
def test_a_real_heic_photo_is_converted_and_read(tmp_path, monkeypatch):
    source, photo = tmp_path / "photo.png", tmp_path / "photo.heic"
    source.write_bytes(png((320, 240)))
    subprocess.run(["/usr/bin/sips", "-s", "format", "heic", str(source), "--out", str(photo)], check=True, capture_output=True)
    monkeypatch.setattr(image_routes, "read_image_text", lambda content: read_image_text(content, [fixed([])]))
    response = post(photo.read_bytes(), name="photo.heic")
    assert response.status_code == 200
    assert (response.json()["width"], response.json()["height"]) == (320, 240)
