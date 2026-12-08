"""Upload limits, fixed public messages and request/response helpers shared by ``app.py`` and slice routers.

Slice routers import from here instead of from ``app`` (which would be a circular import) or copying the values.
Each router keeps its own refusal shape: the helpers take a function that builds the router's refusal.
"""

from collections.abc import Callable
from contextlib import contextmanager

from fastapi import HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, ValidationError

from officekit.engines.engine_devtools import DevToolsEngine
from officekit.engines.engine_file_responses import content_disposition_attachment
from officekit.engines.engine_uploads import UploadTooLargeError, read_bounded_upload

MAX_API_UPLOAD_BYTES = 64 * 1024 * 1024
MAX_MULTIPART_OVERHEAD_BYTES = 4 * 1024 * 1024
MAX_OPTIONS_BYTES = 4096
PDF_INPUT_ERROR_MESSAGE = "The PDF file is invalid or the requested operation is unsupported."
DEFAULT_STEM = "document"


async def read_api_upload(file: UploadFile) -> bytes:
    try:
        return await read_bounded_upload(file, MAX_API_UPLOAD_BYTES)
    except UploadTooLargeError as error:
        raise HTTPException(status_code=413, detail=str(error)) from error


def parse_options(raw: str, model: type[BaseModel], invalid: Callable[[], Exception],
                  prepare: Callable[[dict], dict] | None = None):
    """Strict JSON ``options``: bounded text, then duplicate-key and NaN/Infinity rejection, then strict DTO validation.

    Every failure raises ``invalid()`` (the router's fixed refusal), so parser text is never echoed. ``prepare``
    may normalise the parsed object before validation.
    """
    if not isinstance(raw, str) or len(raw.encode("utf-8")) > MAX_OPTIONS_BYTES:
        raise invalid()
    try:
        parsed = DevToolsEngine._parse_json(raw)
    except (ValueError, TypeError):
        raise invalid() from None
    if not isinstance(parsed, dict):
        raise invalid()
    if prepare is not None:
        parsed = prepare(parsed)
    try:
        return model.model_validate(parsed, strict=True)
    except ValidationError:
        raise invalid() from None


@contextmanager
def mapped_errors(rules: list[tuple[type | tuple[type, ...], Callable[[Exception], Exception]]]):
    """Raise the refusal of the first rule whose exception types match; anything else reaches the 500 boundary."""
    try:
        yield
    except Exception as error:
        for types, refusal in rules:
            if isinstance(error, types):
                raise refusal(error) from None
        raise


def stem_of(upload: UploadFile) -> str:
    """The upload's file name without folders or extension; ``document`` when nothing is left."""
    name = (upload.filename or "document.pdf").replace("\\", "/").rsplit("/", 1)[-1]
    return (name.rsplit(".", 1)[0] if "." in name else name) or DEFAULT_STEM


def attachment(content: bytes, media_type: str, filename: str, headers: dict | None = None) -> Response:
    return Response(content=content, media_type=media_type, headers={
        "Content-Disposition": content_disposition_attachment(filename), **(headers or {})})


def png_response(content: bytes, headers: dict | None = None) -> Response:
    return Response(content=content, media_type="image/png", headers=dict(headers or {}))


def binary_responses(media_type: str, description: str, errors: dict) -> dict:
    """OpenAPI declaration for a binary 2xx plus the error statuses the router documents."""
    return {200: {"description": description, "content": {media_type: {"schema": {"type": "string", "format": "binary"}}}},
            **errors}
