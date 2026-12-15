"""Shared fixtures for the Python test suite."""

import os

import pytest

# The suite drives the app in process with no desktop shell, so it opts out of the bearer token
# (a missing token otherwise fails closed). Set before app.py is imported.
os.environ.setdefault("OFFICEKIT_DEV_NOAUTH", "1")

from officekit.engines.engine_license_gate import GATE_STATE

# One hour is the longest lifetime the sidecar accepts over the wire; the whole suite runs well inside it.
TEST_ENTITLEMENT_SECONDS = 3600


# pytest names a parametrized test after its raw value, and `-v` prints that name. Two 4 MB inputs made two
# 4 MB log lines, and the macOS CI runner hung until the job's limit (2026-12-14).
MAX_PARAMETER_ID = 100


def pytest_make_parametrize_id(config, val, argname):
    if isinstance(val, (str, bytes)) and len(val) > MAX_PARAMETER_ID:
        return f"{argname}-{len(val)}-long"
    return None


@pytest.fixture(autouse=True, scope="session")
def session_entitlement():
    """Cover class- and module-level setup that calls the API before any per-test fixture runs."""
    GATE_STATE.install("paid", [], TEST_ENTITLEMENT_SECONDS)
    yield
    GATE_STATE.clear()


@pytest.fixture(autouse=True)
def isolated_agent_session(tmp_path_factory, monkeypatch):
    """Keep every test off the developer's real agent session and log. With OfficeKit open, a real
    `~/.officekit/agent-session.json` would send in-process agent tests to the installed app."""
    directory = tmp_path_factory.mktemp("agent")
    monkeypatch.setenv("OFFICEKIT_AGENT_SESSION", str(directory / "agent-session.json"))
    monkeypatch.setenv("OFFICEKIT_AGENT_LOG", str(directory / "agent.log"))
    return directory


@pytest.fixture(autouse=True)
def no_spotlight_lookups(request, monkeypatch):
    """Storage checks on fixture homes never ask the real Spotlight (`mdls`, up to 10 s a call under load).
    Tests of the lookup itself call `spotlight_last_used` with their own runner."""
    if "storage" not in request.node.nodeid and "trash" not in request.node.nodeid:
        return
    from officekit.engines import engine_storage_cleaner
    real = engine_storage_cleaner.spotlight_last_used
    monkeypatch.setattr(engine_storage_cleaner, "spotlight_last_used",
                        lambda paths, runner=None: real(paths, runner=runner) if runner else {})


@pytest.fixture(autouse=True)
def installed_entitlement():
    """Paid routes need a live entitlement; install one through the real state object.

    The gate itself is never bypassed: tests that exercise the locked state clear the same
    state object (see test_license_gate_unittest.py). Reinstalled per test so a test that clears
    or expires the state cannot leak into the next one.
    """
    GATE_STATE.install("paid", [], TEST_ENTITLEMENT_SECONDS)
    yield GATE_STATE
    GATE_STATE.clear()
