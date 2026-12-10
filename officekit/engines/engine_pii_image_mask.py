"""One-click masking of personal details in a screenshot, entirely on this Mac.

Detection is the union of the Vision helper's PII mode (Apple text recognition, Data Detectors,
Natural Language names, faces and barcodes) and OfficeKit's own PII rules run on the same words.
If the helper is unavailable, RapidOCR reads the text and only OfficeKit's rules run (``degraded``).

Nothing here logs, raises or returns detected text: errors carry one fixed message and the
result attributes are counts and flags only.
"""

from __future__ import annotations

import io
import math

from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

from .engine_conversion_errors import ConversionInputError
from .engine_macos_ocr import VisionOcrUnavailable, recognize_pii
from .engine_pii_redaction import PiiRedactionEngine, group_ocr_lines, mask_hint, matches_on_lines
from .engine_rapidocr import recognize_observations


MASK_FAILED_MESSAGE = "Couldn't read this screenshot for masking."
MAX_IMAGE_PIXELS = PiiRedactionEngine.MAX_IMAGE_PIXELS
STYLES = frozenset({"partial", "box", "pixelate", "blur"})
MASK_FILL = (0x11, 0x11, 0x11)
HINT_FILL = (0xFF, 0xFF, 0xFF)
PAD_RATIO = 0.12
MIN_PAD_PIXELS = 2
PIXELATE_MIN_BLOCK = 16
BLUR_MIN_RADIUS = 12
BLUR_PASSES = 2
LOSSY_QUALITY = 95
HINT_MIN_FONT_SIZE = 6
HINT_INSET = 2
# Two detections of one value (Apple and OfficeKit both find an email) count once when the smaller
# box lies at least this much inside the larger. Every box is still painted.
DUPLICATE_OVERLAP = 0.6
# Pillow format -> (save format, extension, media type). HEIC arrives already decoded to PNG.
_FORMATS = {
    "PNG": ("PNG", "png", "image/png"),
    "JPEG": ("JPEG", "jpg", "image/jpeg"),
    "MPO": ("JPEG", "jpg", "image/jpeg"),
    "WEBP": ("WEBP", "webp", "image/webp"),
    "TIFF": ("TIFF", "tiff", "image/tiff"),
}
_EXIF_ORIENTATION = 0x0112
_ICC_HEADER_BYTES = 128
_ICC_RGB_SPACE = b"RGB "


class MediaOperationError(ConversionInputError):
    """Masking could not run; the original is kept. The message never names detected content."""

    public_message = MASK_FAILED_MESSAGE


def _padded(box, width: int, height: int):
    try:
        x0, y0, x1, y1 = (float(value) for value in box)
    except (TypeError, ValueError):
        return None
    if not all(math.isfinite(value) for value in (x0, y0, x1, y1)) or x1 <= x0 or y1 <= y0:
        return None
    pad = max(MIN_PAD_PIXELS, round(PAD_RATIO * (y1 - y0)))
    left, top = max(0, math.floor(x0 - pad)), max(0, math.floor(y0 - pad))
    right, bottom = min(width, math.ceil(x1 + pad)), min(height, math.ceil(y1 + pad))
    if right <= left or bottom <= top:
        return None
    return (left, top, right, bottom)


def _intersects(first, second) -> bool:
    return first[0] < second[2] and second[0] < first[2] and first[1] < second[3] and second[1] < first[3]


def _merge_groups(boxes, width: int, height: int) -> list[tuple[tuple[int, int, int, int], frozenset]]:
    """Pad, clamp and union intersecting boxes until none intersect; keep which inputs each holds."""
    groups = []
    for index, box in enumerate(boxes):
        rect = _padded(box, width, height)
        if rect is not None:
            groups.append((rect, frozenset({index})))
    changed = True
    while changed:
        changed = False
        merged = []
        for rect, members in groups:
            for position, (other, other_members) in enumerate(merged):
                if _intersects(rect, other):
                    union = (min(rect[0], other[0]), min(rect[1], other[1]), max(rect[2], other[2]), max(rect[3], other[3]))
                    merged[position] = (union, members | other_members)
                    changed = True
                    break
            else:
                merged.append((rect, members))
        groups = merged
    return sorted(groups, key=lambda group: (group[0][1], group[0][0]))


def merge_boxes(boxes, width: int, height: int) -> list[tuple[int, int, int, int]]:
    """Pad each ``(x0, y0, x1, y1)`` box by max(2 px, 12% of its height), clamp, and merge overlaps."""
    return [rect for rect, _members in _merge_groups(boxes, width, height)]


def _area(rect) -> float:
    return max(0.0, rect[2] - rect[0]) * max(0.0, rect[3] - rect[1])


def _overlap(first, second) -> float:
    return _area((max(first[0], second[0]), max(first[1], second[1]), min(first[2], second[2]), min(first[3], second[3])))


def _distinct(candidates) -> list[int]:
    """Indexes of text candidates that are not a second detection of an already counted value."""
    kept: list[int] = []
    for index in sorted(range(len(candidates)), key=lambda item: -_area(candidates[item][0])):
        rect = candidates[index][0]
        if any(_overlap(rect, candidates[other][0]) >= DUPLICATE_OVERLAP * _area(rect) for other in kept):
            continue
        kept.append(index)
    return kept


def _is_rgb_profile(profile) -> bool:
    """True when an ICC profile's header names RGB as its data colour space (bytes 16-20)."""
    return isinstance(profile, bytes) and len(profile) >= _ICC_HEADER_BYTES and profile[16:20] == _ICC_RGB_SPACE


def _decode(input_bytes: bytes):
    if not isinstance(input_bytes, bytes) or not input_bytes:
        raise MediaOperationError()
    try:
        with Image.open(io.BytesIO(input_bytes)) as source:
            format_name = (source.format or "").upper()
            width, height = source.size
            if (
                format_name not in _FORMATS
                or width <= 0 or height <= 0 or width * height > MAX_IMAGE_PIXELS
                or (format_name != "MPO" and getattr(source, "n_frames", 1) != 1)
            ):
                raise MediaOperationError()
            orientation = source.getexif().get(_EXIF_ORIENTATION)
            keep = {key: source.info[key] for key in ("dpi", "icc_profile") if key in source.info}
            # The pixels below are always RGB or RGBA, so only an RGB profile still describes them.
            # A gray or CMYK profile copied onto converted pixels would misrender (or fail to save).
            if not _is_rgb_profile(keep.get("icc_profile")):
                keep.pop("icc_profile", None)
            has_alpha = source.mode in {"RGBA", "LA", "PA"} or (source.mode == "P" and "transparency" in source.info)
            upright = source if orientation in (None, 1) else ImageOps.exif_transpose(source)
            # convert() always returns a new, decoded image (a copy when the mode already matches),
            # which is what lets the pixels outlive the closed source.
            image = upright.convert("RGBA" if has_alpha and format_name in {"PNG", "WEBP", "TIFF"} else "RGB")
            # convert() copies the source's info, and encoders fall back to it (a PNG writes
            # info["icc_profile"]); only what ``keep`` names may reach the output.
            image.info = {}
    except MediaOperationError:
        raise
    except Exception as error:
        raise MediaOperationError() from error
    # The helper decodes with ImageIO, which ignores EXIF rotation; raw bytes are only sent when there is none.
    raw_matches_pixels = orientation in (None, 1)
    return image, format_name, keep, raw_matches_pixels


def _detect(image, faces: bool, barcodes: bool, encoded: bytes | None):
    """Return (lines of word boxes, Apple entities, face rects, code rects, degraded)."""
    try:
        result = recognize_pii(image, faces, barcodes, encoded=encoded)
    except VisionOcrUnavailable:
        try:
            observations = recognize_observations(image.convert("RGB"))
            lines = group_ocr_lines(observations)
        except Exception as error:
            raise MediaOperationError() from error
        return lines, [], [], [], True
    except Exception as error:
        raise MediaOperationError() from error
    lines = [
        [
            {
                "text": word["text"],
                "x": word["x"],
                "width": word["width"],
                "height": word["height"],
                "center_y": word["y"] + word["height"] / 2,
            }
            for word in line["words"]
        ]
        for line in result["lines"]
    ]
    face_rects = [_rect(face) for face in result["faces"]] if faces else []
    code_rects = [_rect(code) for code in result["codes"]] if barcodes else []
    return lines, result["entities"], face_rects, code_rects, False


def _rect(box) -> tuple[float, float, float, float]:
    return (box["x"], box["y"], box["x"] + box["width"], box["y"] + box["height"])


def _text_candidates(lines, entities) -> list[tuple[tuple, str]]:
    """Each text detection as (rect, partial hint): OfficeKit rules first, then Apple's entities."""
    try:
        matches = matches_on_lines(lines, "Image")
        candidates = [
            ((match["_box"]["x0"], match["_box"]["y0"], match["_box"]["x1"], match["_box"]["y1"]), mask_hint(match["value"], match["type"]))
            for match in matches
        ]
        candidates += [
            (_rect(entity), mask_hint(entity["text"], entity["kind"]))
            for entity in entities
        ]
    except Exception as error:
        raise MediaOperationError() from error
    return candidates


def _fill(image, colour: tuple) -> tuple:
    return colour + (255,) if image.mode == "RGBA" else colour


def _draw_hint(image, rect, text: str) -> None:
    """White hint text fitted inside a filled box; drawn on a crop so nothing spills outside it."""
    x0, y0, x1, y1 = rect
    width, height = x1 - x0, y1 - y0
    region = image.crop(rect)
    draw = ImageDraw.Draw(region)
    size = max(HINT_MIN_FONT_SIZE, int(height * 0.7))
    font = ImageFont.load_default(size=size)
    available = max(1, width - 2 * HINT_INSET)
    length = draw.textlength(text, font=font)
    if length > available:
        size = max(HINT_MIN_FONT_SIZE, int(size * available / length))
        font = ImageFont.load_default(size=size)
        while size > HINT_MIN_FONT_SIZE and draw.textlength(text, font=font) > available:
            size -= 1
            font = ImageFont.load_default(size=size)
    left, top, _right, bottom = draw.textbbox((0, 0), text, font=font)
    draw.text((HINT_INSET - left, (height - (bottom - top)) // 2 - top), text, fill=_fill(image, HINT_FILL), font=font)
    image.paste(region, (x0, y0))


def _pixelate(image, rect) -> None:
    x0, y0, x1, y1 = rect
    width, height = x1 - x0, y1 - y0
    block = max(PIXELATE_MIN_BLOCK, height // 3)
    columns, rows = math.ceil(width / block), math.ceil(height / block)
    region = image.crop(rect).resize((columns, rows), Image.Resampling.BOX)
    blocks = region.resize((columns * block, rows * block), Image.Resampling.NEAREST).crop((0, 0, width, height))
    image.paste(blocks, (x0, y0))


def _blur(image, rect) -> None:
    radius = max(BLUR_MIN_RADIUS, (rect[3] - rect[1]) // 2)
    region = image.crop(rect)
    for _ in range(BLUR_PASSES):
        region = region.filter(ImageFilter.GaussianBlur(radius))
    image.paste(region, rect[:2])


def _encode(image, format_name: str, keep: dict) -> bytes:
    save_format = _FORMATS[format_name][0]
    output = io.BytesIO()
    try:
        if save_format == "PNG":
            image.save(output, format="PNG", optimize=False, **keep)
        elif save_format == "JPEG":
            (image if image.mode == "RGB" else image.convert("RGB")).save(output, format="JPEG", quality=LOSSY_QUALITY, **keep)
        elif save_format == "WEBP":
            image.save(output, format="WEBP", quality=LOSSY_QUALITY, **{key: value for key, value in keep.items() if key == "icc_profile"})
        else:
            image.save(output, format="TIFF", compression="tiff_lzw", **keep)
    except Exception as error:
        raise MediaOperationError() from error
    return output.getvalue()


def mask_image(input_bytes: bytes, style: str, faces: bool = True, barcodes: bool = True) -> tuple[bytes, str, str, dict]:
    """Mask every detected personal detail; returns (bytes, extension, media type, attributes).

    The output keeps the input format. With nothing found the input bytes come back unchanged
    with ``no_op``. Attributes are ``maskedText``, ``maskedFaces``, ``maskedCodes`` and ``degraded``.
    """
    if style not in STYLES or not isinstance(faces, bool) or not isinstance(barcodes, bool):
        raise MediaOperationError()
    image, format_name, keep, raw_matches_pixels = _decode(input_bytes)
    lines, entities, face_rects, code_rects, degraded = _detect(
        image, faces, barcodes, input_bytes if raw_matches_pixels else None,
    )
    candidates = _text_candidates(lines, entities)
    counted = _distinct(candidates)
    attributes = {
        "maskedText": len(counted),
        "maskedFaces": len(face_rects),
        "maskedCodes": len(code_rects),
        "degraded": degraded,
    }
    _save_format, extension, media_type = _FORMATS[format_name]
    boxes = [rect for rect, _hint in candidates] + face_rects + code_rects
    groups = _merge_groups(boxes, image.width, image.height)
    if not groups:
        return input_bytes, extension, media_type, {"maskedText": 0, "maskedFaces": 0, "maskedCodes": 0, "degraded": degraded, "no_op": True}

    draw = ImageDraw.Draw(image)
    hints = {index: candidates[index] for index in counted}
    for rect, members in groups:
        if style == "pixelate":
            _pixelate(image, rect)
        elif style == "blur":
            _blur(image, rect)
        else:
            draw.rectangle((rect[0], rect[1], rect[2] - 1, rect[3] - 1), fill=_fill(image, MASK_FILL))
            if style == "partial":
                texts = [hints[index][1] for index in sorted(members & hints.keys(), key=lambda item: hints[item][0][0])]
                if texts:
                    _draw_hint(image, rect, " ".join(texts))
    return _encode(image, format_name, keep), extension, media_type, attributes
