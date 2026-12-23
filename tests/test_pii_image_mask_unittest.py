"""One-click screenshot masking: detection union, merge, the four styles, fallback and privacy."""

import functools
import io
import json
import logging
import math
import os
import sys
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image, ImageChops, ImageCms, ImageDraw, ImageFont

from officekit.engines import engine_pii_image_mask as mask_module
from officekit.engines.engine_macos_ocr import (
    VisionOcrError,
    VisionOcrUnavailable,
    find_vision_helper,
    parse_pii_output,
    recognize_pii,
)
from officekit.engines.engine_media_models import MediaOperation
from officekit.engines.engine_media_optimizer import MediaOptimizerEngine
from officekit.engines.engine_pii_image_mask import (
    MASK_FAILED_MESSAGE,
    MediaOperationError,
    mask_image,
    merge_boxes,
)
from officekit.engines.engine_pii_redaction import mask_hint, matches_on_lines


WIDTH, HEIGHT = 480, 240
EMAIL = "jane.appleseed@example.com"

# Word boxes in top-left pixels, as the helper reports them.
LINE_EMAIL = [
    {"text": "Email", "x": 10, "y": 20, "width": 60, "height": 20},
    {"text": EMAIL, "x": 80, "y": 20, "width": 220, "height": 20},
]
LINE_NAME = [
    {"text": "Ask", "x": 10, "y": 80, "width": 40, "height": 20},
    {"text": "Tim", "x": 60, "y": 80, "width": 40, "height": 20},
    {"text": "Cook", "x": 105, "y": 80, "width": 50, "height": 20},
]
LINE_PLAIN = [
    {"text": "Quarterly", "x": 10, "y": 160, "width": 100, "height": 20},
    {"text": "review", "x": 120, "y": 160, "width": 70, "height": 20},
]
PERSON = {"kind": "person", "text": "Tim Cook", "x": 60, "y": 80, "width": 95, "height": 20}
FACE = {"x": 360, "y": 120, "width": 60, "height": 60}
CODE = {"x": 360, "y": 20, "width": 50, "height": 50}


def textured(size=(WIDTH, HEIGHT), mode="RGB"):
    """Busy pixels everywhere so every style visibly changes what it covers."""
    image = Image.new("RGB", size, (250, 250, 250))
    draw = ImageDraw.Draw(image)
    for x in range(0, size[0], 4):
        for y in range(0, size[1], 4):
            if (x // 4 + y // 4) % 2:
                draw.rectangle((x, y, x + 3, y + 3), fill=((x * 7) % 255, (y * 5) % 255, 90))
    return image.convert(mode)


def encode(image, fmt="PNG", **params):
    stream = io.BytesIO()
    image.save(stream, format=fmt, **params)
    return stream.getvalue()


def helper_result(lines=(LINE_EMAIL, LINE_NAME, LINE_PLAIN), entities=(PERSON,), faces=(FACE,), codes=(CODE,)):
    return {
        "width": WIDTH,
        "height": HEIGHT,
        "lines": [{"text": " ".join(word["text"] for word in line), "words": [dict(word) for word in line]} for line in lines],
        "entities": [dict(entity) for entity in entities],
        "faces": [dict(face) for face in faces],
        "codes": [dict(code) for code in codes],
    }


@pytest.fixture
def fake_vision(monkeypatch):
    calls = []

    def install(result=None, error=None):
        def recognize(image, faces, barcodes, encoded=None):
            calls.append({"size": image.size, "faces": faces, "barcodes": barcodes})
            if error is not None:
                raise error
            output = helper_result() if result is None else result
            if not faces:
                output = {**output, "faces": []}
            if not barcodes:
                output = {**output, "codes": []}
            return output

        monkeypatch.setattr(mask_module, "recognize_pii", recognize)
        return calls

    return install


@pytest.fixture
def no_rapidocr(monkeypatch):
    def unavailable(_image):
        raise AssertionError("RapidOCR must not run while the Vision helper works")

    monkeypatch.setattr(mask_module, "recognize_observations", unavailable)


def changed_pixels(before, after):
    diff = ImageChops.difference(before.convert("RGB"), after.convert("RGB")).convert("L")
    return {(x, y) for y in range(diff.height) for x in range(diff.width) if diff.getpixel((x, y))}


def inside(point, boxes):
    x, y = point
    return any(x0 <= x < x1 and y0 <= y < y1 for x0, y0, x1, y1 in boxes)


def expected_boxes():
    return merge_boxes([
        (80, 20, 300, 40),     # the email word (OfficeKit rule)
        (60, 80, 155, 100),    # Tim Cook (Apple Natural Language)
        (360, 120, 420, 180),  # face
        (360, 20, 410, 70),    # QR code
    ], WIDTH, HEIGHT)


# --- merge and padding --------------------------------------------------------------------------

def test_merge_pads_by_twelve_percent_of_height_with_a_two_pixel_floor():
    assert merge_boxes([(10, 10, 50, 20)], 200, 200) == [(8, 8, 52, 22)]
    tall = merge_boxes([(20, 20, 60, 120)], 200, 200)
    assert tall == [(8, 8, 72, 132)]


def test_merge_clamps_to_the_image_and_unions_boxes_that_touch_after_padding():
    assert merge_boxes([(0, 0, 10, 10)], 100, 100) == [(0, 0, 12, 12)]
    assert merge_boxes([(95, 95, 100, 100)], 100, 100) == [(93, 93, 100, 100)]
    joined = merge_boxes([(10, 10, 20, 20), (23, 10, 40, 20)], 100, 100)
    assert joined == [(8, 8, 42, 22)]
    apart = merge_boxes([(10, 10, 20, 20), (30, 10, 40, 20)], 100, 100)
    assert sorted(apart) == [(8, 8, 22, 22), (28, 8, 42, 22)]


def test_merge_repeats_until_grown_boxes_no_longer_overlap():
    # A and B join; their union then reaches C, which overlapped neither alone.
    boxes = [(10, 10, 30, 40), (35, 10, 50, 20), (40, 30, 50, 40)]
    assert merge_boxes(boxes, 100, 100) == [(6, 6, 52, 44)]


def test_merge_drops_empty_and_non_finite_boxes():
    assert merge_boxes([(10, 10, 10, 20), (5, 5, 1, 1), (math.nan, 0, 4, 4)], 100, 100) == []


# --- styles -------------------------------------------------------------------------------------

@pytest.mark.parametrize("style", ["box", "partial", "pixelate", "blur"])
def test_each_style_changes_only_pixels_inside_the_merged_boxes(style, fake_vision, no_rapidocr):
    fake_vision()
    source = textured()
    data, extension, media_type, attributes = mask_image(encode(source), style, True, True)
    assert (extension, media_type) == ("png", "image/png")
    with Image.open(io.BytesIO(data)) as masked:
        masked.load()
        assert masked.size == source.size
        changed = changed_pixels(source, masked)
    boxes = expected_boxes()
    assert changed, "something was masked"
    assert all(inside(point, boxes) for point in changed), "no pixel outside the boxes changed"
    for x0, y0, x1, y1 in boxes:
        assert any(x0 <= x < x1 and y0 <= y < y1 for x, y in changed), "every box changed"
        # Full coverage, not a partial blur: every row and every column of the box has a changed pixel.
        assert all(any((x, y) in changed for x in range(x0, x1)) for y in range(y0, y1)), "every row of the box changed"
        assert all(any((x, y) in changed for y in range(y0, y1)) for x in range(x0, x1)), "every column of the box changed"
    assert attributes == {"maskedText": 2, "maskedFaces": 1, "maskedCodes": 1, "degraded": False}


def test_box_style_fills_every_padded_pixel_with_near_black(fake_vision, no_rapidocr):
    fake_vision()
    data, *_ = mask_image(encode(textured()), "box", True, True)
    with Image.open(io.BytesIO(data)) as masked:
        rgb = masked.convert("RGB")
        for x0, y0, x1, y1 in expected_boxes():
            colors = {rgb.getpixel((x, y)) for x in range(x0, x1) for y in range(y0, y1)}
            assert colors == {(0x11, 0x11, 0x11)}


def test_partial_style_writes_only_the_mask_hint_on_text_and_boxes_faces_and_codes(fake_vision, no_rapidocr, monkeypatch):
    fake_vision()
    drawn = []
    real = mask_module._draw_hint

    def spy(image, rect, text):
        drawn.append((rect, text))
        return real(image, rect, text)

    monkeypatch.setattr(mask_module, "_draw_hint", spy)
    data, *_ = mask_image(encode(textured()), "partial", True, True)
    assert sorted(text for _rect, text in drawn) == sorted([mask_hint(EMAIL, "email"), mask_hint("Tim Cook", "person")])
    assert mask_hint(EMAIL, "email").startswith("j••") and mask_hint(EMAIL, "email").endswith("@example.com")
    assert all(EMAIL not in text and "Cook" not in text for _rect, text in drawn)
    with Image.open(io.BytesIO(data)) as masked:
        rgb = masked.convert("RGB")
        email_box = next(box for box in expected_boxes() if box[0] <= 80 < box[2] and box[1] <= 20 < box[3])
        colors = {rgb.getpixel((x, y)) for x in range(email_box[0], email_box[2]) for y in range(email_box[1], email_box[3])}
        assert (0x11, 0x11, 0x11) in colors and any(min(color) > 200 for color in colors), "black box with white hint"
        face_box = next(box for box in expected_boxes() if box[0] <= 360 < box[2] and box[1] <= 120 < box[3])
        face_colors = {rgb.getpixel((x, y)) for x in range(face_box[0], face_box[2]) for y in range(face_box[1], face_box[3])}
        assert face_colors == {(0x11, 0x11, 0x11)}, "faces get no hint"


def test_pixelate_uses_blocks_of_at_least_sixteen_pixels(fake_vision, no_rapidocr):
    # A small face: its padded box is 38 px tall, so the block is the 16 px floor.
    small_face = {"x": 360, "y": 120, "width": 30, "height": 30}
    fake_vision(helper_result(lines=(LINE_PLAIN,), entities=(), faces=(small_face,), codes=()))
    data, *_ = mask_image(encode(textured()), "pixelate", True, False)
    (x0, y0, x1, y1), = merge_boxes([(360, 120, 390, 150)], WIDTH, HEIGHT)
    assert y1 - y0 == 38
    with Image.open(io.BytesIO(data)) as masked:
        rgb = masked.convert("RGB")
        for block_x in range(x0, x1, 16):
            for block_y in range(y0, y1, 16):
                colors = {
                    rgb.getpixel((x, y))
                    for x in range(block_x, min(block_x + 16, x1))
                    for y in range(block_y, min(block_y + 16, y1))
                }
                assert len(colors) == 1


def test_overlapping_detections_of_one_value_count_once(fake_vision, no_rapidocr):
    apple_email = {"kind": "email", "text": EMAIL, "x": 80, "y": 20, "width": 220, "height": 20}
    fake_vision(helper_result(entities=(apple_email, PERSON), faces=(), codes=()))
    _data, _ext, _type, attributes = mask_image(encode(textured()), "box", True, True)
    assert attributes["maskedText"] == 2


def test_faces_and_codes_switches_are_passed_to_the_helper_and_respected(fake_vision, no_rapidocr):
    calls = fake_vision()
    source = textured()
    data, _ext, _type, attributes = mask_image(encode(source), "box", False, False)
    assert calls[-1]["faces"] is False and calls[-1]["barcodes"] is False
    assert attributes == {"maskedText": 2, "maskedFaces": 0, "maskedCodes": 0, "degraded": False}
    with Image.open(io.BytesIO(data)) as masked:
        changed = changed_pixels(source, masked)
    assert not any(360 <= x for x, _y in changed)


# --- nothing found, fallback, failures ------------------------------------------------------------

def test_nothing_found_returns_the_input_bytes_unchanged(fake_vision, no_rapidocr):
    fake_vision(helper_result(lines=(LINE_PLAIN,), entities=(), faces=(), codes=()))
    source = encode(textured())
    data, extension, media_type, attributes = mask_image(source, "partial", True, True)
    assert data == source
    assert (extension, media_type) == ("png", "image/png")
    assert attributes == {"maskedText": 0, "maskedFaces": 0, "maskedCodes": 0, "degraded": False, "no_op": True}


def test_rapidocr_fallback_when_vision_is_unavailable_masks_text_and_reports_degraded(fake_vision, monkeypatch):
    fake_vision(error=VisionOcrUnavailable())
    observations = [
        {"text": word["text"], "x": word["x"], "width": word["width"], "center_y": word["y"] + word["height"] / 2, "height": word["height"]}
        for word in LINE_EMAIL + LINE_PLAIN
    ]
    monkeypatch.setattr(mask_module, "recognize_observations", lambda image: observations)
    source = textured()
    data, _ext, _type, attributes = mask_image(encode(source), "box", True, True)
    assert attributes == {"maskedText": 1, "maskedFaces": 0, "maskedCodes": 0, "degraded": True}
    with Image.open(io.BytesIO(data)) as masked:
        changed = changed_pixels(source, masked)
    (box,) = merge_boxes([(80, 20, 300, 40)], WIDTH, HEIGHT)
    assert changed and all(inside(point, [box]) for point in changed)


def test_fallback_that_finds_nothing_is_still_marked_degraded(fake_vision, monkeypatch):
    fake_vision(error=VisionOcrUnavailable())
    monkeypatch.setattr(mask_module, "recognize_observations", lambda image: [])
    source = encode(textured())
    data, _ext, _type, attributes = mask_image(source, "box", True, True)
    assert data == source
    assert attributes == {"maskedText": 0, "maskedFaces": 0, "maskedCodes": 0, "degraded": True, "no_op": True}


def test_rapidocr_unavailable_too_is_the_fixed_mask_error(fake_vision, monkeypatch):
    fake_vision(error=VisionOcrUnavailable())

    def missing(_image):
        raise RuntimeError(f"model missing near {EMAIL}")

    monkeypatch.setattr(mask_module, "recognize_observations", missing)
    with pytest.raises(MediaOperationError) as error:
        mask_image(encode(textured()), "box", True, True)
    assert str(error.value) == MASK_FAILED_MESSAGE == "Couldn't read this screenshot for masking."


def test_helper_rejection_is_the_fixed_error_and_never_falls_back(fake_vision, no_rapidocr):
    fake_vision(error=VisionOcrError())
    with pytest.raises(MediaOperationError) as error:
        mask_image(encode(textured()), "box", True, True)
    assert str(error.value) == MASK_FAILED_MESSAGE


@pytest.mark.parametrize("content", [
    b"",
    b"not an image",
    encode(Image.new("RGB", (8, 8)), "GIF"),
    encode(Image.new("RGB", (8, 8)), "BMP"),
])
def test_unreadable_or_unsupported_input_is_the_fixed_error(content, fake_vision, no_rapidocr):
    fake_vision()
    with pytest.raises(MediaOperationError) as error:
        mask_image(content, "box", True, True)
    assert str(error.value) == MASK_FAILED_MESSAGE


def test_oversized_image_is_refused_before_detection(fake_vision, no_rapidocr, monkeypatch):
    calls = fake_vision()
    monkeypatch.setattr(mask_module, "MAX_IMAGE_PIXELS", 100)
    with pytest.raises(MediaOperationError):
        mask_image(encode(Image.new("RGB", (20, 20))), "box", True, True)
    assert calls == []


def test_unknown_style_is_refused(fake_vision, no_rapidocr):
    fake_vision()
    with pytest.raises(MediaOperationError):
        mask_image(encode(textured()), "invisible-ink", True, True)


# --- formats ------------------------------------------------------------------------------------

@pytest.mark.parametrize("fmt, extension, media_type, params", [
    ("PNG", "png", "image/png", {}),
    ("JPEG", "jpg", "image/jpeg", {"quality": 95}),
    ("WEBP", "webp", "image/webp", {"quality": 95}),
    ("TIFF", "tiff", "image/tiff", {}),
])
def test_output_keeps_the_input_format(fmt, extension, media_type, params, fake_vision, no_rapidocr):
    fake_vision()
    data, out_extension, out_type, attributes = mask_image(encode(textured(), fmt, **params), "box", True, True)
    assert (out_extension, out_type) == (extension, media_type)
    assert attributes["maskedText"] == 2
    with Image.open(io.BytesIO(data)) as masked:
        assert masked.format == fmt
        assert masked.size == (WIDTH, HEIGHT)
        if fmt == "TIFF":
            assert masked.info.get("compression") == "tiff_lzw"


def test_png_alpha_is_kept_and_the_mask_is_opaque(fake_vision, no_rapidocr):
    fake_vision()
    source = textured(mode="RGBA")
    source.putalpha(128)
    data, *_ = mask_image(encode(source), "box", True, True)
    with Image.open(io.BytesIO(data)) as masked:
        assert masked.mode == "RGBA"
        x0, y0, _x1, _y1 = expected_boxes()[0]
        assert masked.getpixel((x0 + 1, y0 + 1)) == (0x11, 0x11, 0x11, 255)
        assert masked.getpixel((0, HEIGHT - 1))[3] == 128


def test_masked_output_carries_no_exif(fake_vision, no_rapidocr):
    fake_vision()
    exif = Image.Exif()
    exif[0x010E] = "secret description"
    data, *_ = mask_image(encode(textured(), "JPEG", quality=95, exif=exif.tobytes()), "box", True, True)
    with Image.open(io.BytesIO(data)) as masked:
        assert not masked.getexif()


def icc_with_colour_space(signature: bytes) -> bytes:
    """An ICC profile whose header names ``signature`` as its data colour space (bytes 16-20)."""
    srgb = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    return srgb[:16] + signature + srgb[20:]


def test_an_rgb_colour_profile_is_kept_on_an_rgb_image(fake_vision, no_rapidocr):
    fake_vision()
    profile = icc_with_colour_space(b"RGB ")
    data, *_ = mask_image(encode(textured(), "PNG", icc_profile=profile), "box", True, True)
    with Image.open(io.BytesIO(data)) as masked:
        assert masked.info.get("icc_profile") == profile


def test_a_grayscale_profile_is_not_copied_onto_pixels_converted_to_rgb(fake_vision, no_rapidocr):
    fake_vision()
    source = encode(textured(mode="L"), "PNG", icc_profile=icc_with_colour_space(b"GRAY"))
    data, extension, _type, attributes = mask_image(source, "box", True, True)
    assert extension == "png" and attributes["maskedText"] == 2
    with Image.open(io.BytesIO(data)) as masked:
        assert masked.mode == "RGB"
        assert "icc_profile" not in masked.info, "a gray profile on RGB pixels misrenders colours"


def test_a_cmyk_jpeg_profile_is_not_copied_onto_pixels_converted_to_rgb(fake_vision, no_rapidocr):
    fake_vision()
    source = encode(textured(mode="CMYK"), "JPEG", quality=95, icc_profile=icc_with_colour_space(b"CMYK"))
    data, extension, _type, attributes = mask_image(source, "box", True, True)
    assert extension == "jpg" and attributes["maskedText"] == 2
    with Image.open(io.BytesIO(data)) as masked:
        assert masked.mode == "RGB"
        assert "icc_profile" not in masked.info, "a CMYK profile on RGB pixels misrenders colours"


def animated_webp():
    return encode(textured(), "WEBP", save_all=True, append_images=[textured(mode="RGB").rotate(180)], duration=100)


def two_page_tiff():
    return encode(textured(), "TIFF", save_all=True, append_images=[textured()])


@pytest.mark.parametrize("make", [animated_webp, two_page_tiff], ids=["animated-webp", "two-page-tiff"])
def test_multi_frame_webp_and_tiff_are_refused_before_detection(make, fake_vision, no_rapidocr):
    calls = fake_vision()
    content = make()
    with Image.open(io.BytesIO(content)) as check:
        assert check.n_frames == 2
    with pytest.raises(MediaOperationError) as error:
        mask_image(content, "box", True, True)
    assert str(error.value) == MASK_FAILED_MESSAGE
    assert calls == []


def test_an_mpo_is_accepted_and_masked_as_a_jpeg(fake_vision, no_rapidocr):
    fake_vision()
    content = encode(textured(), "MPO", save_all=True, append_images=[textured()], quality=95)
    assert content.count(b"\xff\xd8\xff") == 2  # two pictures in one file; it opens as one JPEG (officekit/engines/__init__.py)
    data, extension, media_type, attributes = mask_image(content, "box", True, True)
    assert (extension, media_type) == ("jpg", "image/jpeg")
    assert attributes["maskedText"] == 2
    with Image.open(io.BytesIO(data)) as masked:
        assert masked.format == "JPEG" and masked.size == (WIDTH, HEIGHT)


def test_an_encoder_failure_is_the_fixed_mask_error(fake_vision, no_rapidocr, monkeypatch):
    fake_vision()
    content = encode(textured())

    def broken(self, *args, **kwargs):
        raise OSError(f"encoder broke near {EMAIL}")

    monkeypatch.setattr(Image.Image, "save", broken)
    with pytest.raises(MediaOperationError) as error:
        mask_image(content, "box", True, True)
    assert str(error.value) == MASK_FAILED_MESSAGE
    assert EMAIL not in str(error.value)


def test_a_long_hint_in_a_narrow_box_shrinks_to_the_smallest_font_and_stays_inside(fake_vision, no_rapidocr, monkeypatch):
    long_email = "jane.appleseed@a-very-long-company-domain-name.example.com"
    # A 150 px word pads to a 154 px box, leaving 150 px for the hint after the 2 px insets.
    narrow = [{"text": long_email, "x": 200, "y": 100, "width": 150, "height": 20}]
    fake_vision(helper_result(lines=(narrow,), entities=(), faces=(), codes=()))
    sizes = []
    real_load_default = mask_module.ImageFont.load_default

    def spy(size=None):
        sizes.append(size)
        return real_load_default(size=size)

    # A text width with a fixed overhang, so the proportional first guess still overflows and only the
    # one-point shrink loop brings it down: 16 -> 9 (guess) -> 8 -> 7 -> 6 (floor). Deterministic,
    # independent of the font's real metrics.
    def measured(self, text, font=None, *args, **kwargs):
        return 10 * font.size + 100

    monkeypatch.setattr(mask_module.ImageFont, "load_default", spy)
    monkeypatch.setattr(mask_module.ImageDraw.ImageDraw, "textlength", measured)
    source = textured()
    data, _ext, _type, attributes = mask_image(encode(source), "partial", True, True)
    assert attributes["maskedText"] == 1
    assert sizes == [16, 9, 8, 7, mask_module.HINT_MIN_FONT_SIZE], "the shrink loop ran down to the floor"
    (box,) = merge_boxes([(200, 100, 350, 120)], WIDTH, HEIGHT)
    with Image.open(io.BytesIO(data)) as masked:
        rgb = masked.convert("RGB")
        changed = changed_pixels(source, masked)
    assert changed and all(inside(point, [box]) for point in changed), "the hint never spills outside the padded box"
    colours = {rgb.getpixel((x, y)) for x in range(box[0], box[2]) for y in range(box[1], box[3])}
    assert len(colours - {mask_module.MASK_FILL}) > 0, "the hint was drawn on the box"


@pytest.mark.parametrize("orientation", [None, 1, 6])
def test_exif_rotation_is_applied_only_when_needed_and_raw_bytes_only_sent_upright(monkeypatch, orientation):
    seen = {}

    def recognize(image, faces, barcodes, encoded=None):
        seen.update(size=image.size, encoded=encoded)
        return helper_result()

    monkeypatch.setattr(mask_module, "recognize_pii", recognize)
    exif = Image.Exif()
    if orientation is not None:
        exif[0x0112] = orientation
    # Orientation 6 stores the pixels rotated; upright they are WIDTH x HEIGHT.
    stored = textured().transpose(Image.Transpose.ROTATE_90) if orientation == 6 else textured()
    source = encode(stored, "JPEG", quality=95, exif=exif.tobytes())
    data, extension, _media, attributes = mask_image(source, "box", True, True)
    assert seen["size"] == (WIDTH, HEIGHT)
    assert seen["encoded"] == (None if orientation == 6 else source)
    assert extension == "jpg" and attributes["maskedText"] == 2
    with Image.open(io.BytesIO(data)) as masked:
        assert masked.size == (WIDTH, HEIGHT)


# --- helper output parsing (runner stub) ----------------------------------------------------------

def run_with_stdout(stdout, returncode=0):
    def runner(args, **kwargs):
        runner.args = args
        runner.kwargs = kwargs
        return SimpleNamespace(returncode=returncode, stdout=stdout, stderr=b"")
    return runner


def test_recognize_pii_sends_fixed_flags_and_bytes_on_stdin_without_a_shell():
    runner = run_with_stdout(json.dumps(helper_result()).encode())
    image = textured()
    result = recognize_pii(image, True, False, helper_path="/app/officekit-vision-ocr", runner=runner)
    assert runner.args == ["/app/officekit-vision-ocr", "--pii", "--faces"]
    assert runner.kwargs["shell"] is False and runner.kwargs["timeout"] <= 20
    assert runner.kwargs["input"].startswith(b"\x89PNG")
    assert result["lines"][0]["words"][1]["text"] == EMAIL
    assert result["entities"][0]["kind"] == "person"
    raw = encode(image)
    recognize_pii(image, False, True, helper_path="/app/officekit-vision-ocr", runner=runner, encoded=raw)
    assert runner.args == ["/app/officekit-vision-ocr", "--pii", "--barcodes"] and runner.kwargs["input"] == raw


def test_recognize_pii_maps_missing_helper_exit_69_and_timeouts_to_unavailable():
    image = textured()
    with pytest.raises(VisionOcrUnavailable):
        recognize_pii(image, True, True, helper_lookup=lambda: None)
    with pytest.raises(VisionOcrUnavailable):
        recognize_pii(image, True, True, helper_path="/x", runner=run_with_stdout(b"", 69))

    def timeout(*_args, **_kwargs):
        import subprocess
        raise subprocess.TimeoutExpired("helper", 20)

    with pytest.raises(VisionOcrUnavailable):
        recognize_pii(image, True, True, helper_path="/x", runner=timeout)
    with pytest.raises(VisionOcrError):
        recognize_pii(image, True, True, helper_path="/x", runner=run_with_stdout(b"", 65))


def mutated(change):
    result = helper_result()
    change(result)
    return json.dumps(result).encode()


@pytest.mark.parametrize("raw", [
    b"[]",
    b"{",
    b"\xff\xfe",
    mutated(lambda r: r.pop("faces")),
    mutated(lambda r: r.update(extra=1)),
    mutated(lambda r: r.update(width=WIDTH + 1)),
    mutated(lambda r: r.update(height=True)),
    mutated(lambda r: r["lines"][0].update(text=5)),
    mutated(lambda r: r["lines"][0]["words"][0].update(x="10")),
    mutated(lambda r: r["lines"][0]["words"][0].update(width=0)),
    mutated(lambda r: r["lines"][0]["words"][0].update(x=WIDTH - 10)),
    mutated(lambda r: r["lines"][0]["words"][0].update(y=-1)),
    mutated(lambda r: r["entities"][0].update(kind="secret")),
    mutated(lambda r: r["entities"][0].update(height=HEIGHT * 2)),
    mutated(lambda r: r["faces"][0].update(extra=True)),
    mutated(lambda r: r["codes"].append({"x": 1, "y": 1, "width": 1})),
    mutated(lambda r: r.update(entities=[dict(PERSON)] * 2001)),
    mutated(lambda r: r.update(faces=[dict(FACE)] * 201)),
    mutated(lambda r: r.update(codes=[dict(CODE)] * 201)),
    json.dumps(helper_result()).replace('"x": 10,', '"x": NaN,', 1).encode(),
    json.dumps(helper_result()).replace('"x": 10,', '"x": Infinity,', 1).encode(),
    b" " * (4 * 1024 * 1024 + 1),
])
def test_malformed_helper_output_is_the_fixed_mask_error(raw, monkeypatch, no_rapidocr):
    with pytest.raises(VisionOcrError):
        parse_pii_output(raw, WIDTH, HEIGHT)
    runner = run_with_stdout(raw)
    monkeypatch.setattr(mask_module, "recognize_pii", functools.partial(recognize_pii, helper_path="/x", runner=runner))
    with pytest.raises(MediaOperationError) as error:
        mask_image(encode(textured()), "box", True, True)
    assert str(error.value) == MASK_FAILED_MESSAGE
    assert EMAIL not in repr(error.value) and "Tim" not in str(error.value)


def test_valid_helper_output_parses_to_numbers_and_strings():
    parsed = parse_pii_output(json.dumps(helper_result()).encode(), WIDTH, HEIGHT)
    assert parsed["width"] == WIDTH and parsed["faces"] == [{"x": 360.0, "y": 120.0, "width": 60.0, "height": 60.0}]
    assert all(isinstance(word["x"], float) for line in parsed["lines"] for word in line["words"])


# --- privacy --------------------------------------------------------------------------------------

def test_no_detected_text_reaches_logs_attributes_or_errors(fake_vision, no_rapidocr, caplog):
    caplog.set_level(logging.DEBUG)
    fake_vision()
    _data, _ext, _type, attributes = mask_image(encode(textured()), "partial", True, True)
    fake_vision(error=VisionOcrError())
    with pytest.raises(MediaOperationError) as error:
        mask_image(encode(textured()), "partial", True, True)
    recorded = caplog.text + repr(attributes) + str(error.value)
    for secret in (EMAIL, "jane", "Tim", "Cook", "example.com"):
        assert secret not in recorded


def test_public_pii_helpers_match_the_engine_rules():
    lines = [[{**word, "center_y": word["y"] + word["height"] / 2} for word in LINE_EMAIL]]
    matches = matches_on_lines(lines)
    assert [match["type"] for match in matches] == ["email"]
    assert matches[0]["_box"] == {"x0": 80, "y0": 20, "x1": 300, "y1": 40}
    assert mask_hint("+1 415 555 0132", "phone") == "+• ••• ••• 0132"


# --- pipeline -------------------------------------------------------------------------------------

def test_mask_then_optimize_keeps_the_mask_and_its_counts(fake_vision, no_rapidocr):
    fake_vision()
    source = textured()
    result = MediaOptimizerEngine.execute(encode(source), "shot.png", [
        MediaOperation.model_validate({"operationId": "image-pii-mask", "options": {"style": "box"}}),
        MediaOperation.model_validate({"operationId": "image-optimize", "options": {"quality": 90}}),
    ])
    assert result.extension == "png"
    for key, value in {"maskedText": 2, "maskedFaces": 1, "maskedCodes": 1, "degraded": False}.items():
        assert result.attributes[key] == value
    assert "no_op" not in result.attributes
    with Image.open(io.BytesIO(result.data)) as masked:
        x0, y0, _x1, _y1 = expected_boxes()[0]
        assert masked.convert("RGB").getpixel((x0 + 1, y0 + 1)) == (0x11, 0x11, 0x11)


def test_mask_alone_reports_no_op_through_the_optimizer(fake_vision, no_rapidocr):
    fake_vision(helper_result(lines=(LINE_PLAIN,), entities=(), faces=(), codes=()))
    source = encode(textured())
    result = MediaOptimizerEngine.execute(source, "shot.png", [
        MediaOperation.model_validate({"operationId": "image-pii-mask", "options": {"style": "blur", "faces": False}}),
    ])
    assert result.data == source
    assert result.attributes == {"maskedText": 0, "maskedFaces": 0, "maskedCodes": 0, "degraded": False, "no_op": True}


def test_mask_that_found_nothing_keeps_zero_counts_after_later_steps(fake_vision, no_rapidocr):
    fake_vision(helper_result(lines=(LINE_PLAIN,), entities=(), faces=(), codes=()))
    result = MediaOptimizerEngine.execute(encode(textured()), "shot.png", [
        MediaOperation.model_validate({"operationId": "image-pii-mask", "options": {"style": "box"}}),
        MediaOperation.model_validate({"operationId": "image-optimize", "options": {"quality": 90}}),
    ])
    for key, value in {"maskedText": 0, "maskedFaces": 0, "maskedCodes": 0, "degraded": False}.items():
        assert result.attributes[key] == value
    assert result.attributes["width"] == WIDTH, "the last step's own keys are kept"


@pytest.mark.parametrize("options", [
    {},
    {"style": "redact"},
    {"style": "box", "faces": "yes"},
    {"style": "box", "barcodes": 1},
    {"style": "box", "extra": True},
])
def test_options_are_strict(options):
    from pydantic import ValidationError
    with pytest.raises(ValidationError):
        MediaOperation.model_validate({"operationId": "image-pii-mask", "options": options})


def test_options_default_faces_and_barcodes_on():
    operation = MediaOperation.model_validate({"operationId": "image-pii-mask", "options": {"style": "partial"}})
    from officekit.engines.engine_media_models import ImagePiiMaskOptions
    parsed = ImagePiiMaskOptions.model_validate(operation.options)
    assert (parsed.style, parsed.faces, parsed.barcodes) == ("partial", True, True)


# --- the real helper, when it is built --------------------------------------------------------------

def built_helper():
    helper = find_vision_helper()
    if helper is not None:
        return helper
    local = Path(__file__).resolve().parents[1] / ".build" / "tests" / "officekit-vision-ocr"
    return local if sys.platform == "darwin" and local.is_file() and os.access(local, os.X_OK) else None


@pytest.mark.skipif(built_helper() is None, reason="the macOS Vision helper is not built")
def test_real_helper_masks_an_email_and_a_phone_number(monkeypatch, no_rapidocr):
    monkeypatch.setattr(mask_module, "recognize_pii", functools.partial(recognize_pii, helper_path=built_helper()))
    image = Image.new("RGB", (1200, 260), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=44)
    draw.text((30, 30), f"Email {EMAIL}", fill="black", font=font)
    draw.text((30, 140), "Phone +1 (415) 555-0132", fill="black", font=font)
    data, _ext, _type, attributes = mask_image(encode(image), "box", True, True)
    assert attributes["maskedText"] >= 2 and attributes["degraded"] is False
    with Image.open(io.BytesIO(data)) as masked:
        rgb = masked.convert("RGB")
        dark = sum(1 for x in range(200, 700, 10) if rgb.getpixel((x, 55)) == (0x11, 0x11, 0x11))
        assert dark >= 45, "the email line is covered"
