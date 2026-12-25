"""Bounded adapter for the bundled, offline macOS Vision text recognizer."""

import json
import math
import os
import re
import subprocess
import sys
from io import BytesIO
from pathlib import Path

from officekit.engines.engine_ocr import ImageTextRecognitionError, ImageTextRecognitionUnavailable


MAX_IMAGE_BYTES = 64 * 1024 * 1024
MAX_IMAGE_PIXELS = 40_000_000
MAX_OCR_TEXT_BYTES = 1024 * 1024
MAX_OCR_OBSERVATIONS = 10_000
MAX_OCR_LINE_LENGTH = 4096
OCR_TIMEOUT_SECONDS = 60
HELPER_BASENAME = "officekit-vision-ocr"
EXIT_UNAVAILABLE = 69


class VisionOcrUnavailable(ImageTextRecognitionUnavailable):
    """The native helper is absent, timed out, or could not be started."""


class VisionOcrError(ImageTextRecognitionError):
    """The native helper rejected the image or returned invalid output."""


def _is_executable_file(path: Path) -> bool:
    return path.is_file() and os.access(path, os.X_OK)


def find_vision_helper(
    platform: str = sys.platform,
    executable_path: str = sys.executable,
    module_file: str = __file__,
) -> Path | None:
    """Find the signed-in-bundle helper or the deterministic local build output."""
    if platform != "darwin":
        return None
    candidates = [
        Path(executable_path).parent / HELPER_BASENAME,
        Path(module_file).resolve().parents[2] / ".build" / "backend-sidecar" / "dist" /
        "officekit-backend" / HELPER_BASENAME,
    ]
    for candidate in candidates:
        if _is_executable_file(candidate):
            return candidate
    return None


def image_to_png_bytes(
    image,
    max_image_pixels: int = MAX_IMAGE_PIXELS,
    max_image_bytes: int = MAX_IMAGE_BYTES,
) -> bytes:
    """Serialize a decoded image under explicit pixel and encoded-byte budgets."""
    if (
        isinstance(max_image_pixels, bool)
        or not isinstance(max_image_pixels, int)
        or max_image_pixels <= 0
        or isinstance(max_image_bytes, bool)
        or not isinstance(max_image_bytes, int)
        or max_image_bytes <= 0
    ):
        raise VisionOcrError()
    try:
        width, height = image.size
    except Exception as error:
        raise VisionOcrError() from error
    if (
        isinstance(width, bool)
        or isinstance(height, bool)
        or not isinstance(width, int)
        or not isinstance(height, int)
        or width <= 0
        or height <= 0
        or width * height > max_image_pixels
    ):
        raise VisionOcrError()
    output = BytesIO()
    try:
        image.save(output, format="PNG", optimize=False)
        encoded = output.getvalue()
    except Exception as error:
        raise VisionOcrError() from error
    if len(encoded) > max_image_bytes:
        raise VisionOcrError()
    return encoded


def _decode_observations(value) -> list[dict]:
    if not isinstance(value, list) or len(value) > MAX_OCR_OBSERVATIONS:
        raise VisionOcrError()
    observations = []
    required = {"text", "x", "y", "width", "height", "confidence"}
    for row in value:
        if not isinstance(row, dict) or set(row) != required:
            raise VisionOcrError()
        text = row["text"]
        numbers = [row[key] for key in ("x", "y", "width", "height", "confidence")]
        if not isinstance(text, str) or not text.strip() or len(text) > MAX_OCR_LINE_LENGTH:
            raise VisionOcrError()
        if any(isinstance(number, bool) or not isinstance(number, (int, float)) or not math.isfinite(number) for number in numbers):
            raise VisionOcrError()
        x, y, width, height, confidence = numbers
        if (
            not 0 <= x <= 1
            or not 0 <= y <= 1
            or not 0 < width <= 1
            or not 0 < height <= 1
            or x + width > 1.001
            or y + height > 1.001
            or not 0 <= confidence <= 1
        ):
            raise VisionOcrError()
        observations.append({
            "text": text.strip(),
            "x": float(x),
            "y": float(y),
            "width": float(width),
            "height": float(height),
            "confidence": float(confidence),
        })
    return observations


def _is_date_token(text: str) -> bool:
    return bool(
        re.fullmatch(
            r"(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4})",
            text.strip(),
        )
    )


def _is_amount_token(text: str) -> bool:
    normalized = text.strip().replace("−", "-")
    return bool(
        re.fullmatch(
            r"\(?-?(?:[$€£₹])?\d[\d,]*(?:\.\d{1,2})?\)?(?:CR|DR)?",
            normalized,
            flags=re.IGNORECASE,
        )
    )


def parse_vision_output(raw_output: bytes, max_observations: int = MAX_OCR_OBSERVATIONS) -> str:
    """Validate helper JSON and group text boxes into ordered lines and columns."""
    if (
        not isinstance(raw_output, bytes)
        or len(raw_output) > MAX_OCR_TEXT_BYTES
        or isinstance(max_observations, bool)
        or not isinstance(max_observations, int)
        or max_observations < 0
    ):
        raise VisionOcrError()
    try:
        decoded = json.loads(raw_output.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise VisionOcrError() from error
    if not isinstance(decoded, list) or len(decoded) > max_observations:
        raise VisionOcrError()
    observations = _decode_observations(decoded)
    ordered = sorted(observations, key=lambda item: (-(item["y"] + item["height"] / 2), item["x"]))
    lines: list[dict] = []
    for observation in ordered:
        center_y = observation["y"] + observation["height"] / 2
        if lines:
            current = lines[-1]
            threshold = max(0.004, (observation["height"] + current["height"]) * 0.325)
            if abs(current["center_y"] - center_y) <= threshold:
                current["items"].append(observation)
                current["center_y"] = sum(item["y"] + item["height"] / 2 for item in current["items"]) / len(current["items"])
                current["height"] = max(current["height"], observation["height"])
                continue
        lines.append({"center_y": center_y, "height": observation["height"], "items": [observation]})

    output_lines = []
    header_fields = {"date", "description", "particulars", "withdrawal", "deposit", "balance", "amount", "debit", "credit"}
    header_indexes = []
    header_centers = []
    for line_index, line in enumerate(lines):
        header_items = [
            item for item in line["items"]
            if item["text"].casefold().strip(":") in header_fields
        ]
        if len(header_items) >= 2:
            header_indexes = [line_index]
            header_centers = [item["x"] + item["width"] / 2 for item in sorted(header_items, key=lambda item: item["x"])]
            break

    for line_index, line in enumerate(lines):
        items = sorted(line["items"], key=lambda item: item["x"])
        texts = [item["text"] for item in items]
        is_header = any(text.casefold().strip(":") in header_fields for text in texts)
        if header_centers and line_index == header_indexes[0]:
            output_lines.append("\t".join(texts))
            continue
        if header_centers:
            cells = [""] * len(header_centers)
            for item in items:
                center_x = item["x"] + item["width"] / 2
                column = min(range(len(header_centers)), key=lambda index: abs(header_centers[index] - center_x))
                cells[column] = f"{cells[column]} {item['text']}".strip()
            if any(cells):
                output_lines.append("\t".join(cells))
            continue
        has_date = any(_is_date_token(text) for text in texts)
        combined = texts[0]
        previous = items[0]
        for item in items[1:]:
            gap = item["x"] - previous["x"] - previous["width"]
            previous_character_width = previous["width"] / max(len(previous["text"]), 1)
            current_character_width = item["width"] / max(len(item["text"]), 1)
            column_gap = max(0.012, (previous_character_width + current_character_width) * 0.625)
            current_text = item["text"].casefold().strip(":")
            previous_text = previous["text"]
            semantic_boundary = (
                is_header and current_text in header_fields
            ) or (
                has_date and (
                    _is_date_token(previous_text)
                    or _is_amount_token(item["text"])
                )
            )
            separator = "   " if semantic_boundary or gap >= column_gap else " "
            combined += separator + item["text"]
            previous = item
        output_lines.append(combined.strip())
    return "\n".join(output_lines)


def _resolve_helper(helper_path: str | Path | None, helper_lookup) -> Path:
    helper = Path(helper_path) if helper_path is not None else helper_lookup()
    if helper is None:
        raise VisionOcrUnavailable()
    return helper


def _is_valid_timeout(timeout_seconds, maximum: float) -> bool:
    return (
        not isinstance(timeout_seconds, bool)
        and isinstance(timeout_seconds, (int, float))
        and math.isfinite(timeout_seconds)
        and 0 < timeout_seconds <= maximum
    )


def _run_helper(arguments: list[str], image_bytes: bytes, timeout_seconds: float, runner=None):
    """Run the helper with fixed arguments and bytes on stdin, no shell; return its raw stdout.

    A missing binary, a failed start or a timeout, and the helper's own unavailable exit code,
    all mean "unavailable"; any other non-zero exit is an error.
    """
    run = subprocess.run if runner is None else runner
    try:
        result = run(
            arguments,
            input=image_bytes,
            capture_output=True,
            check=False,
            close_fds=True,
            shell=False,
            timeout=timeout_seconds,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        raise VisionOcrUnavailable() from error
    if getattr(result, "returncode", None) == EXIT_UNAVAILABLE:
        raise VisionOcrUnavailable()
    if getattr(result, "returncode", None) != 0:
        raise VisionOcrError()
    return getattr(result, "stdout", None)


def recognize_image(
    image,
    helper_path: str | Path | None = None,
    runner=None,
    helper_lookup=find_vision_helper,
    timeout_seconds: float = OCR_TIMEOUT_SECONDS,
) -> str:
    """Send only encoded image bytes to the helper; never use paths or a shell."""
    helper = _resolve_helper(helper_path, helper_lookup)
    if not _is_valid_timeout(timeout_seconds, OCR_TIMEOUT_SECONDS):
        raise VisionOcrError()
    image_bytes = image_to_png_bytes(image)
    return parse_vision_output(_run_helper([str(helper)], image_bytes, timeout_seconds, runner))


PII_OUTPUT_KEYS = frozenset({"width", "height", "lines", "entities", "faces", "codes"})
PII_ENTITY_KINDS = frozenset({"phone", "address", "link", "email", "date", "person", "organization", "place"})
MAX_PII_OUTPUT_BYTES = 4 * 1024 * 1024
MAX_PII_ENTITIES = 2_000
MAX_PII_FACES = 200
MAX_PII_CODES = 200
PII_TIMEOUT_SECONDS = 20
# Helper boxes are clamped to the image in Swift; this only absorbs float rounding.
PII_BOX_TOLERANCE = 0.01


def _reject_constant(_name):
    raise ValueError("non-finite number")


def _pii_box(row, width: int, height: int, extra_keys: frozenset = frozenset()) -> dict:
    keys = {"x", "y", "width", "height"} | extra_keys
    if not isinstance(row, dict) or set(row) != keys:
        raise VisionOcrError()
    numbers = [row[key] for key in ("x", "y", "width", "height")]
    if any(isinstance(number, bool) or not isinstance(number, (int, float)) or not math.isfinite(number) for number in numbers):
        raise VisionOcrError()
    x, y, box_width, box_height = (float(number) for number in numbers)
    if (
        x < 0 or y < 0 or box_width <= 0 or box_height <= 0
        or x + box_width > width + PII_BOX_TOLERANCE
        or y + box_height > height + PII_BOX_TOLERANCE
    ):
        raise VisionOcrError()
    return {"x": x, "y": y, "width": box_width, "height": box_height}


def _pii_text(value) -> str:
    if not isinstance(value, str) or not value.strip() or len(value) > MAX_OCR_LINE_LENGTH:
        raise VisionOcrError()
    return value


def parse_pii_output(raw_output: bytes, width: int, height: int) -> dict:
    """Strict, bounded parse of ``--pii`` output: exact keys, finite numbers, boxes inside the image."""
    if not isinstance(raw_output, bytes) or len(raw_output) > MAX_PII_OUTPUT_BYTES:
        raise VisionOcrError()
    try:
        decoded = json.loads(raw_output.decode("utf-8"), parse_constant=_reject_constant)
    except (UnicodeDecodeError, ValueError) as error:
        raise VisionOcrError() from error
    if not isinstance(decoded, dict) or set(decoded) != PII_OUTPUT_KEYS:
        raise VisionOcrError()
    if any(isinstance(decoded[key], bool) or not isinstance(decoded[key], int) for key in ("width", "height")):
        raise VisionOcrError()
    if (decoded["width"], decoded["height"]) != (width, height):
        raise VisionOcrError()
    lines, entities, faces, codes = (decoded[key] for key in ("lines", "entities", "faces", "codes"))
    if (
        not isinstance(lines, list) or len(lines) > MAX_OCR_OBSERVATIONS
        or not isinstance(entities, list) or len(entities) > MAX_PII_ENTITIES
        or not isinstance(faces, list) or len(faces) > MAX_PII_FACES
        or not isinstance(codes, list) or len(codes) > MAX_PII_CODES
    ):
        raise VisionOcrError()
    parsed_lines = []
    word_count = 0
    for line in lines:
        if not isinstance(line, dict) or set(line) != {"text", "words"} or not isinstance(line["words"], list):
            raise VisionOcrError()
        words = []
        for word in line["words"]:
            box = _pii_box(word, width, height, frozenset({"text"}))
            box["text"] = _pii_text(word["text"])
            words.append(box)
        word_count += len(words)
        if word_count > MAX_OCR_OBSERVATIONS:
            raise VisionOcrError()
        parsed_lines.append({"text": _pii_text(line["text"]), "words": words})
    parsed_entities = []
    for entity in entities:
        box = _pii_box(entity, width, height, frozenset({"kind", "text"}))
        if entity["kind"] not in PII_ENTITY_KINDS:
            raise VisionOcrError()
        box["kind"] = entity["kind"]
        box["text"] = _pii_text(entity["text"])
        parsed_entities.append(box)
    return {
        "width": width,
        "height": height,
        "lines": parsed_lines,
        "entities": parsed_entities,
        "faces": [_pii_box(face, width, height) for face in faces],
        "codes": [_pii_box(code, width, height) for code in codes],
    }


def recognize_pii(
    image,
    faces: bool,
    barcodes: bool,
    helper_path: str | Path | None = None,
    runner=None,
    helper_lookup=find_vision_helper,
    timeout_seconds: float = PII_TIMEOUT_SECONDS,
    encoded: bytes | None = None,
) -> dict:
    """Run the helper's PII mode on a decoded image; fixed flags, bytes on stdin, no shell.

    ``encoded`` may carry the original file bytes when they decode to exactly ``image``'s pixels
    (no EXIF rotation), which skips a PNG re-encode; the helper's reported size is still checked.
    """
    helper = _resolve_helper(helper_path, helper_lookup)
    if (
        not isinstance(faces, bool) or not isinstance(barcodes, bool)
        or not _is_valid_timeout(timeout_seconds, PII_TIMEOUT_SECONDS)
    ):
        raise VisionOcrError()
    if encoded is None:
        image_bytes = image_to_png_bytes(image)
    elif isinstance(encoded, bytes) and 0 < len(encoded) <= MAX_IMAGE_BYTES:
        image_bytes = encoded
    else:
        raise VisionOcrError()
    arguments = [str(helper), "--pii"] + (["--faces"] if faces else []) + (["--barcodes"] if barcodes else [])
    stdout = _run_helper(arguments, image_bytes, timeout_seconds, runner)
    width, height = image.size
    return parse_pii_output(stdout, width, height)


MAX_NAMES_TEXT_BYTES = 8 * 1024 * 1024
NAMES_TIMEOUT_SECONDS = 30


def read_names(text: str, helper_path: str | Path | None = None, runner=None, helper_lookup=find_vision_helper) -> list[tuple[str, str]]:
    """The people and street addresses macOS reads in a text, as (``person`` or ``address``, words)."""
    helper = _resolve_helper(helper_path, helper_lookup)
    raw = text.encode("utf-8", errors="replace")
    if not raw.strip():
        return []
    if len(raw) > MAX_NAMES_TEXT_BYTES:
        raise VisionOcrError()
    output = _run_helper([str(helper), "--names"], raw, NAMES_TIMEOUT_SECONDS, runner)
    if not isinstance(output, bytes) or len(output) > MAX_PII_OUTPUT_BYTES:
        raise VisionOcrError()
    try:
        decoded = json.loads(output.decode("utf-8"), parse_constant=_reject_constant)
    except (UnicodeDecodeError, ValueError) as error:
        raise VisionOcrError() from error
    names = decoded.get("names") if isinstance(decoded, dict) and set(decoded) == {"names"} else None
    if not isinstance(names, list) or len(names) > MAX_PII_ENTITIES or any(
        not isinstance(row, dict) or set(row) != {"kind", "text"} or row["kind"] not in {"person", "address"}
        or not isinstance(row["text"], str) or not row["text"].strip() for row in names
    ):
        raise VisionOcrError()
    return [(row["kind"], row["text"]) for row in names]


TEXT_OUTPUT_KEYS = frozenset({"width", "height", "lines", "language"})
MAX_TEXT_OUTPUT_BYTES = 4 * 1024 * 1024
TEXT_TIMEOUT_SECONDS = 30
# Pillow modes a PNG holds as they are; any other is converted before the helper sees it.
PNG_MODES = frozenset({"1", "L", "LA", "P", "RGB", "RGBA", "I", "I;16"})
LANGUAGE_CODE = re.compile(r"^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$")


def parse_text_output(raw_output: bytes, width: int, height: int) -> dict:
    """Strict, bounded parse of ``--text`` output: exact keys, finite numbers, boxes inside the image."""
    if not isinstance(raw_output, bytes) or len(raw_output) > MAX_TEXT_OUTPUT_BYTES:
        raise VisionOcrError()
    try:
        decoded = json.loads(raw_output.decode("utf-8"), parse_constant=_reject_constant)
    except (UnicodeDecodeError, ValueError) as error:
        raise VisionOcrError() from error
    if not isinstance(decoded, dict) or set(decoded) != TEXT_OUTPUT_KEYS:
        raise VisionOcrError()
    if any(isinstance(decoded[key], bool) or not isinstance(decoded[key], int) for key in ("width", "height")):
        raise VisionOcrError()
    if (decoded["width"], decoded["height"]) != (width, height):
        raise VisionOcrError()
    lines, language = decoded["lines"], decoded["language"]
    if not isinstance(lines, list) or len(lines) > MAX_OCR_OBSERVATIONS:
        raise VisionOcrError()
    if language is not None and (not isinstance(language, str) or not LANGUAGE_CODE.match(language)):
        raise VisionOcrError()
    parsed = []
    for line in lines:
        box = _pii_box(line, width, height, frozenset({"text"}))
        box["text"] = _pii_text(line["text"])
        parsed.append(box)
    return {"width": width, "height": height, "lines": parsed, "language": language}


def recognize_text(
    image,
    helper_path: str | Path | None = None,
    runner=None,
    helper_lookup=find_vision_helper,
    timeout_seconds: float = TEXT_TIMEOUT_SECONDS,
) -> dict:
    """Run the helper's copy-text mode on a decoded image: lines with pixel boxes and the language."""
    helper = _resolve_helper(helper_path, helper_lookup)
    if not _is_valid_timeout(timeout_seconds, TEXT_TIMEOUT_SECONDS):
        raise VisionOcrError()
    # The helper takes PNG: modes PNG cannot hold (CMYK print scans, float TIFFs) go as RGB.
    if image.mode not in PNG_MODES:
        # An alpha band keeps its transparency; LAB's "A" is a colour axis, not alpha.
        image = image.convert("RGBA" if image.mode in {"PA", "La", "RGBa"} else "RGB")
    try:
        png = image_to_png_bytes(image, max_image_bytes=MAX_IMAGE_BYTES)
    except VisionOcrError as error:
        # Too large or unencodable for the helper: the next reader takes the decoded image.
        raise VisionOcrUnavailable() from error
    stdout = _run_helper([str(helper), "--text"], png, timeout_seconds, runner)
    width, height = image.size
    return parse_text_output(stdout, width, height)


def is_available() -> bool:
    """Whether this build has a runnable macOS Vision helper."""
    return find_vision_helper() is not None
