"""Intel Mac support: the release, tool search and update-check answers on each architecture."""

import io
import json
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

import app as api
from officekit.engines.engine_comms import CommsEngine
from officekit.engines.engine_platform_features import UnavailableFeature, load_platform_features

client = TestClient(api.app)
GOOD_SHA = "827F4A0365E4656AB9997B3CF917195379EA43455767437DC20FEA82D7374920"
OTHER_SHA = "0" * 63 + "1"
ARM_URL = "https://officekit.app/download/OfficeKit_1.0.1_aarch64.dmg"
INTEL_URL = "https://officekit.app/download/OfficeKit_1.0.1_x64.dmg"
MANIFEST_URL = "https://officekit.app/releases/latest.json"


def intel_features():
    return load_platform_features("x86_64")


@pytest.fixture
def manifest_env(monkeypatch):
    monkeypatch.setenv("OFFICEKIT_APP_VERSION", "1.0.0")
    monkeypatch.setenv("OFFICEKIT_RELEASE_MANIFEST_URL", MANIFEST_URL)


def check(manifest, machine):
    with patch("officekit.engines.engine_comms.urlopen", return_value=io.BytesIO(json.dumps(manifest).encode("utf-8"))):
        return CommsEngine.check_for_updates(machine=machine)


def manifest_with(installers=None, **extra):
    manifest = {
        "version": "1.0.1", "release_notes": "Notes", "download_url": ARM_URL,
        "sha256": GOOD_SHA, "size": 1000, **extra,
    }
    if installers is not None:
        manifest["installers"] = installers
    return manifest


# ---- /api/release -------------------------------------------------------------------------------------------

def test_release_lists_the_masked_features_on_intel():
    with patch.object(api, "PLATFORM_FEATURES", intel_features()):
        body = client.get("/api/release").json()
    assert [feature["id"] for feature in body["unavailable_features"]] == [
        "dictation", "meeting_notes", "speech_coach", "neural_speech_models", "hardware_sensors", "rapidocr",
    ]
    assert body["unavailable_features"][0] == {
        "id": "dictation", "label": "Dictation", "tool_ids": ["voice_transcription"],
    }
    assert {"profile", "tool_ids", "version", "edition"} <= set(body)


def test_release_lists_nothing_on_apple_silicon():
    with patch.object(api, "PLATFORM_FEATURES", ()):
        assert client.get("/api/release").json()["unavailable_features"] == []


# ---- /api/tools/search --------------------------------------------------------------------------------------

def test_search_marks_masked_tools_and_keeps_them_in_the_results_on_intel():
    with patch.object(api, "PLATFORM_FEATURES", intel_features()):
        everything = client.get("/api/tools/search").json()["tools"]
        dictation = client.get("/api/tools/search", params={"q": "dictation"}).json()["tools"]
    marked = {tool["id"] for tool in everything if tool["unavailable"]}
    assert marked == {"voice_transcription", "meeting_notes", "speech_coach"}
    assert all(tool["unavailable"] is False for tool in everything if tool["id"] not in marked)
    assert "voice_transcription" in {tool["id"] for tool in dictation}
    assert next(tool for tool in dictation if tool["id"] == "voice_transcription")["unavailable"] is True


def test_search_marks_nothing_on_apple_silicon():
    with patch.object(api, "PLATFORM_FEATURES", ()):
        tools = client.get("/api/tools/search").json()["tools"]
    assert tools and all(tool["unavailable"] is False for tool in tools)


def test_engine_search_marks_the_tool_ids_it_is_given():
    results = CommsEngine.search_tools("coach", unavailable_tool_ids=frozenset({"speech_coach"}))
    assert next(tool for tool in results if tool["id"] == "speech_coach")["unavailable"] is True
    assert all(tool["unavailable"] is False for tool in CommsEngine.search_tools("coach"))


def test_private_beta_search_still_filters_to_the_release_list_on_intel():
    from officekit.engines.engine_release_profile import load_release_profile

    beta = load_release_profile({"OFFICEKIT_RELEASE_PROFILE": "private-beta"})
    with patch.object(api, "RELEASE_PROFILE", beta), patch.object(api, "PLATFORM_FEATURES", intel_features()):
        ids = {tool["id"] for tool in client.get("/api/tools/search").json()["tools"]}
    assert ids == set(beta.tool_ids)


# ---- update check -------------------------------------------------------------------------------------------

def test_apple_silicon_keeps_reading_the_top_level_installer(manifest_env):
    manifest = manifest_with(installers={"x86_64": {"download_url": INTEL_URL, "sha256": OTHER_SHA, "size": 2000}})
    for machine in ("arm64", "aarch64"):
        result = check(manifest, machine)
        assert result["download_url"] == ARM_URL
        assert (result["download_sha256"], result["download_size"]) == (GOOD_SHA.lower(), 1000)


def test_intel_reads_only_its_own_installer(manifest_env):
    manifest = manifest_with(installers={"x86_64": {"download_url": INTEL_URL, "sha256": OTHER_SHA, "size": 2000}})
    result = check(manifest, "x86_64")
    assert result["status"] == "update_available"
    assert result["download_url"] == INTEL_URL
    assert (result["download_sha256"], result["download_size"]) == (OTHER_SHA, 2000)


@pytest.mark.parametrize("installers", [
    None,
    {},
    {"arm64": {"download_url": ARM_URL, "sha256": GOOD_SHA, "size": 1}},
    {"x86_64": None},
    {"x86_64": []},
    {"x86_64": {}},
    {"x86_64": {"download_url": "http://officekit.app/get/x64.dmg", "sha256": OTHER_SHA, "size": 5}},
    {"x86_64": {"download_url": "https://attacker.example/x64.dmg", "sha256": OTHER_SHA, "size": 5}},
    {"x86_64": {"download_url": 5, "sha256": OTHER_SHA, "size": 5}},
    {"x86_64": {"download_url": INTEL_URL}},
    {"x86_64": {"download_url": INTEL_URL, "sha256": OTHER_SHA}},
    {"x86_64": {"download_url": INTEL_URL, "size": 5}},
    {"x86_64": {"download_url": INTEL_URL, "sha256": "abc", "size": 5}},
    {"x86_64": {"download_url": INTEL_URL, "sha256": OTHER_SHA, "size": 0}},
    {"x86_64": {"download_url": INTEL_URL, "sha256": OTHER_SHA, "size": True}},
    {"x86_64": {"download_url": INTEL_URL, "sha256": OTHER_SHA, "size": 1_500_000_001}},
    {"x86_64": {"download_url": INTEL_URL, "sha256": OTHER_SHA, "size": 5, "extra": 1}},
    "x86_64",
    [],
])
def test_intel_never_falls_back_to_the_apple_silicon_installer(manifest_env, installers):
    result = check(manifest_with(installers=installers), "x86_64")
    assert result["status"] == "unavailable"
    assert result["download_url"] is None
    assert result["download_sha256"] is None and result["download_size"] is None
    assert result["update_available"] is False


def test_intel_reports_up_to_date_when_the_manifest_is_not_newer(manifest_env, monkeypatch):
    monkeypatch.setenv("OFFICEKIT_APP_VERSION", "1.0.1")
    manifest = manifest_with(installers={"x86_64": {"download_url": INTEL_URL, "sha256": OTHER_SHA, "size": 2000}})
    result = check(manifest, "x86_64")
    assert result["status"] == "up_to_date"
    assert result["update_available"] is False


def test_the_default_machine_is_this_computers(manifest_env):
    import platform

    manifest = manifest_with(installers={"x86_64": {"download_url": INTEL_URL, "sha256": OTHER_SHA, "size": 2000}})
    with patch("officekit.engines.engine_comms.urlopen", return_value=io.BytesIO(json.dumps(manifest).encode("utf-8"))):
        result = CommsEngine.check_for_updates()
    expected = INTEL_URL if platform.machine().lower() == "x86_64" else ARM_URL
    assert result["download_url"] == expected


def test_feature_dataclass_is_hashable_and_detached():
    feature = UnavailableFeature("a", "A", ("x",))
    assert hash(feature) == hash(UnavailableFeature("a", "A", ("x",)))
    payload = feature.payload()
    payload["tool_ids"].append("y")
    assert feature.tool_ids == ("x",)
