"""Agent CLI / MCP reach the running app: licence errors are readable, the session file is safe,
the agent token only opens agent routes, and calls are logged without file contents."""

import asyncio
import io
import json
import os
import socket
import subprocess
import sys
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app as app_module
from officekit.mcp import agent_log, session
from officekit.mcp.cli import run
from officekit.mcp.server import OfficeKitMcpServer
from tests.mcp_server_unittest import write_pdf

REPO = Path(__file__).resolve().parents[1]
TOKEN = "a" * 43


def environment(tmp_path, **extra):
    allowed = tmp_path / "in"
    allowed.mkdir(exist_ok=True)
    return allowed, {
        "OFFICEKIT_MCP_ALLOWED_DIRS": str(allowed),
        "OFFICEKIT_MCP_OUTPUT_DIR": str(tmp_path / "out"),
        "OFFICEKIT_AGENT_SESSION": str(tmp_path / "session.json"),
        "OFFICEKIT_AGENT_LOG": str(tmp_path / "agent.log"),
        "OFFICEKIT_AGENT_SETTINGS": str(tmp_path / "no-settings.json"),
        **extra,
    }


def invoke(argv, env):
    out, err = io.StringIO(), io.StringIO()
    return run(argv, env, out, err), out.getvalue(), err.getvalue()


# --- The reported bug: a licence 403 printed as "HTTP 403: None" -------------------------------

def test_cli_without_a_licence_says_why_instead_of_none(tmp_path, installed_entitlement):
    installed_entitlement.clear()
    allowed, env = environment(tmp_path)
    pdf = allowed / "t.pdf"
    write_pdf(pdf, ["hello"])
    code, out, err = invoke(["call", "pdf", "text", "--file", str(pdf)], env)
    assert code == 1 and out == ""
    assert "None" not in err
    assert "licence" in err.lower() and "open officekit" in err.lower()


def test_mcp_without_a_licence_says_why_instead_of_none(tmp_path, installed_entitlement):
    installed_entitlement.clear()
    allowed, env = environment(tmp_path)
    pdf = allowed / "t.pdf"
    write_pdf(pdf, ["hello"])
    result = asyncio.run(OfficeKitMcpServer(env).call_tool("officekit_pdf", {"action": "text", "file": str(pdf)}))
    assert result["isError"] and "licence" in result["content"][0]["text"].lower()


def test_error_envelopes_and_plain_details_are_both_rendered(tmp_path):
    _, env = environment(tmp_path)
    code, _, err = invoke(["call", "calc", "loan-emi", "--params", json.dumps({"principal": -1})], env)
    assert code == 1 and err.startswith("HTTP 422: ") and "None" not in err


# --- Session file ------------------------------------------------------------------------------

def test_session_file_round_trips_with_owner_only_permissions(tmp_path):
    _, env = environment(tmp_path)
    path = session.write_session(51234, TOKEN, env)
    assert path.stat().st_mode & 0o777 == 0o600
    assert session.load_session(env) == {"port": 51234, "token": TOKEN}


@pytest.mark.parametrize("document", [
    {"version": 2, "port": 1, "token": TOKEN},
    {"version": 1, "port": 0, "token": TOKEN},
    {"version": 1, "port": 70000, "token": TOKEN},
    {"version": 1, "port": True, "token": TOKEN},
    {"version": 1, "port": 80, "token": "short"},
    {"version": 1, "port": 80, "token": "x" * 40 + " "},
    ["not", "an", "object"],
])
def test_malformed_sessions_are_ignored(tmp_path, document):
    _, env = environment(tmp_path)
    path = Path(env["OFFICEKIT_AGENT_SESSION"])
    path.write_text(json.dumps(document))
    path.chmod(0o600)
    assert session.load_session(env) is None


def test_missing_unparseable_or_shared_session_files_are_ignored(tmp_path):
    _, env = environment(tmp_path)
    assert session.load_session(env) is None
    path = session.write_session(51234, TOKEN, env)
    path.chmod(0o644)
    assert session.load_session(env) is None
    path.chmod(0o600)
    path.write_text("{nope")
    assert session.load_session(env) is None


def test_a_symlinked_session_file_is_ignored(tmp_path):
    _, env = environment(tmp_path)
    real = tmp_path / "real.json"
    real.write_text(json.dumps({"version": 1, "port": 80, "token": TOKEN}))
    real.chmod(0o600)
    Path(env["OFFICEKIT_AGENT_SESSION"]).symlink_to(real)
    assert session.load_session(env) is None


def test_remove_session_keeps_a_newer_launchs_file(tmp_path):
    _, env = environment(tmp_path)
    session.write_session(51234, "b" * 43, env)
    session.remove_session(TOKEN, env)
    assert session.load_session(env) is not None
    session.remove_session("b" * 43, env)
    assert not Path(env["OFFICEKIT_AGENT_SESSION"]).exists()


def test_write_session_refuses_bad_values(tmp_path):
    _, env = environment(tmp_path)
    with pytest.raises(ValueError):
        session.write_session(0, TOKEN, env)
    with pytest.raises(ValueError):
        session.write_session(80, "short", env)


# --- Agent token on the API --------------------------------------------------------------------

@pytest.fixture
def token_protected_app(monkeypatch):
    monkeypatch.setattr(app_module, "API_AUTH_TOKEN", "d" * 43)
    monkeypatch.setattr(app_module, "AGENT_AUTH_TOKEN", TOKEN)
    return TestClient(app_module.app)


def test_agent_token_opens_agent_routes_only(token_protected_app):
    body = {"principal": 100000, "annual_interest_rate": 8, "tenure_years": 5}
    agent = {"Authorization": f"Bearer {TOKEN}"}
    assert token_protected_app.post("/api/calculator/loan-emi", json=body, headers=agent).status_code == 200
    # Not an agent route: the agent token must not open the rest of the API.
    assert token_protected_app.get("/api/license/status", headers=agent).status_code == 401
    assert token_protected_app.post("/api/calculator/loan-emi", json=body).status_code == 401
    wrong = {"Authorization": "Bearer " + "z" * 43}
    assert token_protected_app.post("/api/calculator/loan-emi", json=body, headers=wrong).status_code == 401


def test_agent_token_still_meets_the_licence_gate(token_protected_app, installed_entitlement, tmp_path):
    installed_entitlement.clear()
    pdf = tmp_path / "t.pdf"
    write_pdf(pdf, ["x"])
    response = token_protected_app.post(
        "/api/pdf/text", files={"file": ("t.pdf", pdf.read_bytes(), "application/pdf")},
        headers={"Authorization": f"Bearer {TOKEN}"},
    )
    assert response.status_code == 403 and response.json()["error"]["code"] == "license_required"


def test_every_agent_route_is_known():
    assert session.is_agent_route("POST", "/api/calculator/loan-emi")
    assert not session.is_agent_route("GET", "/api/license/status")
    assert not any("clipboard" in path for _, path in session.AGENT_ROUTES)


def test_agent_token_check_rejects_malformed_headers():
    assert session.is_agent_token_valid(f"Bearer {TOKEN}", TOKEN)
    assert not session.is_agent_token_valid(TOKEN, TOKEN)
    assert not session.is_agent_token_valid(None, TOKEN)
    assert not session.is_agent_token_valid(f"Bearer {TOKEN}", None)
    assert not session.is_agent_token_valid("Bearer ", "")


# --- The server picks the live app when there is one --------------------------------------------

def test_server_uses_the_live_app_from_the_session_file(tmp_path):
    _, env = environment(tmp_path)
    session.write_session(51234, TOKEN, env)
    client = asyncio.run(OfficeKitMcpServer(env)._http())
    assert str(client.base_url) == "http://127.0.0.1:51234"
    assert client.headers["authorization"] == f"Bearer {TOKEN}"


def test_a_stale_session_says_the_app_is_not_running(tmp_path):
    allowed, env = environment(tmp_path)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        free_port = probe.getsockname()[1]
    session.write_session(free_port, TOKEN, env)
    code, _, err = invoke(["call", "calc", "units-catalog"], env)
    assert code == 1 and "could not reach the officekit app" in err.lower()


def test_mcp_session_follows_an_app_restart_on_a_new_port(tmp_path):
    _, env = environment(tmp_path)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        old_port = probe.getsockname()[1]
    session.write_session(old_port, TOKEN, env)
    server = OfficeKitMcpServer(env)
    first = asyncio.run(server.call_tool("officekit_calc", {"action": "units-catalog"}))
    assert first["isError"] and server._client is None
    session.write_session(51235, TOKEN, env)
    client = asyncio.run(server._http())
    assert str(client.base_url) == "http://127.0.0.1:51235"


def test_unreadable_input_file_is_a_tool_error(tmp_path, monkeypatch):
    allowed, env = environment(tmp_path)
    pdf = allowed / "t.pdf"
    write_pdf(pdf, ["x"])
    monkeypatch.setattr(Path, "read_bytes", lambda self: (_ for _ in ()).throw(PermissionError("denied")))
    code, _, err = invoke(["call", "pdf", "text", "--file", str(pdf)], env)
    assert code == 1 and "denied" in err
    assert "error kind=PermissionError" in Path(env["OFFICEKIT_AGENT_LOG"]).read_text()


# --- Log file ----------------------------------------------------------------------------------

def test_calls_are_logged_without_paths_or_contents(tmp_path, installed_entitlement):
    installed_entitlement.clear()
    allowed, env = environment(tmp_path)
    pdf = allowed / "private-name.pdf"
    write_pdf(pdf, ["secret words"])
    invoke(["call", "pdf", "text", "--file", str(pdf)], env)
    invoke(["call", "pdf", "text", "--file", str(tmp_path / "elsewhere.pdf")], env)
    invoke(["call", "calc", "units-catalog"], env)
    log = Path(env["OFFICEKIT_AGENT_LOG"]).read_text()
    lines = log.strip().splitlines()
    assert "pdf text error http=403 code=license_required" in lines[0]
    assert "pdf text error kind=PathPolicyError" in lines[1]
    assert "calc units-catalog ok" in lines[2]
    for private in ("private-name", "elsewhere", "secret words", str(tmp_path)):
        assert private not in log


def test_log_rotates_and_never_breaks_a_call(tmp_path):
    path = tmp_path / "logs" / "agent.log"
    env = {"OFFICEKIT_AGENT_LOG": str(path)}
    path.parent.mkdir()
    path.write_text("x" * agent_log.MAX_LOG_BYTES)
    agent_log.record(env, "calc", "loan-emi", "ok")
    assert path.with_suffix(".log.1").exists() and path.read_text().count("\n") == 1
    blocked = {"OFFICEKIT_AGENT_LOG": str(tmp_path / "missing-dir-is-a-file" / "x.log")}
    (tmp_path / "missing-dir-is-a-file").write_text("")
    agent_log.record(blocked, "calc", "loan-emi", "ok")  # must not raise


def test_default_log_path_is_the_macos_logs_folder(tmp_path):
    assert agent_log.log_path({}, platform="darwin", home=tmp_path) == tmp_path / "Library/Logs/OfficeKit/agent.log"
    assert agent_log.log_path({}, platform="linux", home=tmp_path) == tmp_path / ".officekit/logs/agent.log"


# --- Sidecar start-up publishes and withdraws the session ---------------------------------------

def test_sidecar_publishes_its_session_and_cleans_up_on_parent_exit(tmp_path, monkeypatch):
    import backend_main
    from officekit.engines import engine_parent_watch

    monkeypatch.setattr(engine_parent_watch, "EXIT_HOOKS", [])
    _, env = environment(tmp_path, OFFICEKIT_AGENT_TOKEN=TOKEN)
    cleanup = backend_main.start_agent_session(51234, env)
    assert session.load_session(env) == {"port": 51234, "token": TOKEN}
    exits = []
    engine_parent_watch.watch_parent(700, getppid=lambda: 1, sleep=lambda _: None, exit_now=exits.append)
    assert exits == [0] and session.load_session(env) is None
    cleanup()  # a second removal (atexit after the hook) is harmless


def test_sidecar_without_an_agent_token_or_writable_folder_publishes_nothing(tmp_path):
    import backend_main

    _, env = environment(tmp_path)
    assert backend_main.start_agent_session(51234, env) is None
    blocker = tmp_path / "file"
    blocker.write_text("")
    env.update(OFFICEKIT_AGENT_TOKEN=TOKEN, OFFICEKIT_AGENT_SESSION=str(blocker / "session.json"))
    assert backend_main.start_agent_session(51234, env) is None


def test_sigterm_handler_cleans_up_then_exits_the_default_way():
    import signal

    import backend_main

    calls = []
    sigterm, sig_dfl = signal.SIGTERM, signal.SIG_DFL

    class FakeSignals:
        SIGTERM, SIG_DFL = sigterm, sig_dfl

        def signal(self, signum, handler):
            calls.append(("set", signum, handler))

        def raise_signal(self, signum):
            calls.append(("raise", signum))

    handler = backend_main.run_on_sigterm(lambda: calls.append("cleanup"), FakeSignals())
    handler(signal.SIGTERM, None)
    assert calls == [
        ("set", signal.SIGTERM, handler), "cleanup",
        ("set", signal.SIGTERM, signal.SIG_DFL), ("raise", signal.SIGTERM),
    ]


def test_a_failing_exit_hook_still_exits(monkeypatch):
    from officekit.engines import engine_parent_watch

    monkeypatch.setattr(engine_parent_watch, "EXIT_HOOKS", [lambda: 1 / 0])
    exits = []
    engine_parent_watch.watch_parent(700, getppid=lambda: 1, sleep=lambda _: None, exit_now=exits.append)
    assert exits == [0]


# --- End to end:a licensed sidecar process serves a CLI process that holds no licence ---------

def test_cli_without_a_licence_is_served_by_the_licensed_running_app(tmp_path, installed_entitlement):
    installed_entitlement.clear()  # this test process, like the real CLI, holds no entitlement
    allowed, env = environment(tmp_path)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    sidecar_env = {
        key: value for key, value in os.environ.items()
        if key not in ("OFFICEKIT_DEV_NOAUTH", "OFFICEKIT_AGENT_TOKEN")
    }
    sidecar_env.update({
        "OFFICEKIT_API_TOKEN": "s" * 43,
        "OFFICEKIT_API_PORT": str(port),
        "OFFICEKIT_DEV_UNLOCK": "1",  # stands in for the entitlement the desktop pushes
        "OFFICEKIT_AGENT_SESSION": env["OFFICEKIT_AGENT_SESSION"],
    })
    sidecar = subprocess.Popen(
        [sys.executable, str(REPO / "backend_main.py")], cwd=REPO, env=sidecar_env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            live = session.load_session(env)
            if live and _accepts(port):
                break
            assert sidecar.poll() is None, "sidecar exited"
            time.sleep(0.2)
        else:
            pytest.fail("sidecar did not start")
        pdf = allowed / "t.pdf"
        write_pdf(pdf, ["served by the app"])
        code, out, err = invoke(["call", "pdf", "text", "--file", str(pdf)], env)
        assert code == 0, err
        assert "served by the app" in out
    finally:
        sidecar.terminate()
        sidecar.wait(timeout=20)
    assert session.load_session(env) is None, "the sidecar removes its session file on exit"


def _accepts(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            return True
    except OSError:
        return False
