"""Batch image steps for "Resize, convert & compress" (UI item 20).

A list of ordered steps (Resize, Format, Compress, Remove location & camera info, and the optional Rotate & flip,
Black & white, Brightness & colour, Border & corners, DPI) is planned into one ``ImageToolsEngine.render_rendition``
call per image: every pixel step runs in memory and the image is encoded once. Nothing here reads or writes a path;
the file-job store hands in bytes and publishes the output folder.

The size estimate renders up to ``SAMPLE_COUNT`` evenly spaced images and scales the measured ratio to the whole
selection. It is reported as "about".
"""

from __future__ import annotations

import base64
import io
import os
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from typing import Annotated, Literal, Sequence, Union

from PIL import Image, ImageOps
from pydantic import BaseModel, ConfigDict, Field, model_validator

from officekit.engines.engine_conversion_errors import ConversionInputError
from officekit.engines.engine_file_converter import ImageOutputLimitError, ImageWorkLimitError
from officekit.engines.engine_image_tools import (
    MAX_RENDITION_WORK_PIXELS,
    MAX_SIDE,
    ImageToolInputError,
    ImageToolsEngine,
    RenditionOp,
)
from officekit.engines.engine_similar_images import SimilarImagePixelBudget

SAMPLE_COUNT = 3
PREVIEW_EDGE = 960
MAX_ITEMS = 500
MAX_INPUT_BYTES = 64 * 1024 * 1024
MAX_HEIC_INPUT_BYTES = 128 * 1024 * 1024
HEIC_TIMEOUT_SECONDS = 60
IMAGE_EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".webp", ".bmp", ".tif", ".tiff", ".gif"})
HEIC_EXTENSIONS = frozenset({".heic", ".heif"})
SUPPORTED_EXTENSIONS = IMAGE_EXTENSIONS | HEIC_EXTENSIONS
SIPS = "/usr/bin/sips"
# The preset a step list came from is chosen in the UI; the engine only sees the steps.
STEP_TYPES = ("resize", "format", "compress", "strip", "rotate_flip", "grayscale", "adjust", "border", "density")


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class ResizeStep(_Strict):
    type: Literal["resize"]
    max_edge: int = Field(ge=16, le=MAX_SIDE)


class FormatStep(_Strict):
    type: Literal["format"]
    format: Literal["jpeg", "png", "webp"]


class CompressStep(_Strict):
    type: Literal["compress"]
    quality: int = Field(ge=1, le=100)


class StripStep(_Strict):
    type: Literal["strip"]


class RotateFlipStep(_Strict):
    type: Literal["rotate_flip"]
    degrees_cw: Literal[0, 90, 180, 270] = 0
    flip: Literal["none", "horizontal", "vertical"] = "none"


class GrayscaleStep(_Strict):
    type: Literal["grayscale"]


class AdjustStep(_Strict):
    type: Literal["adjust"]
    brightness: int = Field(default=0, ge=-100, le=100)
    contrast: int = Field(default=0, ge=-100, le=100)
    saturation: int = Field(default=0, ge=-100, le=100)


class BorderStep(_Strict):
    type: Literal["border"]
    width: int = Field(ge=0, le=2000)
    corner_radius: int = Field(default=0, ge=0, le=5000)
    fill: str = Field(default="#FFFFFF", pattern=r"^#[0-9A-F]{6}$")
    fill_opacity: int = Field(default=100, ge=0, le=100)


class DensityStep(_Strict):
    type: Literal["density"]
    dpi: int = Field(ge=1, le=2400)


Step = Annotated[
    Union[ResizeStep, FormatStep, CompressStep, StripStep, RotateFlipStep, GrayscaleStep, AdjustStep, BorderStep, DensityStep],
    Field(discriminator="type"),
]


def _unique_steps(steps):
    seen = [step["type"] if isinstance(step, dict) else step.type for step in steps]
    if len(seen) != len(set(seen)):
        raise ValueError("Each step can be used once.")
    return steps


class ImageStepsOptions(_Strict):
    """Options of the ``image-batch`` and ``image-estimate`` file jobs."""

    steps: list[Step] = Field(min_length=0, max_length=len(STEP_TYPES))

    @model_validator(mode="after")
    def check_steps(self):
        _unique_steps(self.steps)
        return self


class ImagePreviewOptions(ImageStepsOptions):
    """Options of the ``image-preview`` file job: the steps and one file of the selection."""

    file_id: str = Field(pattern=r"^[a-f0-9-]{36}$")


@dataclass(frozen=True)
class Plan:
    operations: tuple[RenditionOp, ...]
    output_format: str
    quality: int | None
    strip_metadata: bool

    @property
    def shrinks(self) -> bool:
        return any(op.kind == "resize" for op in self.operations) or self.quality is not None


def plan_steps(steps: Sequence[dict]) -> Plan:
    """Turn ordered step dictionaries into one engine call. Pixel steps keep the order they were given."""
    operations: list[RenditionOp] = []
    output_format = "same"
    quality = None
    strip = False
    density = None
    for step in steps:
        kind = step["type"]
        if kind == "resize":
            operations.append(RenditionOp("resize", width=step["max_edge"]))
        elif kind == "format":
            output_format = step["format"]
        elif kind == "compress":
            quality = step["quality"]
        elif kind == "strip":
            strip = True
        elif kind == "rotate_flip":
            if step.get("degrees_cw"):
                operations.append(RenditionOp("rotate", degrees_cw=step["degrees_cw"]))
            if step.get("flip", "none") != "none":
                operations.append(RenditionOp("flip", axis=step["flip"]))
        elif kind == "grayscale":
            operations.append(RenditionOp("grayscale"))
        elif kind == "adjust":
            operations.append(RenditionOp(
                "adjust", brightness=step.get("brightness", 0), contrast=step.get("contrast", 0), saturation=step.get("saturation", 0),
            ))
        elif kind == "border":
            operations.append(RenditionOp(
                "border", width=step["width"], corner_radius=step.get("corner_radius", 0),
                fill=step.get("fill", "#FFFFFF"), fill_opacity=step.get("fill_opacity", 100),
            ))
        elif kind == "density":
            density = RenditionOp("density", x=step["dpi"], y=step["dpi"], unit="inch")
    if density is not None:
        operations.append(density)
    return Plan(tuple(operations), output_format, quality, strip)


def extension_of(name: str) -> str:
    return os.path.splitext(name)[1].lower()


def is_supported(name: str) -> bool:
    return extension_of(name) in SUPPORTED_EXTENSIONS


def size_limit(name: str) -> int:
    return MAX_HEIC_INPUT_BYTES if extension_of(name) in HEIC_EXTENSIONS else MAX_INPUT_BYTES


def _decode_heic(content: bytes) -> bytes:
    """Open a HEIC or HEIF photo with the macOS system codec, as a full-size JPEG that keeps its metadata."""
    if sys.platform != "darwin":
        raise ValueError("HEIC photos can only be opened on a Mac.")
    with tempfile.TemporaryDirectory(prefix="officekit-heic-") as folder:
        source = os.path.join(folder, "selected.heic")
        target = os.path.join(folder, "decoded.jpg")
        with open(source, "xb") as handle:
            handle.write(content)
        try:
            result = subprocess.run(
                [SIPS, "-s", "format", "jpeg", "-s", "formatOptions", "100", source, "--out", target],
                capture_output=True, check=False, timeout=HEIC_TIMEOUT_SECONDS,
            )
        except subprocess.TimeoutExpired:
            raise ValueError("The photo took too long to open.") from None
        except FileNotFoundError:
            raise ValueError("This Mac can't open HEIC photos here.") from None
        if result.returncode != 0 or not os.path.isfile(target) or os.path.getsize(target) > MAX_INPUT_BYTES:
            raise ValueError("This photo could not be opened.")
        with open(target, "rb") as handle:
            return handle.read()


def readable_bytes(name: str, content: bytes) -> bytes:
    """Bytes the image engine can open: HEIC and HEIF are converted first, everything else is passed through."""
    return _decode_heic(content) if extension_of(name) in HEIC_EXTENSIONS else content


def render(name: str, content: bytes, plan: Plan, budget: SimilarImagePixelBudget | None = None):
    """One image through the whole plan: every pixel step in memory, one encode."""
    # The engine needs at least one operation; an adjust with no change is a no-op that still encodes once.
    operations = list(plan.operations) or [RenditionOp("adjust")]
    return ImageToolsEngine.render_rendition(
        readable_bytes(name, content), operations, plan.output_format, quality=plan.quality,
        work_budget=budget or SimilarImagePixelBudget(MAX_RENDITION_WORK_PIXELS), strip_metadata=plan.strip_metadata,
    )


def public_error(error: Exception) -> str:
    """A fixed sentence for one failed image. File contents never appear in it."""
    if isinstance(error, ImageToolInputError):
        return error.public_message
    if isinstance(error, (ImageWorkLimitError, ImageOutputLimitError)):
        return "This image is too large to process."
    if isinstance(error, ConversionInputError):
        return ConversionInputError.public_message
    if isinstance(error, ValueError):
        return str(error)
    return "This image could not be processed."


def sample_indexes(count: int) -> list[int]:
    """Up to SAMPLE_COUNT evenly spaced positions: the first, the middle and the last."""
    if count <= SAMPLE_COUNT:
        return list(range(count))
    return sorted({round(index * (count - 1) / (SAMPLE_COUNT - 1)) for index in range(SAMPLE_COUNT)})


def estimate_total(samples: Sequence[tuple[int, int]], total_bytes: int) -> int:
    """Scale the measured output/input ratio of the sampled images to the whole selection."""
    measured_in = sum(original for original, _ in samples)
    measured_out = sum(result for _, result in samples)
    if not measured_in:
        return total_bytes
    return round(total_bytes * measured_out / measured_in)


def _thumbnail_uri(content: bytes) -> tuple[str, int, int]:
    """A bounded preview of encoded image bytes as a data URI, plus the full size of the image."""
    with Image.open(io.BytesIO(content)) as image:
        image.seek(0)
        shown = ImageOps.exif_transpose(image)
        width, height = shown.size
        shown = shown.copy()
    shown.thumbnail((PREVIEW_EDGE, PREVIEW_EDGE), Image.Resampling.LANCZOS)
    has_alpha = shown.mode in {"RGBA", "LA"} or (shown.mode == "P" and "transparency" in shown.info)
    buffer = io.BytesIO()
    if has_alpha:
        shown.convert("RGBA").save(buffer, format="PNG")
        media = "image/png"
    else:
        shown.convert("RGB").save(buffer, format="JPEG", quality=85)
        media = "image/jpeg"
    return f"data:{media};base64,{base64.b64encode(buffer.getvalue()).decode('ascii')}", width, height


class PhotoDetailsOptions(_Strict):
    """Options of the ``photo-details`` file job (the File inspector's Photo section)."""

    file_id: str = Field(pattern=r"^[a-f0-9-]{36}$")
    include_location: bool = False


def _present(report: dict, group: str) -> dict:
    return {entry["tag"]: entry["value"] for entry in report["groups"] if entry["group"] == group and entry["status"] == "present"}


def _number(text: str) -> float | None:
    """An EXIF value as a number: a decimal ("0.00833333") or a "numerator denominator" pair."""
    parts = text.split()
    try:
        if len(parts) == 2:
            return int(parts[0]) / int(parts[1])
        return float(text)
    except (ValueError, ZeroDivisionError):
        return None


def _focal(text: str) -> str:
    value = _number(text)
    return f"{value:g} mm" if value else ""


def _aperture(text: str) -> str:
    value = _number(text)
    return f"f/{value:g}" if value else ""


def _shutter(text: str) -> str:
    value = _number(text)
    if not value or value <= 0:
        return ""
    return f"1/{round(1 / value)} s" if value < 1 else f"{value:g} s"


def photo_details(name: str, content: bytes, include_location: bool = False) -> dict | None:
    """What the File inspector shows for a photo, or None when the file is not an image this build can read.

    Coordinates are produced only when ``include_location`` is true; otherwise the answer says only that there are some.
    """
    try:
        readable = readable_bytes(name, content)
        report = ImageToolsEngine.metadata_report(readable, include_location=include_location)
        palette = ImageToolsEngine.palette(readable, count=5)
        with Image.open(io.BytesIO(readable)) as image:
            dpi = image.info.get("dpi")
    except Exception:
        return None
    dates, camera, exposure = _present(report, "date"), _present(report, "camera"), _present(report, "exposure")
    maker, model = camera.get("Make", ""), camera.get("Model", "")
    # Phones put the maker in the model ("Apple iPhone 16 Pro" and "iPhone 16 Pro"), so do not repeat it.
    device = model if maker and model.lower().startswith(maker.lower()) else " ".join(part for part in (maker, model) if part)
    settings = [
        _focal(exposure.get("FocalLength", "")),
        _aperture(exposure.get("FNumber", "")),
        _shutter(exposure.get("ExposureTime", "")),
        f"ISO {exposure['ISOSpeedRatings']}" if "ISOSpeedRatings" in exposure else "",
    ]
    location = report["location"]
    result_location = {"present": bool(location["present"])}
    if include_location and location["present"]:
        result_location["text"] = f"{location['latitude']:.5f}, {location['longitude']:.5f}"
    return {
        "taken": dates.get("DateTimeOriginal") or dates.get("DateTime") or "",
        "camera": " · ".join(part for part in [device, *[value for value in settings if value]] if part),
        "width": report["width"],
        "height": report["height"],
        "format": report["format"],
        "dpi": round(dpi[0]) if dpi and dpi[0] else None,
        "location": result_location,
        "colors": [{"hex": swatch["hex"], "share": swatch["share"]} for swatch in palette["colors"]],
    }


def preview(name: str, content: bytes, plan: Plan) -> dict:
    """Before and after of one photo with the size the saved copy will have."""
    readable = readable_bytes(name, content)
    before_uri, before_width, before_height = _thumbnail_uri(readable)
    after = render(name, content, plan)
    after_uri, _, _ = _thumbnail_uri(after.content)
    return {
        "name": os.path.basename(name),
        "before": {"data_uri": before_uri, "width": before_width, "height": before_height, "size_bytes": len(content)},
        "after": {
            "data_uri": after_uri, "width": after.width, "height": after.height, "size_bytes": len(after.content),
            "format": after.extension,
        },
        "warnings": list(after.warnings),
    }
