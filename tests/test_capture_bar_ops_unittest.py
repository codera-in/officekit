"""Contract check: every operation the screenshot capture bar sends (src-tauri/src/capture_bar/media.rs)
is a valid typed media operation, so a renamed option fails here instead of on a user's screenshot."""

import io

import pytest
from PIL import Image

from officekit.engines.engine_media_models import MediaOperation
from officekit.engines.engine_media_optimizer import MediaOptimizerEngine

# Mirrors `media::operations` in src-tauri/src/capture_bar/media.rs.
CAPTURE_BAR_OPERATIONS = [
    {"operationId": "image-optimize", "options": {}},
    {"operationId": "image-optimize", "options": {"quality": 82, "lossyPng": True}},
    {"operationId": "image-optimize", "options": {"quality": 60, "lossyPng": True}},
    *({"operationId": "image-convert", "options": {"targetFormat": fmt}} for fmt in ("png", "jpeg", "webp", "avif", "pdf")),
    {"operationId": "image-resize", "options": {"maxWidth": 1440, "maxHeight": 900}},
    *({"operationId": "image-fit-size", "options": {"targetBytes": size, "targetFormat": "webp"}}
      for size in (500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000)),
    {"operationId": "image-strip-metadata", "options": {}},
]


@pytest.mark.parametrize("payload", CAPTURE_BAR_OPERATIONS, ids=lambda payload: f"{payload['operationId']}:{payload['options']}")
def test_every_capture_bar_operation_validates(payload):
    operation = MediaOperation.model_validate(payload)
    assert operation.operation_id == payload["operationId"]


@pytest.mark.parametrize("payload", CAPTURE_BAR_OPERATIONS[:3] + CAPTURE_BAR_OPERATIONS[-1:])
def test_same_format_operations_run_on_a_png_screenshot(payload):
    stream = io.BytesIO()
    Image.new("RGB", (64, 48), (30, 90, 160)).save(stream, format="PNG")
    result = MediaOptimizerEngine.execute(stream.getvalue(), "Screenshot.png", [MediaOperation.model_validate(payload)])
    assert result.extension == "png"
