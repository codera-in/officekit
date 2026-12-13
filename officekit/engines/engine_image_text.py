"""Read the text in an image on this Mac: Apple Vision first, then the bundled RapidOCR, then Tesseract.

The result is plain text in reading order plus one pixel box per line, so a caller can copy all of it
or only the lines a user chose. Image bytes and recognised text are never logged or stored.
"""

from __future__ import annotations

import io
import sys
from collections.abc import Callable
from typing import Any

from PIL import Image, ImageOps, UnidentifiedImageError

from officekit.engines import engine_macos_ocr, engine_rapidocr
from officekit.engines.engine_ocr import ImageTextRecognitionError, ImageTextRecognitionUnavailable

MAX_IMAGE_PIXELS = 40_000_000
MAX_TEXT_BYTES = 1024 * 1024
MAX_LINES = 10_000
MAX_LINE_LENGTH = 4096
# Two words share a line when their vertical overlap is at least this share of the shorter one.
SAME_LINE_OVERLAP = 0.5
TESSERACT_TIMEOUT_SECONDS = 30

Recognizer = Callable[[Any], dict]


def _box(x: float, y: float, width: float, height: float, image_width: int, image_height: int) -> dict:
    """Whole pixels that still contain the box, clamped to the image."""
    left, top = max(0, int(x)), max(0, int(y))
    right = min(image_width, int(-(-(x + width) // 1)))
    bottom = min(image_height, int(-(-(y + height) // 1)))
    return {"x": left, "y": top, "width": max(1, right - left), "height": max(1, bottom - top)}


def group_words_into_lines(words: list[dict]) -> list[dict]:
    """Words with pixel boxes to lines in reading order: rows top to bottom, words left to right."""
    rows: list[dict] = []
    for word in sorted(words, key=lambda item: (item["y"] + item["height"] / 2, item["x"])):
        top, bottom = word["y"], word["y"] + word["height"]
        for row in rows:
            overlap = min(bottom, row["bottom"]) - max(top, row["top"])
            if overlap >= SAME_LINE_OVERLAP * min(word["height"], row["bottom"] - row["top"]):
                row["words"].append(word)
                row["top"], row["bottom"] = min(row["top"], top), max(row["bottom"], bottom)
                break
        else:
            rows.append({"top": top, "bottom": bottom, "words": [word]})
    lines = []
    for row in sorted(rows, key=lambda item: item["top"]):
        ordered = sorted(row["words"], key=lambda item: item["x"])
        left = min(item["x"] for item in ordered)
        right = max(item["x"] + item["width"] for item in ordered)
        lines.append({
            "text": " ".join(item["text"] for item in ordered),
            "x": left, "y": row["top"], "width": right - left, "height": row["bottom"] - row["top"],
        })
    return lines


def _vision(image) -> dict:
    result = engine_macos_ocr.recognize_text(image)
    return {"lines": result["lines"], "language": result["language"], "engine": "vision"}


def _rapidocr(image) -> dict:
    if not engine_rapidocr.is_available():
        raise ImageTextRecognitionUnavailable()
    words = engine_rapidocr.recognize_observations(image.convert("RGB"))
    return {"lines": group_words_into_lines(words), "language": None, "engine": "rapidocr"}


def _tesseract(image) -> dict:
    try:
        import pytesseract
    except ImportError as error:
        raise ImageTextRecognitionUnavailable() from error
    try:
        data = pytesseract.image_to_data(
            image.convert("RGB"), output_type=pytesseract.Output.DICT, timeout=TESSERACT_TIMEOUT_SECONDS,
        )
    except pytesseract.TesseractNotFoundError as error:
        raise ImageTextRecognitionUnavailable() from error
    except Exception as error:
        raise ImageTextRecognitionError() from error
    words = [
        {"text": text.strip(), "x": data["left"][index], "y": data["top"][index],
         "width": data["width"][index], "height": data["height"][index]}
        for index, text in enumerate(data.get("text", []))
        if isinstance(text, str) and text.strip()
    ]
    return {"lines": group_words_into_lines(words), "language": None, "engine": "tesseract"}


def default_recognizers() -> list[Recognizer]:
    """Vision only where it can run; the others report unavailable themselves."""
    chain: list[Recognizer] = []
    if sys.platform == "darwin" and engine_macos_ocr.is_available():
        chain.append(_vision)
    return chain + [_rapidocr, _tesseract]


def _open(content: bytes):
    if not isinstance(content, (bytes, bytearray)) or not content:
        raise ImageTextRecognitionError()
    try:
        with Image.open(io.BytesIO(content)) as opened:
            width, height = opened.size
            if width <= 0 or height <= 0 or width * height > MAX_IMAGE_PIXELS:
                raise ImageTextRecognitionError()
            opened.seek(0)
            image = ImageOps.exif_transpose(opened)
            image.load()
            return image
    except ImageTextRecognitionError:
        raise
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError) as error:
        raise ImageTextRecognitionError() from error


def _clean(lines: list[dict], width: int, height: int) -> list[dict]:
    cleaned = []
    for line in lines:
        text = " ".join(str(line["text"]).split())
        if not text:
            continue
        if len(text) > MAX_LINE_LENGTH:
            raise ImageTextRecognitionError()
        cleaned.append({"text": text, **_box(line["x"], line["y"], line["width"], line["height"], width, height)})
    if len(cleaned) > MAX_LINES:
        raise ImageTextRecognitionError()
    return cleaned


def read_image_text(content: bytes, recognizers: list[Recognizer] | None = None) -> dict:
    """The text of one image, as newline-joined lines with a pixel box each.

    Each recognizer is tried in order; one that is unavailable passes to the next, and if none can
    run the caller gets ``ImageTextRecognitionUnavailable``. An image that cannot be read is an
    ``ImageTextRecognitionError``. No text found is a normal, empty result.
    """
    image = _open(content)
    width, height = image.size
    for recognize in default_recognizers() if recognizers is None else recognizers:
        try:
            result = recognize(image)
        except ImageTextRecognitionUnavailable:
            continue
        except ImageTextRecognitionError:
            raise
        except Exception as error:
            raise ImageTextRecognitionError() from error
        lines = _clean(result["lines"], width, height)
        text = "\n".join(line["text"] for line in lines)
        if len(text.encode("utf-8")) > MAX_TEXT_BYTES:
            raise ImageTextRecognitionError()
        return {
            "text": text, "lines": lines, "width": width, "height": height,
            "language": result["language"] if lines else None, "engine": result["engine"],
        }
    raise ImageTextRecognitionUnavailable()
