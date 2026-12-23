"""Temp folders left by a killed API process are removed at the next start; nothing else is touched."""

import os
import subprocess
import sys
from pathlib import Path

import pytest

import backend_main
from officekit.engines import engine_temp_roots as roots
from officekit.engines.engine_file_selections import FileSelectionStore
from officekit.engines.engine_media_jobs import MediaJobStore
from officekit.engines.engine_media_staging import MediaStagingStore
from officekit.engines.engine_workspaces import FileWorkspaceStore

GONE = 4242


def folder(directory, name):
    path = directory / name
    path.mkdir()
    (path / "scan.pdf").write_bytes(b"data")
    return path


def sweep(directory, alive=()):
    return roots.sweep_abandoned(str(directory), pid_exists=lambda pid: pid in alive)


@pytest.mark.parametrize("kind", [roots.WORKSPACES, roots.MEDIA, roots.MEDIA_STAGING])
def test_a_folder_of_an_ended_process_is_removed(tmp_path, kind):
    path = folder(tmp_path, f"{kind}-pid{GONE}-ab_12xyz")
    assert sweep(tmp_path) == 1
    assert not path.exists()


def test_a_folder_of_a_running_process_stays(tmp_path):
    path = folder(tmp_path, f"{roots.MEDIA}-pid{GONE}-ab12")
    assert sweep(tmp_path, alive={GONE}) == 0
    assert (path / "scan.pdf").exists()


@pytest.mark.parametrize("name", [
    "officekit-media-ab12cd34",
    "officekit-media-pdf-ab12",
    f"officekit-media-verb-pid{GONE}-ab12",
    f"officekit-media-pid{GONE}",
    "officekit-media-pid0-ab12",
    "officekit-media-pid99999999999-ab12",
    f"my-officekit-media-pid{GONE}-ab12",
    "Documents",
])
def test_a_folder_without_our_exact_name_stays(tmp_path, name):
    path = folder(tmp_path, name)
    assert sweep(tmp_path) == 0
    assert path.exists()


@pytest.mark.skipif(os.name == "nt", reason="links need extra rights on Windows")
def test_a_link_with_our_name_is_not_followed(tmp_path):
    target = folder(tmp_path, "keep")
    link = tmp_path / f"{roots.MEDIA}-pid{GONE}-ab12"
    link.symlink_to(target)
    assert sweep(tmp_path) == 0
    assert link.is_symlink() and (target / "scan.pdf").exists()


def test_a_file_with_our_name_stays(tmp_path):
    path = tmp_path / f"{roots.MEDIA}-pid{GONE}-ab12"
    path.write_bytes(b"x")
    assert sweep(tmp_path) == 0
    assert path.exists()


@pytest.mark.skipif(not hasattr(os, "getuid"), reason="POSIX owners only")
def test_another_users_folder_stays(tmp_path, monkeypatch):
    path = folder(tmp_path, f"{roots.MEDIA}-pid{GONE}-ab12")
    monkeypatch.setattr(roots.os, "getuid", lambda: os.stat(path).st_uid + 1)
    assert sweep(tmp_path) == 0
    assert path.exists()


def test_one_failure_does_not_stop_the_sweep(tmp_path, monkeypatch):
    folder(tmp_path, f"{roots.MEDIA}-pid{GONE}-aa")
    folder(tmp_path, f"{roots.MEDIA}-pid{GONE}-bb")
    real, calls = roots.shutil.rmtree, []

    def flaky(path):
        calls.append(path)
        if len(calls) == 1:
            raise PermissionError("busy")
        real(path)

    monkeypatch.setattr(roots.shutil, "rmtree", flaky)
    assert sweep(tmp_path) == 1
    assert len(list(tmp_path.iterdir())) == 1


def test_a_folder_too_deep_to_remove_does_not_stop_the_sweep(tmp_path, monkeypatch):
    first, second = (folder(tmp_path, f"{roots.MEDIA}-pid{GONE}-{name}") for name in ("aa", "bb"))
    remove = roots.shutil.rmtree

    def too_deep(path):
        if path == str(first):
            raise RecursionError
        remove(path)

    monkeypatch.setattr(roots.shutil, "rmtree", too_deep)
    monkeypatch.setattr(roots.os, "listdir", lambda _: [first.name, second.name])
    assert sweep(tmp_path) == 1
    assert first.exists() and not second.exists()


@pytest.mark.parametrize("inside_profile", [True, False])
def test_without_file_owners_only_a_temp_folder_in_the_users_profile_is_swept(tmp_path, monkeypatch, inside_profile):
    monkeypatch.delattr(roots.os, "getuid", raising=False)
    profile = tmp_path if inside_profile else tmp_path / "someone"
    monkeypatch.setattr(roots.os.path, "expanduser", lambda _: str(profile))
    path = folder(tmp_path, f"{roots.MEDIA}-pid{GONE}-ab12")
    assert sweep(tmp_path) == int(inside_profile)
    assert path.exists() is not inside_profile


def test_a_missing_temp_directory_is_not_an_error(tmp_path):
    assert roots.sweep_abandoned(str(tmp_path / "none")) == 0


def test_every_store_names_its_folder_so_the_sweep_can_find_it(tmp_path, monkeypatch):
    monkeypatch.setattr(roots.tempfile, "tempdir", str(tmp_path))
    staging = MediaStagingStore()
    workspaces = FileWorkspaceStore()
    media = MediaJobStore(FileSelectionStore(), None)
    try:
        for store, kind in ((staging, roots.MEDIA_STAGING), (workspaces, roots.WORKSPACES), (media, roots.MEDIA)):
            name = Path(store.root).name
            assert name.startswith(f"{kind}-pid{os.getpid()}-")
            assert roots._OWNED_NAME.fullmatch(name)
        assert roots.sweep_abandoned(str(tmp_path)) == 0
        assert sweep(tmp_path) == 3
    finally:
        staging._stop_cleanup.set()
        media.executor.shutdown(wait=False)


def test_the_sidecar_sweeps_a_killed_process_folder_at_start(tmp_path, monkeypatch):
    ended = subprocess.Popen([sys.executable, "-c", "pass"])
    ended.wait()
    path = folder(tmp_path, f"{roots.WORKSPACES}-pid{ended.pid}-ab12")
    monkeypatch.setattr(roots.tempfile, "tempdir", str(tmp_path))
    backend_main.start_temp_sweep().join(timeout=10)
    assert not path.exists()
    source = Path(backend_main.__file__).read_text(encoding="utf-8")
    assert "start_temp_sweep()" in source.split('if __name__ == "__main__":')[-1]
