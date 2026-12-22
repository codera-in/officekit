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
from officekit.mcp import server as server_module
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
    text = result["content"][0]["text"]
    assert result["isError"] and text.startswith("HTTP 403: An active OfficeKit licence is required.")
    assert text.endswith(server_module.LICENCE_HINT)


def test_validation_errors_show_the_api_reason(tmp_path):
    _, env = environment(tmp_path)
    code, _, err = invoke(["call", "calc", "loan-emi", "--params", json.dumps({"principal": -1})], env)
    assert code == 1 and err == "HTTP 422: Request contains invalid or unsupported values.\n"


def _response(status, body=None, text=None):
    import httpx

    if body is not None:
        return httpx.Response(status, json=body)
    return httpx.Response(status, text=text or "", headers={"content-type": "text/plain"})


@pytest.mark.parametrize("response, expected", [
    (_response(400, {"detail": "Plain reason."}), "Plain reason."),
    (_response(422, {"detail": [{"msg": "first"}, {"msg": "second"}]}), "first; second"),
    (_response(422, {"detail": ["bare"]}), "bare"),
    (_response(403, {"error": {"code": "license_required", "message": "M."}}), "M. " + server_module.LICENCE_HINT),
    (_response(403, {"error": {"code": "feature_not_licensed", "message": "F."}}), "F. " + server_module.LICENCE_HINT),
    (_response(401, {"error": {"code": "native_grant_required", "message": "Not authorized."}}), "Not authorized."),
    (_response(502, text="  upstream said no  "), "upstream said no"),
    (_response(500, text="x" * 900), "x" * 500),
    (_response(500, text=""), "Internal Server Error"),
    (_response(418, {"detail": None}), "I'm a teapot"),
])
def test_every_error_shape_is_rendered_with_its_reason(response, expected):
    body = server_module._json_body(response)
    assert server_module._error_message(body, server_module._error_code(body), response) == expected


def test_error_codes_are_only_taken_when_well_formed():
    assert server_module._error_code({"error": {"code": "Bad Code!"}}) is None
    assert server_module._error_code({"error": "x"}) is None
    assert server_module._error_code(["x"]) is None


# --- Session file ------------------------------------------------------------------------------

def test_session_file_round_trips_with_owner_only_permissions(tmp_path):
    _, env = environment(tmp_path)
    path = session.write_session(51234, TOKEN, env)
    assert path.stat().st_mode & 0o777 == 0o600
    assert session.load_session(env) == {"port": 51234, "token": TOKEN}


LIVE = {"version": 1, "port": 80, "token": TOKEN, "pid": os.getpid()}


def write_document(env, document):
    path = Path(env["OFFICEKIT_AGENT_SESSION"])
    path.write_text(json.dumps(document))
    path.chmod(0o600)


def test_a_hand_written_live_session_is_accepted(tmp_path):
    _, env = environment(tmp_path)
    write_document(env, LIVE)
    assert session.load_session(env) == {"port": 80, "token": TOKEN}


@pytest.mark.parametrize("change", [
    {"version": 2},
    {"port": 0},
    {"port": 70000},
    {"port": True},
    {"token": "short"},
    {"token": "x" * 40 + " "},
    {"pid": None},
    {"pid": "123"},
    {"pid": 0},
])
def test_malformed_sessions_are_ignored(tmp_path, change):
    _, env = environment(tmp_path)
    write_document(env, {**LIVE, **change})
    assert session.load_session(env) is None


def test_a_session_whose_process_is_gone_is_ignored(tmp_path):
    _, env = environment(tmp_path)
    finished = subprocess.run([sys.executable, "-c", "import os; print(os.getpid())"], capture_output=True, text=True)
    write_document(env, {**LIVE, "pid": int(finished.stdout)})
    assert session.load_session(env) is None


def test_a_session_file_owned_by_another_user_is_ignored(tmp_path, monkeypatch):
    _, env = environment(tmp_path)
    write_document(env, LIVE)
    real_uid = os.getuid()
    monkeypatch.setattr(session.os, "getuid", lambda: real_uid + 1)
    assert session.load_session(env) is None


def test_an_oversized_session_file_is_ignored(tmp_path):
    _, env = environment(tmp_path)
    write_document(env, {**LIVE, "padding": "x" * session.MAX_SESSION_BYTES})
    assert session.load_session(env) is None


def test_a_process_owned_by_someone_else_counts_as_running():
    assert session._process_alive(1) is True  # launchd / init: signal 0 raises PermissionError


def test_the_real_home_session_is_not_used_when_the_tests_redirect_it(tmp_path, monkeypatch):
    home = tmp_path / "home"
    (home / ".officekit").mkdir(parents=True)
    real = home / ".officekit" / "agent-session.json"
    real.write_text(json.dumps(LIVE))
    real.chmod(0o600)
    monkeypatch.setenv("HOME", str(home))
    assert session.load_session({}) is None  # conftest points the process at a temp session
    monkeypatch.delenv("OFFICEKIT_AGENT_SESSION")
    assert session.load_session({}) == {"port": 80, "token": TOKEN}


def test_a_fifo_in_place_of_the_session_file_is_ignored_without_hanging(tmp_path):
    _, env = environment(tmp_path)
    os.mkfifo(env["OFFICEKIT_AGENT_SESSION"], 0o600)
    import threading

    results = []
    reader = threading.Thread(target=lambda: results.append(session.load_session(env)), daemon=True)
    reader.start()
    reader.join(timeout=5)
    if reader.is_alive():  # unblock the stuck open so the run can finish, then fail loudly
        with open(env["OFFICEKIT_AGENT_SESSION"], "wb"):
            pass
        pytest.fail("load_session blocked on a FIFO")
    assert results == [None]


def test_an_injected_client_survives_a_transport_error(tmp_path):
    import httpx

    _, env = environment(tmp_path)

    def refused(request):
        raise httpx.ConnectError("refused", request=request)

    client = httpx.AsyncClient(transport=httpx.MockTransport(refused), base_url="http://127.0.0.1")
    server = OfficeKitMcpServer(env, client=client)
    for _ in range(2):
        result = asyncio.run(server.call_tool("officekit_calc", {"action": "units-catalog"}))
        assert "could not reach the officekit app" in result["content"][0]["text"].lower()
    assert server._client is client


def test_a_non_object_session_is_ignored(tmp_path):
    _, env = environment(tmp_path)
    write_document(env, ["not", "an", "object"])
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
    real.write_text(json.dumps(LIVE))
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
    assert client._trust_env is False  # a proxy from the environment never sees the token


def test_a_stale_session_says_the_app_is_not_running(tmp_path):
    _, env = environment(tmp_path)
    session.write_session(_free_port(), TOKEN, env)
    code, _, err = invoke(["call", "calc", "units-catalog"], env)
    assert code == 1 and "could not reach the officekit app" in err.lower()


def test_mcp_session_follows_an_app_restart_on_a_new_port(tmp_path):
    _, env = environment(tmp_path)
    session.write_session(_free_port(), TOKEN, env)
    server = OfficeKitMcpServer(env)
    first = asyncio.run(server.call_tool("officekit_calc", {"action": "units-catalog"}))
    assert first["isError"] and server._client is None
    session.write_session(51235, TOKEN, env)
    client = asyncio.run(server._http())
    assert str(client.base_url) == "http://127.0.0.1:51235"


def test_mcp_started_before_the_app_switches_to_it_once_it_opens(tmp_path):
    _, env = environment(tmp_path)

    async def scenario():
        server = OfficeKitMcpServer(env)
        before = await server._http()
        assert server._target is None  # in-process while OfficeKit is closed
        session.write_session(51236, TOKEN, env)
        after = await server._http()
        assert after is not before and str(after.base_url) == "http://127.0.0.1:51236"
        assert await server._http() is after  # unchanged session: the client is reused
        session.write_session(51236, "c" * 43, env)  # relaunched on the same port, new token
        relaunched = await server._http()
        assert relaunched is not after and relaunched.headers["authorization"] == "Bearer " + "c" * 43
        Path(env["OFFICEKIT_AGENT_SESSION"]).unlink()  # app quit
        await server._http()
        assert server._target is None

    asyncio.run(scenario())


def test_a_slow_job_reports_a_timeout_not_a_missing_app(tmp_path):
    import httpx

    _, env = environment(tmp_path)

    def slow(request):
        raise httpx.ReadTimeout("slow", request=request)

    client = httpx.AsyncClient(transport=httpx.MockTransport(slow), base_url="http://127.0.0.1")
    result = asyncio.run(OfficeKitMcpServer(env, client=client).call_tool("officekit_calc", {"action": "units-catalog"}))
    assert result["isError"] and "did not finish within 10 minutes" in result["content"][0]["text"]
    assert "error kind=ReadTimeout" in Path(env["OFFICEKIT_AGENT_LOG"]).read_text()


def test_sessions_are_not_used_off_posix(tmp_path, monkeypatch):
    _, env = environment(tmp_path)
    session.write_session(51234, TOKEN, env)
    assert session.load_session(env) is not None

    def must_not_run(*_args, **_kwargs):
        raise AssertionError("off POSIX the session file must not be opened or its pid probed")

    monkeypatch.setattr(session, "IS_POSIX", False)
    monkeypatch.setattr(session.os, "open", must_not_run)
    monkeypatch.setattr(session, "_process_alive", must_not_run)
    assert session.load_session(env) is None


def test_the_agent_log_follows_the_process_environment_override(isolated_agent_session):
    assert agent_log.log_path({}) == isolated_agent_session / "agent.log"
    agent_log.record({}, "calc", "loan-emi", "ok")
    assert (isolated_agent_session / "agent.log").read_text().endswith(" calc loan-emi ok\n")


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


def test_an_action_name_that_could_carry_data_is_logged_as_a_placeholder(tmp_path):
    env = {"OFFICEKIT_AGENT_LOG": str(tmp_path / "agent.log")}
    agent_log.record(env, "pdf", "../secret name\nforged", "ok")
    assert (tmp_path / "agent.log").read_text().endswith(" pdf ? ok\n")


def test_default_log_path_is_the_macos_logs_folder(tmp_path, monkeypatch):
    monkeypatch.delenv("OFFICEKIT_AGENT_LOG")
    assert agent_log.log_path({}, platform="darwin", home=tmp_path) == tmp_path / "Library/Logs/OfficeKit/agent.log"
    assert agent_log.log_path({}, platform="linux", home=tmp_path) == tmp_path / ".officekit/logs/agent.log"


# --- Sidecar start-up publishes and withdraws the session ---------------------------------------

def test_sidecar_publishes_its_session_and_tidies_it_at_exit(tmp_path, monkeypatch):
    import backend_main

    registered = []
    monkeypatch.setattr(backend_main.atexit, "register", lambda *call: registered.append(call))
    _, env = environment(tmp_path)
    assert backend_main.start_agent_session(51234, TOKEN, env) is True
    assert session.load_session(env) == {"port": 51234, "token": TOKEN}
    function, *arguments = registered[0]
    function(*arguments)
    assert session.load_session(env) is None
    function(*arguments)  # a second removal is harmless


def test_sidecar_that_cannot_write_its_session_publishes_nothing(tmp_path):
    import backend_main

    _, env = environment(tmp_path)
    blocker = tmp_path / "file"
    blocker.write_text("")
    env["OFFICEKIT_AGENT_SESSION"] = str(blocker / "session.json")
    assert backend_main.start_agent_session(51234, TOKEN, env) is False
    assert backend_main.start_agent_session(51234, "short", environment(tmp_path)[1]) is False
    lines = Path(env["OFFICEKIT_AGENT_LOG"]).read_text().splitlines()
    assert lines[0].endswith("sidecar session error kind=FileExistsError")  # its folder is a file
    assert lines[1].endswith("sidecar session error kind=ValueError")
    assert str(tmp_path) not in "\n".join(lines)


def test_the_sidecar_mints_a_fresh_token_and_keeps_it_out_of_child_processes():
    script = (
        "import os, sys; sys.argv = ['backend_main.py']; "
        "import backend_main, app; "
        "print(app.AGENT_AUTH_TOKEN == backend_main.AGENT_TOKEN, 'OFFICEKIT_AGENT_TOKEN' in os.environ)"
    )
    done = subprocess.run([sys.executable, "-c", script], cwd=REPO, env=dict(os.environ),
                          capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr[-2000:]
    assert done.stdout.split() == ["True", "False"]


def test_the_sidecar_ignores_an_agent_token_from_its_parent():
    script = "import sys; sys.argv = ['backend_main.py']; import backend_main; print(backend_main.AGENT_TOKEN)"
    environment = {**os.environ, "OFFICEKIT_AGENT_TOKEN": TOKEN}
    done = subprocess.run([sys.executable, "-c", script], cwd=REPO, env=environment,
                          capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr[-2000:]
    minted = done.stdout.strip()
    assert minted != TOKEN and session.is_agent_token(minted)


def test_the_sidecar_uses_the_apps_agent_token_behind_the_gateway():
    import backend_main

    given = {"OFFICEKIT_GATEWAY": "1", "OFFICEKIT_AGENT_TOKEN": TOKEN}
    assert backend_main.agent_token(given) == TOKEN
    assert backend_main.agent_token({**given, "OFFICEKIT_GATEWAY": "0"}) != TOKEN
    for broken in ({"OFFICEKIT_GATEWAY": "1"}, {**given, "OFFICEKIT_AGENT_TOKEN": "short"}):
        with pytest.raises(RuntimeError):
            backend_main.agent_token(broken)


# --- End to end:a licensed sidecar process serves a CLI process that holds no licence ---------

def test_cli_without_a_licence_is_served_by_the_licensed_running_app(tmp_path, installed_entitlement):
    installed_entitlement.clear()  # this test process, like the real CLI, holds no entitlement
    allowed, env = environment(tmp_path)
    port = _free_port()
    sidecar_env = {key: value for key, value in os.environ.items() if key != "OFFICEKIT_DEV_NOAUTH"}
    sidecar_env.update({
        "OFFICEKIT_AGENT_TOKEN": TOKEN,  # a token from the parent environment must not be used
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
        assert live["token"] != TOKEN and live["port"] == port
        pdf = allowed / "t.pdf"
        write_pdf(pdf, ["served by the app"])
        code, out, err = invoke(["call", "pdf", "text", "--file", str(pdf)], env)
        assert code == 0, err
        assert "served by the app" in out
    finally:
        sidecar.terminate()
        sidecar.wait(timeout=20)
    assert session.load_session(env) is None, "agents stop using the session once the sidecar is gone"


def _free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def _accepts(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.5):
            return True
    except OSError:
        return False
