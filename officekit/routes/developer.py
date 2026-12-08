"""Developer slice routes (D04, D10–D11, D15–D17).

Every POST path has a pre-parse body cap in ``BODY_LIMITS`` (P-036). Request
DTOs forbid extra fields and use strict types. A 422 carries one fixed message
per route, and neither DTO nor engine detail is echoed (P-013).
"""

from typing import Annotated, Literal

from fastapi import APIRouter
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, StrictInt

from officekit.engines import engine_developer, engine_markdown, engine_text_tools
from officekit.engines.engine_developer import DeveloperInputError
from officekit.engines.engine_markdown import MarkdownInputError
from officekit.engines.engine_text_tools import PatternInvalid, PatternTimeout, TextToolInputError

# Pre-filter by code points. The engine enforces the contract limit of 1,048,576
# UTF-8 bytes (`DevToolsEngine._text_bytes`); any text over this many code points is
# also over the byte limit, so the DTO never accepts more than the engine would.
MAX_TEXT_CHARS = 1_048_576
MAX_UUID_NAME_CHARS = 1_024
MAX_BATCH = 1_000
MAX_TARGET_ZONES = 8
MAX_QR_PAYLOAD_CHARS = 2_953
MAX_TIME_ZONE_RESPONSE = 1_000
MAX_DIFF_CHANGES = 10_000
MAX_CASE_RESULT_CHARS = 1_048_576

JSON_DIFF_PATH = "/api/developer/json-diffs"
TEXT_DIFF_PATH = "/api/developer/text-diffs"
TEXT_CASE_PATH = "/api/developer/text-case-conversions"
TEXT_ANALYSIS_PATH = "/api/developer/text-analyses"
TIMESTAMP_PATH = "/api/developer/timestamp-conversions"
TIME_ZONES_PATH = "/api/developer/time-zones"
UUIDS_PATH = "/api/developer/uuids"
QR_PATH = "/api/developer/qr-codes"
# Tools batch 1 (TB-8): text transformations, line operations, find and replace, extraction.
TEXT_TRANSFORM_PATH = "/api/developer/text-transformations"
LINE_OPERATIONS_PATH = "/api/developer/line-operations"
TEXT_REPLACE_PATH = "/api/developer/text-replacements"
TEXT_EXTRACT_PATH = "/api/developer/text-extractions"
TEXT_TOOL_BODY_BYTES = 8 * 1024 * 1024
MAX_PATTERN_CHARS = engine_text_tools.MAX_PATTERN_CHARS
MAX_SEED = 2**32
# Tools batch 1 (TB-9): Markdown renderings, HTML to Markdown and tables of contents.
MARKDOWN_RENDER_PATH = "/api/developer/markdown-renderings"
MARKDOWN_CONVERT_PATH = "/api/developer/markdown-conversions"
MARKDOWN_TOC_PATH = "/api/developer/markdown-tocs"
MAX_MARKDOWN_CHARS = engine_markdown.MAX_MARKDOWN_BYTES
MAX_TITLE_CHARS = 200

TEXT_TOOL_ERROR = "Text input is invalid or exceeds supported limits."
PATTERN_ERROR = "The pattern is not valid."
PATTERN_TIMEOUT_ERROR = "The pattern took too long. Simplify it and try again."
TEXT_TOOL_CODE = "text_invalid"
MARKDOWN_ERROR = engine_markdown.MarkdownInputError.public_message
MARKDOWN_CODE = "markdown_invalid"

FIXED_MESSAGES = {
    JSON_DIFF_PATH: "JSON comparison input is invalid or exceeds supported limits.",
    TEXT_DIFF_PATH: "Text comparison input is invalid, too different, or exceeds supported limits.",
    TEXT_CASE_PATH: "Text input is invalid or exceeds supported limits.",
    TEXT_ANALYSIS_PATH: "Text input is invalid or exceeds supported limits.",
    TIMESTAMP_PATH: "Timestamp input is invalid, ambiguous or out of range.",
    UUIDS_PATH: "UUID request is invalid or exceeds the batch limit.",
    QR_PATH: "QR payload is empty, invalid or too long for this error-correction level.",
    TEXT_TRANSFORM_PATH: TEXT_TOOL_ERROR,
    LINE_OPERATIONS_PATH: TEXT_TOOL_ERROR,
    TEXT_REPLACE_PATH: TEXT_TOOL_ERROR,
    TEXT_EXTRACT_PATH: TEXT_TOOL_ERROR,
    MARKDOWN_RENDER_PATH: MARKDOWN_ERROR,
    MARKDOWN_CONVERT_PATH: MARKDOWN_ERROR,
    MARKDOWN_TOC_PATH: MARKDOWN_ERROR,
}

# Routes added from tools batch 1 also return a stable ``code`` with the fixed message.
FIXED_CODES = {
    TEXT_TRANSFORM_PATH: TEXT_TOOL_CODE,
    LINE_OPERATIONS_PATH: TEXT_TOOL_CODE,
    TEXT_REPLACE_PATH: TEXT_TOOL_CODE,
    TEXT_EXTRACT_PATH: TEXT_TOOL_CODE,
    MARKDOWN_RENDER_PATH: MARKDOWN_CODE,
    MARKDOWN_CONVERT_PATH: MARKDOWN_CODE,
    MARKDOWN_TOC_PATH: MARKDOWN_CODE,
}

BODY_LIMITS = {
    JSON_DIFF_PATH: 16 * 1024 * 1024,
    TEXT_DIFF_PATH: 16 * 1024 * 1024,
    TEXT_CASE_PATH: 8 * 1024 * 1024,
    TEXT_ANALYSIS_PATH: 8 * 1024 * 1024,
    TIMESTAMP_PATH: 4 * 1024,
    # Sized for the largest valid name: 1,024 control characters, each a six-byte JSON escape.
    UUIDS_PATH: 8 * 1024,
    QR_PATH: 32 * 1024,
    TEXT_TRANSFORM_PATH: TEXT_TOOL_BODY_BYTES,
    LINE_OPERATIONS_PATH: TEXT_TOOL_BODY_BYTES,
    TEXT_REPLACE_PATH: TEXT_TOOL_BODY_BYTES,
    TEXT_EXTRACT_PATH: TEXT_TOOL_BODY_BYTES,
    MARKDOWN_RENDER_PATH: TEXT_TOOL_BODY_BYTES,
    MARKDOWN_CONVERT_PATH: TEXT_TOOL_BODY_BYTES,
    MARKDOWN_TOC_PATH: TEXT_TOOL_BODY_BYTES,
}

EXPOSE_HEADERS = ()


class _FixedMessageRoute(APIRoute):
    """Replace validation and engine-input failures with this route's fixed 422 message."""

    def get_route_handler(self):
        handler = super().get_route_handler()
        message = FIXED_MESSAGES.get(self.path)
        if message is None:
            return handler
        content = {"detail": message}
        if self.path in FIXED_CODES:
            content["code"] = FIXED_CODES[self.path]

        async def fixed_message_handler(request):
            try:
                return await handler(request)
            except (RequestValidationError, DeveloperInputError, TextToolInputError, MarkdownInputError):
                return JSONResponse(status_code=422, content=content)
            except PatternInvalid as error:
                return JSONResponse(status_code=422, content={"detail": PATTERN_ERROR, "code": "pattern_invalid", "position": error.position})
            except PatternTimeout:
                return JSONResponse(status_code=422, content={"detail": PATTERN_TIMEOUT_ERROR, "code": "pattern_timeout"})

        return fixed_message_handler


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class JsonDiffRequest(_StrictModel):
    original: str = Field(max_length=MAX_TEXT_CHARS)
    changed: str = Field(max_length=MAX_TEXT_CHARS)
    array_order: Literal["ordered", "unordered"] = "ordered"
    numeric: Literal["value", "lexical"] = "value"


class JsonChange(BaseModel):
    path: str
    kind: Literal["added", "removed", "changed", "type_changed"]
    before: str | None = None
    after: str | None = None


class JsonCounts(BaseModel):
    added: int
    removed: int
    changed: int
    type_changed: int


class JsonDiffResponse(BaseModel):
    equal: bool
    changes: list[JsonChange] = Field(max_length=MAX_DIFF_CHANGES)
    truncated: bool
    counts: JsonCounts


class TextDiffRequest(_StrictModel):
    original: str = Field(max_length=MAX_TEXT_CHARS)
    changed: str = Field(max_length=MAX_TEXT_CHARS)
    whitespace: Literal["exact", "ignore_trailing", "ignore_all"] = "exact"
    line_endings: Literal["normalize", "exact"] = "normalize"
    unicode_nfc: bool = False
    context: StrictInt = Field(default=3, ge=0, le=20)


class TextSpan(BaseModel):
    start: int
    end: int


class TextRow(BaseModel):
    op: Literal["equal", "insert", "delete", "change"]
    left_no: int | None = None
    right_no: int | None = None
    left: str | None = None
    right: str | None = None
    left_spans: list[TextSpan] | None = None
    right_spans: list[TextSpan] | None = None


class TextStats(BaseModel):
    inserted: int
    deleted: int
    changed: int


class LineEndingReport(BaseModel):
    original: Literal["none", "lf", "crlf", "cr", "mixed"]
    changed: Literal["none", "lf", "crlf", "cr", "mixed"]


class TextDiffResponse(BaseModel):
    equal: bool
    rows: list[TextRow]
    spans_omitted: bool
    hunks: int
    stats: TextStats
    line_endings: LineEndingReport
    patch: str
    markdown: str


class TextCaseRequest(_StrictModel):
    text: str = Field(max_length=MAX_TEXT_CHARS)
    style: Literal["lower", "upper", "title", "sentence", "camel", "pascal", "snake", "kebab", "constant"]
    locale: Literal["root", "tr", "az"] = "root"


class TextCaseResponse(BaseModel):
    result: str = Field(max_length=MAX_CASE_RESULT_CHARS)
    style: str
    locale: str


class TextAnalysisRequest(_StrictModel):
    text: str = Field(max_length=MAX_TEXT_CHARS)


class TextAnalysisResponse(BaseModel):
    graphemes: int
    code_points: int
    utf8_bytes: int
    utf16_units: int
    words: int
    lines: int
    blank_lines: int
    whitespace: int
    longest_line_graphemes: int


class TimestampRequest(_StrictModel):
    value: str = Field(min_length=1, max_length=64)
    input_type: Literal["unix_seconds", "unix_milliseconds", "unix_microseconds", "iso_8601", "local_datetime"]
    source_zone: str | None = Field(default=None, max_length=64)
    fold: Literal["reject", "earlier", "later"] = "reject"
    target_zones: list[str] = Field(min_length=1, max_length=MAX_TARGET_ZONES)


class ZoneConversion(BaseModel):
    zone: str
    local_iso: str
    offset: str
    abbreviation: str
    is_dst: bool
    weekday: str


class TimestampResponse(BaseModel):
    instant_utc: str
    unix_seconds: str
    unix_milliseconds: str
    unix_microseconds: str
    conversions: list[ZoneConversion]
    warnings: list[str]


class TimeZonesResponse(BaseModel):
    zones: list[str] = Field(max_length=MAX_TIME_ZONE_RESPONSE)
    local_zone: str | None


class UuidRequest(_StrictModel):
    version: Literal[4, 5, 7]
    count: StrictInt = Field(default=1, ge=1, le=MAX_BATCH)
    namespace: str | None = Field(default=None, max_length=36)
    name: str | None = Field(default=None, max_length=MAX_UUID_NAME_CHARS)
    case: Literal["lower", "upper"] = "lower"
    style: Literal["canonical", "braces", "urn", "compact"] = "canonical"


class UuidResponse(BaseModel):
    uuids: list[str] = Field(max_length=MAX_BATCH)
    version: Literal[4, 5, 7]
    count: int


class QrRequest(_StrictModel):
    payload: str = Field(min_length=1, max_length=MAX_QR_PAYLOAD_CHARS)
    error_correction: Literal["L", "M", "Q", "H"] = "M"
    size_px: StrictInt = Field(default=512, ge=128, le=2_048)
    format: Literal["png", "svg"] = "png"


class QrResponse(BaseModel):
    format: Literal["png", "svg"]
    data: str
    qr_version: int
    modules: int
    payload_bytes: int
    size_px: int


class TextTransformRequest(_StrictModel):
    text: str = Field(max_length=MAX_TEXT_CHARS)
    transform: Literal["slug", "strip_html", "straight_quotes", "smart_quotes", "single_spaces"]


class TextTransformResponse(BaseModel):
    result: str
    transform: str


class LineOperationsRequest(_StrictModel):
    text: str = Field(max_length=MAX_TEXT_CHARS)
    trim: bool = False
    remove_empty: bool = False
    dedupe: bool = False
    ignore_case: bool = False
    sort: Literal["none", "asc", "desc", "natural", "length"] = "none"
    then: Literal["keep", "reverse", "shuffle"] = "keep"
    # Only tests pass a seed; the app shuffles with a fresh one.
    seed: StrictInt | None = Field(default=None, ge=0, le=MAX_SEED)


class LineOperationsResponse(BaseModel):
    result: str
    lines_in: int
    lines_out: int
    removed_empty: int
    removed_duplicates: int


class TextReplaceRequest(_StrictModel):
    text: str = Field(max_length=MAX_TEXT_CHARS)
    find: str = Field(min_length=1, max_length=MAX_PATTERN_CHARS)
    replace: str = Field(default="", max_length=MAX_PATTERN_CHARS)
    pattern: bool = False
    match_case: bool = False
    whole_words: bool = False


class TextReplaceResponse(BaseModel):
    result: str
    matches: int
    lines_with_matches: int
    spans: list[TextSpan] = Field(max_length=engine_text_tools.MAX_SPANS)
    spans_truncated: bool


class TextExtractRequest(_StrictModel):
    text: str = Field(max_length=MAX_TEXT_CHARS)
    kind: Literal["emails", "links", "phones", "numbers", "tags", "pattern"]
    pattern: str | None = Field(default=None, min_length=1, max_length=MAX_PATTERN_CHARS)
    unique: bool = True
    sort: bool = False


class TextExtractResponse(BaseModel):
    items: list[str] = Field(max_length=engine_text_tools.MAX_ITEMS)
    total: int
    unique_count: int
    spans: list[TextSpan] = Field(max_length=engine_text_tools.MAX_SPANS)
    spans_truncated: bool


# ---------------------------------------------------------------- Markdown (TB-9)


class MarkdownTextSpan(BaseModel):
    type: Literal["text"]
    text: str


class MarkdownCodeSpan(BaseModel):
    type: Literal["code"]
    text: str


class MarkdownStrongSpan(BaseModel):
    type: Literal["strong"]
    children: list["MarkdownSpan"]


class MarkdownEmSpan(BaseModel):
    type: Literal["em"]
    children: list["MarkdownSpan"]


class MarkdownLinkSpan(BaseModel):
    type: Literal["link"]
    href: str | None = Field(description="Only http, https, mailto or an in-page #anchor; otherwise null.")
    children: list["MarkdownSpan"]


MarkdownSpan = Annotated[
    MarkdownTextSpan | MarkdownCodeSpan | MarkdownStrongSpan | MarkdownEmSpan | MarkdownLinkSpan,
    Field(discriminator="type"),
]


class MarkdownHeadingBlock(BaseModel):
    type: Literal["heading"]
    level: int = Field(ge=1, le=6)
    spans: list[MarkdownSpan]
    anchor: str
    line: int


class MarkdownParagraphBlock(BaseModel):
    type: Literal["paragraph"]
    spans: list[MarkdownSpan]


class MarkdownListItem(BaseModel):
    checked: bool | None
    blocks: list["MarkdownBlock"]


class MarkdownListBlock(BaseModel):
    type: Literal["list"]
    ordered: bool
    start: int
    items: list[MarkdownListItem]


class MarkdownCodeBlock(BaseModel):
    type: Literal["code"]
    language: str
    text: str


class MarkdownQuoteBlock(BaseModel):
    type: Literal["quote"]
    blocks: list["MarkdownBlock"]


class MarkdownRuleBlock(BaseModel):
    type: Literal["rule"]


class MarkdownImageBlock(BaseModel):
    type: Literal["image"]
    alt: str
    src: str = Field(description="Never loaded by the app; shown as a labelled placeholder.")


class MarkdownPlainBlock(BaseModel):
    type: Literal["plain"]
    text: str


MarkdownBlock = Annotated[
    MarkdownHeadingBlock | MarkdownParagraphBlock | MarkdownListBlock | MarkdownCodeBlock | MarkdownQuoteBlock
    | MarkdownRuleBlock | MarkdownImageBlock | MarkdownPlainBlock,
    Field(discriminator="type"),
]

for _model in (MarkdownStrongSpan, MarkdownEmSpan, MarkdownLinkSpan, MarkdownListItem, MarkdownQuoteBlock):
    _model.model_rebuild()


class MarkdownOutlineEntry(BaseModel):
    level: int
    text: str
    anchor: str
    line: int


class MarkdownRenderRequest(_StrictModel):
    markdown: str = Field(max_length=MAX_MARKDOWN_CHARS)
    full_page: bool = False
    title: str | None = Field(default=None, max_length=MAX_TITLE_CHARS)


class MarkdownRenderResponse(BaseModel):
    blocks: list[MarkdownBlock] = Field(max_length=engine_markdown.MAX_BLOCKS)
    outline: list[MarkdownOutlineEntry]
    html: str
    words: int
    reading_minutes: int


class MarkdownConvertRequest(_StrictModel):
    html: str = Field(max_length=MAX_MARKDOWN_CHARS)


class MarkdownRemoved(BaseModel):
    scripts: int
    styles: int
    forms: int
    comments: int


class MarkdownConvertResponse(BaseModel):
    markdown: str
    removed: MarkdownRemoved


class MarkdownTocRequest(_StrictModel):
    markdown: str = Field(max_length=MAX_MARKDOWN_CHARS)
    cursor: StrictInt = Field(ge=0, le=MAX_MARKDOWN_CHARS)
    levels: Literal["2", "2-3", "2-4"]


class MarkdownTocResponse(BaseModel):
    markdown: str
    action: Literal["inserted", "updated"]


router = APIRouter(prefix="/api/developer", route_class=_FixedMessageRoute)


@router.post("/json-diffs", response_model=JsonDiffResponse, response_model_exclude_none=True)
def compare_json_documents(body: JsonDiffRequest) -> dict:
    return engine_developer.compare_json(
        body.original,
        body.changed,
        array_order=body.array_order,
        numeric=body.numeric,
    )


@router.post("/text-diffs", response_model=TextDiffResponse, response_model_exclude_none=True)
def compare_text_documents(body: TextDiffRequest) -> dict:
    return engine_developer.compare_text(
        body.original,
        body.changed,
        whitespace=body.whitespace,
        line_endings=body.line_endings,
        unicode_nfc=body.unicode_nfc,
        context=body.context,
    )


@router.post("/text-case-conversions", response_model=TextCaseResponse)
def convert_text_case(body: TextCaseRequest) -> dict:
    return engine_developer.convert_case(body.text, body.style, body.locale)


@router.post("/text-analyses", response_model=TextAnalysisResponse)
def analyze_text(body: TextAnalysisRequest) -> dict:
    return engine_developer.text_metrics(body.text)


@router.post("/timestamp-conversions", response_model=TimestampResponse)
def convert_timestamps(body: TimestampRequest) -> dict:
    return engine_developer.convert_timestamp(
        body.value,
        body.input_type,
        body.source_zone,
        body.fold,
        body.target_zones,
    )


@router.get("/time-zones", response_model=TimeZonesResponse)
def list_time_zones() -> dict:
    return engine_developer.list_time_zones()


@router.post("/uuids", response_model=UuidResponse)
def generate_uuids(body: UuidRequest) -> dict:
    return engine_developer.generate_uuids(
        body.version,
        body.count,
        namespace=body.namespace,
        name=body.name,
        case=body.case,
        style=body.style,
    )


@router.post("/qr-codes", response_model=QrResponse)
def generate_qr_code(body: QrRequest) -> dict:
    return engine_developer.generate_qr(body.payload, body.error_correction, body.size_px, body.format)


@router.post("/text-transformations", response_model=TextTransformResponse)
def transform_text(body: TextTransformRequest) -> dict:
    return {"result": engine_text_tools.transform(body.text, body.transform), "transform": body.transform}


@router.post("/line-operations", response_model=LineOperationsResponse)
def operate_on_lines(body: LineOperationsRequest) -> dict:
    return engine_text_tools.line_operations(
        body.text,
        trim=body.trim,
        remove_empty=body.remove_empty,
        dedupe=body.dedupe,
        ignore_case=body.ignore_case,
        sort=body.sort,
        then=body.then,
        seed=body.seed,
    )


@router.post("/text-replacements", response_model=TextReplaceResponse)
def replace_text(body: TextReplaceRequest) -> dict:
    return engine_text_tools.replace(
        body.text,
        body.find,
        body.replace,
        pattern=body.pattern,
        match_case=body.match_case,
        whole_words=body.whole_words,
    )


@router.post("/text-extractions", response_model=TextExtractResponse)
def extract_text(body: TextExtractRequest) -> dict:
    return engine_text_tools.extract(body.text, body.kind, pattern=body.pattern, unique=body.unique, sort=body.sort)


@router.post("/markdown-renderings", response_model=MarkdownRenderResponse)
def render_markdown(body: MarkdownRenderRequest) -> dict:
    return engine_markdown.render(body.markdown, full_page=body.full_page, title=body.title)


@router.post("/markdown-conversions", response_model=MarkdownConvertResponse)
def convert_html_to_markdown(body: MarkdownConvertRequest) -> dict:
    return engine_markdown.convert_html(body.html)


@router.post("/markdown-tocs", response_model=MarkdownTocResponse)
def insert_markdown_toc(body: MarkdownTocRequest) -> dict:
    markdown, action = engine_markdown.insert_toc(body.markdown, body.cursor, body.levels)
    return {"markdown": markdown, "action": action}
