"""The API process says what still needs it, stops only when nothing does, and takes no work once it is stopping."""

import asyncio
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app as api
from officekit.engines.engine_data_tables import Table, TableStore
from officekit.engines.engine_file_selections import FileSelectionStore, OutputGrant
from officekit.engines.engine_license_gate import ROUTE_FEATURES
from officekit.engines.engine_media_import import MediaImportStore
from officekit.engines.engine_media_staging import MediaStagingStore
from officekit.engines.engine_pdf_workspace import PdfWorkspace
from officekit.engines.engine_runtime import RuntimeMiddleware, RuntimeState
from officekit.engines.engine_storage_cleaner import StorageCleaner
from officekit.engines.engine_applications import ApplicationsEngine
from officekit.engines.engine_trash_restore import TrashRestorer, _Grant
from officekit.engines.engine_workspaces import FileWorkspaceStore
from officekit.invoices.storage import InvoiceLibraries

ROOT = Path(api.__file__).resolve().parent
GRANT = "native-grant-for-tests-0123456789abcdef"
SHELL = {"X-OfficeKit-Native-Grant": GRANT}


class Clock:
    now = 1000.0

    def __call__(self):
        return self.now


@pytest.fixture
def clock():
    return Clock()


# ---------------------------------------------------------------- the decision

def state_with(*holds, clock=None):
    state = RuntimeState([lambda: holds], clock=clock or Clock())
    state.stops = []
    state.stop = lambda: state.stops.append(True)
    return state


def test_holds_of_one_kind_are_counted_and_the_longest_life_is_reported():
    state = state_with(("scan", 5.0), ("scan", 9.0), ("media-job", 4.0), ("media-job", None))
    found = {hold.kind: (hold.count, hold.expiresInSeconds) for hold in asyncio.run(state.holds())}
    assert found == {"scan": (2, 9.0), "media-job": (2, None)}


def test_an_idle_stop_waits_for_every_hold_and_a_forced_one_does_not():
    state = state_with(("pdf-document", 60.0))
    assert [hold.kind for hold in asyncio.run(state.try_stop(False))] == ["pdf-document"]
    assert not state.stopping and not state.stops
    assert asyncio.run(state.try_stop(True)) == []
    assert state.stopping and state.stops == [True]
    # Asked twice, it stops once.
    assert asyncio.run(state.try_stop(False)) == []
    assert state.stops == [True]


def test_a_request_that_came_and_went_while_the_stores_were_asked_holds_off_the_stop():
    state = state_with()

    def busy():
        state.arrivals += 1
        return []

    state.sources = [busy]
    assert [hold.kind for hold in asyncio.run(state.try_stop(False))] == ["request"]
    state.sources = []
    assert asyncio.run(state.try_stop(False)) == []


def test_requests_count_until_they_end_and_only_real_use_is_activity(clock):
    state = state_with(clock=clock)
    seen = []

    async def serve(scope, receive, send):
        seen.append((scope["path"], state.in_flight, state.idle_seconds()))

    guarded = RuntimeMiddleware(serve, state)

    def ask(path):
        clock.now += 10
        asyncio.run(guarded({"type": "http", "path": path}, None, None))

    ask("/api/health")
    ask("/api/runtime-holds")
    ask("/api/license/entitlement")
    assert state.idle_seconds() == 30
    ask("/api/pdf/merge")
    assert seen == [("/api/health", 0, 10.0), ("/api/runtime-holds", 0, 20.0), ("/api/license/entitlement", 1, 0.0), ("/api/pdf/merge", 1, 0.0)]
    assert (state.in_flight, state.idle_seconds()) == (0, 0.0)


def test_a_request_that_fails_is_no_longer_in_flight():
    state = state_with()

    async def fail(scope, receive, send):
        raise RuntimeError

    with pytest.raises(RuntimeError):
        asyncio.run(RuntimeMiddleware(fail, state)({"type": "http", "path": "/api/x"}, None, None))
    assert state.in_flight == 0


# ---------------------------------------------------------------- the routes

@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("OFFICEKIT_NATIVE_GRANT_TOKEN", GRANT)
    monkeypatch.setattr(api, "API_AUTH_TOKEN", None)
    state = api.runtime_state
    monkeypatch.setattr(state, "sources", [])
    monkeypatch.setattr(state, "stop", lambda: None)
    monkeypatch.setattr(state, "stopping", False)
    return TestClient(api.app, base_url="http://127.0.0.1")


def test_only_the_desktop_app_may_ask_or_stop(client):
    assert client.get("/api/runtime-holds").status_code == 401
    assert client.post("/api/runtime-shutdowns", json={"reason": "quit", "force": True}).status_code == 401
    assert not api.runtime_state.stopping


@pytest.mark.parametrize("body", [{}, {"reason": "idle"}, {"reason": "bored", "force": False}, {"reason": "idle", "force": "false"},
                                  {"reason": "idle", "force": False, "more": 1}])
def test_an_invalid_stop_is_refused(client, body):
    assert client.post("/api/runtime-shutdowns", json=body, headers=SHELL).status_code == 422
    assert not api.runtime_state.stopping


def test_a_busy_process_names_what_holds_it(client, monkeypatch):
    monkeypatch.setattr(api.runtime_state, "sources", [lambda: [("data-table", 12.5)]])
    hold = {"kind": "data-table", "count": 1, "expiresInSeconds": 12.5}
    assert client.get("/api/runtime-holds", headers=SHELL).json()["holds"] == [hold]
    refused = client.post("/api/runtime-shutdowns", json={"reason": "idle", "force": False}, headers=SHELL)
    assert refused.status_code == 409
    assert refused.json() == {"error": {"code": "runtime_busy", "message": "OfficeKit is still working."}, "holds": [hold]}


def test_once_stopping_new_work_is_refused_in_a_way_the_page_can_read(client):
    stopped = client.post("/api/runtime-shutdowns", json={"reason": "idle", "force": False}, headers=SHELL)
    assert (stopped.status_code, stopped.json()) == (202, {"state": "stopping"})
    refused = client.get("/api/release", headers={"Origin": "tauri://localhost"})
    assert (refused.status_code, refused.json()["error"]["code"]) == (503, "backend_stopping")
    assert refused.headers["access-control-allow-origin"] == "tauri://localhost"
    assert client.get("/api/health").status_code == 200


def test_every_store_that_keeps_work_in_memory_is_asked():
    owners = {source.__self__ for source in api.runtime_state.sources}
    stores = {value for name, value in vars(api).items() if hasattr(value, "holds") and not isinstance(value, type)}
    assert stores - {api.runtime_state} == owners
    assert len(owners) == 13


def test_one_store_that_cannot_close_does_not_leave_the_others_open(monkeypatch):
    closed = []

    def fail():
        raise OSError

    for name in ("media_job_store", "file_job_store", "pdf_workspace_store", "media_import_store", "file_selection_store", "workspace_store"):
        monkeypatch.setattr(getattr(api, name), "close", fail if name == "media_job_store" else lambda name=name: closed.append(name))
    api.close_stores()
    assert len(closed) == 5


# ---------------------------------------------------------------- what each store reports

def test_selections_hold_while_they_can_be_used(tmp_path, clock):
    store = FileSelectionStore(native_token="grant", clock=clock)
    key = store.register_native([str(tmp_path)], credential="grant")["id"]
    assert store.holds() == [("file-selection", 1800)]
    store.pin(key)
    assert store.holds() == [("file-selection", None)]
    store.unpin(key)
    store.outputs["o"] = OutputGrant("x", "file", "hash", False, clock.now + 600, (1, 2), None)
    assert ("output-grant", 600) in store.holds()
    clock.now += 1800
    assert store.holds() == []


def test_a_selection_kept_for_a_saved_undo_stays_usable_but_stops_holding(tmp_path, clock):
    store = FileSelectionStore(native_token="grant", clock=clock)
    key = store.register_native([str(tmp_path)], credential="grant")["id"]
    store.keep(key, 8 * 3600, saved=True)
    clock.now += 1700
    assert store.holds() == [("file-selection", 100)]
    store.keep(key, 7200)
    assert store.holds() == [("file-selection", 7200)]
    clock.now += 7200
    assert store.holds() == []
    assert store.get(key)


def test_grants_and_staged_images_hold_until_they_expire(clock, tmp_path):
    trash = TrashRestorer(None, str(tmp_path), None, native_token="grant", clock=clock)
    trash.grants["g"] = _Grant(frozenset(), None, clock.now + 600)
    assert trash.holds() == [("restore-grant", 600)]
    staging = MediaStagingStore(clock=clock, root=str(tmp_path / "staging"))
    try:
        missing = type("Grant", (), {"path": str(tmp_path / "none")})()
        staging.records = {"a": (missing, clock.now + 300, False), "b": (missing, clock.now, True)}
        assert staging.holds() == [("staged-media", 300), ("staged-media", None)]
        imports = MediaImportStore(clock=clock)
        imports.grants["i"] = type("Grant", (), {"expires": clock.now + 5})()
        assert imports.holds() == [("staged-media", 5)]
        clock.now += 600
        assert (trash.holds(), staging.holds(), imports.holds()) == ([], [("staged-media", None)], [])
    finally:
        staging.close()


def test_documents_and_tables_hold_as_long_as_python_keeps_them(clock):
    pdf = PdfWorkspace(isolated=False, clock=clock)
    try:
        pdf.documents["d"] = {"expires": clock.now + 1800, "busy": False, "revisions": {}}
        pdf.providers["p"] = {"expires": clock.now + 60}
        assert pdf.holds() == [("pdf-document", 1800), ("pdf-document", 60)]
        pdf.documents["d"]["busy"] = True
        pdf.jobs["j"] = {"state": "running", "expires": 0}
        clock.now += 1800
        assert pdf.holds() == [("pdf-job", None), ("pdf-document", None)]
    finally:
        pdf.close()
    tables = TableStore(clock=clock)
    tables.add("t", Table.__new__(Table))
    clock.now += 1000
    assert tables.holds() == [("data-table", 800)]
    clock.now += 800
    assert tables.holds() == []


@pytest.mark.parametrize("engine", [StorageCleaner, ApplicationsEngine])
def test_a_check_holds_while_it_runs_and_while_its_items_can_be_cleaned(engine, clock, tmp_path):
    cleaner = engine(home=str(tmp_path), clock=clock, native_token="grant")
    cleaner.jobs = {"a": {"state": "running", "created": 0.0}, "b": {"state": "ready", "created": clock.now},
                    "c": {"state": "failed", "created": clock.now}}
    cleaner.plans = {"p": {"expiresAt": clock.now + 300}}
    assert cleaner.holds() == [("scan", None), ("scan", 1800), ("cleanup", 300)]
    clock.now += 1800
    assert cleaner.holds() == [("scan", None)]


def test_uploaded_copies_and_open_invoice_folders_hold_for_half_an_hour_after_use(tmp_path, clock):
    workspaces = FileWorkspaceStore(root=str(tmp_path / "w"), clock=clock)
    key = workspaces.create_workspace()
    clock.now += 1000
    workspaces.get_workspace(key)
    clock.now += 1000
    assert workspaces.holds() == [("workspace", 800)]
    workspaces.clear_workspace(key)
    assert workspaces.holds() == []
    invoices = InvoiceLibraries(None, tmp_path / "bindings.json", clock=clock)
    invoices.repositories["lib"] = object()
    assert invoices.holds() == []
    invoices.get("lib")
    assert invoices.holds() == [("invoice-library", 1800)]
    clock.now += 1800
    assert invoices.holds() == []


# ---------------------------------------------------------------- a real process

class Process:
    """The API as the desktop app starts it, in a home folder of its own."""

    def __init__(self, home):
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self.port = probe.getsockname()[1]
        temporary = home / "tmp"
        temporary.mkdir(exist_ok=True)
        self.token = "api-token-for-tests-0123456789abcdef"
        self.child = subprocess.Popen(
            [sys.executable, str(ROOT / "backend_main.py")], cwd=ROOT, stderr=subprocess.PIPE,
            env={**os.environ, "HOME": str(home), "APPDATA": str(home), "XDG_STATE_HOME": str(home), "TMPDIR": str(temporary), "OFFICEKIT_API_PORT": str(self.port),
                 "OFFICEKIT_API_TOKEN": self.token, "OFFICEKIT_NATIVE_GRANT_TOKEN": GRANT})
        try:
            self.wait_until_ready()
        except BaseException:
            self.child.kill()
            self.child.communicate()
            raise

    def wait_until_ready(self):
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            try:
                if self.ask("GET", "/api/health")[0] == 200:
                    break
            except OSError:
                time.sleep(0.1)
        status, _ = self.ask("PUT", "/api/license/entitlement", {"activation_id": "A" * 22, "edition": "paid", "features": sorted({feature for feature in ROUTE_FEATURES.values() if feature}), "valid_for_seconds": 600})
        assert status == 204, status

    def ask(self, method, path, body=None):
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}", method=method, data=None if body is None else json.dumps(body).encode(),
            headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json", **SHELL})
        try:
            with urllib.request.urlopen(request, timeout=20) as answer:
                return answer.status, json.loads(answer.read() or "null")
        except urllib.error.HTTPError as error:
            return error.code, json.loads(error.read() or "null")

    def job(self, kind, selection, options):
        status, job = self.ask("POST", "/api/file-jobs", {"kind": kind, "selectionIds": [selection], "options": options})
        assert status == 202, job
        while job["state"] in {"queued", "running"}:
            time.sleep(0.02)
            job = self.ask("GET", f"/api/file-jobs/{job['id']}")[1]
        assert job["state"] == "ready", job
        return self.ask("GET", f"/api/file-jobs/{job['id']}/results")[1]


@pytest.mark.skipif(os.name == "nt", reason="the packaged Windows build is not supported yet")
def test_a_real_process_stops_when_idle_and_the_next_one_can_still_undo_a_rename(tmp_path):
    home = Path(os.path.realpath(tmp_path)) / "home"
    folder = home / "files"
    folder.mkdir(parents=True)
    (folder / "a.txt").write_text("a")
    first = Process(home)
    second = None
    try:
        chosen = first.ask("POST", "/api/file-selections", {"paths": [str(folder)], "access": "read-write"})[1]["id"]
        plan = first.job("rename-preview", chosen, {"pattern_type": "affix", "prefix": "new-"})
        done = first.job("rename-apply", chosen, {"previewId": plan["previewId"]})
        assert [path.name for path in folder.iterdir()] == ["new-a.txt"]
        status, busy = first.ask("POST", "/api/runtime-shutdowns", {"reason": "idle", "force": False})
        assert status == 409
        assert "rename-undo" not in {hold["kind"] for hold in busy["holds"]}

        assert first.ask("POST", "/api/runtime-shutdowns", {"reason": "quit", "force": True}) == (202, {"state": "stopping"})
        assert first.child.wait(timeout=20) == 0, first.child.stderr.read()
        assert not list((home / "tmp").glob("officekit-*"))

        second = Process(home)
        undone = second.job("rename-undo", chosen, {"previewId": done["undoId"]})
        assert (undone["renamed"], [path.name for path in folder.iterdir()]) == (1, ["a.txt"])
    finally:
        for process in (first, second):
            if process is not None:
                process.child.kill()
                process.child.communicate()
