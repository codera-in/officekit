import pytest

import backend_main


def test_backend_entry_dispatches_packaged_media_cli_without_starting_api(capsys):
    with pytest.raises(SystemExit) as stopped:
        backend_main.main(["--media-cli", "--help"])
    assert stopped.value.code == 0
    output = capsys.readouterr().out
    assert "Run typed local media operations." in output
    assert "pipeline" in output


def test_backend_entry_dispatches_agent_cli_without_starting_api(tmp_path, capsys, monkeypatch):
    monkeypatch.setenv("OFFICEKIT_AGENT_SETTINGS", str(tmp_path / "none.json"))
    exit_code = backend_main.main(["--agent-cli", "call", "calc", "math-eval", "--params", '{"expression":"6*7"}'])
    assert exit_code == 0
    assert '"result":42' in capsys.readouterr().out


def test_backend_entry_dispatches_agent_mcp_over_stdio(monkeypatch):
    served = []
    monkeypatch.setattr("officekit.mcp.server.serve", lambda environment: served.append(environment))
    assert backend_main.main(["--agent-mcp"]) == 0
    assert len(served) == 1


def test_parent_pid_is_optional_and_strictly_validated():
    assert backend_main.sidecar_parent_pid({}) is None
    assert backend_main.sidecar_parent_pid({"OFFICEKIT_PARENT_PID": "4321"}) == 4321
    for value in ["", "abc", "-5", "1", "0", "12.5", " 42", "٤٢", str(2**31)]:
        with pytest.raises(ValueError):
            backend_main.sidecar_parent_pid({"OFFICEKIT_PARENT_PID": value})


def test_watch_parent_keeps_running_while_the_app_is_alive_then_exits_once_reparented():
    parents = iter([700, 700, 700, 1])
    sleeps = []
    exits = []
    backend_main.watch_parent(700, getppid=lambda: next(parents), sleep=sleeps.append, exit_now=exits.append)
    assert sleeps == [backend_main.PARENT_WATCH_INTERVAL_SECONDS] * 3
    assert exits == [0]


def test_watch_parent_exits_immediately_when_the_app_is_already_gone():
    exits = []
    backend_main.watch_parent(700, getppid=lambda: 1, sleep=lambda _: pytest.fail("must not wait"), exit_now=exits.append)
    assert exits == [0]


def test_parent_watch_is_not_started_without_the_app_pid():
    assert backend_main.start_parent_watch({}) is None


def test_parent_watch_exits_at_once_when_started_after_the_app_is_gone(monkeypatch):
    exits = []
    monkeypatch.setattr(backend_main.os, "getppid", lambda: 1)
    monkeypatch.setattr(backend_main.os, "_exit", exits.append)
    monkeypatch.setattr(backend_main, "watch_parent", lambda *args: None)
    backend_main.start_parent_watch({"OFFICEKIT_PARENT_PID": "700"})
    assert exits == [0]


def test_parent_watch_runs_as_a_daemon_thread_for_the_current_parent():
    import os

    watcher = backend_main.start_parent_watch({"OFFICEKIT_PARENT_PID": str(os.getppid())})
    assert watcher is not None and watcher.daemon and watcher.is_alive()
