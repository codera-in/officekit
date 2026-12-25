"""In-memory data tables for the CSV workbench (Spreadsheet & data converter › Clean & explore).

A table is read once by the converter's bounded reader (64 MiB, 50,000 rows, 256 columns,
250,000 cells) with every cell kept as text, and held in process memory only: at most
``MAX_DATA_TABLES`` tables, each dropped after ``DATA_TABLE_IDLE_S`` seconds idle, all gone
when the app quits. Nothing is written to disk.

Every derived result (view, profile, rule check, chart, export) is a pure function of the
original table and the client's ordered ``steps``. ``change_type`` is the only step that rewrites
cell text; detected column types are for display, filters, sorting and rules only, so leading
zeros and date text never change on their own. Errors carry no cell contents.
"""

from __future__ import annotations

import datetime as _dt
import hashlib
import json
import math
import threading
import time
import uuid
from collections import Counter, OrderedDict
from dataclasses import asdict, dataclass, field
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
from typing import Callable, Literal, Sequence

import regex

from officekit.engines.engine_conversion_errors import ConversionInputError
from officekit.engines.engine_file_converter import FileConverterEngine
from officekit.engines.engine_patterns import (  # noqa: F401 - PatternInvalid/PatternTimeout re-exported
    MAX_PATTERN_CHARS,
    PATTERN_TIMEOUT_S,
    PHONE_MAX_DIGITS,
    PHONE_MIN_DIGITS,
    OutputTooLong,
    PatternBudget,
    PatternInvalid,
    PatternTimeout,
    compile_pattern,
)

MAX_DATA_TABLES = 3
DATA_TABLE_IDLE_S = 1_800
MAX_STEPS = 50
MAX_FILTERS = 10
MAX_RULES = 50
MAX_VIEW_LIMIT = 500
MAX_FAILING_ROWS = 1_000
CHART_MAX_BARS = 12
MAX_SPLIT_COLUMNS = 10
MIN_SPLIT_COLUMNS = 2
MAX_MERGE_COLUMNS = 5
MIN_MERGE_COLUMNS = 2
MAX_ONE_OF_VALUES = 200
MEAN_DECIMALS = Decimal("0.000001")
MAX_NUMBER_EXPONENT = 100
# Digits enough to quantize the largest accepted number to MEAN_DECIMALS.
MEAN_PRECISION = 2 * MAX_NUMBER_EXPONENT
# Replace steps: a cell may not grow past this (a longer source cell may only keep its length or
# shrink), and one request may add at most MAX_REPLACE_GROWTH_CHARS across the whole table.
MAX_CELL_TEXT_CHARS = 4_096
MAX_REPLACE_GROWTH_CHARS = 16 * 1024 * 1024
BLANK_LABEL = "(blank)"
DERIVED_CACHE_ENTRIES = 8
SOURCE_FORMATS = frozenset({"csv", "txt", "tsv", "tab", "xlsx", "xls", "json", "yaml", "yml"})
# Delimited sources are read as text, so no cell can hold a nested JSON/YAML value.
TEXT_SOURCE_FORMATS = frozenset({"csv", "txt", "tsv", "tab"})
TARGET_FORMATS = ("csv", "tsv", "xlsx", "json", "yaml", "html", "sql")
COLUMN_TYPES = ("text", "number", "date")

NUMERIC_TEXT = regex.compile(r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?")
GROUPED_NUMBER = regex.compile(r"[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?")
LEADING_ZERO_INTEGER = regex.compile(r"[+-]?0\d+")
ISO_DATE = regex.compile(r"(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?")
YMD_SLASH = regex.compile(r"(\d{4})/(\d{1,2})/(\d{1,2})")
DAY_MONTH_YEAR = regex.compile(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})")
NAMED_MONTH_FORMATS = ("%d %b %Y", "%d %B %Y", "%b %d, %Y", "%B %d, %Y", "%d-%b-%Y")
EMAIL_SHAPE = regex.compile(r"[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+")
URL_SHAPE = regex.compile(r"https?://[^\s/?#]+\.[^\s/?#]+(?:[/?#]\S*)?", regex.IGNORECASE)
PHONE_SHAPE = regex.compile(r"\+?[\d\s().-]+")

DateOrder = Literal["auto", "dmy", "mdy", "ymd"]


class DataTableInputError(ValueError):
    """A request names an invalid option or exceeds a limit. Carries no cell contents."""

    code = "invalid_request"


class ColumnInvalid(DataTableInputError):
    """A step, filter or rule names a column that is missing, or a new name already in use."""

    code = "column_invalid"


class TableExpired(LookupError):
    """The table id is unknown or the table was dropped (idle, evicted or app restarted)."""

    code = "table_expired"


class NotNumeric(DataTableInputError):
    code = "not_numeric"


# ---------------------------------------------------------------- table model


@dataclass(frozen=True)
class Table:
    """Column names, rows of ``str | None`` cells and each row's original 1-based number."""

    columns: tuple[str, ...]
    rows: list[tuple]
    row_ids: list[int]

    def index(self, column: str) -> int:
        try:
            return self.columns.index(column)
        except ValueError:
            raise ColumnInvalid("column_invalid") from None


def is_blank(value) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _cell_text(value):
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        if not math.isfinite(value):
            return None
        return str(int(value)) if value.is_integer() else repr(value)
    if isinstance(value, (int, Decimal)):
        return str(value)
    if isinstance(value, _dt.datetime):
        if value != value:  # pandas NaT
            return None
        return value.date().isoformat() if value.time() == _dt.time() and value.tzinfo is None else value.isoformat()
    if isinstance(value, (_dt.date, _dt.time)):
        return value.isoformat()
    try:
        import pandas as pd

        if pd.isna(value):
            return None
    except (TypeError, ValueError):
        pass
    return str(value)


def _unique_names(names: Sequence) -> tuple[str, ...]:
    result: list[str] = []
    used: set[str] = set()
    for position, raw in enumerate(names, 1):
        name = str(raw).strip() if raw is not None else ""
        if not name or name.startswith("Unnamed: "):
            name = f"column_{position}"
        candidate, suffix = name, 2
        while candidate in used:
            candidate = f"{name}_{suffix}"
            suffix += 1
        used.add(candidate)
        result.append(candidate)
    return tuple(result)


def load_table(content: bytes, source_ext: str, sheet_name: str | None = None, null_token: str | None = None) -> Table:
    """Read a file with the converter's bounded reader; every cell becomes text or ``None``."""
    source_ext = (source_ext or "").lower().lstrip(".")
    if source_ext not in SOURCE_FORMATS:
        raise ConversionInputError()
    frame = FileConverterEngine.read_table(content, source_ext, sheet_name=sheet_name, null_token=null_token, infer_types=False)
    if source_ext not in TEXT_SOURCE_FORMATS:
        frame = FileConverterEngine._serialize_nested_tabular_values(frame)
    if len(frame.columns) == 0:
        raise ConversionInputError()
    columns = _unique_names(list(frame.columns))
    rows = [tuple(_cell_text(value) for value in record) for record in frame.itertuples(index=False, name=None)]
    return Table(columns, rows, list(range(1, len(rows) + 1)))


# ---------------------------------------------------------------- typed values


def as_number(value) -> Decimal | None:
    if not isinstance(value, str):
        return None
    text = value.strip()
    if GROUPED_NUMBER.fullmatch(text):
        text = text.replace(",", "")
    elif not NUMERIC_TEXT.fullmatch(text):
        return None
    try:
        number = Decimal(text)
    except InvalidOperation:  # pragma: no cover - the shapes above are valid decimals
        return None
    if not number.is_finite() or abs(number.adjusted()) > MAX_NUMBER_EXPONENT:
        return None
    return number


def canonical_number(number: Decimal) -> str:
    text = format(number.normalize(), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return "0" if text in ("-0", "") else text


def as_date(value, order: DateOrder = "auto") -> _dt.date | None:
    if not isinstance(value, str):
        return None
    text = value.strip()
    try:
        match = ISO_DATE.fullmatch(text)
        if match:
            return _dt.date(int(match[1]), int(match[2]), int(match[3]))
        match = YMD_SLASH.fullmatch(text)
        if match:
            return _dt.date(int(match[1]), int(match[2]), int(match[3]))
        match = DAY_MONTH_YEAR.fullmatch(text)
        if match:
            if order == "ymd":
                return None
            first, second, year = int(match[1]), int(match[2]), int(match[3])
            day, month = (second, first) if order == "mdy" else (first, second)
            return _dt.date(year, month, day)
    except ValueError:
        return None
    for pattern in NAMED_MONTH_FORMATS:
        try:
            return _dt.datetime.strptime(text, pattern).date()
        except ValueError:
            continue
    return None


def column_type(frame: Table, position: int) -> str:
    populated = [row[position] for row in frame.rows if not is_blank(row[position])]
    if not populated:
        return "text"
    stripped = [value.strip() for value in populated]
    # "number" promises that ``as_number`` (used by sort, profile and chart) accepts every cell.
    if all(as_number(value) is not None and not LEADING_ZERO_INTEGER.fullmatch(value.replace(",", "")) for value in stripped):
        return "number"
    if all(as_date(value) is not None for value in stripped):
        return "date"
    return "text"


def _typed_key(kind: str) -> Callable:
    if kind == "number":
        return as_number
    if kind == "date":
        return as_date
    return lambda value: value.strip().casefold() if isinstance(value, str) else None


# ---------------------------------------------------------------- patterns


def _compile(pattern: str):
    """Compile a cell pattern (VERSION1 syntax); one ``PatternBudget`` per request runs it."""
    if not isinstance(pattern, str) or not pattern or len(pattern) > MAX_PATTERN_CHARS:
        raise DataTableInputError("pattern")
    return compile_pattern(pattern, regex.VERSION1)


# ---------------------------------------------------------------- conditions and rules


@dataclass(frozen=True)
class Condition:
    column: str
    op: Literal["eq", "ne", "contains", "gt", "ge", "lt", "le", "blank", "not_blank"]
    value: str | None = None


CONDITION_OPS = frozenset({"eq", "ne", "contains", "gt", "ge", "lt", "le", "blank", "not_blank"})
VALUE_FREE_OPS = frozenset({"blank", "not_blank"})


def condition_from_mapping(data) -> Condition:
    if not isinstance(data, dict) or data.get("op") not in CONDITION_OPS or not isinstance(data.get("column"), str):
        raise DataTableInputError("condition")
    value = data.get("value")
    if data["op"] not in VALUE_FREE_OPS and not isinstance(value, str):
        raise DataTableInputError("condition")
    return Condition(data["column"], data["op"], value if isinstance(value, str) else None)


def _condition_test(frame: Table, condition: Condition) -> Callable[[tuple], bool]:
    position = frame.index(condition.column)
    op = condition.op
    if op == "blank":
        return lambda row: is_blank(row[position])
    if op == "not_blank":
        return lambda row: not is_blank(row[position])
    wanted = condition.value or ""
    folded = wanted.strip().casefold()
    if op in ("eq", "ne"):
        equal = lambda row: (row[position] or "").strip().casefold() == folded  # noqa: E731
        return equal if op == "eq" else (lambda row: not equal(row))
    if op == "contains":
        return lambda row: folded in (row[position] or "").casefold()
    number, day = as_number(wanted), as_date(wanted)
    if number is not None:
        key, target = as_number, number
    elif day is not None:
        key, target = as_date, day
    else:
        key, target = _typed_key("text"), folded
    compare = {"gt": lambda a: a > target, "ge": lambda a: a >= target, "lt": lambda a: a < target, "le": lambda a: a <= target}[op]

    def test(row):
        if is_blank(row[position]):
            return False
        typed = key(row[position])
        return typed is not None and compare(typed)

    return test


def filter_rows(frame: Table, conditions: Sequence[Condition] | None) -> Table:
    if not conditions:
        return frame
    if len(conditions) > MAX_FILTERS:
        raise DataTableInputError("filters")
    tests = [_condition_test(frame, condition) for condition in conditions]
    keep = [i for i, row in enumerate(frame.rows) if all(test(row) for test in tests)]
    return Table(frame.columns, [frame.rows[i] for i in keep], [frame.row_ids[i] for i in keep])


def sort_rows(frame: Table, column: str, direction: str) -> Table:
    if direction not in ("asc", "desc"):
        raise DataTableInputError("direction")
    position = frame.index(column)
    key = _typed_key(column_type(frame, position))
    keyed = [(key(row[position]) if not is_blank(row[position]) else None, i) for i, row in enumerate(frame.rows)]
    present = [item for item in keyed if item[0] is not None]
    missing = [item for item in keyed if item[0] is None]
    present.sort(key=lambda item: item[0], reverse=direction == "desc")
    order = [i for _, i in present + missing]
    return Table(frame.columns, [frame.rows[i] for i in order], [frame.row_ids[i] for i in order])


RULE_KINDS = frozenset({"required", "unique", "number_range", "date_range", "length", "one_of", "email", "url", "phone", "pattern"})


@dataclass(frozen=True)
class Rule:
    column: str
    kind: str
    min: float | int | str | None = None
    max: float | int | str | None = None
    values: tuple[str, ...] | None = None
    pattern: str | None = None


def _is_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def rule_from_mapping(data) -> Rule:
    if not isinstance(data, dict) or data.get("kind") not in RULE_KINDS or not isinstance(data.get("column"), str):
        raise DataTableInputError("rule")
    kind, low, high = data["kind"], data.get("min"), data.get("max")
    values, pattern = data.get("values"), data.get("pattern")
    if kind in ("number_range", "length"):
        if (low is None and high is None) or any(v is not None and not _is_number(v) for v in (low, high)):
            raise DataTableInputError("rule")
        if kind == "length" and any(v is not None and (v < 0 or int(v) != v) for v in (low, high)):
            raise DataTableInputError("rule")
    elif kind == "date_range":
        if (low is None and high is None) or any(v is not None and (not isinstance(v, str) or as_date(v) is None) for v in (low, high)):
            raise DataTableInputError("rule")
    if kind in ("number_range", "length", "date_range") and low is not None and high is not None:
        lower, upper = (as_date(low), as_date(high)) if kind == "date_range" else (low, high)
        if lower > upper:
            raise DataTableInputError("rule")
    if kind == "one_of":
        if not isinstance(values, (list, tuple)) or not 1 <= len(values) <= MAX_ONE_OF_VALUES or not all(isinstance(v, str) for v in values):
            raise DataTableInputError("rule")
        values = tuple(values)
    else:
        values = None
    if kind == "pattern":
        if not isinstance(pattern, str) or not pattern:
            raise DataTableInputError("rule")
    else:
        pattern = None
    if kind not in ("number_range", "length", "date_range"):
        low = high = None
    return Rule(data["column"], kind, low, high, values, pattern)


def _phone_like(text: str) -> bool:
    digits = sum(character.isdigit() for character in text)
    return bool(PHONE_SHAPE.fullmatch(text)) and PHONE_MIN_DIGITS <= digits <= PHONE_MAX_DIGITS


def _rule_failures(frame: Table, rule: Rule, patterns: PatternBudget) -> list[int]:
    """Row positions (0-based, in ``frame``) that fail ``rule``. Blank cells only fail ``required``."""
    position = frame.index(rule.column)
    cells = [row[position] for row in frame.rows]
    if rule.kind == "required":
        return [i for i, value in enumerate(cells) if is_blank(value)]
    if rule.kind == "unique":
        counts = Counter(value.strip() for value in cells if not is_blank(value))
        return [i for i, value in enumerate(cells) if not is_blank(value) and counts[value.strip()] > 1]
    if rule.kind == "pattern":
        compiled = _compile(rule.pattern)
        return [i for i, value in enumerate(cells) if not is_blank(value) and patterns.call(compiled.fullmatch, value.strip()) is None]

    def bounded(typed, low, high):
        return typed is not None and (low is None or typed >= low) and (high is None or typed <= high)

    if rule.kind == "number_range":
        low = Decimal(str(rule.min)) if rule.min is not None else None
        high = Decimal(str(rule.max)) if rule.max is not None else None
        check = lambda text: bounded(as_number(text), low, high)  # noqa: E731
    elif rule.kind == "date_range":
        low, high = as_date(rule.min) if rule.min else None, as_date(rule.max) if rule.max else None
        check = lambda text: bounded(as_date(text), low, high)  # noqa: E731
    elif rule.kind == "length":
        check = lambda text: bounded(len(text), rule.min, rule.max)  # noqa: E731
    elif rule.kind == "one_of":
        allowed = {value.strip().casefold() for value in rule.values}
        check = lambda text: text.casefold() in allowed  # noqa: E731
    elif rule.kind == "email":
        check = lambda text: EMAIL_SHAPE.fullmatch(text) is not None  # noqa: E731
    elif rule.kind == "url":
        check = lambda text: URL_SHAPE.fullmatch(text) is not None  # noqa: E731
    else:
        check = _phone_like
    return [i for i, value in enumerate(cells) if not is_blank(value) and not check(value.strip())]


# ---------------------------------------------------------------- steps


@dataclass(frozen=True)
class Trim:
    columns: tuple[str, ...] | Literal["all"]
    op: Literal["trim"] = "trim"


@dataclass(frozen=True)
class Case:
    column: str
    style: Literal["upper", "lower", "title"]
    op: Literal["case"] = "case"


@dataclass(frozen=True)
class FillBlanks:
    column: str
    with_: Literal["value", "previous", "next"]
    value: str | None = None
    op: Literal["fill_blanks"] = "fill_blanks"


@dataclass(frozen=True)
class Replace:
    column: str
    find: str
    replace: str
    pattern: bool = False
    op: Literal["replace"] = "replace"


@dataclass(frozen=True)
class Split:
    column: str
    at: Literal["first_space", "every_space", "comma", "text"]
    into: tuple[str, ...]
    text: str | None = None
    op: Literal["split"] = "split"


@dataclass(frozen=True)
class Merge:
    columns: tuple[str, ...]
    separator: str
    into: str
    op: Literal["merge"] = "merge"


@dataclass(frozen=True)
class ChangeType:
    column: str
    to: Literal["text", "number", "date"]
    date_format: DateOrder = "auto"
    op: Literal["change_type"] = "change_type"


@dataclass(frozen=True)
class Rename:
    column: str
    to: str
    op: Literal["rename"] = "rename"


@dataclass(frozen=True)
class Delete:
    column: str
    op: Literal["delete"] = "delete"


@dataclass(frozen=True)
class Dedupe:
    keys: tuple[str, ...] | None = None
    op: Literal["dedupe"] = "dedupe"


@dataclass(frozen=True)
class KeepFiltered:
    filter: tuple[Condition, ...] = field(default_factory=tuple)
    op: Literal["keep_filtered"] = "keep_filtered"


@dataclass(frozen=True)
class Sort:
    column: str
    direction: Literal["asc", "desc"]
    op: Literal["sort"] = "sort"


Step = Trim | Case | FillBlanks | Replace | Split | Merge | ChangeType | Rename | Delete | Dedupe | KeepFiltered | Sort


def _strings(value, low: int, high: int) -> tuple[str, ...]:
    if not isinstance(value, (list, tuple)) or not low <= len(value) <= high or not all(isinstance(v, str) and v for v in value):
        raise DataTableInputError("step")
    return tuple(value)


def step_from_mapping(data) -> Step:
    """Build a typed step from a validated request mapping (``with`` may arrive as ``with_``)."""
    if not isinstance(data, dict):
        raise DataTableInputError("step")
    op = data.get("op")
    try:
        if op == "trim":
            columns = data.get("columns")
            return Trim(columns if columns == "all" else _strings(columns, 1, 256))
        if op == "case":
            if data["style"] not in ("upper", "lower", "title"):
                raise DataTableInputError("step")
            return Case(data["column"], data["style"])
        if op == "fill_blanks":
            mode = data.get("with", data.get("with_"))
            if mode not in ("value", "previous", "next") or (mode == "value" and not isinstance(data.get("value"), str)):
                raise DataTableInputError("step")
            return FillBlanks(data["column"], mode, data.get("value") if mode == "value" else None)
        if op == "replace":
            if not isinstance(data["find"], str) or not data["find"] or not isinstance(data["replace"], str):
                raise DataTableInputError("step")
            return Replace(data["column"], data["find"], data["replace"], bool(data.get("pattern", False)))
        if op == "split":
            at = data["at"]
            if at not in ("first_space", "every_space", "comma", "text") or (at == "text" and not data.get("text")):
                raise DataTableInputError("step")
            into = _strings(data["into"], MIN_SPLIT_COLUMNS, MAX_SPLIT_COLUMNS)
            if at == "first_space" and len(into) != MIN_SPLIT_COLUMNS:
                raise DataTableInputError("step")
            return Split(data["column"], at, into, data.get("text") if at == "text" else None)
        if op == "merge":
            if not isinstance(data.get("separator", ""), str) or not isinstance(data["into"], str) or not data["into"]:
                raise DataTableInputError("step")
            return Merge(_strings(data["columns"], MIN_MERGE_COLUMNS, MAX_MERGE_COLUMNS), data.get("separator", ""), data["into"])
        if op == "change_type":
            if data["to"] not in COLUMN_TYPES or data.get("date_format", "auto") not in ("auto", "dmy", "mdy", "ymd"):
                raise DataTableInputError("step")
            return ChangeType(data["column"], data["to"], data.get("date_format") or "auto")
        if op == "rename":
            if not isinstance(data["to"], str) or not data["to"]:
                raise DataTableInputError("step")
            return Rename(data["column"], data["to"])
        if op == "delete":
            return Delete(data["column"])
        if op == "dedupe":
            keys = data.get("keys")
            return Dedupe(None if keys is None else _strings(keys, 1, 256))
        if op == "keep_filtered":
            conditions = data.get("filter")
            if not isinstance(conditions, (list, tuple)) or not 1 <= len(conditions) <= MAX_FILTERS:
                raise DataTableInputError("step")
            return KeepFiltered(tuple(condition_from_mapping(c) for c in conditions))
        if op == "sort":
            if data["direction"] not in ("asc", "desc"):
                raise DataTableInputError("step")
            return Sort(data["column"], data["direction"])
    except (KeyError, TypeError):
        raise DataTableInputError("step") from None
    raise DataTableInputError("step")


def _map_column(frame: Table, column: str, change: Callable) -> tuple[Table, int]:
    position = frame.index(column)
    rows, changed = [], 0
    for row in frame.rows:
        value = change(row[position])
        if value != row[position]:
            changed += 1
            row = row[:position] + (value,) + row[position + 1:]
        rows.append(row)
    return Table(frame.columns, rows, frame.row_ids), changed


def _new_names(frame: Table, names: Sequence[str], freed: Sequence[str]) -> None:
    taken = set(frame.columns) - set(freed)
    if len(set(names)) != len(names) or taken & set(names):
        raise ColumnInvalid("column_invalid")


def _apply_split(frame: Table, step: Split) -> tuple[Table, int]:
    position = frame.index(step.column)
    _new_names(frame, step.into, [step.column])
    parts_wanted = len(step.into)

    def pieces(value):
        if value is None:
            return [None] * parts_wanted
        if step.at == "first_space":
            parts = value.strip().split(None, 1)
        elif step.at == "every_space":
            parts = value.strip().split(None, parts_wanted - 1)
        elif step.at == "comma":
            parts = [part.strip() for part in value.split(",", parts_wanted - 1)]
        else:
            parts = value.split(step.text, parts_wanted - 1)
        return parts + [""] * (parts_wanted - len(parts))

    rows = [row[:position] + tuple(pieces(row[position])) + row[position + 1:] for row in frame.rows]
    columns = frame.columns[:position] + step.into + frame.columns[position + 1:]
    changed = sum(1 for row in frame.rows if not is_blank(row[position]))
    return Table(columns, rows, frame.row_ids), changed


def _apply_merge(frame: Table, step: Merge) -> tuple[Table, int]:
    positions = [frame.index(column) for column in step.columns]
    if len(set(positions)) != len(positions):
        raise ColumnInvalid("column_invalid")
    _new_names(frame, [step.into], step.columns)
    first = min(positions)
    dropped = set(positions)
    rows = []
    for row in frame.rows:
        merged = step.separator.join(row[p] for p in positions if not is_blank(row[p]))
        rows.append(tuple(merged if i == first else value for i, value in enumerate(row) if i == first or i not in dropped))
    columns = tuple(step.into if i == first else name for i, name in enumerate(frame.columns) if i == first or i not in dropped)
    return Table(columns, rows, frame.row_ids), len(rows)


def _apply_change_type(frame: Table, step: ChangeType) -> tuple[Table, int, int]:
    if step.to == "text":
        frame.index(step.column)
        return frame, 0, 0
    failures = 0

    def convert(value):
        nonlocal failures
        if is_blank(value):
            return value
        if step.to == "number":
            number = as_number(value)
            converted = canonical_number(number) if number is not None else None
        else:
            day = as_date(value, step.date_format)
            converted = day.isoformat() if day is not None else None
        if converted is None:
            failures += 1
            return value
        return converted

    result, changed = _map_column(frame, step.column, convert)
    return result, changed, failures


def _duplicate_groups(frame: Table, keys: Sequence[str] | None) -> list[list[int]]:
    """Positions of rows that are the same on ``keys`` (every column when ``None``), one list per group, first row first."""
    positions = [frame.index(key) for key in keys] if keys else list(range(len(frame.columns)))
    groups: dict[tuple, list[int]] = {}
    for i, row in enumerate(frame.rows):
        groups.setdefault(tuple("" if is_blank(row[p]) else row[p] for p in positions), []).append(i)
    return [group for group in groups.values() if len(group) > 1]


def _dedupe_positions(frame: Table, keys: Sequence[str] | None) -> list[int]:
    """Positions of rows that repeat an earlier row on ``keys``: the ones a dedupe step removes."""
    return sorted(i for group in _duplicate_groups(frame, keys) for i in group[1:])


def _keep(frame: Table, keep: Sequence[int]) -> Table:
    return Table(frame.columns, [frame.rows[i] for i in keep], [frame.row_ids[i] for i in keep])


class ReplaceBudget:
    """Bounds what replace steps build: one per request, shared by every replace step."""

    def __init__(self):
        self.grown = 0

    def replace(self, value: str, step: Replace, compiled, patterns: PatternBudget) -> str:
        limit = max(MAX_CELL_TEXT_CHARS, len(value))
        if compiled is not None:
            try:
                result = patterns.sub(compiled, step.replace, value, limit)
            except OutputTooLong:
                raise DataTableInputError("replace_result") from None
        else:
            # The length is known before the string is built.
            if len(value) + value.count(step.find) * (len(step.replace) - len(step.find)) > limit:
                raise DataTableInputError("replace_result")
            result = value.replace(step.find, step.replace)
        self.add(len(result) - len(value))
        return result

    def add(self, characters: int) -> None:
        """Count what a step writes into the table, replaced or filled."""
        self.grown += max(0, characters)
        if self.grown > MAX_REPLACE_GROWTH_CHARS:
            raise DataTableInputError("replace_result")


def _apply_one(frame: Table, step: Step, patterns: PatternBudget, replacements: ReplaceBudget) -> tuple[Table, int, int]:
    if isinstance(step, Trim):
        positions = range(len(frame.columns)) if step.columns == "all" else [frame.index(c) for c in step.columns]
        targets = set(positions)
        rows, changed = [], 0
        for row in frame.rows:
            new = tuple(value.strip() if i in targets and isinstance(value, str) else value for i, value in enumerate(row))
            changed += new != row
            rows.append(new)
        return Table(frame.columns, rows, frame.row_ids), changed, 0
    if isinstance(step, Case):
        style = {"upper": str.upper, "lower": str.lower, "title": str.title}[step.style]
        return (*_map_column(frame, step.column, lambda v: style(v) if isinstance(v, str) else v), 0)
    if isinstance(step, FillBlanks):
        position = frame.index(step.column)
        cells = [row[position] for row in frame.rows]
        filled = list(cells)
        if step.with_ == "value":
            filled = [step.value if is_blank(v) else v for v in cells]
        else:
            order = range(len(cells)) if step.with_ == "previous" else range(len(cells) - 1, -1, -1)
            last = None
            for i in order:
                if is_blank(cells[i]):
                    if last is not None:
                        filled[i] = last
                else:
                    last = cells[i]
        replacements.add(sum(len(new) for old, new in zip(cells, filled) if is_blank(old) and isinstance(new, str)))
        iterator = iter(filled)
        return (*_map_column(frame, step.column, lambda _value: next(iterator)), 0)
    if isinstance(step, Replace):
        compiled = _compile(step.find) if step.pattern else None
        change = lambda v: replacements.replace(v, step, compiled, patterns) if isinstance(v, str) else v  # noqa: E731
        return (*_map_column(frame, step.column, change), 0)
    if isinstance(step, Split):
        return (*_apply_split(frame, step), 0)
    if isinstance(step, Merge):
        return (*_apply_merge(frame, step), 0)
    if isinstance(step, ChangeType):
        return _apply_change_type(frame, step)
    if isinstance(step, Rename):
        position = frame.index(step.column)
        _new_names(frame, [step.to], [step.column])
        columns = frame.columns[:position] + (step.to,) + frame.columns[position + 1:]
        return Table(columns, frame.rows, frame.row_ids), 0, 0
    if isinstance(step, Delete):
        position = frame.index(step.column)
        columns = frame.columns[:position] + frame.columns[position + 1:]
        if not columns:
            raise ColumnInvalid("column_invalid")
        rows = [row[:position] + row[position + 1:] for row in frame.rows]
        return Table(columns, rows, frame.row_ids), len(rows), 0
    if isinstance(step, Dedupe):
        repeats = set(_dedupe_positions(frame, step.keys))
        return _keep(frame, [i for i in range(len(frame.rows)) if i not in repeats]), len(repeats), 0
    if isinstance(step, KeepFiltered):
        kept = filter_rows(frame, step.filter)
        return kept, len(frame.rows) - len(kept.rows), 0
    if isinstance(step, Sort):
        ordered = sort_rows(frame, step.column, step.direction)
        moved = sum(1 for before, after in zip(frame.row_ids, ordered.row_ids) if before != after)
        return ordered, moved, 0
    raise DataTableInputError("step")  # pragma: no cover - step_from_mapping only builds known steps


def apply_steps(source: Table, steps: Sequence[Step], pattern_timeout_s: float | None = None) -> tuple[Table, list[int], list[int]]:
    """Replay ``steps`` on a copy of ``source``; return the table, changed rows and failures per step."""
    if len(steps) > MAX_STEPS:
        raise DataTableInputError("steps")
    patterns = PatternBudget(PATTERN_TIMEOUT_S if pattern_timeout_s is None else pattern_timeout_s)
    replacements = ReplaceBudget()
    frame, counts, failures = source, [], []
    for step in steps:
        frame, changed, failed = _apply_one(frame, step, patterns, replacements)
        counts.append(changed)
        failures.append(failed)
    return frame, counts, failures


def steps_key(steps: Sequence[Step]) -> str:
    payload = json.dumps([asdict(step) for step in steps], sort_keys=True, ensure_ascii=False, default=list)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


class Derived:
    """A table after the client's steps, plus whole-table results kept for later requests.

    The store keeps one per table, keyed by the steps, so a new step list starts afresh. Column
    stats, blank and duplicate marks, rule failures and filtered or sorted views are computed on
    first use and reused, so scrolling a view only slices.
    """

    def __init__(self, table: Table, counts: list[int], failures: list[int]):
        self.table = table
        self.counts = counts
        self.failures = failures
        self._lock = threading.Lock()
        self._memo: dict[str, OrderedDict] = {}

    def _remember(self, kind: str, key, compute: Callable):
        with self._lock:
            entries = self._memo.setdefault(kind, OrderedDict())
            if key in entries:
                entries.move_to_end(key)
                return entries[key]
        value = compute()
        with self._lock:
            entries[key] = value
            while len(entries) > DERIVED_CACHE_ENTRIES:
                entries.popitem(last=False)
        return value

    def column_stats(self) -> list[dict]:
        return self._remember("stats", None, lambda: _column_stats(self.table))

    def blanks(self) -> set[int]:
        rows = self.table.rows
        return self._remember("blanks", None, lambda: {i for i, row in enumerate(rows) if any(is_blank(value) for value in row)})

    def duplicates(self, keys: Sequence[str] | None) -> set[int]:
        return self._remember("duplicates", tuple(keys) if keys else None, lambda: set(_dedupe_positions(self.table, keys)))

    def rule_failures(self, rules: Sequence[Rule]) -> tuple[list[int], set[int]]:
        if len(rules) > MAX_RULES:
            raise DataTableInputError("rules")
        return self._remember("rules", tuple(rules), lambda: _check_rules(self.table, rules, PatternBudget(PATTERN_TIMEOUT_S)))

    def shown(self, key, compute: Callable[[], Table]) -> Table:
        return self._remember("views", key, compute)


def derive(source: Table, steps: Sequence[Step], pattern_timeout_s: float | None = None) -> Derived:
    """``apply_steps`` wrapped for the derived results (the store caches one per steps)."""
    return Derived(*apply_steps(source, steps, pattern_timeout_s))


# ---------------------------------------------------------------- store


@dataclass
class StoredTable:
    name: str
    table: Table
    last_used: float
    cache: tuple[str, Derived] | None = None


class TableStore:
    """Process-memory store: LRU beyond ``MAX_DATA_TABLES``, expiry after ``DATA_TABLE_IDLE_S`` idle."""

    def __init__(self, clock: Callable[[], float] = time.monotonic, max_tables: int = MAX_DATA_TABLES, idle_s: float = DATA_TABLE_IDLE_S):
        self._clock = clock
        self._max_tables = max_tables
        self._idle_s = idle_s
        self._tables: OrderedDict[str, StoredTable] = OrderedDict()
        self._lock = threading.Lock()

    def __len__(self) -> int:
        with self._lock:
            self._purge(self._clock())
            return len(self._tables)

    def holds(self) -> list[tuple[str, float]]:
        with self._lock:
            now = self._clock()
            self._purge(now)
            return [("data-table", self._idle_s - (now - stored.last_used)) for stored in self._tables.values()]

    def _purge(self, now: float) -> None:
        for table_id in [k for k, v in self._tables.items() if now - v.last_used >= self._idle_s]:
            del self._tables[table_id]

    def add(self, name: str, table: Table) -> str:
        with self._lock:
            now = self._clock()
            self._purge(now)
            table_id = str(uuid.uuid4())
            self._tables[table_id] = StoredTable(name, table, now)
            while len(self._tables) > self._max_tables:
                self._tables.popitem(last=False)
            return table_id

    def get(self, table_id: str) -> StoredTable:
        with self._lock:
            now = self._clock()
            self._purge(now)
            stored = self._tables.get(table_id)
            if stored is None:
                raise TableExpired("table_expired")
            stored.last_used = now
            self._tables.move_to_end(table_id)
            return stored

    def derived(self, table_id: str, steps: Sequence[Step]) -> tuple[StoredTable, Derived]:
        """The stored table and its ``Derived`` for ``steps`` (reused while the steps are unchanged)."""
        stored = self.get(table_id)
        key = steps_key(steps)
        cached = stored.cache
        if cached is not None and cached[0] == key:
            return stored, cached[1]
        result = derive(stored.table, steps)
        with self._lock:
            stored.cache = (key, result)
        return stored, result

    def delete(self, table_id: str) -> None:
        with self._lock:
            self._tables.pop(table_id, None)

    def clear(self) -> None:
        with self._lock:
            self._tables.clear()


# ---------------------------------------------------------------- derived results


def _column_stats(frame: Table) -> list[dict]:
    stats = []
    for position, name in enumerate(frame.columns):
        cells = [row[position] for row in frame.rows]
        populated = [value for value in cells if not is_blank(value)]
        stats.append({"name": name, "type": column_type(frame, position), "blank": len(cells) - len(populated), "distinct": len(set(populated))})
    return stats


def _check_rules(frame: Table, rules: Sequence[Rule], patterns: PatternBudget) -> tuple[list[int], set[int]]:
    if len(rules) > MAX_RULES:
        raise DataTableInputError("rules")
    per_rule, failing = [], set()
    for rule in rules:
        positions = _rule_failures(frame, rule, patterns)
        per_rule.append(len(positions))
        failing.update(positions)
    return per_rule, failing


def view(
    applied: Derived,
    *,
    filter: Sequence[Condition] | None = None,
    sort: tuple[str, str] | None = None,
    highlight: str = "none",
    duplicate_keys: Sequence[str] | None = None,
    rules: Sequence[Rule] | None = None,
    offset: int = 0,
    limit: int = MAX_VIEW_LIMIT,
) -> dict:
    if not isinstance(offset, int) or offset < 0 or not isinstance(limit, int) or not 1 <= limit <= MAX_VIEW_LIMIT:
        raise DataTableInputError("page")
    if highlight not in ("none", "duplicates", "blanks", "rule_failures") or (highlight == "rule_failures" and not rules):
        raise DataTableInputError("highlight")
    frame = applied.table
    duplicates = applied.duplicates(duplicate_keys)
    blanks = applied.blanks()
    rule_failing = applied.rule_failures(rules)[1] if rules else None
    marked = {"blanks": blanks, "rule_failures": rule_failing}.get(highlight)

    def shown_rows() -> Table:
        if highlight == "duplicates":  # whole groups, so the row that stays is seen beside the ones that go
            shown = _keep(frame, [i for group in _duplicate_groups(frame, duplicate_keys) for i in group])
        else:
            shown = _keep(frame, sorted(marked)) if marked is not None else frame
        shown = filter_rows(shown, filter)
        return sort_rows(shown, sort[0], sort[1]) if sort is not None else shown

    view_key = (highlight, tuple(duplicate_keys or ()), tuple(rules or ()), tuple(filter or ()), sort)
    shown = applied.shown(view_key, shown_rows)
    page = slice(offset, offset + limit)
    repeats = {frame.row_ids[i] for i in duplicates} if highlight == "duplicates" else set()
    return {
        "columns": applied.column_stats(),
        "rows": [list(row) for row in shown.rows[page]],
        "row_numbers": shown.row_ids[page],
        "duplicate_rows": [number for number in shown.row_ids[page] if number in repeats],
        "total_rows": len(frame.rows),
        "matching_rows": len(shown.rows),
        "offset": offset,
        "step_counts": applied.counts,
        "step_failures": applied.failures,
        "marks": {"duplicates": len(duplicates), "blanks": len(blanks), "rule_failures": None if rule_failing is None else len(rule_failing)},
    }


def _mean_text(numbers: Sequence[Decimal]) -> str:
    # The default 28-digit context cannot quantize large values.
    with localcontext(prec=MEAN_PRECISION):
        mean = sum(numbers, Decimal(0)) / len(numbers)
        return canonical_number(mean.quantize(MEAN_DECIMALS, rounding=ROUND_HALF_UP))


def profile(applied: Derived) -> dict:
    frame = applied.table
    columns = []
    for stats, position in zip(applied.column_stats(), range(len(frame.columns))):
        populated = [row[position].strip() for row in frame.rows if not is_blank(row[position])]
        key = _typed_key(stats["type"])
        entry = dict(stats)
        if populated:
            ordered = sorted(populated, key=key)
            entry["min"], entry["max"] = ordered[0], ordered[-1]
            top, top_count = Counter(populated).most_common(1)[0]
            entry["top"], entry["top_count"] = top, top_count
        else:
            entry.update({"min": None, "max": None, "top": None, "top_count": 0})
        if stats["type"] == "number" and populated:
            numbers = [as_number(value) for value in populated]
            entry["mean"] = _mean_text(numbers)
        columns.append(entry)
    return {"columns": columns}


def rule_check(applied: Derived, rules: Sequence[Rule]) -> dict:
    if not rules:
        raise DataTableInputError("rules")
    frame = applied.table
    per_rule, failing = applied.rule_failures(rules)
    ordered = sorted(failing)
    return {
        "rules": [{"index": index, "failing": count} for index, count in enumerate(per_rule)],
        "failing_rows": [frame.row_ids[i] for i in ordered[:MAX_FAILING_ROWS]],
        "total_failing": len(ordered),
    }


def chart(
    applied: Derived,
    *,
    kind: str,
    group_by: str,
    agg: str,
    column: str | None = None,
    filter: Sequence[Condition] | None = None,
) -> dict:
    if kind not in ("bar", "line") or agg not in ("sum", "count", "mean") or (agg != "count" and not column):
        raise DataTableInputError("chart")
    frame = filter_rows(applied.table, filter)
    group_position = frame.index(group_by)
    value_position = frame.index(column) if agg != "count" else None
    groups: dict[str, list[Decimal]] = {}
    for row in frame.rows:
        label = BLANK_LABEL if is_blank(row[group_position]) else row[group_position].strip()
        bucket = groups.setdefault(label, [])
        if value_position is None:
            bucket.append(Decimal(1))
            continue
        cell = row[value_position]
        if is_blank(cell):
            continue
        number = as_number(cell)
        if number is None:
            raise NotNumeric("not_numeric")
        bucket.append(number)

    def total(values: list[Decimal]) -> Decimal:
        if agg == "mean":
            return sum(values, Decimal(0)) / len(values) if values else Decimal(0)
        return sum(values, Decimal(0))

    ranked = sorted(groups.items(), key=lambda item: total(item[1]), reverse=True)
    kept, rest = ranked[:CHART_MAX_BARS], ranked[CHART_MAX_BARS:]
    label_type = column_type(Table(("label",), [(label,) for label, _ in kept], list(range(len(kept)))), 0)
    if kind == "line" or label_type == "date":  # days read in order, whatever their size
        key = _typed_key(label_type)
        kept.sort(key=lambda item: (item[0] == BLANK_LABEL, key(item[0]) if item[0] != BLANK_LABEL else 0))
    other = None
    if rest:
        pooled = [value for _, values in rest for value in values]
        other = {"groups": len(rest), "value": float(total(pooled))}
    return {"series": [{"label": label, "value": float(total(values))} for label, values in kept], "other": other}


def to_dataframe(frame: Table):
    import pandas as pd

    return pd.DataFrame(frame.rows, columns=list(frame.columns), dtype=object)


def export(
    applied: Derived,
    *,
    target_format: str,
    filter: Sequence[Condition] | None = None,
    sort: tuple[str, str] | None = None,
    null_token: str | None = None,
) -> tuple[bytes, str, str]:
    target = (target_format or "").lower()
    if target not in TARGET_FORMATS:
        raise ConversionInputError()
    frame = filter_rows(applied.table, filter)
    if sort is not None:
        frame = sort_rows(frame, sort[0], sort[1])
    # Every cell is text or None (see ``load_table``), so no nested value needs serialising.
    content, mime = FileConverterEngine.write_table(to_dataframe(frame), target, null_token=null_token, all_text=True)
    return content, mime, target


STORE = TableStore()
