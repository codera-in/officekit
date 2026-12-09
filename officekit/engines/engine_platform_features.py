"""The masked-feature table: what this Mac's processor cannot run, read once at start.

The same file is embedded in the desktop shell, so the app and its backend agree on what is off.
A missing or invalid table stops the start, as an invalid release profile does."""

from dataclasses import dataclass
import json
from pathlib import Path
import platform
import re

MAX_UNAVAILABLE_FEATURES = 20
MAX_LABEL_LENGTH = 80
MAX_TOOL_IDS_PER_FEATURE = 20
INTEL_MACHINE = "x86_64"
_IDENTIFIER = re.compile(r"[a-z][a-z0-9_]{0,63}")
_TABLE_PATH = Path(__file__).resolve().parents[2] / "platform-features.json"
_INVALID = "Invalid OfficeKit platform feature table"


@dataclass(frozen=True)
class UnavailableFeature:
    id: str
    label: str
    tool_ids: tuple[str, ...]

    def payload(self) -> dict:
        return {"id": self.id, "label": self.label, "tool_ids": list(self.tool_ids)}


def _is_identifier(value) -> bool:
    return isinstance(value, str) and _IDENTIFIER.fullmatch(value) is not None


def _parse_feature(row) -> UnavailableFeature:
    if not isinstance(row, dict) or set(row) != {"id", "label", "tool_ids"}:
        raise ValueError(_INVALID)
    identifier, label, tool_ids = row["id"], row["label"], row["tool_ids"]
    if (
        not _is_identifier(identifier)
        or not isinstance(label, str) or not 1 <= len(label) <= MAX_LABEL_LENGTH
        or not isinstance(tool_ids, list) or len(tool_ids) > MAX_TOOL_IDS_PER_FEATURE
        or not all(_is_identifier(tool_id) for tool_id in tool_ids)
        or len(set(tool_ids)) != len(tool_ids)
    ):
        raise ValueError(_INVALID)
    return UnavailableFeature(identifier, label, tuple(tool_ids))


def _parse_table(document) -> tuple[UnavailableFeature, ...]:
    """Validate the whole table, whatever this machine is, and return the Intel list."""
    if not isinstance(document, dict) or set(document) != {INTEL_MACHINE}:
        raise ValueError(_INVALID)
    entry = document[INTEL_MACHINE]
    if not isinstance(entry, dict) or set(entry) != {"unavailable"}:
        raise ValueError(_INVALID)
    rows = entry["unavailable"]
    if not isinstance(rows, list) or len(rows) > MAX_UNAVAILABLE_FEATURES:
        raise ValueError(_INVALID)
    features = tuple(_parse_feature(row) for row in rows)
    if len({feature.id for feature in features}) != len(features):
        raise ValueError(_INVALID)
    return features


def load_platform_features(machine: str | None = None, document=None, path: Path | None = None) -> tuple[UnavailableFeature, ...]:
    """Features that cannot run on `machine` (default: this computer); empty on Apple Silicon."""
    if document is None:
        try:
            document = json.loads((path or _TABLE_PATH).read_text(encoding="utf-8"))
        except (OSError, ValueError) as error:
            raise ValueError(_INVALID) from error
    features = _parse_table(document)
    name = (platform.machine() if machine is None else machine).lower()
    return features if name == INTEL_MACHINE else ()
