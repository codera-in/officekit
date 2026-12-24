"""Contract check: every operation the screenshot capture bar sends is a valid typed media operation.

The operations come from tests/fixtures/capture-bar-operations.json, which a Rust test
(`operations_match_the_shared_contract_fixture` in src-tauri/src/capture_bar/media.rs) asserts is
exactly what `media::operations` builds. A renamed option therefore fails in one of the two suites
instead of on a user's screenshot."""

import io
import json
import random
from pathlib import Path

import pytest
from PIL import Image

from officekit.engines.engine_media_models import MediaOperation
from officekit.engines.engine_media_optimizer import MediaOptimizerEngine

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "capture-bar-operations.json").read_text(encoding="utf-8"))
ENTRIES = FIXTURE["actions"]
SAME_FORMAT = {"compression:lossless", "compression:balanced", "compression:smallest", "aggressive", "strip"}


def _screenshot_png(width=64, height=48) -> bytes:
    """A small screenshot-like PNG with a gradient, so quantization has colours to reduce."""
    image = Image.new("RGB", (width, height))
    image.putdata([((x * 4) % 256, (y * 5) % 256, ((x + y) * 3) % 256) for y in range(height) for x in range(width)])
    stream = io.BytesIO()
    image.save(stream, format="PNG")
    return stream.getvalue()


def _photo_png(width, height) -> bytes:
    """Grainy like a photo, so a smaller palette really makes the file smaller."""
    grain = random.Random(7)
    stream = io.BytesIO()
    Image.frombytes("RGB", (width, height), grain.randbytes(width * height * 3)).save(stream, format="PNG")
    return stream.getvalue()


def test_the_fixture_lists_every_job_backed_action():
    actions = {entry["action"] for entry in ENTRIES}
    assert {"convert:png", "convert:jpeg", "convert:webp", "convert:avif", "convert:pdf"} <= actions
    assert {"downscale:75", "downscale:50", "downscale:25"} <= actions
    assert {f"fit:{size}" for size in (500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000)} <= actions
    assert "convert:heic" not in actions, "HEIC is converted natively"


@pytest.mark.parametrize("entry", ENTRIES, ids=lambda entry: entry["action"])
def test_every_capture_bar_operation_validates(entry):
    for payload in entry["operations"]:
        operation = MediaOperation.model_validate(payload)
        assert operation.operation_id == payload["operationId"]


@pytest.mark.parametrize("entry", [entry for entry in ENTRIES if entry["action"] in SAME_FORMAT], ids=lambda entry: entry["action"])
def test_same_format_operations_return_a_decodable_png_of_the_same_size(entry):
    operations = [MediaOperation.model_validate(payload) for payload in entry["operations"]]
    result = MediaOptimizerEngine.execute(_screenshot_png(), "Screenshot.png", operations)
    assert result.extension == "png"
    with Image.open(io.BytesIO(result.data)) as decoded:
        assert decoded.format == "PNG"
        assert decoded.size == (64, 48)


@pytest.mark.parametrize(("quality", "max_colors"), [(82, 256), (60, 128), (59, 64)])
def test_lossy_png_quality_sets_the_palette_size(quality, max_colors):
    operation = MediaOperation.model_validate({"operationId": "image-optimize", "options": {"quality": quality, "lossyPng": True}})
    source = _photo_png(128, 96)
    result = MediaOptimizerEngine.execute(source, "Screenshot.png", [operation])
    assert len(result.data) < len(source)
    with Image.open(io.BytesIO(result.data)) as decoded:
        colors = decoded.convert("RGBA").getcolors(maxcolors=100_000)
    assert colors is not None
    assert len(colors) <= max_colors


def test_lossy_png_keeps_the_original_when_fewer_colours_would_be_bigger():
    source = _screenshot_png(128, 96)
    operation = MediaOperation.model_validate({"operationId": "image-optimize", "options": {"quality": 60, "lossyPng": True}})
    result = MediaOptimizerEngine.execute(source, "Screenshot.png", [operation])
    assert result.attributes["kept_original"] is True
    assert len(result.data) <= len(source)
