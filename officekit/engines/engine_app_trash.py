"""Shared move-to-Trash and in-use detection for the Storage analyser and the Applications tool.

A move is descriptor-relative and never replaces an existing name. It is identity-checked under a held parent and
recorded in the Trash ledger so Restore from Trash can put it back. Files keep the full identity check (size and
times); folders are checked by device and inode only, because apps keep writing inside them.
"""
import bisect
import ctypes
import datetime
import errno
import os
import stat
import subprocess
import uuid

from officekit.engines.engine_file_selections import checked_path, exclusive_rename, identity, open_parent

LSOF = '/usr/sbin/lsof'
LSOF_ENV = {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'C'}
LSOF_TIMEOUT_SECONDS = 30
# APFS and HFS+ allow 255 bytes per name; the Trash name adds a 37-byte unique prefix.
NAME_MAX_BYTES = 255


class ItemOpenError(ValueError):
    """Some process has the item, or a file inside it, open."""


class OpenFiles:
    """The paths some process of this user has open, from one lsof run. Looked up by exact path or by folder."""

    def __init__(self, paths):
        self._paths = tuple(sorted({os.path.normpath(path) for path in paths if path.startswith('/')}))

    def __contains__(self, path):
        return self.holds(path)

    def holds(self, path):
        """True when path itself, or anything inside it, is open."""
        path = os.path.normpath(path)
        index = bisect.bisect_left(self._paths, path)
        if index < len(self._paths) and self._paths[index] == path:
            return True
        prefix = path.rstrip(os.sep) + os.sep
        index = bisect.bisect_left(self._paths, prefix)
        return index < len(self._paths) and self._paths[index].startswith(prefix)


def parse_lsof(output):
    """Paths from `lsof -Fn` output: lines starting with n. Other fields (p, f, …) are ignored."""
    return [line[1:] for line in output.splitlines() if line.startswith('n/')]


def parse_last_used(value):
    """Seconds since the epoch from an mdls date ('YYYY-MM-DD HH:MM:SS +0000'), or None."""
    value = value.strip()
    if not value or value == '(null)':
        return None
    try:
        return datetime.datetime.strptime(value, '%Y-%m-%d %H:%M:%S %z').timestamp()
    except ValueError:
        return None


def parse_mdls(output, count):
    """Values of `mdls -raw` for count files: NUL-separated. Any other shape is not an answer (all None)."""
    values = output.split('\0')
    if len(values) == count + 1 and not values[-1].strip():
        values = values[:-1]
    if len(values) != count:
        return [None] * count
    return [parse_last_used(value) for value in values]


def lsof_snapshot(executable=LSOF, runner=subprocess.run):
    """Open files of the current user's processes. Raises ValueError when the answer is not certain (fail closed)."""
    if not os.path.isfile(executable):
        raise ValueError('In-use file detection is unavailable')
    try:
        # -n -P: no host or port name lookups. Without them one run waits on DNS for every open connection (5-10 s
        # measured on a busy Mac against 0.1 s), and the cleanup asks before each folder.
        result = runner([executable, '-n', '-P', '-Fn', '-w', '-u', str(os.getuid())], stdout=subprocess.PIPE,
                        stderr=subprocess.PIPE, shell=False, timeout=LSOF_TIMEOUT_SECONDS, check=False, env=LSOF_ENV)
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ValueError('In-use detection was inconclusive') from error
    # lsof exits 1 when nothing matched; anything else, or any error text, is not an answer.
    if result.returncode not in (0, 1) or result.stderr:
        raise ValueError('In-use detection was inconclusive')
    paths = parse_lsof(result.stdout.decode('utf-8', 'surrogateescape'))
    return OpenFiles(os.path.realpath(path) if os.path.exists(path) else path for path in set(paths))


def _rename_across(source, destination, parent_fd, trash_fd):
    """renameatx_np with RENAME_EXCL between two held directories."""
    library = ctypes.CDLL(None, use_errno=True)
    function = library.renameatx_np
    function.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]
    function.restype = ctypes.c_int
    if function(parent_fd, os.fsencode(source), trash_fd, os.fsencode(destination), 4) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


def same_item(value, expected):
    """A file must be unchanged; a folder must be the same folder."""
    if stat.S_ISDIR(value.st_mode):
        return identity(value)[:2] == tuple(expected[:2])
    return identity(value) == tuple(expected)


def move_to_trash(path, expected, *, home, ledger, open_files, size, rename=_rename_across, remember=None):
    """Move path (a file or a folder) into home/.Trash and record it. Returns False when no restore record was kept.

    Raises FileExistsError when the item changed, ValueError when it is open, linked or not on the Trash's volume.
    rename and remember are seams for the storage engine's existing tests; production uses the defaults."""
    if remember is None:
        def remember(*arguments):
            return _remember(ledger, *arguments)
    checked_path(path)
    trash = os.path.join(home, '.Trash')
    checked_path(trash)
    if not os.path.isdir(trash):
        raise FileNotFoundError('User Trash is unavailable')
    with open_parent(path) as parent_fd, open_parent(os.path.join(trash, 'placeholder')) as trash_fd:
        name = os.path.basename(path)
        value = os.stat(name, dir_fd=parent_fd, follow_symlinks=False)
        if stat.S_ISLNK(value.st_mode) or not same_item(value, expected) or value.st_uid != os.getuid():
            raise FileExistsError('Candidate changed')
        if stat.S_ISREG(value.st_mode) and value.st_nlink != 1:
            raise FileExistsError('Candidate changed')
        if not (stat.S_ISREG(value.st_mode) or stat.S_ISDIR(value.st_mode)):
            raise ValueError('Only files and folders can be moved')
        if os.fstat(trash_fd).st_dev != value.st_dev or os.fstat(trash_fd).st_uid != os.getuid():
            raise ValueError('Trash is not on the same owned volume')
        if open_files.holds(os.path.realpath(path)):
            raise ItemOpenError('File is open')
        quarantine = '.officekit-trash-' + str(uuid.uuid4())
        exclusive_rename(name, quarantine, parent_fd)
        try:
            moved = os.stat(quarantine, dir_fd=parent_fd, follow_symlinks=False)
            if identity(moved)[:2] != identity(value)[:2]:
                raise FileExistsError('Candidate replaced during cleanup')
            # The move and its record share one critical section. Once the move has happened, a record failure must
            # not roll it back: the item is in the Trash either way, and the caller reports it as not restorable.
            with ledger.lock:
                for destination in _trash_names(name):
                    try:
                        rename(quarantine, destination, parent_fd, trash_fd)
                        break
                    except FileExistsError:
                        continue  # Something with that name is in the Trash already: the next name.
                else:
                    raise OSError(errno.EEXIST, 'No free name in the Trash')
                return remember(path, name, destination, parent_fd, trash_fd, size)
        except Exception:
            exclusive_rename(quarantine, name, parent_fd)
            raise


def _trash_names(name):
    """Names to try in the Trash: its own, then "Budget 2.pdf", "Budget 3.pdf"…, then one that is always free."""
    yield name
    stem, suffix = os.path.splitext(name)
    for number in range(2, 20):
        numbered = f'{stem} {number}{suffix}'
        if len(os.fsencode(numbered)) <= NAME_MAX_BYTES:
            yield numbered
    yield _trash_name(name)


def _trash_name(name):
    """A unique name in the Trash within the 255-byte name limit. The ledger keeps the full original name."""
    prefix = str(uuid.uuid4()) + '-'
    encoded = os.fsencode(name)
    if len(prefix) + len(encoded) <= NAME_MAX_BYTES:
        return prefix + name
    # Cut on a character boundary: a split UTF-8 sequence at the end is dropped.
    return prefix + encoded[:NAME_MAX_BYTES - len(prefix)].decode('utf-8', 'ignore')


def _remember(ledger, path, name, destination, parent_fd, trash_fd, size):
    try:
        moved = os.stat(destination, dir_fd=trash_fd, follow_symlinks=False)
        original = os.fstat(parent_fd)
        ledger.add(trash_name=destination, trash_identity=(moved.st_dev, moved.st_ino),
                   original_parent_path=os.path.dirname(os.path.abspath(path)),
                   original_parent_identity=(original.st_dev, original.st_ino),
                   original_name=name, size=size)
        return True
    except Exception:
        return False


def tree_size(path, limit=2_000_000):
    """Allocated bytes and file count of a folder (or file), without following links. Partial past limit entries."""
    try:
        value = os.lstat(path)
    except OSError:
        return 0, 0
    if not stat.S_ISDIR(value.st_mode):
        return (getattr(value, 'st_blocks', 0) * 512 if stat.S_ISREG(value.st_mode) else 0), int(stat.S_ISREG(value.st_mode))
    total, files, seen, stack = 0, 0, 0, [path]
    while stack and seen < limit:
        folder = stack.pop()
        try:
            with os.scandir(folder) as entries:
                for entry in entries:
                    if seen >= limit:
                        break
                    seen += 1
                    try:
                        child = entry.stat(follow_symlinks=False)
                    except OSError:
                        continue
                    if stat.S_ISDIR(child.st_mode):
                        if child.st_dev == value.st_dev:
                            stack.append(entry.path)
                    elif stat.S_ISREG(child.st_mode):
                        files += 1
                        total += getattr(child, 'st_blocks', 0) * 512
        except OSError:
            continue
    return total, files
