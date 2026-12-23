"""A batch rename is written down first: a cut-off rename is rolled back and an undo outlives its process."""

import dataclasses
import json
import os
import stat
import threading
import time
from pathlib import Path

import pytest

from officekit.engines import engine_file_jobs, engine_rename_journal
from officekit.engines.engine_file_jobs import FileJobStore
from officekit.engines.engine_file_selections import FileSelectionStore
from officekit.engines.engine_rename_journal import MOVING_TTL, RenameJournal, start_recovery_thread

pytestmark = pytest.mark.skipif(os.name == "nt", reason="descriptor-relative renames are macOS and Linux only")


class Killed(BaseException):
    """Stands for a kill: no handler of the rename runs after it."""


@pytest.fixture
def folder(tmp_path):
    path = Path(os.path.realpath(tmp_path)) / "files"
    path.mkdir()
    for name in "ab":
        (path / f"{name}.txt").write_text(name)
    return path


@pytest.fixture
def journal(tmp_path):
    return RenameJournal(tmp_path / "app" / "rename-journal")


def store(journal, folder):
    selections = FileSelectionStore(native_token="grant")
    jobs = FileJobStore(selections, release_profile="full", journal=journal)
    return jobs, selections.register_native([str(folder)], "read-write", "grant")["id"]


def run(jobs, key, kind, options):
    job = jobs.submit({"kind": kind, "selectionIds": [key], "options": options})["id"]
    jobs.executor.submit(lambda: None).result(timeout=20)
    while jobs.status(job)["state"] in {"queued", "running"}:
        pass
    status = jobs.status(job)
    return {**status, "result": jobs.result(job) if status["state"] == "ready" else None}


def swap(jobs, key):
    """a.txt and b.txt trade names, the hardest case to roll back."""
    plan = run(jobs, key, "rename-preview", {"pattern_type": "affix", "prefix": "x"})["result"]
    preview = jobs.previews[plan["previewId"]]
    paths = [item.path for item, _ in preview["mapping"]]
    preview["mapping"] = [(item, paths[1 - index]) for index, (item, _) in enumerate(preview["mapping"])]
    return {"previewId": plan["previewId"]}


def contents(folder):
    return {path.name: path.read_text() for path in folder.iterdir()}


def entries(journal):
    return [json.loads(path.read_text()) for path in sorted(Path(journal.folder).glob("*"))]


def test_the_plan_is_on_disk_before_a_file_moves_and_becomes_the_undo(folder, journal, monkeypatch):
    seen = []
    rename = engine_file_jobs.exclusive_rename

    def watch(*args):
        seen.append([entry["state"] for entry in entries(journal)])
        rename(*args)

    monkeypatch.setattr(engine_file_jobs, "exclusive_rename", watch)
    jobs, key = store(journal, folder)
    done = run(jobs, key, "rename-apply", swap(jobs, key))["result"]
    assert seen == [["moving"]] * 4
    assert contents(folder) == {"a.txt": "b", "b.txt": "a"}
    assert [entry["state"] for entry in entries(journal)] == ["undo"]
    path = Path(journal.folder) / f"{done['undoId']}.json"
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700
    jobs.close()


def test_an_undo_works_in_the_next_process_and_only_once(folder, journal):
    jobs, key = store(journal, folder)
    undo = {"previewId": run(jobs, key, "rename-apply", swap(jobs, key))["result"]["undoId"]}
    jobs.close()
    jobs, other = store(journal, folder)
    with pytest.raises(FileExistsError):
        jobs.submit({"kind": "rename-undo", "selectionIds": [other], "options": undo})
    assert run(jobs, key, "rename-undo", undo)["result"]["renamed"] == 2
    assert contents(folder) == {"a.txt": "a", "b.txt": "b"}
    assert entries(journal) == []
    with pytest.raises(FileExistsError):
        jobs.submit({"kind": "rename-undo", "selectionIds": [key], "options": undo})
    jobs.close()


def test_a_saved_undo_does_not_hold_the_process_and_an_unsaved_one_does(folder, journal, tmp_path):
    jobs, key = store(journal, folder)
    run(jobs, key, "rename-apply", swap(jobs, key))
    assert "rename-undo" not in {kind for kind, _ in jobs.holds()}
    jobs.close()
    blocked = tmp_path / "file"
    blocked.write_text("")
    jobs, key = store(RenameJournal(blocked / "rename-journal"), folder)
    assert run(jobs, key, "rename-apply", swap(jobs, key))["state"] == "ready"
    assert ("rename-undo" in {kind for kind, _ in jobs.holds()}) and contents(folder) == {"a.txt": "a", "b.txt": "b"}
    jobs.close()


@pytest.mark.parametrize("step", range(4))
def test_a_kill_at_any_step_is_rolled_back_at_the_next_start(folder, journal, monkeypatch, step):
    jobs, key = store(journal, folder)
    options = swap(jobs, key)
    rename, moves = engine_file_jobs.exclusive_rename, []

    def killed(*args):
        if len(moves) == step:
            raise Killed
        moves.append(args)
        rename(*args)

    monkeypatch.setattr(engine_file_jobs, "exclusive_rename", killed)
    job = jobs.submit({"kind": "rename-apply", "selectionIds": [key], "options": options})["id"]
    jobs.executor.shutdown(wait=True)
    assert [entry["state"] for entry in entries(journal)] == ["moving"], job
    # While that process runs, its rename is its own business.
    before = contents(folder)
    journal.recover()
    assert contents(folder) == before
    RenameJournal(journal.folder, process_started=lambda pid: None).recover()
    assert contents(folder) == {"a.txt": "a", "b.txt": "b"}
    assert entries(journal) == []


def test_a_rename_that_fails_leaves_no_entry(folder, journal, monkeypatch):
    rename, calls = engine_file_jobs.exclusive_rename, []

    def fail_once(*args):
        calls.append(args)
        if len(calls) == 3:
            raise OSError
        rename(*args)

    monkeypatch.setattr(engine_file_jobs, "exclusive_rename", fail_once)
    jobs, key = store(journal, folder)
    assert run(jobs, key, "rename-apply", swap(jobs, key))["state"] == "failed"
    assert contents(folder) == {"a.txt": "a", "b.txt": "b"}
    assert entries(journal) == []
    jobs.close()


def cut_off(folder, journal):
    """b.txt is stranded under its temporary name; the process that did it has ended."""
    jobs, key = store(journal, folder)
    options = swap(jobs, key)
    preview = jobs.previews[options["previewId"]]
    moves = [(item, target, f".officekit-rename-{index}") for index, (item, target) in enumerate(preview["mapping"])]
    assert journal.begin("11111111-1111-4111-8111-111111111111", key, jobs.selections.get(key), moves)
    jobs.close()
    item = next(item for item, _, _ in moves if item.path.endswith("b.txt"))
    temporary = next(temporary for member, _, temporary in moves if member is item)
    os.rename(item.path, folder / temporary)
    return RenameJournal(journal.folder, process_started=lambda pid: None), folder / temporary


def test_recovery_never_replaces_a_file_that_took_the_name(folder, journal):
    recovery, _ = cut_off(folder, journal)
    (folder / "b.txt").write_text("someone else's")
    recovery.recover()
    # Both names are taken, so the file keeps its temporary name and is tried again at the next start.
    assert contents(folder)["b.txt"] == "someone else's"
    assert len(entries(journal)) == 1
    os.unlink(folder / "b.txt")
    recovery.recover()
    assert contents(folder) == {"a.txt": "a", "b.txt": "b"}
    assert entries(journal) == []


@pytest.mark.parametrize("moved_on", [False, True])
def test_a_drive_that_comes_back_under_another_number_is_put_right(folder, journal, moved_on):
    """macOS numbers a drive when it is connected, so after a restart the same files are on another number."""
    recovery, temporary = cut_off(folder, journal)
    path = next(Path(journal.folder).iterdir())
    entry = json.loads(path.read_text())
    if moved_on:  # stopped one step later: under its new name
        os.unlink(folder / "a.txt")
        os.rename(temporary, folder / "a.txt")
    for file in entry["files"]:
        file["signature"][0] += 1
    path.write_text(json.dumps(entry))
    recovery.recover()
    assert contents(folder)["b.txt"] == "b"
    assert not temporary.exists()
    assert entries(journal) == []


def test_another_drive_in_the_same_place_is_left_alone(folder, journal):
    recovery, temporary = cut_off(folder, journal)
    path = next(Path(journal.folder).iterdir())
    entry = json.loads(path.read_text())
    for file in entry["files"]:
        file["signature"][0] += 1
        file["signature"][3] += 1
    path.write_text(json.dumps(entry))
    before = contents(folder)
    recovery.recover()
    assert contents(folder) == before
    assert temporary.exists()
    # Theirs may still come back, so the plan is kept.
    for file in entry["files"]:
        file["signature"][0] -= 1
        file["signature"][3] -= 1
    assert len(entries(journal)) == 1
    path.write_text(json.dumps(entry))
    recovery.recover()
    assert contents(folder) == {"a.txt": "a", "b.txt": "b"}
    assert entries(journal) == []


def test_a_file_replaced_while_it_is_put_back_is_left_where_it_was(folder, journal, monkeypatch):
    recovery, temporary = cut_off(folder, journal)
    rename = engine_rename_journal.exclusive_rename

    def replace_first(source, target, parent):
        if source == temporary.name and temporary.read_text() != "not ours":
            os.rename(temporary, folder / "keep")
            temporary.write_text("not ours")
        rename(source, target, parent)

    monkeypatch.setattr(engine_rename_journal, "exclusive_rename", replace_first)
    recovery.recover()
    assert temporary.read_text() == "not ours"
    assert len(entries(journal)) == 1


def test_files_a_failed_repair_left_behind_are_not_renamed_and_are_tried_again(folder, journal, monkeypatch):
    """An undo would count them as deleted and be forgotten."""
    jobs, key = store(journal, folder)
    undo = {"previewId": run(jobs, key, "rename-apply", swap(jobs, key))["result"]["undoId"]}
    saved = jobs.previews[undo["previewId"]]["mapping"]
    moves = [(item, target, f".officekit-rename-{index}") for index, (item, target) in enumerate(saved)]
    assert journal.begin("11111111-1111-4111-8111-111111111111", key, jobs.selections.get(key), moves)
    jobs.close()
    os.rename(moves[0][0].path, folder / moves[0][2])
    (folder / "other.txt").write_text("other")

    restarted = RenameJournal(journal.folder, process_started=lambda pid: None)
    rename = engine_rename_journal.exclusive_rename

    def refuse(*_):
        raise PermissionError

    monkeypatch.setattr(engine_rename_journal, "exclusive_rename", refuse)
    restarted.recover()
    jobs, _ = store(restarted, folder)
    status = run(jobs, key, "rename-undo", undo)
    assert status["state"] == "failed" and "could not be put right yet" in status["error"]
    assert not restarted.is_stranded({str(folder / "other.txt")})
    assert len(entries(restarted)) == 2

    monkeypatch.setattr(engine_rename_journal, "exclusive_rename", rename)
    assert run(jobs, key, "rename-undo", undo)["result"]["renamed"] == 2
    assert contents(folder) == {"a.txt": "a", "b.txt": "b", "other.txt": "other"}
    assert entries(restarted) == []
    jobs.close()


def test_an_undo_moves_nothing_on_a_drive_with_another_number_and_is_kept(folder, journal):
    """A backup drive in the same place can have the same names, sizes, times and file ids."""
    jobs, key = store(journal, folder)
    undo = {"previewId": run(jobs, key, "rename-apply", swap(jobs, key))["result"]["undoId"]}
    jobs.close()
    path = next(Path(journal.folder).iterdir())
    saved = path.read_text()
    entry = json.loads(saved)
    for file in entry["files"]:
        file["signature"][0] += 1
    path.write_text(json.dumps(entry))
    jobs, _ = store(RenameJournal(journal.folder), folder)
    before = contents(folder)
    status = run(jobs, key, "rename-undo", undo)
    assert status["state"] == "failed" and "Reconnect its drive" in status["error"]
    assert contents(folder) == before
    assert len(entries(journal)) == 1
    jobs.close()
    path.write_text(saved)  # its own drive is back
    jobs, _ = store(RenameJournal(journal.folder), folder)
    assert run(jobs, key, "rename-undo", undo)["result"]["renamed"] == 2
    jobs.close()


@pytest.mark.parametrize("can_be_emptied", [True, False])
def test_an_undo_works_once_also_when_its_record_cannot_be_deleted(folder, journal, monkeypatch, can_be_emptied):
    jobs, key = store(journal, folder)
    undo = {"previewId": run(jobs, key, "rename-apply", swap(jobs, key))["result"]["undoId"]}
    record = Path(journal.folder) / f"{undo['previewId']}.json"
    unlink = os.unlink

    def refuse(path, *args, **kwargs):
        if str(path) == str(record):
            raise PermissionError
        unlink(path, *args, **kwargs)

    monkeypatch.setattr(os, "unlink", refuse)
    if not can_be_emptied:
        record.chmod(0o400)
    assert run(jobs, key, "rename-undo", undo)["result"]["renamed"] == 2
    assert record.exists()
    assert journal.undo(undo["previewId"]) is None
    with pytest.raises(FileExistsError, match="no longer be undone"):
        run(jobs, key, "rename-undo", undo)
    assert contents(folder) == {"a.txt": "a", "b.txt": "b"}
    if can_be_emptied:  # so the next process cannot use it either
        assert RenameJournal(journal.folder).undo(undo["previewId"]) is None
    jobs.close()


def test_an_undo_leaves_out_a_file_that_was_replaced_as_it_was_renamed(folder, journal, monkeypatch):
    jobs, key = store(journal, folder)
    plan = run(jobs, key, "rename-preview", {"pattern_type": "affix", "prefix": "x-"})["result"]
    rename = engine_file_jobs.exclusive_rename

    def replaced(source, target, parent):
        rename(source, target, parent)
        if target == "x-a.txt":
            os.rename(folder / target, folder / "keep")
            (folder / target).write_text("not ours")

    monkeypatch.setattr(engine_file_jobs, "exclusive_rename", replaced)
    undo = {"previewId": run(jobs, key, "rename-apply", {"previewId": plan["previewId"]})["result"]["undoId"]}
    assert run(jobs, key, "rename-undo", undo)["result"]["renamed"] == 1
    assert contents(folder) == {"b.txt": "b", "x-a.txt": "not ours", "keep": "a"}
    jobs.close()


def test_a_rename_whose_record_cannot_be_cleared_is_taken_back(folder, journal, monkeypatch):
    """Otherwise the next start would roll it back after it was reported as done."""
    jobs, key = store(journal, folder)
    options = swap(jobs, key)
    begin = journal.begin

    def then_locked(*args):
        done = begin(*args)
        os.chmod(journal.folder, 0o500)
        return done

    monkeypatch.setattr(journal, "begin", then_locked)
    status = run(jobs, key, "rename-apply", options)
    os.chmod(journal.folder, 0o700)
    assert status["state"] == "failed" and "could not update its record" in status["error"]
    assert contents(folder) == {"a.txt": "a", "b.txt": "b"}
    # The record that stayed goes with the next rename.
    monkeypatch.setattr(journal, "begin", begin)
    assert run(jobs, key, "rename-apply", swap(jobs, key))["state"] == "ready"
    assert [entry["state"] for entry in entries(journal)] == ["undo"]
    jobs.close()


def test_a_rename_that_is_only_partly_taken_back_keeps_its_record(folder, journal, monkeypatch):
    jobs, key = store(journal, folder)
    options = swap(jobs, key)
    monkeypatch.setattr(journal, "finish", lambda *args: journal.remove(args[0], needed=True))
    begin, rename = journal.begin, engine_file_jobs.exclusive_rename

    def then_locked(*args):
        done = begin(*args)
        os.chmod(journal.folder, 0o500)
        return done

    def no_way_back(source, target, parent):
        if source.startswith(".officekit-rename-") and os.path.exists(folder / "stop"):
            raise PermissionError
        rename(source, target, parent)
        if {"a.txt", "b.txt"} <= {path.name for path in folder.iterdir()} and source.startswith(".officekit-rename-"):
            (folder / "stop").touch()

    monkeypatch.setattr(journal, "begin", then_locked)
    monkeypatch.setattr(engine_file_jobs, "exclusive_rename", no_way_back)
    status = run(jobs, key, "rename-apply", options)
    os.chmod(journal.folder, 0o700)
    assert status["state"] == "failed"
    assert sum(name.startswith(".officekit-rename-") for name in contents(folder)) == 2
    monkeypatch.undo()
    # Another rename does not clear it away, and the next start puts the files right.
    (folder / "stop").unlink()
    (folder / "c.txt").write_text("c")
    other, _ = store(journal, folder)
    chosen = other.selections.register_native([str(folder / "c.txt")], "read-write", "grant")["id"]
    plan = run(other, chosen, "rename-preview", {"pattern_type": "affix", "prefix": "x-"})["result"]
    assert run(other, chosen, "rename-apply", {"previewId": plan["previewId"]})["state"] == "ready"
    RenameJournal(journal.folder, process_started=lambda pid: None).recover()
    assert contents(folder) == {"a.txt": "a", "b.txt": "b", "x-c.txt": "c"}
    jobs.close()
    other.close()


def test_a_settled_folder_is_not_touched_when_another_one_is_tried_again(folder, journal, monkeypatch):
    second = folder.with_name("second")
    second.mkdir()
    (second / "c.txt").write_text("c")
    jobs, _ = store(journal, folder)
    key = jobs.selections.register_native([str(folder), str(second)], "read-write", "grant")["id"]
    plan = run(jobs, key, "rename-preview", {"pattern_type": "affix", "prefix": "x-"})["result"]
    saved = jobs.previews[plan["previewId"]]["mapping"]
    moves = [(item, target, f".officekit-rename-{index}") for index, (item, target) in enumerate(saved)]
    assert journal.begin("11111111-1111-4111-8111-111111111111", key, jobs.selections.get(key), moves)
    jobs.close()
    for item, _, temporary in moves:
        os.rename(item.path, Path(item.path).with_name(temporary))
    (folder / "a.txt").write_text("in the way")

    restarted = RenameJournal(journal.folder, process_started=lambda pid: None)
    rename = engine_rename_journal.exclusive_rename

    def refuse_second(source, target, parent):
        if "c.txt" in target:
            raise PermissionError
        rename(source, target, parent)

    monkeypatch.setattr(engine_rename_journal, "exclusive_rename", refuse_second)
    restarted.recover()
    assert contents(folder) == {"a.txt": "in the way", "x-a.txt": "a", "b.txt": "b"}
    monkeypatch.setattr(engine_rename_journal, "exclusive_rename", rename)
    (folder / "a.txt").unlink()
    assert not restarted.is_stranded({str(second / "c.txt")})
    assert contents(second) == {"c.txt": "c"}
    assert contents(folder) == {"x-a.txt": "a", "b.txt": "b"}
    assert entries(restarted) == []


def two_stranded_folders(folder, journal, monkeypatch):
    """Both folders have a file under its temporary name, and the repair can work again."""
    second = folder.with_name("second")
    second.mkdir()
    (second / "c.txt").write_text("c")
    jobs, _ = store(journal, folder)
    key = jobs.selections.register_native([str(folder), str(second)], "read-write", "grant")["id"]
    plan = run(jobs, key, "rename-preview", {"pattern_type": "affix", "prefix": "x-"})["result"]
    moves = [(item, target, f".officekit-rename-{index}") for index, (item, target) in enumerate(jobs.previews[plan["previewId"]]["mapping"])]
    assert journal.begin("11111111-1111-4111-8111-111111111111", key, jobs.selections.get(key), moves)
    jobs.close()
    for item, _, temporary in moves:
        os.rename(item.path, Path(item.path).with_name(temporary))
    restarted = RenameJournal(journal.folder, process_started=lambda pid: None)

    def refuse(*_):
        raise PermissionError

    with monkeypatch.context() as patched:
        patched.setattr(engine_rename_journal, "exclusive_rename", refuse)
        restarted.recover()
    return restarted, second


def test_a_repair_stays_in_the_folders_of_the_rename_that_asks_for_it(folder, journal, monkeypatch):
    restarted, second = two_stranded_folders(folder, journal, monkeypatch)
    before = contents(folder)
    # Known by its temporary name too.
    assert not restarted.is_stranded({str(next(second.iterdir()))})
    assert contents(second) == {"c.txt": "c"}
    assert contents(folder) == before
    assert not restarted.is_stranded({str(folder / "a.txt")})
    assert contents(folder) == {"a.txt": "a", "b.txt": "b"}
    assert entries(restarted) == []


def test_two_jobs_do_not_repair_the_same_rename_at_once(folder, journal, monkeypatch):
    restarted, second = two_stranded_folders(folder, journal, monkeypatch)
    roll_back, inside, most = restarted._roll_back_folder, [], []

    def slow(*args):
        inside.append(1)
        most.append(len(inside))
        time.sleep(.1)
        try:
            return roll_back(*args)
        finally:
            inside.pop()

    monkeypatch.setattr(restarted, "_roll_back_folder", slow)
    threads = [threading.Thread(target=restarted.is_stranded, args=({str(path)},)) for path in (folder / "a.txt", second / "c.txt")]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(20)
    assert max(most) == 1
    assert (contents(folder), contents(second)) == ({"a.txt": "a", "b.txt": "b"}, {"c.txt": "c"})
    assert entries(restarted) == []


def test_the_new_names_are_on_disk_before_the_record_says_so(folder, journal, monkeypatch):
    jobs, key = store(journal, folder)
    options = swap(jobs, key)
    order = []
    monkeypatch.setattr(engine_file_jobs, "sync_folder", lambda _: order.append("names"))
    finish = journal.finish
    monkeypatch.setattr(journal, "finish", lambda *args: order.append("record") or finish(*args))
    synced = []
    monkeypatch.setattr(engine_rename_journal, "sync_folder", synced.append)
    run(jobs, key, "rename-apply", options)
    assert order == ["names", "record"]
    assert journal.folder in synced and os.path.dirname(journal.folder) in synced
    jobs.close()


def test_two_undos_of_one_selection_keep_the_longer_time(folder, journal):
    jobs, key = store(journal, folder)
    selections = jobs.selections
    saved = selections.get(key)
    fresh = FileSelectionStore(native_token="grant", clock=lambda: 0)
    fresh.restore(key, dataclasses.replace(saved), 100)
    fresh.restore(key, dataclasses.replace(saved), 500)
    assert fresh.get(key).expires == 500
    assert fresh.holds() == []
    jobs.close()


def test_an_undo_waits_until_a_cut_off_rename_is_put_right(folder, journal, monkeypatch):
    """Pressing Undo is what starts the process again, so both begin at the same moment."""
    jobs, key = store(journal, folder)
    undo = {"previewId": run(jobs, key, "rename-apply", swap(jobs, key))["result"]["undoId"]}
    saved = jobs.previews[undo["previewId"]]["mapping"]
    moves = [(item, target, f".officekit-rename-{index}") for index, (item, target) in enumerate(saved)]
    assert journal.begin("11111111-1111-4111-8111-111111111111", key, jobs.selections.get(key), moves)
    jobs.close()
    for item, _, temporary in moves:
        os.rename(item.path, folder / temporary)

    restarted = RenameJournal(journal.folder, process_started=lambda pid: None)
    may_go_on, settle = threading.Event(), restarted._settle
    monkeypatch.setattr(restarted, "_settle", lambda *entry: may_go_on.wait(20) and settle(*entry))
    recovery = start_recovery_thread(restarted)
    jobs, _ = store(restarted, folder)
    job = jobs.submit({"kind": "rename-undo", "selectionIds": [key], "options": undo})["id"]
    time.sleep(.2)
    may_go_on.set()
    recovery.join(20)
    jobs.executor.shutdown(wait=True)
    assert jobs.result(job)["renamed"] == 2
    assert contents(folder) == {"a.txt": "a", "b.txt": "b"}
    assert entries(restarted) == []


def test_a_rename_is_refused_while_a_drive_holds_up_the_repair(folder, journal, monkeypatch):
    monkeypatch.setattr(engine_file_jobs, "RECOVERY_WAIT_SECONDS", .05)
    jobs, key = store(journal, folder)
    undo = {"previewId": run(jobs, key, "rename-apply", swap(jobs, key))["result"]["undoId"]}
    journal.recovered.clear()
    status = run(jobs, key, "rename-undo", undo)
    assert (status["state"], status["error"]) == ("failed", "An earlier rename is still being put right. Try again in a moment.")
    assert contents(folder) == {"a.txt": "b", "b.txt": "a"}
    journal.recovered.set()
    assert run(jobs, key, "rename-undo", undo)["result"]["renamed"] == 2
    jobs.close()


def test_recovery_leaves_a_different_file_with_the_temporary_name_alone(folder, journal):
    recovery, temporary = cut_off(folder, journal)
    keep = folder / "keep"
    os.rename(temporary, keep)
    temporary.write_text("not ours")
    recovery.recover()
    assert temporary.read_text() == "not ours"
    assert keep.read_text() == "b"


def test_a_rename_on_a_missing_drive_waits_and_is_given_up_in_the_end(folder, journal):
    recovery, _ = cut_off(folder, journal)
    away = folder.with_name("away")
    os.rename(folder, away)
    recovery.recover()
    assert len(entries(journal)) == 1
    now = recovery.clock()
    recovery.clock = lambda: now + MOVING_TTL + 1
    recovery.recover()
    assert entries(journal) == []


def test_old_undos_are_dropped_and_only_the_newest_are_kept(folder, journal):
    jobs, key = store(journal, folder)
    selection = jobs.selections.get(key)
    ids = [f"{index:08d}-1111-4111-8111-111111111111" for index in range(4)]
    for index, name in enumerate(ids):
        assert journal.finish(name, key, selection, [], 100 + index)
    journal.recover(keep=2)
    assert [journal.undo(name) is not None for name in ids] == [False, False, True, True]
    now = journal.clock()
    journal.clock = lambda: now + 200
    assert journal.undo(ids[3]) is None
    journal.recover()
    assert entries(journal) == []
    jobs.close()


@pytest.mark.parametrize("change", [
    lambda entry: entry.update(version=2),
    lambda entry: entry.update(more=1),
    lambda entry: entry["files"][0].update(target="/elsewhere/a.txt"),
    lambda entry: entry["files"][0].update(temporary="../a.txt"),
    lambda entry: entry["files"][0].update(temporary="a.txt"),
    lambda entry: entry["files"][0].update(temporary=None),
])
def test_an_entry_that_was_tampered_with_moves_nothing(folder, journal, change):
    recovery, temporary = cut_off(folder, journal)
    path = next(Path(journal.folder).iterdir())
    entry = json.loads(path.read_text())
    change(entry)
    path.write_text(json.dumps(entry))
    recovery.recover()
    assert temporary.exists() and path.exists()
    now = recovery.clock()
    recovery.clock = lambda: now + MOVING_TTL + 1
    recovery.recover()
    assert not path.exists()


def test_a_link_or_a_bad_id_is_not_read(folder, journal, tmp_path):
    jobs, key = store(journal, folder)
    name = "11111111-1111-4111-8111-111111111111"
    assert journal.finish(name, key, jobs.selections.get(key), [], 100)
    assert journal.undo(name)
    path = Path(journal.folder) / f"{name}.json"
    os.rename(path, tmp_path / "moved.json")
    path.symlink_to(tmp_path / "moved.json")
    assert journal.undo(name) is None
    assert journal.undo("../moved") is None
    jobs.close()


def test_an_undo_that_cannot_be_saved_is_not_rolled_back_later(folder, journal, monkeypatch):
    jobs, key = store(journal, folder)
    options = swap(jobs, key)
    write = journal._write
    monkeypatch.setattr(journal, "_write", lambda key, state, *rest: state == "moving" and write(key, state, *rest))
    assert run(jobs, key, "rename-apply", options)["state"] == "ready"
    assert entries(journal) == []
    assert ("rename-undo" in {kind for kind, _ in jobs.holds()})
    jobs.close()
