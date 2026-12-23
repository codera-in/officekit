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


def sync_folder(folder):
    """Makes finished renames in a folder (a path or a descriptor) survive a power cut. Some drives cannot do it."""
    if os.name == 'nt' or folder is None:
        return
    try:
        if isinstance(folder, int):
            os.fsync(folder)
            return
        descriptor = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(descriptor)
        finally:
            os.close(descriptor)
    except OSError:
        pass


class RenameJournal:
    def __init__(self, folder, clock=time.time, process_started=_process_started):
        self.folder = os.path.abspath(folder)
        self.clock = clock
        self.process_started = process_started
        # Cleared while a rename that was cut off is being put right. Until then its files are not where they belong.
        self.recovered = threading.Event()
        self.recovered.set()
        # Entries with files that still have temporary names after that, and the folders these are in.
        self.stranded = {}
        self.settling = threading.Lock()
        # Entries that are done with but could not be deleted.
        self.undeleted = set()

    def _path(self, key):
        return os.path.join(self.folder, f'{uuid.UUID(key)}.json')

    def _write(self, key, state, selection_id, selection, files, ttl):
        entry = _Entry(version=1, state=state, pid=os.getpid(), started=self.process_started(os.getpid()) or 0.0,
                       expires=self.clock() + ttl, files=files,
                       selection=_Selection(id=selection_id, access=selection.access,
                                            roots=[_Root(path=root, identity=list(ids), directory=directory)
                                                   for root, ids, directory in selection.roots]))
        return self._save(self._path(key), entry)

    def _save(self, path, entry):
        """True once the entry is safely on disk."""
        temporary = f'{path}.{uuid.uuid4().hex}.tmp'
        try:
            data = entry.model_dump_json().encode()
            if len(data) > MAX_JOURNAL_BYTES:
                return False
            if not os.path.isdir(self.folder):
                os.makedirs(self.folder, mode=0o700, exist_ok=True)
                sync_folder(os.path.dirname(self.folder))
            for old in tuple(self.undeleted):
                self._unlink(old)
            with open(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), 'wb') as output:
                output.write(data)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary, path)
            sync_folder(self.folder)
            return True
        except (OSError, ValueError):  # ValueError: a file name that is not valid Unicode
            self._unlink(temporary)
            return False

    def _unlink(self, path, needed=False):
        """True once the entry is gone. One that cannot be deleted is emptied, so that nobody acts on it again, unless
        it is ``needed`` for as long as it is there."""
        try:
            os.unlink(path)
        except FileNotFoundError:
            pass
        except OSError:
            if needed:
                return False
            self.undeleted.add(path)
            try:
                os.close(os.open(path, os.O_WRONLY | os.O_TRUNC | getattr(os, 'O_NOFOLLOW', 0)))
            except OSError:
                return False
            return True
        self.undeleted.discard(path)
        sync_folder(self.folder)
        return True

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
            self.remove(key, needed=True)
        return done

    def remove(self, key, needed=False):
        """Fails when the entry stays: the next start would then roll a finished rename back. While the rename can still
        fail its entry is ``needed`` to put the files right."""
        if not self._unlink(self._path(key), needed):
            raise OSError('OfficeKit could not update its record of this rename')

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
            path = self._path(key)
        except ValueError:
            return None
        entry = None if path in self.undeleted else self._read(path)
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
            elif not self._running(entry):
                with self.settling:
                    self._settle(path, entry)
        for _, path in sorted(undos, reverse=True)[keep:]:
            self._unlink(path)

    def _running(self, entry):
        started = self.process_started(entry.pid)
        return started is not None and abs(started - entry.started) < 1

    def _settle(self, path, entry, only=None):
        """Tries every folder of the entry, also after one that is not there, or ``only`` these."""
        folders = {}
        for file in entry.files:
            folders.setdefault(os.path.dirname(file.path), []).append(file)
        _, stranded = self.stranded.pop(path, (None, set()))
        states = {folder: self._roll_back_folder(folder, files) if only is None or folder in only
                  else 'stranded' if folder in stranded else 'away' for folder, files in folders.items()}
        left = [file for folder, files in folders.items() if states[folder] != 'done' for file in files]
        if not left:
            self._unlink(path)
            return
        if len(left) < len(entry.files):
            # What is settled is not looked at again: a file could change its name long after.
            entry = entry.model_copy(update={'files': left})
            self._save(path, entry)
        if 'stranded' in states.values():
            self.stranded[path] = (entry, {folder for folder in folders if states[folder] == 'stranded'})

    def is_stranded(self, paths):
        """Whether one of these files is still under a temporary name after a cut-off rename. It is tried again first,
        but only in the folders of these files: another job may be at work in the others."""
        def held(entry, folders):
            return {folder for file in entry.files if (folder := os.path.dirname(file.path)) in folders
                    and not paths.isdisjoint((file.path, file.target, os.path.join(folder, file.temporary)))}

        # One at a time, or a job could write back an entry that another one has just finished with.
        with self.settling:
            for path, (entry, folders) in tuple(self.stranded.items()):
                if mine := held(entry, folders):
                    self._settle(path, entry, mine)
            return any(held(*value) for value in self.stranded.values())

    @staticmethod
    def _roll_back_folder(folder, files):
        """``done`` when no file is left under a temporary name, ``stranded`` when one is, and ``away`` when the
        folder or all of its files are not there: another drive may be in the place of theirs. Each file is known by its
        id, never by its name alone."""
        state, seen = 'done', False
        try:
            with open_parent(files[0].path) as parent:
                listed = set(os.listdir(folder if parent is None else parent))

                def at(name):
                    return name if parent is not None else os.path.join(folder, name)

                def find(name, file):
                    """The file's status when it has this name, else None."""
                    try:
                        value = os.stat(at(name), dir_fd=parent, follow_symlinks=False)
                    except FileNotFoundError:
                        return None
                    if value.st_dev == file.signature[0]:
                        return value if value.st_ino == file.signature[1] else None
                    # A drive gets a new number when it is connected again, and some give their files new ids too.
                    same = [value.st_size, value.st_mtime_ns] == file.signature[2:4] and (value.st_ino == file.signature[1] or name == file.temporary)
                    return value if same else None

                def move(value, name, new):
                    """Puts it back when another program replaced the file after it was looked at."""
                    exclusive_rename(at(name), at(new), parent)
                    moved = os.stat(at(new), dir_fd=parent, follow_symlinks=False)
                    if (moved.st_dev, moved.st_ino) != (value.st_dev, value.st_ino):
                        exclusive_rename(at(new), at(name), parent)
                        raise OSError('The file changed during recovery')

                # Back to the temporary names first, so files that swapped names do not block each other.
                for file in files:
                    original, target = os.path.basename(file.path), os.path.basename(file.target)
                    if original in listed and find(original, file):
                        seen = True
                        continue
                    value = find(target, file)
                    if value:
                        seen = True
                        move(value, target, file.temporary)
                for file in files:
                    value = find(file.temporary, file)
                    if not value:
                        continue
                    seen = True
                    # When another file has the old name by now, the new one is better than a temporary one.
                    for name in (file.path, file.target):
                        try:
                            move(value, file.temporary, os.path.basename(name))
                            break
                        except OSError:
                            continue
                    else:
                        state = 'stranded'
                sync_folder(parent)
        except FileNotFoundError:
            return 'stranded' if seen else 'away'
        except (OSError, ValueError):
            return 'stranded'
        return state if seen else 'away'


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
