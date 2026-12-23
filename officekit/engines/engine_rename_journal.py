"""What a batch rename writes to disk, so a stop or a crash neither loses its undo nor strands a file.

One file per rename in a private folder: ``moving`` before the first file moves, then ``undo`` once all have moved.
At the next start a rename that was cut off is rolled back. Paths and file ids only, never contents.
"""

import json
import os
import stat
import threading
import time
import uuid
from typing import Annotated, Literal

import psutil
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .engine_file_selections import SelectedFile, Selection, exclusive_rename, open_parent

FOLDER_NAME = 'rename-journal'
TEMPORARY_PREFIX = '.officekit-rename-'
MAX_JOURNAL_BYTES = 64 * 1024 ** 2
# A rename that was cut off waits this long for its drive to come back.
MOVING_TTL = 30 * 24 * 3600

Identity = Annotated[list[int], Field(min_length=2, max_length=2)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True)


class _Root(_Strict):
    path: str
    identity: Identity
    directory: bool


class _Selection(_Strict):
    id: str
    access: Literal['read', 'read-write']
    roots: list[_Root]


class _File(_Strict):
    root: str
    name: str
    path: str
    target: str
    temporary: str | None = None
    signature: Annotated[list[int | None], Field(min_length=6, max_length=6)]


class _Entry(_Strict):
    version: Literal[1]
    state: Literal['moving', 'undo']
    pid: int
    started: float
    expires: float
    selection: _Selection
    files: list[_File]


def _process_started(pid):
    """When the process with this id began, or None when there is none."""
    try:
        return psutil.Process(pid).create_time()
    except (psutil.Error, OverflowError, ValueError):
        return None


class RenameJournal:
    def __init__(self, folder, clock=time.time, process_started=_process_started):
        self.folder = os.path.abspath(folder)
        self.clock = clock
        self.process_started = process_started
        # Cleared while a rename that was cut off is being put right. Until then its files are not where they belong.
        self.recovered = threading.Event()
        self.recovered.set()

    def _path(self, key):
        return os.path.join(self.folder, f'{uuid.UUID(key)}.json')

    def _write(self, key, state, selection_id, selection, files, ttl):
        """True once the entry is safely on disk."""
        path = self._path(key)
        temporary = f'{path}.{uuid.uuid4().hex}.tmp'
        entry = _Entry(version=1, state=state, pid=os.getpid(), started=self.process_started(os.getpid()) or 0.0,
                       expires=self.clock() + ttl, files=files,
                       selection=_Selection(id=selection_id, access=selection.access,
                                            roots=[_Root(path=root, identity=list(ids), directory=directory)
                                                   for root, ids, directory in selection.roots]))
        try:
            data = entry.model_dump_json().encode()
            if len(data) > MAX_JOURNAL_BYTES:
                return False
            os.makedirs(self.folder, mode=0o700, exist_ok=True)
            with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as output:
                output.write(data)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary, path)
            return True
        except (OSError, ValueError):  # ValueError: a file name that is not valid Unicode
            self._unlink(temporary)
            return False

    @staticmethod
    def _unlink(path):
        try:
            os.unlink(path)
        except OSError:
            pass

    def begin(self, key, selection_id, selection, moves):
        """Before anything moves. ``moves`` is ``(SelectedFile, target path, temporary name)``."""
        return self._write(key, 'moving', selection_id, selection, [
            _File(root=item.root, name=item.name, path=item.path, target=target, temporary=temporary, signature=list(item.signature))
            for item, target, temporary in moves], MOVING_TTL)

    def finish(self, key, selection_id, selection, reverse, ttl):
        """All files moved: the same entry becomes the undo. ``reverse`` is ``(SelectedFile, original path)``."""
        done = self._write(key, 'undo', selection_id, selection, [
            _File(root=item.root, name=item.name, path=item.path, target=target, signature=list(item.signature))
            for item, target in reverse], ttl)
        if not done:
            # Left as it is, the next start would roll a finished rename back.
            self.remove(key)
        return done

    def remove(self, key):
        self._unlink(self._path(key))

    def _read(self, path):
        try:
            with open(os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0)), 'rb') as source:
                info = os.fstat(source.fileno())
                if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_JOURNAL_BYTES or (hasattr(os, 'getuid') and info.st_uid != os.getuid()):
                    return None
                entry = _Entry.model_validate(json.loads(source.read()))
        except (OSError, ValueError, ValidationError, RecursionError):
            return None
        moving = entry.state == 'moving'
        for file in entry.files:
            if os.path.dirname(file.path) != os.path.dirname(file.target):
                return None
            if moving and (not file.temporary or os.path.basename(file.temporary) != file.temporary or not file.temporary.startswith(TEMPORARY_PREFIX)):
                return None
        return entry

    def undo(self, key):
        """The undo saved under this id: ``(selection id, Selection roots, access, mapping, seconds left)`` or None."""
        try:
            entry = self._read(self._path(key))
        except ValueError:
            return None
        if entry is None or entry.state != 'undo' or entry.expires <= self.clock():
            return None
        roots = tuple((root.path, tuple(root.identity), root.directory) for root in entry.selection.roots)
        mapping = [(SelectedFile(entry.selection.id, file.root, file.path, file.name, tuple(file.signature)), file.target) for file in entry.files]
        return entry.selection.id, Selection(roots, entry.selection.access, 0), mapping, entry.expires - self.clock()

    def recover(self, keep=20):
        """At start: roll back renames whose process has gone, and drop entries that are out of date."""
        try:
            names = os.listdir(self.folder)
        except OSError:
            return
        undos = []
        for name in names:
            path = os.path.join(self.folder, name)
            entry = self._read(path) if name.endswith('.json') else None
            if entry is None:
                # Half-written or unreadable: nothing can be done with it, so it goes once it is old.
                try:
                    if os.lstat(path).st_mtime + MOVING_TTL <= self.clock():
                        self._unlink(path)
                except OSError:
                    pass
            elif entry.expires <= self.clock():
                self._unlink(path)
            elif entry.state == 'undo':
                undos.append((entry.expires, path))
            elif not self._running(entry) and self._roll_back(entry):
                self._unlink(path)
        for _, path in sorted(undos, reverse=True)[keep:]:
            self._unlink(path)

    def _running(self, entry):
        started = self.process_started(entry.pid)
        return started is not None and abs(started - entry.started) < 1

    def _roll_back(self, entry):
        folders = {}
        for file in entry.files:
            folders.setdefault(os.path.dirname(file.path), []).append(file)
        # Every folder is tried, also after one that is not there.
        return all([self._roll_back_folder(folder, files) for folder, files in folders.items()])

    @staticmethod
    def _roll_back_folder(folder, files):
        """True when no file is left under a temporary name. Each file is known by its id, never by its name alone."""
        complete = True
        try:
            with open_parent(files[0].path) as parent:
                listed = set(os.listdir(folder if parent is None else parent))

                def at(name):
                    return name if parent is not None else os.path.join(folder, name)

                def is_file(name, file):
                    try:
                        value = os.stat(at(name), dir_fd=parent, follow_symlinks=False)
                    except FileNotFoundError:
                        return False
                    if value.st_dev == file.signature[0]:
                        return value.st_ino == file.signature[1]
                    # A drive gets a new number when it is connected again, and some give their files new ids too.
                    return [value.st_size, value.st_mtime_ns] == file.signature[2:4] and (value.st_ino == file.signature[1] or name == file.temporary)

                # Back to the temporary names first, so files that swapped names do not block each other.
                for file in files:
                    original, target = os.path.basename(file.path), os.path.basename(file.target)
                    if original not in listed or not is_file(original, file):
                        if is_file(target, file):
                            exclusive_rename(at(target), at(file.temporary), parent)
                for file in files:
                    if not is_file(file.temporary, file):
                        continue
                    for name in (file.path, file.target):
                        try:
                            exclusive_rename(at(file.temporary), at(os.path.basename(name)), parent)
                            break
                        except OSError:
                            continue
                    else:
                        complete = False
        except (OSError, ValueError):
            return False
        return complete


def start_recovery_thread(journal):
    """In the background: a drive that does not answer must not delay the API."""
    def recover():
        try:
            journal.recover()
        finally:
            journal.recovered.set()

    journal.recovered.clear()
    thread = threading.Thread(target=recover, name='officekit-rename-recovery', daemon=True)
    thread.start()
    return thread
