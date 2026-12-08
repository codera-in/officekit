import os
import re
import subprocess
import sys
import time
from pathlib import Path

import pytest

import backend_main
from officekit.engines import engine_parent_watch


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
    for accepted in (2, 4321, 2**31 - 1):
        assert backend_main.sidecar_parent_pid({"OFFICEKIT_PARENT_PID": str(accepted)}) == accepted
    for value in ["", "abc", "-5", "1", "0", "12.5", " 42", "\u0664\u0662", str(2**31)]:
        with pytest.raises(ValueError):
            backend_main.sidecar_parent_pid({"OFFICEKIT_PARENT_PID": value})


def test_watch_parent_keeps_running_while_the_app_is_alive_then_exits_once_reparented():
    parents = iter([700, 700, 700, 1])
    sleeps = []
    exits = []
    engine_parent_watch.watch_parent(700, getppid=lambda: next(parents), sleep=sleeps.append, exit_now=exits.append)
    assert sleeps == [2.0] * 3
    assert exits == [0]


def test_watch_parent_exits_immediately_when_the_app_is_already_gone():
    exits = []
    engine_parent_watch.watch_parent(700, getppid=lambda: 1, sleep=lambda _: pytest.fail("must not wait"), exit_now=exits.append)
    assert exits == [0]


def test_parent_watch_is_not_started_without_the_app_pid():
    assert backend_main.start_parent_watch({}) is None


def test_parent_watch_runs_as_a_daemon_thread_for_the_given_parent(monkeypatch):
    # The real loop ends in os._exit(0), which would end the test run itself with a success status.
    watched = []
    monkeypatch.setattr(engine_parent_watch, "watch_parent", watched.append)
    watcher = backend_main.start_parent_watch({"OFFICEKIT_PARENT_PID": "4321"})
    watcher.join(timeout=5)
    assert watcher.daemon
    assert watched == [4321]


def test_pool_workers_watch_their_owner_on_macos_only():
    assert engine_parent_watch.pool_worker_options("darwin") == {
        "initializer": engine_parent_watch.start_watch_thread,
        "initargs": (os.getpid(),),
    }
    for platform in ("linux", "win32"):
        assert engine_parent_watch.pool_worker_options(platform) == {}


def test_the_entry_point_starts_the_watch_before_serving_and_the_pdf_pool_uses_it():
    root = Path(backend_main.__file__).resolve().parent
    entry = (root / "backend_main.py").read_text(encoding="utf-8").split('if __name__ == "__main__":')[-1]
    call = re.search(r"^\s+start_parent_watch\(\)$", entry, re.MULTILINE)
    assert call and call.start() < entry.index("uvicorn.run(")
    pool = (root / "officekit/engines/engine_pdf_workspace.py").read_text(encoding="utf-8")
    assert pool.count("ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1, **pool_worker_options())") == 2


@pytest.mark.skipif(sys.platform != "darwin", reason="the watch is only wired up on macOS")
def test_a_real_helper_process_exits_soon_after_its_parent_does():
    root = str(Path(backend_main.__file__).resolve().parent)
    child = (
        "import os, sys, time; sys.path.insert(0, sys.argv[1]); "
        "from officekit.engines import engine_parent_watch as watch; "
        "watch.start_watch_thread(os.getppid()); print('ready', flush=True); time.sleep(60)"
    )
    parent = (
        "import subprocess, sys, time; "
        "child = subprocess.Popen([sys.executable, '-c', sys.argv[1], sys.argv[2]], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL); "
        "assert child.stdout.readline().strip() == b'ready'; time.sleep(0.5); assert child.poll() is None; "
        "print(child.pid, flush=True)"
    )
    done = subprocess.run([sys.executable, "-c", parent, child, root], capture_output=True, text=True, timeout=30, check=True)
    pid = int(done.stdout.strip())
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return
        time.sleep(0.2)
    os.kill(pid, 9)
    pytest.fail("the helper outlived its parent")
