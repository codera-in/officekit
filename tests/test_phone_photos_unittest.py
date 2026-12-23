"""Phones put a second picture (HDR, depth) inside a JPEG. Pillow calls that file MPO; to a person it is a JPEG."""
import io

import pytest
from PIL import Image

import officekit.engines  # noqa: F401  registers the plain JPEG reader
from officekit.engines.engine_image_tools import ImageToolsEngine, RenditionOp


@pytest.fixture
def phone_photo():
    first = Image.effect_noise((640, 480), 40).convert("RGB")
    exif = Image.Exif()
    exif[0x0110] = "Phone X"
    out = io.BytesIO()
    first.save(out, format="MPO", save_all=True, append_images=[first.resize((160, 120))], exif=exif)
    return out.getvalue()


def test_a_phone_photo_opens_as_one_jpeg(phone_photo):
    with Image.open(io.BytesIO(phone_photo)) as image:
        assert image.format == "JPEG"
        assert getattr(image, "n_frames", 1) == 1
        assert image.size == (640, 480)


def test_its_size_changes_and_its_details_go_with_the_second_picture(phone_photo):
    smaller = ImageToolsEngine.render_rendition(phone_photo, [RenditionOp("resize", width=320)], "same")
    assert (smaller.extension, smaller.width) == ("jpg", 320)
    clean = ImageToolsEngine.without_details(phone_photo)
    assert b"Phone X" not in clean
    assert clean.count(b"\xff\xd8\xff") == 1
