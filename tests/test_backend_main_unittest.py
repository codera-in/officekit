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
    parents = iter([700, 700, 700, 700, 1])  # who the parent is, then one look per round
    sleeps = []
    exits = []
    engine_parent_watch.watch_parent(700, getppid=lambda: next(parents), sleep=sleeps.append, exit_now=exits.append, keeps_dead_parent=False)
    assert sleeps == [2.0] * 3
    assert exits == [0]


def test_watch_parent_exits_immediately_when_the_app_is_already_gone():
    exits = []
    engine_parent_watch.watch_parent(700, getppid=lambda: 1, find=lambda pid: None,
                                     sleep=lambda _: pytest.fail("must not wait"), exit_now=exits.append)
    assert exits == [0]


@pytest.mark.parametrize("goes", ["app", "launcher"])
def test_watch_parent_follows_both_the_app_and_the_launcher_between_them(goes):
    class App:
        running = True

        def is_running(self):
            return self.running

        def status(self):
            return "running"

    app, launcher, sleeps, exits = App(), [55], [], []

    def sleep(seconds):
        sleeps.append(seconds)
        if len(sleeps) == 2:
            if goes == "app":
                app.running = False
            else:
                launcher[0] = 1

    engine_parent_watch.watch_parent(700, getppid=lambda: launcher[0], find={700: app}.get, sleep=sleep, exit_now=exits.append, keeps_dead_parent=False)
    assert (len(sleeps), exits) == (2, [0])


def test_a_process_that_ended_does_not_count_as_running():
    ended = subprocess.Popen([sys.executable, "-c", ""])
    found = engine_parent_watch._find(ended.pid)
    deadline = time.monotonic() + 10
    while engine_parent_watch._is_running(found):  # not waited for yet, so it ends up as a zombie
        assert time.monotonic() < deadline
        time.sleep(0.05)
    ended.wait()
    assert not engine_parent_watch._is_running(engine_parent_watch._find(ended.pid))
    assert engine_parent_watch._is_running(engine_parent_watch._find(os.getpid()))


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


def test_a_pool_worker_ends_when_its_owner_is_killed(tmp_path):
    root = str(Path(backend_main.__file__).resolve().parent)
    owner = tmp_path / "owner.py"
    owner.write_text(
        "import os, sys, time\n"
        f"sys.path.insert(0, {root!r})\n"
        "from concurrent.futures import ProcessPoolExecutor\n"
        "from officekit.engines.engine_parent_watch import pool_worker_options\n"
        "if __name__ == '__main__':\n"
        "    pool = ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1, **pool_worker_options())\n"
        "    first = pool.submit(os.getpid).result()\n"
        "    print(first, flush=True)\n"
        "    pool.submit(time.sleep, 60)\n"
        "    while not (left := set(pool._processes) - {first}):\n"
        "        time.sleep(0.01)\n"
        "    print(left.pop(), flush=True)\n"
        "    time.sleep(60)\n")
    process = subprocess.Popen([sys.executable, str(owner)], stdout=subprocess.PIPE, text=True)
    process.stdout.readline()
    worker = engine_parent_watch._find(int(process.stdout.readline()))
    time.sleep(0.5)
    assert engine_parent_watch._is_running(worker)
    process.kill()
    process.wait()
    deadline = time.monotonic() + 10
    while engine_parent_watch._is_running(worker):
        if time.monotonic() > deadline:
            worker.kill()
            pytest.fail("the worker outlived its owner")
        time.sleep(0.1)


def test_the_entry_point_starts_the_watch_before_serving_and_the_pdf_pool_uses_it():
    root = Path(backend_main.__file__).resolve().parent
    entry = (root / "backend_main.py").read_text(encoding="utf-8").split('if __name__ == "__main__":')[-1]
    call = re.search(r"^\s+start_parent_watch\(\)$", entry, re.MULTILINE)
    assert call and call.start() < entry.index("uvicorn.run(")
    pool = (root / "officekit/engines/engine_pdf_workspace.py").read_text(encoding="utf-8")
    assert pool.count("ProcessPoolExecutor(max_workers=1, max_tasks_per_child=1, **pool_worker_options())") == 2


@pytest.mark.skipif(sys.platform == "win32", reason="uses a POSIX signal to look for the process")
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
    helper = engine_parent_watch._find(int(done.stdout.strip()))
    deadline = time.monotonic() + 10
    while engine_parent_watch._is_running(helper):  # one that ended and was not collected yet does not count
        if time.monotonic() > deadline:
            helper.kill()
            pytest.fail("the helper outlived its parent")
        time.sleep(0.2)


def test_health_proves_the_token_without_being_given_it(monkeypatch):
    from fastapi.testclient import TestClient

    import app
    from officekit.engines.engine_api_security import health_proof

    token, challenge = "0123456789abcdef0123456789abcdef", "00112233445566778899aabbccddeeff"
    proof = "657c1a9f97131a5949389d810f607be51d6eb19c0e15c9409b37a96163c29b37"  # the same value is in src-tauri/src/lib.rs
    assert health_proof(challenge, token) == proof
    for bad in (None, "", "short", challenge.upper(), challenge + "0", challenge + "\n"):
        assert health_proof(bad, token) is None
    assert health_proof(challenge, None) is None

    monkeypatch.setattr(app, "API_AUTH_TOKEN", token)
    client = TestClient(app.app)
    asked = {"X-OfficeKit-Challenge": challenge}
    answer = client.get("/api/health", headers=asked)
    assert (answer.status_code, answer.json()["proof"]) == (200, proof)
    assert token not in answer.text
    assert client.get("/api/health", headers={"X-OfficeKit-Challenge": "x"}).status_code == 401
    assert client.get("/api/release", headers=asked).status_code == 401
    assert client.post("/api/health", headers=asked).status_code == 401
    assert "proof" not in client.get("/api/health", headers={"Authorization": f"Bearer {token}"}).json()


@pytest.mark.parametrize("goes", ["app", "launcher"])
def test_watch_parent_notices_a_dead_parent_whose_id_stays(goes):
    alive = {700: True, 800: True}

    class Process:
        def __init__(self, pid):
            self.pid = pid

        def is_running(self):
            return alive[self.pid]

        def status(self):
            return "running"

    def sleep(_seconds):
        assert alive[700] and alive[800], "it should have ended"
        alive[700 if goes == "app" else 800] = False

    exits = []
    engine_parent_watch.watch_parent(700, getppid=lambda: 800, find=Process, sleep=sleep, exit_now=exits.append, keeps_dead_parent=True)
    assert exits == [0]
