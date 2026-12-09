"""The masked-feature table: what an Intel Mac cannot run, read once at start."""

import json
from pathlib import Path

import pytest

from officekit.engines.engine_comms import TOOL_REGISTRY
from officekit.engines.engine_platform_features import (
    MAX_UNAVAILABLE_FEATURES,
    UnavailableFeature,
    load_platform_features,
)

TABLE_PATH = Path(__file__).resolve().parents[1] / "platform-features.json"
VALID = {"x86_64": {"unavailable": [{"id": "dictation", "label": "Dictation", "tool_ids": ["voice_transcription"]}]}}


def test_intel_gets_the_listed_features_and_apple_silicon_gets_none():
    features = load_platform_features("x86_64", document=VALID)
    assert features == (UnavailableFeature(id="dictation", label="Dictation", tool_ids=("voice_transcription",)),)
    assert load_platform_features("arm64", document=VALID) == ()
    assert load_platform_features("aarch64", document=VALID) == ()
    assert load_platform_features("", document=VALID) == ()


def test_the_shipped_table_lists_exactly_the_six_masked_features():
    document = json.loads(TABLE_PATH.read_text(encoding="utf-8"))
    features = load_platform_features("x86_64", document=document)
    assert [feature.id for feature in features] == [
        "dictation", "meeting_notes", "speech_coach", "neural_speech_models", "hardware_sensors", "rapidocr",
    ]
    assert set(document) == {"x86_64"}


def test_every_masked_tool_id_is_a_real_catalogue_tool():
    document = json.loads(TABLE_PATH.read_text(encoding="utf-8"))
    known = {tool["id"] for tool in TOOL_REGISTRY}
    masked = {tool_id for feature in load_platform_features("x86_64", document=document) for tool_id in feature.tool_ids}
    assert masked == {"voice_transcription", "meeting_notes", "speech_coach"}
    assert masked <= known


def test_the_default_load_reads_the_shipped_file():
    assert len(load_platform_features("x86_64")) == 6
    assert load_platform_features("arm64") == ()


@pytest.mark.parametrize("document", [
    [],
    "text",
    0,
    {},
    {"arm64": {"unavailable": []}},
    {"x86_64": []},
    {"x86_64": {}},
    {"x86_64": {"unavailable": "no"}},
    {"x86_64": {"unavailable": [], "extra": 1}},
    {"x86_64": {"unavailable": [{"id": "Bad Id", "label": "x", "tool_ids": []}]}},
    {"x86_64": {"unavailable": [{"id": "ok", "label": "", "tool_ids": []}]}},
    {"x86_64": {"unavailable": [{"id": "ok", "label": "x" * 81, "tool_ids": []}]}},
    {"x86_64": {"unavailable": [{"id": "ok", "label": 5, "tool_ids": []}]}},
    {"x86_64": {"unavailable": [{"id": "ok", "label": "x", "tool_ids": "a"}]}},
    {"x86_64": {"unavailable": [{"id": "ok", "label": "x", "tool_ids": ["A-b"]}]}},
    {"x86_64": {"unavailable": [{"id": "ok", "label": "x", "tool_ids": ["a", "a"]}]}},
    {"x86_64": {"unavailable": [{"id": "ok", "label": "x", "tool_ids": [], "extra": 1}]}},
    {"x86_64": {"unavailable": [{"id": "ok", "label": "x"}]}},
    {"x86_64": {"unavailable": ["ok"]}},
    {"x86_64": {"unavailable": [
        {"id": "ok", "label": "x", "tool_ids": []}, {"id": "ok", "label": "y", "tool_ids": []},
    ]}},
    {"x86_64": {"unavailable": [
        {"id": f"f{index}", "label": "x", "tool_ids": []} for index in range(MAX_UNAVAILABLE_FEATURES + 1)
    ]}},
])
def test_an_invalid_table_stops_the_start(document):
    with pytest.raises(ValueError, match="platform feature table"):
        load_platform_features("x86_64", document=document)


def test_a_missing_file_stops_the_start(tmp_path):
    with pytest.raises(ValueError, match="platform feature table"):
        load_platform_features("x86_64", path=tmp_path / "absent.json")


def test_a_file_that_is_not_json_stops_the_start(tmp_path):
    broken = tmp_path / "platform-features.json"
    broken.write_text("{not json", encoding="utf-8")
    with pytest.raises(ValueError, match="platform feature table"):
        load_platform_features("x86_64", path=broken)


def test_an_invalid_table_is_refused_even_on_apple_silicon():
    with pytest.raises(ValueError, match="platform feature table"):
        load_platform_features("arm64", document={"x86_64": []})


def test_the_default_machine_is_this_computers():
    import platform

    expected = 6 if platform.machine().lower() == "x86_64" else 0
    assert len(load_platform_features()) == expected
