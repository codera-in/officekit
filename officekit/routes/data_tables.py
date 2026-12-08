"""Data-table routes for the CSV workbench (Spreadsheet & data converter › Clean & explore).

Contract: ``API-CONTRACT.md`` → "Endpoints — data tables (CSV workbench)". A table is uploaded once
(``201`` + ``Location``) and held in sidecar memory only; every derived request carries the client's
ordered ``steps``. Request DTOs forbid extra fields and use strict types with discriminated unions.
Errors use one fixed message per ``code`` and never echo cell contents, file text or patterns.
"""

from __future__ import annotations

import os
from typing import Annotated, Literal, Union

from fastapi import APIRouter, File, Form, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictFloat, StrictInt, StringConstraints, model_validator

from officekit.engines import engine_data_tables as engine
from officekit.engines.engine_conversion_errors import ConversionInputError
from officekit.engines.engine_file_converter import FileConverterEngine
from officekit.engines.engine_file_responses import content_disposition_attachment
from officekit.routes.common import MAX_API_UPLOAD_BYTES, MAX_MULTIPART_OVERHEAD_BYTES, read_api_upload

PREFIX = "/api/data-tables"
JSON_BODY_LIMIT = 4 * 1024 * 1024
MAX_COLUMN_NAME_CHARS = 256
MAX_CELL_TEXT_CHARS = 4_096
MAX_SEPARATOR_CHARS = 8
MAX_SPLIT_TEXT_CHARS = 64
MAX_SHEET_NAME_CHARS = 128
MAX_NULL_TOKEN_CHARS = 64
MAX_ONE_OF_VALUE_CHARS = 256
MAX_FILE_NAME_CHARS = 255
MAX_COLUMNS = FileConverterEngine.MAX_TABULAR_COLUMNS

MESSAGES = {
    "invalid_request": "The table request is invalid or exceeds supported limits.",
    "column_invalid": "A step, filter or rule names a column that is missing or already used.",
    "pattern_invalid": "The pattern is not valid.",
    "pattern_timeout": "The pattern took too long. Simplify it and try again.",
    "not_numeric": "The value column must hold numbers for this summary.",
    "table_expired": "This table is no longer open. Choose the file again.",
    "file_invalid": ConversionInputError.public_message,
    "unsupported_type": "Choose a CSV, TSV, Excel, JSON or YAML file.",
}

BODY_LIMITS = {
    PREFIX: MAX_API_UPLOAD_BYTES + MAX_MULTIPART_OVERHEAD_BYTES,
    f"{PREFIX}/*/views": JSON_BODY_LIMIT,
    f"{PREFIX}/*/profiles": JSON_BODY_LIMIT,
    f"{PREFIX}/*/rule-checks": JSON_BODY_LIMIT,
    f"{PREFIX}/*/charts": JSON_BODY_LIMIT,
    f"{PREFIX}/*/exports": JSON_BODY_LIMIT,
}

# The UI reads the new table's id from the 201 body, so no response header needs exposing.
EXPOSE_HEADERS = ()


def _error(status: int, code: str, **extra) -> JSONResponse:
    return JSONResponse(status_code=status, content={"detail": MESSAGES[code], "code": code, **extra})


class _DataTableRoute(APIRoute):
    """Map validation and engine failures to fixed messages with stable codes (no input echo)."""

    def get_route_handler(self):
        handler = super().get_route_handler()

        async def fixed_message_handler(request):
            try:
                return await handler(request)
            except RequestValidationError:
                return _error(422, "invalid_request")
            except engine.TableExpired:
                return _error(404, "table_expired")
            except engine.PatternInvalid as error:
                return _error(422, "pattern_invalid", position=error.position)
            except engine.DataTableInputError as error:
                return _error(422, error.code)
            except ConversionInputError:
                return _error(422, "file_invalid")

        return fixed_message_handler


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


ColumnName = Annotated[str, StringConstraints(min_length=1, max_length=MAX_COLUMN_NAME_CHARS)]
CellText = Annotated[str, StringConstraints(max_length=MAX_CELL_TEXT_CHARS)]
FindText = Annotated[str, StringConstraints(min_length=1, max_length=MAX_CELL_TEXT_CHARS)]


class ConditionDto(_Strict):
    column: ColumnName
    op: Literal["eq", "ne", "contains", "gt", "ge", "lt", "le", "blank", "not_blank"]
    value: CellText | None = None

    @model_validator(mode="after")
    def _value_matches_op(self):
        if (self.op in ("blank", "not_blank")) != (self.value is None):
            raise ValueError("value")
        return self


class TrimStep(_Strict):
    op: Literal["trim"]
    columns: Literal["all"] | Annotated[list[ColumnName], Field(min_length=1, max_length=MAX_COLUMNS)]


class CaseStep(_Strict):
    op: Literal["case"]
    column: ColumnName
    style: Literal["upper", "lower", "title"]


class FillBlanksStep(_Strict):
    model_config = ConfigDict(extra="forbid", strict=True, populate_by_name=False)
    op: Literal["fill_blanks"]
    column: ColumnName
    with_: Literal["value", "previous", "next"] = Field(alias="with")
    value: CellText | None = None

    @model_validator(mode="after")
    def _value_only_for_value(self):
        if (self.with_ == "value") != (self.value is not None):
            raise ValueError("value")
        return self


class ReplaceStep(_Strict):
    op: Literal["replace"]
    column: ColumnName
    find: FindText
    replace: CellText
    pattern: StrictBool = False


class SplitStep(_Strict):
    op: Literal["split"]
    column: ColumnName
    at: Literal["first_space", "every_space", "comma", "text"]
    text: Annotated[str, StringConstraints(min_length=1, max_length=MAX_SPLIT_TEXT_CHARS)] | None = None
    into: list[ColumnName] = Field(min_length=engine.MIN_SPLIT_COLUMNS, max_length=engine.MAX_SPLIT_COLUMNS)

    @model_validator(mode="after")
    def _text_only_for_text(self):
        if (self.at == "text") != (self.text is not None):
            raise ValueError("text")
        return self


class MergeStep(_Strict):
    op: Literal["merge"]
    columns: list[ColumnName] = Field(min_length=engine.MIN_MERGE_COLUMNS, max_length=engine.MAX_MERGE_COLUMNS)
    separator: Annotated[str, StringConstraints(max_length=MAX_SEPARATOR_CHARS)] = ""
    into: ColumnName


class ChangeTypeStep(_Strict):
    op: Literal["change_type"]
    column: ColumnName
    to: Literal["text", "number", "date"]
    date_format: Literal["auto", "dmy", "mdy", "ymd"] = "auto"


class RenameStep(_Strict):
    op: Literal["rename"]
    column: ColumnName
    to: ColumnName


class DeleteStep(_Strict):
    op: Literal["delete"]
    column: ColumnName


class DedupeStep(_Strict):
    op: Literal["dedupe"]
    keys: list[ColumnName] | None = Field(default=None, min_length=1, max_length=MAX_COLUMNS)


class KeepFilteredStep(_Strict):
    op: Literal["keep_filtered"]
    filter: list[ConditionDto] = Field(min_length=1, max_length=engine.MAX_FILTERS)


class SortStep(_Strict):
    op: Literal["sort"]
    column: ColumnName
    direction: Literal["asc", "desc"]


StepDto = Annotated[
    Union[TrimStep, CaseStep, FillBlanksStep, ReplaceStep, SplitStep, MergeStep, ChangeTypeStep, RenameStep, DeleteStep, DedupeStep, KeepFilteredStep, SortStep],
    Field(discriminator="op"),
]
RuleBound = StrictInt | StrictFloat | Annotated[str, StringConstraints(min_length=1, max_length=32)]


class RuleDto(_Strict):
    column: ColumnName
    kind: Literal["required", "unique", "number_range", "date_range", "length", "one_of", "email", "url", "phone", "pattern"]
    min: RuleBound | None = None
    max: RuleBound | None = None
    values: list[Annotated[str, StringConstraints(max_length=MAX_ONE_OF_VALUE_CHARS)]] | None = Field(default=None, min_length=1, max_length=engine.MAX_ONE_OF_VALUES)
    pattern: Annotated[str, StringConstraints(min_length=1, max_length=engine.MAX_PATTERN_CHARS)] | None = None


class SortDto(_Strict):
    column: ColumnName
    direction: Literal["asc", "desc"]


class StepsRequest(_Strict):
    steps: list[StepDto] = Field(default_factory=list, max_length=engine.MAX_STEPS)


class ViewRequest(StepsRequest):
    filter: list[ConditionDto] | None = Field(default=None, max_length=engine.MAX_FILTERS)
    sort: SortDto | None = None
    highlight: Literal["none", "duplicates", "blanks", "rule_failures"] = "none"
    duplicate_keys: list[ColumnName] | None = Field(default=None, min_length=1, max_length=MAX_COLUMNS)
    rules: list[RuleDto] | None = Field(default=None, max_length=engine.MAX_RULES)
    offset: StrictInt = Field(default=0, ge=0, le=FileConverterEngine.MAX_TABULAR_ROWS)
    limit: StrictInt = Field(default=engine.MAX_VIEW_LIMIT, ge=1, le=engine.MAX_VIEW_LIMIT)


class RuleCheckRequest(StepsRequest):
    rules: list[RuleDto] = Field(min_length=1, max_length=engine.MAX_RULES)


class ChartValue(_Strict):
    agg: Literal["sum", "count", "mean"]
    column: ColumnName | None = None


class ChartRequest(StepsRequest):
    filter: list[ConditionDto] | None = Field(default=None, max_length=engine.MAX_FILTERS)
    kind: Literal["bar", "line"]
    group_by: ColumnName
    value: ChartValue


class ExportRequest(StepsRequest):
    filter: list[ConditionDto] | None = Field(default=None, max_length=engine.MAX_FILTERS)
    sort: SortDto | None = None
    target_format: Literal[engine.TARGET_FORMATS]  # type: ignore[valid-type]
    null_token: Annotated[str, StringConstraints(min_length=1, max_length=MAX_NULL_TOKEN_CHARS)] | None = None


class ColumnSummary(BaseModel):
    name: str
    type: Literal["text", "number", "date"]


class DataTable(BaseModel):
    id: str
    name: str
    columns: list[ColumnSummary]
    row_count: int


class ColumnStats(ColumnSummary):
    blank: int
    distinct: int


class Marks(BaseModel):
    duplicates: int
    blanks: int
    rule_failures: int | None


class TableView(BaseModel):
    columns: list[ColumnStats]
    rows: list[list[str | None]] = Field(max_length=engine.MAX_VIEW_LIMIT)
    row_numbers: list[int] = Field(max_length=engine.MAX_VIEW_LIMIT)
    total_rows: int
    matching_rows: int
    offset: int
    step_counts: list[int]
    step_failures: list[int]
    marks: Marks


class ColumnProfile(ColumnStats):
    min: str | None
    max: str | None
    mean: str | None = None
    top: str | None
    top_count: int


class TableProfile(BaseModel):
    columns: list[ColumnProfile]


class RuleResult(BaseModel):
    index: int
    failing: int


class RuleCheck(BaseModel):
    rules: list[RuleResult]
    failing_rows: list[int] = Field(max_length=engine.MAX_FAILING_ROWS)
    total_failing: int


class ChartPoint(BaseModel):
    label: str
    value: float


class ChartOther(BaseModel):
    groups: int
    value: float


class TableChart(BaseModel):
    series: list[ChartPoint] = Field(max_length=engine.CHART_MAX_BARS)
    other: ChartOther | None


def _steps(body: StepsRequest) -> list:
    return [engine.step_from_mapping(step.model_dump(by_alias=True)) for step in body.steps]


def _conditions(items: list[ConditionDto] | None):
    return [engine.condition_from_mapping(item.model_dump()) for item in items] if items else None


def _sort(item: SortDto | None):
    return (item.column, item.direction) if item is not None else None


def _rules(items: list[RuleDto] | None):
    return [engine.rule_from_mapping(item.model_dump()) for item in items] if items else None


def _describe(table_id: str, name: str, table: engine.Table) -> dict:
    columns = [{"name": column, "type": engine.column_type(table, i)} for i, column in enumerate(table.columns)]
    return {"id": table_id, "name": name, "columns": columns, "row_count": len(table.rows)}


def _derived(table_id: str, steps: list):
    store = engine.STORE
    stored = store.get(table_id)
    return stored, store.derived(table_id, steps)


router = APIRouter(prefix=PREFIX, route_class=_DataTableRoute)
ERRORS_404_422 = {404: {"description": "table_expired"}, 422: {"description": "invalid request"}}


@router.post("", status_code=201, response_model=DataTable, responses={413: {"description": "too large"}, 415: {"description": "unsupported_type"}, 422: {"description": "file_invalid"}})
async def create_data_table(
    file: UploadFile = File(...),
    sheet_name: str | None = Form(default=None, min_length=1, max_length=MAX_SHEET_NAME_CHARS),
    null_token: str | None = Form(default=None, min_length=1, max_length=MAX_NULL_TOKEN_CHARS),
):
    name = os.path.basename((file.filename or "data.csv").replace("\\", "/"))[:MAX_FILE_NAME_CHARS] or "data.csv"
    source_ext = os.path.splitext(name)[1].lstrip(".").lower()
    if source_ext not in engine.SOURCE_FORMATS:
        return _error(415, "unsupported_type")
    content = await read_api_upload(file)
    table = await run_in_threadpool(engine.load_table, content, source_ext, sheet_name, null_token)
    table_id = engine.STORE.add(name, table)
    return JSONResponse(status_code=201, content=_describe(table_id, name, table), headers={"Location": f"{PREFIX}/{table_id}"})


@router.get("/{table_id}", response_model=DataTable, responses={404: {"description": "table_expired"}})
def read_data_table(table_id: str):
    stored = engine.STORE.get(table_id)
    return _describe(table_id, stored.name, stored.table)


@router.delete("/{table_id}", status_code=204)
def delete_data_table(table_id: str) -> Response:
    engine.STORE.delete(table_id)
    return Response(status_code=204)


@router.post("/{table_id}/views", response_model=TableView, responses=ERRORS_404_422)
def create_table_view(table_id: str, body: ViewRequest) -> dict:
    steps = _steps(body)
    stored, applied = _derived(table_id, steps)
    return engine.view(
        stored.table, steps, filter=_conditions(body.filter), sort=_sort(body.sort), highlight=body.highlight,
        duplicate_keys=body.duplicate_keys, rules=_rules(body.rules), offset=body.offset, limit=body.limit, applied=applied,
    )


@router.post("/{table_id}/profiles", response_model=TableProfile, response_model_exclude_none=False, responses=ERRORS_404_422)
def create_table_profile(table_id: str, body: StepsRequest) -> dict:
    steps = _steps(body)
    stored, applied = _derived(table_id, steps)
    return engine.profile(stored.table, steps, applied=applied)


@router.post("/{table_id}/rule-checks", response_model=RuleCheck, responses=ERRORS_404_422)
def create_rule_check(table_id: str, body: RuleCheckRequest) -> dict:
    steps = _steps(body)
    rules = _rules(body.rules)
    stored, applied = _derived(table_id, steps)
    return engine.rule_check(stored.table, steps, rules, applied=applied)


@router.post("/{table_id}/charts", response_model=TableChart, responses=ERRORS_404_422)
def create_table_chart(table_id: str, body: ChartRequest) -> dict:
    steps = _steps(body)
    stored, applied = _derived(table_id, steps)
    return engine.chart(
        stored.table, steps, kind=body.kind, group_by=body.group_by, agg=body.value.agg,
        column=body.value.column, filter=_conditions(body.filter), applied=applied,
    )


@router.post("/{table_id}/exports", responses={200: {"content": {"application/octet-stream": {}}, "description": "Converted table"}, **ERRORS_404_422})
def create_table_export(table_id: str, body: ExportRequest) -> Response:
    steps = _steps(body)
    stored, applied = _derived(table_id, steps)
    content, mime, ext = engine.export(
        stored.table, steps, target_format=body.target_format, filter=_conditions(body.filter),
        sort=_sort(body.sort), null_token=body.null_token, applied=applied,
    )
    stem = os.path.splitext(stored.name)[0] or "table"
    return Response(content=content, media_type=mime, headers={"Content-Disposition": content_disposition_attachment(f"{stem}.{ext}")})
