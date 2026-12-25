"""Bounded local storage discovery and native-authorised, reviewed cleanup.

No client path is accepted. Scans are logical estimates; volume capacity is a
separate OS measurement. Safe caches are cache folders emptied for good (engine_storage_units);
the person's own files are moved to the Trash with a restore record.
"""
import concurrent.futures
import contextlib
import ctypes
import datetime
import hmac
import heapq
import json
import os
import plistlib
import re
import shutil
import stat
import subprocess
import sys
import threading
import tempfile
import time
import uuid
from pathlib import Path
from typing import Literal, get_args
from types import SimpleNamespace
from decimal import Decimal

import hashlib
from collections import defaultdict

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr, field_validator, model_validator
from officekit.engines.engine_file_selections import checked_path, identity, open_parent
from officekit.engines.engine_trash_ledger import TrashLedger
from officekit.engines import engine_app_trash
from officekit.engines import engine_storage_devices as devices
from officekit.engines.engine_app_trash import OpenFiles, lsof_snapshot, move_to_trash, parse_mdls
from officekit.engines.engine_storage_units import (ASSISTANT_FOLDERS, FRESH_SECONDS, PROTECTED_FOLDERS, measure_unit,
                                                    purge_unit, unit_specs)


LOCAL_DISK_FILESYSTEMS = {'apfs', 'hfs', 'msdos', 'exfat', 'ntfs', 'ufsd', 'udf'}
MACOS_DATA_VOLUME = '/System/Volumes/Data'

# File candidates from the traversal, plus duplicate copies, similar photos and tool caches.
MAX_FILE_CANDIDATES = 2000
DUPLICATE_MIN_BYTES = 1024 * 1024
DUPLICATE_POOL_LIMIT = 50_000
DUPLICATE_SET_LIMIT = 300
DUPLICATE_SET_MEMBERS = 10
DUPLICATE_HEAD_BYTES = 64 * 1024
SIMILAR_FILE_LIMIT = 300
SIMILAR_SET_LIMIT = 100
SIMILAR_MIN_SECONDS = 20
# Share of the scan time spent walking folders when duplicates and photos are also checked.
TRAVERSAL_SHARE = 0.7
MAX_UNIT_CANDIDATES = 3000
MAX_DOWNLOAD_CANDIDATES = 500
# Developer devices, Claude projects and installers (engine_storage_devices limits, plus one unavailable-simulator row).
MAX_DEVICE_CANDIDATES = (devices.CLAUDE_PROJECT_LIMIT + devices.EMULATOR_LIMIT + devices.IMAGE_LIMIT + devices.RUNTIME_LIMIT
                         + 1 + devices.INSTALLER_LIMIT)
MAX_CANDIDATES = (MAX_FILE_CANDIDATES + DUPLICATE_SET_LIMIT * DUPLICATE_SET_MEMBERS + 500
                  + MAX_UNIT_CANDIDATES + MAX_DOWNLOAD_CANDIDATES + MAX_DEVICE_CANDIDATES)
XCRUN = '/usr/bin/xcrun'
TMUTIL = '/usr/bin/tmutil'
# simctl removes a runtime through CoreSimulator; give it longer than a package tool's 30 s. A listing that takes
# longer than 15 s (CoreSimulator starting cold) is treated as no answer, so it never holds a check up for minutes.
SIMCTL_TIMEOUT_SECONDS = 120
SIMCTL_LIST_TIMEOUT_SECONDS = 15
TOOLCHAIN_PATHS = ('/opt/homebrew', '/usr/local')
TOOLCHAIN_HOME_PATHS = ('.rustup', '.nvm', '.fnm', '.pyenv', '.sdkman', 'Library/Android/sdk/ndk',
                        'Library/Android/sdk/build-tools', 'Library/Android/sdk/platforms')
# Parallel directory reads for the fast pass and the disk walk.
SCAN_WORKERS = 8
# A Downloads folder is walked this far to decide whether anything inside it was used recently.
DOWNLOAD_FOLDER_ENTRY_LIMIT = 200_000
DOWNLOAD_IGNORED_NAMES = frozenset({'.ds_store', '.localized', 'desktop.ini', 'thumbs.db'})
SPOTLIGHT_BATCH = 50
SPOTLIGHT_TIMEOUT_SECONDS = 10
# mdls batches run side by side so a full Downloads folder does not slow the check (review round 1, QA-6).
SPOTLIGHT_WORKERS = 4
# Cleanup asks lsof again before a cache folder or Downloads folder when its last answer is older than this.
OPEN_SNAPSHOT_MAX_AGE_SECONDS = 2
# Space map: folder sizes are kept to this depth below each scanned root, for at most this many folders.
TREE_DEPTH = 6
TREE_FOLDER_LIMIT = 50_000
TREE_CHILDREN = 12
TREE_NODE_LIMIT = 2000
UNREADABLE_LIMIT = 4096  # folders the walk could not read, kept to mark System Data totals as partial
STATE_VERSION = 2
STATE_MAX_BYTES = 64 * 1024 * 1024
IMAGE_EXTENSIONS = frozenset({'.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif', '.tif', '.tiff', '.bmp', '.gif'})
# Package folders that hold app or library data. Their contents are never offered as duplicates or similar photos.
BUNDLE_SUFFIXES = ('.app', '.photoslibrary', '.photolibrary', '.aplibrary', '.migratedphotolibrary', '.musiclibrary',
                   '.tvlibrary', '.fcpbundle', '.logicx', '.band', '.framework', '.bundle', '.xcodeproj', '.xcworkspace',
                   '.imovielibrary', '.lrdata', '.lrcat-data')
# macOS asks before an app looks inside these ("access your photo library", "your music, video activity…"). A storage
# check never makes it ask: without Full Disk Access they are left out and count as folders that could not be read.
ASKED_LIBRARIES = ('.photoslibrary', '.photolibrary', '.aplibrary', '.migratedphotolibrary', '.musiclibrary', '.tvlibrary')
# Folders in the home folder it guards the same way: photos, Apple Music and TV, contacts, calendars and reminders.
ASKED_PLACES = ('Library/Photos', 'Music/Music', 'Music/iTunes', 'Movies/TV', 'Library/com.apple.iTunesCloud', 'Library/Calendars',
                'Library/Contacts', 'Library/Application Support/AddressBook', 'Library/Reminders')
# macOS asks for these one by one the first time; the check opens them first, so its clock runs only after the answers.
ASKED_FOLDERS = ('Desktop', 'Documents', 'Downloads')
PERSONAL_FOLDERS = ('Desktop', 'Documents', 'Downloads', 'Pictures', 'Movies', 'Music')
PHOTO_FOLDERS = ('Pictures', 'Desktop', 'Downloads')
# Home-relative cache folders, in match order: (prefix, group, unit). A None unit means the next path part.
GROUP_RULES = (
    ('Library/Developer/Xcode/DerivedData/', 'xcode', None),
    ('.npm/', 'package-caches', 'npm'),
    ('.cache/pip/', 'package-caches', 'pip'), ('Library/Caches/pip/', 'package-caches', 'pip'),
    ('.cache/uv/', 'package-caches', 'uv'), ('Library/Caches/uv/', 'package-caches', 'uv'),
    ('.cache/yarn/', 'package-caches', 'Yarn'), ('.yarn/cache/', 'package-caches', 'Yarn'),
    ('Library/Caches/Yarn/', 'package-caches', 'Yarn'),
    ('.local/share/pnpm/', 'package-caches', 'pnpm'), ('Library/Caches/pnpm/', 'package-caches', 'pnpm'),
    ('.gradle/', 'package-caches', 'Gradle'), ('.m2/', 'package-caches', 'Maven'), ('.cargo/', 'package-caches', 'Cargo'),
    ('Library/Caches/Homebrew/', 'package-caches', 'Homebrew'), ('Library/Caches/CocoaPods/', 'package-caches', 'CocoaPods'),
    ('Library/Caches/', 'app-caches', None),
)
GENERATED_FOLDERS = ('node_modules', '.next', '.nuxt', 'target', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache')


def kept_reason(error):
    """Why one item stayed, in the words the done screen shows beside its name."""
    if isinstance(error, engine_app_trash.ItemOpenError):
        return 'Kept: an app has it open.'
    if isinstance(error, (FileExistsError, FileNotFoundError)):
        return 'Kept: it changed since the check. Check again.'
    if isinstance(error, PermissionError):
        return 'macOS did not allow this.'
    return 'Could not be cleaned up. Check again.'


def candidate_group(path, home, reason, method, category):
    """The results group a cleanup candidate belongs to, and its unit (the row it is reviewed under)."""
    if method == 'tool':
        return 'package-caches', 'tool'
    if category in {'downloads', 'duplicates', 'similar'}:
        return category, os.path.basename(path)
    relative = path[len(home) + 1:] if path.startswith(home + os.sep) else path.lstrip(os.sep)
    if reason == 'Generated project file':
        parts = Path(relative).parts
        for index, part in enumerate(parts[:-1]):
            if part in GENERATED_FOLDERS:
                return 'build', parts[index - 1] if index else part
        return 'build', parts[0] if parts else 'project'
    for prefix, group, unit in GROUP_RULES:
        if relative.startswith(prefix):
            if unit is None:
                rest = Path(relative[len(prefix):]).parts
                unit = rest[0] if len(rest) > 1 else prefix.rstrip('/').rsplit('/', 1)[-1]
            return group, unit
    parts = Path(relative).parts
    return 'app-caches', (parts[1] if len(parts) > 2 and parts[0].startswith('.') else parts[0] if parts else 'cache')


def personal_file(path, root, skip_library=True):
    """True for a file the person made or saved under root: not hidden, not app data, not inside a library or bundle."""
    if not path.startswith(root.rstrip(os.sep) + os.sep):
        return False
    parts = Path(path[len(root.rstrip(os.sep)) + 1:]).parts
    if not parts or parts[-1].startswith('.'):
        return False
    if skip_library and parts[0] == 'Library':
        return False
    return not any(part.startswith('.') or part.lower().endswith(BUNDLE_SUFFIXES) or part in GENERATED_FOLDERS
                   for part in parts[:-1])


def _file_digest(path, expected, limit, deadline, clock):
    """SHA-256 of a regular file (or its first `limit` bytes), or None if it changed, failed or time ran out."""
    try:
        descriptor = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
    except OSError:
        return None
    try:
        value = os.fstat(descriptor)
        if not stat.S_ISREG(value.st_mode) or identity(value)[:4] != identity(expected)[:4]:
            return None
        digest = hashlib.sha256()
        remaining = value.st_size if limit is None else min(limit, value.st_size)
        while remaining > 0:
            if clock() >= deadline:
                return None
            chunk = os.read(descriptor, min(1024 * 1024, remaining))
            if not chunk:
                return None
            digest.update(chunk)
            remaining -= len(chunk)
        return digest.hexdigest()
    except OSError:
        return None
    finally:
        os.close(descriptor)


def find_duplicate_sets(files, deadline, clock=time.monotonic, max_sets=DUPLICATE_SET_LIMIT):
    """Exact copies, confirmed by a full-content SHA-256 after a size and first-64 KB pass.

    `files` is a list of (path, stat). Largest sizes are checked first; anything not reached before
    the deadline is left for the next check. Returns [(digest, [(path, stat), ...]), ...]."""
    by_size = defaultdict(list)
    for path, value in files:
        by_size[value.st_size].append((path, value))
    sets = []
    for size in sorted(by_size, reverse=True):
        group = by_size[size]
        if len(group) < 2:
            continue
        if clock() >= deadline:
            break
        heads = defaultdict(list)
        for path, value in group:
            digest = _file_digest(path, value, DUPLICATE_HEAD_BYTES, deadline, clock)
            if digest is not None:
                heads[digest].append((path, value))
        for head, same_head in heads.items():
            if len(same_head) < 2:
                continue
            full = defaultdict(list)
            for path, value in same_head:
                digest = head if size <= DUPLICATE_HEAD_BYTES else _file_digest(path, value, None, deadline, clock)
                if digest is not None:
                    full[digest].append((path, value))
            for digest, members in full.items():
                if len(members) >= 2:
                    sets.append((digest, sorted(members, key=lambda item: item[0])[:DUPLICATE_SET_MEMBERS]))
                    if len(sets) >= max_sets:
                        return sets
    return sets


def keep_oldest(members):
    """The copy kept by default: the oldest (creation date, then modification date, then path)."""
    return min(members, key=lambda item: (getattr(item[1], 'st_birthtime', None) or item[1].st_mtime, item[1].st_mtime, item[0]))


@contextlib.contextmanager
def open_photo(path):
    """A Pillow image of one photo. Pillow cannot read HEIC or HEIF (iPhone photos), so those go through the macOS
    codec first, as the similar-photo scan does; the decoded copy is removed afterwards."""
    from PIL import Image
    from officekit.engines.engine_similar_images import SimilarImageEngine
    temporary = None
    if os.path.splitext(path)[1].lower() in SimilarImageEngine.MACOS_HEIC_EXTENSIONS:
        temporary, path = SimilarImageEngine._macos_heic_copy(path)
    try:
        with Image.open(path) as source:
            yield source
    finally:
        if temporary is not None:
            temporary.cleanup()


def image_sharpness(path):
    """Edge variance of a small greyscale copy: higher is sharper. 0 when the image cannot be read."""
    try:
        from PIL import ImageFilter, ImageOps, ImageStat
        with open_photo(path) as source:
            if source.width * source.height > 80_000_000:
                return 0.0
            source.draft('L', (512, 512))
            image = ImageOps.exif_transpose(source).convert('L')
            image.thumbnail((512, 512))
            return float(ImageStat.Stat(image.filter(ImageFilter.FIND_EDGES)).var[0])
    except Exception:
        return 0.0


def find_similar_sets(files, root, threshold=8):
    """Groups of visually similar photos (bursts and near-copies) among the most recent images under root."""
    from officekit.engines.engine_similar_images import SimilarImageDependencyError, SimilarImageEngine
    recent = sorted(files, key=lambda item: -item[1].st_mtime)[:SIMILAR_FILE_LIMIT]
    by_name = {}
    for path, value in recent:
        by_name[os.path.relpath(path, root)] = (path, value)
    try:
        report = SimilarImageEngine.scan_files([(name, item[0]) for name, item in by_name.items()], threshold=threshold)
    except (SimilarImageDependencyError, ValueError):
        return []
    groups = []
    for group in report.get('groups', [])[:SIMILAR_SET_LIMIT]:
        members = [by_name[name] for name in group.get('files', []) if name in by_name]
        if len(members) >= 2:
            groups.append(members[:12])
    return groups


UNIT_REASONS = {'xcode': 'Xcode data', 'browser': 'Browser cache', 'app-caches': 'App cache',
                'package-caches': 'Package cache', 'logs': 'Logs', 'assistant': 'AI assistant cache',
                'build': 'Generated project folder'}
UNIT_IMPACTS = {
    'xcode': 'Deleted for good. Xcode rebuilds it; the next build or device connection takes longer.',
    'browser': 'Deleted for good. Logins, history, cookies and bookmarks stay; pages load a little slower at first.',
    'app-caches': 'Deleted for good. The app rebuilds it; quit the app first to free the most space.',
    'package-caches': 'Deleted for good. Packages download again on the next install.',
    'logs': 'Deleted for good. Diagnostic logs only; nothing needs them to run.',
    'assistant': 'Deleted for good. Cached files and past sessions; the assistant keeps working, but old sessions cannot be resumed.',
    'build': 'Deleted for good. The project rebuilds it on the next install or build.'}


def touched_at(value):
    """The newest of a file's changed, added and opened times."""
    return max(value.st_mtime, getattr(value, 'st_birthtime', 0) or 0, value.st_atime)


def folder_recently_used(path, cutoff, device, limit=DOWNLOAD_FOLDER_ENTRY_LIMIT, stop=None):
    """(recent, logical size) of a Downloads folder. Anything touched since cutoff, too much to check, or a check
    stopped by stop() is recent."""
    size, seen, stack = 0, 0, [path]
    while stack:
        if stop is not None and stop():
            return True, size
        folder = stack.pop()
        try:
            with os.scandir(folder) as entries:
                for entry in entries:
                    seen += 1
                    if seen > limit:
                        return True, size
                    try:
                        value = entry.stat(follow_symlinks=False)
                    except OSError:
                        return True, size
                    if touched_at(value) >= cutoff:
                        return True, size
                    if stat.S_ISDIR(value.st_mode) and value.st_dev == device:
                        stack.append(entry.path)
                    elif stat.S_ISREG(value.st_mode):
                        size += value.st_size
        except OSError:
            return True, size
    return False, size


def spotlight_last_used(paths, runner=subprocess.run):
    """Spotlight's last-opened date per path. Best effort: a failed batch adds nothing (stat times still count)."""
    batches = [paths[start:start + SPOTLIGHT_BATCH] for start in range(0, len(paths), SPOTLIGHT_BATCH)]
    if not batches:
        return {}
    result = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=min(SPOTLIGHT_WORKERS, len(batches))) as pool:
        for found in pool.map(lambda batch: _spotlight_batch(batch, runner), batches):
            result.update(found)
    return result


def _spotlight_batch(batch, runner):
    try:
        process = runner(['/usr/bin/mdls', '-raw', '-name', 'kMDItemLastUsedDate', '--', *batch],
                         stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, shell=False, check=False,
                         timeout=SPOTLIGHT_TIMEOUT_SECONDS, env={'PATH': '/usr/bin:/bin', 'LANG': 'C'})
    except (OSError, subprocess.TimeoutExpired):
        return {}
    if process.returncode != 0:
        return {}
    return {path: when for path, when in zip(batch, parse_mdls(process.stdout.decode('utf-8', 'replace'), len(batch)))
            if when is not None}


def _is_folder(path):
    try:
        return stat.S_ISDIR(os.lstat(path).st_mode)
    except OSError:
        return False


def _set_thread_qos(background):
    """macOS background QoS for an automatic check; user-initiated for one the person started."""
    if sys.platform != 'darwin':
        return
    try:
        function = ctypes.CDLL(None).pthread_set_qos_class_self_np
        function.argtypes = [ctypes.c_uint, ctypes.c_int]
        function(0x09 if background else 0x19, 0)
    except (OSError, AttributeError):
        pass


def apfs_container_of(mount):
    """The APFS container a mounted volume lives in, or None when macOS cannot say."""
    try:
        output = subprocess.run(['/usr/sbin/diskutil', 'info', '-plist', mount],
                                capture_output=True, timeout=5, check=True).stdout
        reference = plistlib.loads(output).get('APFSContainerReference')
        return reference if isinstance(reference, str) and reference else None
    except Exception:
        return None


def darwin_scan_roots(partitions, container_of):
    """Scan roots for macOS: the Data volume plus other physical disks, each container once.

    Volumes in one APFS container (Data, VM, Preboot, Recovery) all report the container's
    total size, and nullfs app-wrapper mounts mirror it again, so adding them would multiply
    the capacity (a 256 GB disk shown as 735 GB). An APFS volume whose container is unknown is
    skipped for the same reason."""
    roots = [MACOS_DATA_VOLUME]
    seen = {container_of(MACOS_DATA_VOLUME)} - {None}
    for mount, filesystem in partitions:
        if mount == '/' or mount.startswith('/System/Volumes/') or filesystem not in LOCAL_DISK_FILESYSTEMS:
            continue
        if filesystem == 'apfs':
            container = container_of(mount)
            if container is None or container in seen:
                continue
            seen.add(container)
        if mount not in roots:
            roots.append(mount)
    return roots


def _absolute_folder(value):
    """A normalised absolute folder path, or ValueError. Only the native shell sends these."""
    if '\x00' in value or not os.path.isabs(value) or os.path.normpath(value) != value or value == os.sep:
        raise ValueError('Folder must be a normalised absolute path')
    return value


class ScanRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    olderThanDays: StrictInt = Field(default=90, ge=1, le=3650)
    # Scope, skipped folders and the one-folder check come from the native shell's own settings
    # and folder picker; the web layer never supplies a path.
    scope: Literal['system', 'home'] = 'system'
    skipFolders: list[StrictStr] = Field(default_factory=list, max_length=32)
    folder: StrictStr | None = Field(default=None, min_length=2, max_length=4096)
    background: StrictBool = False

    @field_validator('skipFolders')
    @classmethod
    def _skip_folders(cls, value):
        if any(len(item) > 4096 for item in value):
            raise ValueError('Folder path is too long')
        return [_absolute_folder(item) for item in value]

    @field_validator('folder')
    @classmethod
    def _folder(cls, value):
        return None if value is None else _absolute_folder(value)


class PlanRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    scanId: StrictStr = Field(min_length=1, max_length=64)
    candidateIds: list[StrictStr] = Field(min_length=1, max_length=200)


class RevealRequest(BaseModel):
    """One scanned item (candidateId) or one Space map folder (nodePath, exactly as the scan's tree gave it)."""
    model_config = ConfigDict(extra='forbid')
    candidateId: StrictStr | None = Field(default=None, min_length=1, max_length=64)
    nodePath: StrictStr | None = Field(default=None, min_length=1, max_length=4096)

    @field_validator('nodePath')
    @classmethod
    def _node_path(cls, value):
        if value is not None and ('\x00' in value or not os.path.isabs(value)):
            raise ValueError('Folder must be an absolute path')
        return value

    @model_validator(mode='after')
    def _exactly_one(self):
        if (self.candidateId is None) == (self.nodePath is None):
            raise ValueError('Give exactly one of candidateId or nodePath')
        return self


class ScanStillRunningError(RuntimeError):
    """Only cache folders can be cleaned before the disk check finishes."""


class LastCopyError(ValueError):
    """A cleanup would remove every copy in a duplicate or similar-photo set."""


StorageGroup = Literal['xcode', 'browser', 'app-caches', 'package-caches', 'logs', 'assistant', 'build',
                       'downloads', 'duplicates', 'similar', 'claude-history',
                       'android-emulators', 'android-images', 'ios-runtimes', 'ios-unavailable', 'leftovers']
STORAGE_GROUP_COUNT = len(get_args(StorageGroup))
# Safe groups rebuild themselves and are pre-selected; the rest are the person's own files.
SAFE_GROUPS = frozenset({'xcode', 'browser', 'app-caches', 'package-caches', 'logs', 'assistant', 'build'})
# The person's own files the weekly check counts in its notification. Claude session history is shown with your files
# but, like the developer devices and installers, never counted there (HLD storage-system-data, R6).
YOUR_FILES_GROUPS = frozenset({'downloads', 'duplicates', 'similar'})
DEVICE_GROUPS = frozenset({'android-emulators', 'android-images', 'ios-runtimes', 'ios-unavailable'})
# Removed by `xcrun simctl`: their signature is {'simctl': kind, 'identifier'?}, listed again before anything runs.
SIMCTL_GROUPS = frozenset({'ios-runtimes', 'ios-unavailable'})
# Trash candidates that are folders whose contents change while they sit there: a saved check matches the folder only.
FOLDER_GROUPS = frozenset({'android-emulators', 'android-images', 'claude-history', 'leftovers'})
DEVICE_IMPACTS = {
    'android-emulators': 'Moved to the Trash with its settings file. Android Studio can create it again; the apps and data on it go when the Trash is emptied.',
    'android-images': 'Moved to the Trash. Android Studio downloads it again when an emulator needs it.',
    'ios-runtimes': 'Removed by Xcode for good. Getting it back is a multi-GB download (Xcode › Settings › Components).',
    'ios-unavailable': 'Removed by Xcode for good. These simulators can no longer run: their runtime is gone.',
    'claude-history': 'Session transcripts move to the Trash; past sessions can’t be resumed or searched. Memory notes stay; sessions changed today or open are kept.',
    'leftovers': 'Moved to the Trash. Download the installer again from the App Store if you need it.'}


class StorageCandidate(BaseModel):
    id: str
    name: str
    path: str
    category: str
    sizeBytes: int = Field(ge=0)
    modifiedAt: float = Field(allow_inf_nan=False)
    createdAt: float | None = Field(allow_inf_nan=False)
    method: Literal['trash', 'unsupported', 'delete', 'tool']
    eligible: bool
    reason: str
    impact: str
    group: StorageGroup
    safe: bool
    unit: str = Field(max_length=256)
    setId: str | None = Field(default=None, max_length=64)
    keep: bool = False
    best: bool = False
    # Cache folders (method delete): files that a clean would remove, and files kept because they changed today.
    fileCount: int = Field(default=0, ge=0)
    freshCount: int = Field(default=0, ge=0)


class StorageCategory(BaseModel):
    id: Literal['applications', 'documents', 'media', 'developer', 'caches', 'system', 'other', 'unclassified', 'available']
    sizeBytes: int = Field(ge=0)


class StorageVolume(BaseModel):
    path: str
    capacityBytes: int = Field(ge=0)
    usedBytes: int = Field(ge=0)
    availableBytes: int = Field(ge=0)
    logicalBytes: int = Field(ge=0)
    categories: list[StorageCategory] = Field(max_length=9)
    logicalCategories: list[StorageCategory] = Field(max_length=7)
    unclassifiedUsedBytes: int = Field(ge=0)
    categoryBasis: Literal['allocated-estimate']


class StorageCoverage(BaseModel):
    path: str
    state: Literal['complete', 'partial', 'inaccessible']
    reason: str
    inaccessibleCount: int | None = Field(default=None, ge=0)


class StorageDockerUsage(BaseModel):
    id: Literal['images', 'containers', 'volumes', 'build-cache', 'other']
    label: str
    totalCount: int | None = Field(ge=0)
    activeCount: int | None = Field(ge=0)
    sizeBytes: int | None = Field(ge=0)
    reclaimableBytes: int | None = Field(ge=0)


class StorageTool(BaseModel):
    id: Literal['docker', 'npm', 'yarn', 'pnpm', 'pip', 'uv']
    available: bool
    cleanupSupported: bool
    reason: str
    cachePath: str | None = None
    impact: str | None = None
    usage: list[StorageDockerUsage] = Field(default_factory=list, max_length=16)


class StorageOutcome(BaseModel):
    id: str
    status: Literal['moved', 'deleted', 'cleaned', 'skipped', 'failed']
    sizeBytes: int = Field(ge=0)
    message: str


class StorageCancellation(BaseModel):
    id: str
    cancellationRequested: bool


class StorageLargestEntry(BaseModel):
    path: str
    name: str
    sizeBytes: int = Field(ge=0)
    fileCount: int = Field(ge=0)
    modifiedAt: float = Field(allow_inf_nan=False)
    createdAt: float | None = Field(allow_inf_nan=False)
    partial: bool


class StorageTreeNode(BaseModel):
    """One block of the Space map: a folder, or "N more" for the smaller folders folded together (path is None)."""
    name: str = Field(max_length=512)
    path: str | None = Field(default=None, max_length=4096)
    sizeBytes: int = Field(ge=0)
    cleanableBytes: int = Field(ge=0)
    category: Literal['applications', 'documents', 'media', 'developer', 'caches', 'system', 'other']
    children: list['StorageTreeNode'] = Field(default_factory=list, max_length=TREE_CHILDREN + 1)


class StorageSystemItem(BaseModel):
    """One read-only row of "What else is System Data". sizeBytes is None when it could not be measured."""
    id: Literal['swap', 'app-data', 'system-temp', 'toolchains', 'macos', 'snapshots', 'updates']
    label: str = Field(max_length=128)
    sizeBytes: int | None = Field(ge=0)
    note: str = Field(max_length=256)
    partial: bool


class StorageReport(BaseModel):
    scope: Literal['system', 'home', 'folder']
    volumes: list[StorageVolume] = Field(max_length=256)
    categories: list[StorageCategory] = Field(max_length=7)
    logicalBytes: int = Field(ge=0)
    candidates: list[StorageCandidate] = Field(max_length=MAX_CANDIDATES)
    coverage: list[StorageCoverage] = Field(max_length=256)
    complete: bool
    entriesScanned: int = Field(ge=0)
    tools: list[StorageTool] = Field(max_length=6)
    mutationSupported: bool
    limitations: list[str]
    largestFiles: list[StorageLargestEntry] = Field(default_factory=list, max_length=100)
    largestFolders: list[StorageLargestEntry] = Field(default_factory=list, max_length=100)
    tree: list[StorageTreeNode] = Field(default_factory=list, max_length=256)
    # A saved check from before this list existed reads as empty.
    systemData: list[StorageSystemItem] = Field(default_factory=list, max_length=8)


class StorageGroupTally(BaseModel):
    id: StorageGroup
    count: int = Field(ge=0)
    sizeBytes: int = Field(ge=0)


class StorageStatus(BaseModel):
    id: str
    state: Literal['queued', 'running', 'ready', 'cancelled', 'failed']
    progress: int = Field(ge=0, le=100)
    entriesScanned: int = Field(default=0, ge=0)
    candidateCount: int = Field(default=0, ge=0)
    candidateBytes: int = Field(default=0, ge=0)
    report: StorageReport | None
    error: str | None
    startedAt: float = Field(allow_inf_nan=False)
    checkedAt: float | None = Field(default=None, allow_inf_nan=False)
    groups: list[StorageGroupTally] = Field(default_factory=list, max_length=STORAGE_GROUP_COUNT)
    # The cache folders are measured first; once safeReady, the safe groups can be cleaned while the rest is checked.
    safeReady: bool = False
    phase: Literal['caches', 'disk', 'extras', 'done'] = 'caches'
    # Only with ?candidates=safe while the check runs: the cache folders that can be cleaned before it finishes.
    safeCandidates: list[StorageCandidate] = Field(default_factory=list, max_length=MAX_UNIT_CANDIDATES)


class StorageSummary(BaseModel):
    """Amounts only (never names or paths): what the menu-bar check needs to decide on a notification."""
    id: str
    state: Literal['queued', 'running', 'ready', 'cancelled', 'failed']
    checkedAt: float | None = Field(allow_inf_nan=False)
    capacityBytes: int = Field(ge=0)
    freeBytes: int = Field(ge=0)
    safeBytes: int = Field(ge=0)
    yourFilesBytes: int = Field(ge=0)


class StorageReveal(BaseModel):
    path: str


class StoragePlan(BaseModel):
    id: str
    expiresAt: float
    items: list[StorageCandidate] = Field(max_length=200)
    estimatedBytes: int = Field(ge=0)
    impact: str


class StorageProgressItem(BaseModel):
    id: str
    status: Literal['moved', 'deleted', 'cleaned', 'skipped', 'failed']
    sizeBytes: int = Field(ge=0)


class StorageExecutionProgress(BaseModel):
    id: str
    state: Literal['running', 'finished']
    # checking: asking macOS which files are open. working: the current item is being deleted or moved.
    phase: Literal['checking', 'working']
    currentId: str | None
    currentBytes: int = Field(ge=0)
    items: list[StorageProgressItem] = Field(max_length=200)
    done: int = Field(ge=0)
    total: int = Field(ge=0)
    movedBytes: int = Field(ge=0)
    stopRequested: bool


class StorageExecutionStop(BaseModel):
    id: str
    stopRequested: bool


class StorageExecution(BaseModel):
    id: str
    items: list[StorageOutcome] = Field(max_length=200)
    movedBytes: int = Field(ge=0)
    measuredFreeSpaceChangeBytes: int
    trashOccupancyIncreaseBytes: int
    reclaimedBytes: int


class EmptyRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')



CATEGORIES = ('applications', 'documents', 'media', 'developer', 'caches', 'system', 'other')
PROTECTED = PROTECTED_FOLDERS  # Never walked; never measured or emptied inside a cache folder either.
UNRECORDED_TRASH_MESSAGE = 'Moved to Trash. OfficeKit could not keep a restore record for it, so it cannot be put back from Restore from Trash.'
MEDIA = {'.jpg', '.jpeg', '.png', '.heic', '.gif', '.mp4', '.mov', '.mp3', '.wav', '.webp'}
DOCUMENTS = {'.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md'}
PROJECT_MARKERS = {'package.json', 'pyproject.toml', 'Cargo.toml', 'pom.xml', 'build.gradle', 'go.mod'}



class StorageCleaner:
    def __init__(self, native_token=None, roots=None, home=None, platform=None, clock=time.time,
                 max_entries=250000, max_seconds=120, executor=None, ledger=None, state_path=None):
        # The last check is kept only when a state path is given (the app's own instance), so the page
        # can open on it later. It holds amounts and the candidate paths, stays on this Mac and is
        # replaced by the next check.
        self.state_path = state_path
        self.native_token = native_token if native_token is not None else os.environ.get('OFFICEKIT_NATIVE_GRANT_TOKEN', '')
        self.home = os.path.abspath(home or str(Path.home()))
        # The Trash ledger lives beside the user's data, under the same home as the Trash it describes.
        self.ledger = ledger if ledger is not None else TrashLedger(os.path.join(self.home, 'Library', 'Application Support', 'OfficeKit', 'trash-ledger.json'))
        self.platform = platform or sys.platform
        self.roots = roots
        self.clock = clock
        self.max_entries = max_entries
        self.max_seconds = max_seconds
        self.executor = executor or concurrent.futures.ThreadPoolExecutor(max_workers=1, thread_name_prefix='storage')
        self.lock = threading.RLock()
        # Orders saved-check writes: each builds its payload under self.lock only once it holds this, so the last file
        # written is always the latest report.
        self.persist_lock = threading.Lock()
        self.jobs = {}
        self.plans = {}
        self.executions = {}
        # Facts about the whole Mac (simctl, Time Machine, /Applications, the VM volume) are read only by a check of the
        # real disks: an instance given its own roots checks a fixture and must never see this Mac's simulators.
        self.system_facts = roots is None
        # Where old macOS installers and the swap files live; tests point these at a fixture.
        self.applications_root = '/Applications'
        self.vm_folder = '/System/Volumes/VM'
        self.simulator_folders = ('/Library/Developer/CoreSimulator',
                                  os.path.join(self.home, 'Library', 'Developer', 'CoreSimulator'))

    def authorize(self, credential):
        if not self.native_token or not isinstance(credential, str) or not hmac.compare_digest(self.native_token, credential):
            raise PermissionError('Native storage authorization required')

    def _roots(self):
        if self.roots is not None:
            return list(dict.fromkeys(os.path.realpath(root) for root in self.roots))
        if self.platform == 'win32':
            import ctypes
            mask = ctypes.windll.kernel32.GetLogicalDrives()
            return [f'{chr(65 + index)}:\\' for index in range(26)
                    if mask & (1 << index) and ctypes.windll.kernel32.GetDriveTypeW(f'{chr(65 + index)}:\\') == 3]
        # psutil returns mounted local disks and distinguishes network filesystems.
        import psutil
        excluded = {'nfs', 'nfs4', 'smbfs', 'cifs', 'autofs', 'fuse.sshfs'}
        mounts = [disk.mountpoint for disk in psutil.disk_partitions(all=False) if disk.fstype not in excluded]
        if self.platform == 'darwin':
            # The firmlink Data tree is authoritative for writable user data;
            # traversing both / and Data would duplicate the same APFS contents.
            # Other APFS volumes (Recovery) and app-wrapper nullfs mounts report the
            # whole container's size, so each is counted only once per container.
            partitions = [(disk.mountpoint, disk.fstype) for disk in psutil.disk_partitions(all=False)]
            return darwin_scan_roots(partitions, apfs_container_of)
        return list(dict.fromkeys(mounts or ['/']))

    def submit(self, request, credential):
        self.authorize(credential)
        if request.folder is not None:
            checked_path(request.folder)
            if not os.path.isdir(request.folder):
                raise FileNotFoundError('Folder is unavailable')
        with self.lock:
            now = self.clock()
            self.jobs = {key: job for key, job in self.jobs.items() if now - job['created'] < 1800}
            if any(job['state'] in {'queued', 'running'} for job in self.jobs.values()):
                raise RuntimeError('Storage scan queue is full')
            while len(self.jobs) >= 8:
                self.jobs.pop(min(self.jobs, key=lambda name: self.jobs[name]['created']))
            key = str(uuid.uuid4())
            job = {'id': key, 'state': 'queued', 'progress': 0, 'created': now, 'startedAt': now, 'checkedAt': None,
                   'entriesScanned': 0, 'candidateCount': 0, 'candidateBytes': 0, 'groups': {},
                   'folder': request.folder is not None, 'safeReady': False, 'phase': 'caches',
                   'cancel': threading.Event(), 'candidates': {}, 'report': None, 'error': None}
            self.jobs[key] = job
            job['future'] = self.executor.submit(self._run, job, request)
            return self.status(key)

    def holds(self):
        """A finished check holds too: its items can be cleaned only while this process remembers them."""
        with self.lock:
            now = self.clock()
            held = []
            for job in self.jobs.values():
                left = job['created'] + 1800 - now
                if job['state'] in {'queued', 'running'}:
                    held.append(('scan', None))
                elif job['state'] == 'ready' and left > 0:
                    held.append(('scan', left))
            return held + [('cleanup', plan['expiresAt'] - now) for plan in self.plans.values() if plan['expiresAt'] > now]

    def _job(self, key):
        job = self.jobs.get(key)
        if job is None or self.clock() - job['created'] >= 1800:
            raise FileNotFoundError('Storage scan expired')
        return job

    def wait(self, key):
        self._job(key)['future'].result(timeout=30)

    def status(self, key, safe_candidates=False):
        with self.lock:
            job = self._job(key)
            result = {name: job[name] for name in ('id', 'state', 'progress', 'entriesScanned', 'candidateCount',
                                                    'candidateBytes', 'report', 'error', 'startedAt', 'checkedAt',
                                                    'safeReady', 'phase')}
            result['groups'] = [{'id': group, 'count': count, 'sizeBytes': size}
                                for group, (count, size) in sorted(job['groups'].items())]
            result['safeCandidates'] = []
            if safe_candidates and job['safeReady'] and job['state'] in {'queued', 'running'}:
                result['safeCandidates'] = [dict(candidate) for candidate, signature in job['candidates'].values()
                                            if candidate['method'] == 'delete'][:MAX_UNIT_CANDIDATES]
            return result

    def latest(self):
        """The check in progress, else the newest finished check (from memory or the saved last result)."""
        with self.lock:
            now = self.clock()
            live = [job for job in self.jobs.values() if now - job['created'] < 1800 and not job['folder']]
            running = [job for job in live if job['state'] in {'queued', 'running'}]
            if running:
                return self.status(max(running, key=lambda job: job['created'])['id'])
            ready = [job for job in live if job['state'] == 'ready']
            if ready:
                return self.status(max(ready, key=lambda job: job['checkedAt'] or 0)['id'])
            key = self._restore()
            if key is None:
                raise FileNotFoundError('No storage check has finished yet')
            return self.status(key)

    def summary(self, key):
        """Amounts for the menu-bar check: free space, what can be freed safely, and the person's own files."""
        status = self.status(key)
        report = status['report'] if status['state'] == 'ready' else None
        volume = report['volumes'][0] if report and report['volumes'] else None
        candidates = [item for item in (report['candidates'] if report else []) if item['eligible']]
        return {'id': status['id'], 'state': status['state'], 'checkedAt': status['checkedAt'],
                'capacityBytes': volume['capacityBytes'] if volume else 0,
                'freeBytes': volume['availableBytes'] if volume else 0,
                'safeBytes': sum(item['sizeBytes'] for item in candidates if item['safe']),
                'yourFilesBytes': sum(item['sizeBytes'] for item in candidates
                                      if item['group'] in YOUR_FILES_GROUPS and not item['keep'])}

    def reveal(self, key, candidate_id, credential, node_path=None):
        """The location of one scanned item or Space map folder, for Show in Finder. Only what this scan found."""
        self.authorize(credential)
        with self.lock:
            job = self._job(key)
            if node_path is not None:
                if node_path not in self._tree_paths(job):
                    raise FileNotFoundError('Scanned folder is unavailable')
                return {'path': node_path}
            entry = job['candidates'].get(candidate_id)
        if entry is None or not os.path.isabs(entry[0]['path']):
            raise FileNotFoundError('Scanned item is unavailable')
        return {'path': entry[0]['path']}

    @staticmethod
    def _tree_paths(job):
        """Every folder path in the scan's Space map. Computed once per job."""
        if 'treePaths' not in job:
            paths, stack = set(), list((job.get('report') or {}).get('tree') or [])
            while stack:
                node = stack.pop()
                if node.get('path'):
                    paths.add(node['path'])
                stack.extend(node.get('children') or [])
            if job.get('state') == 'ready':
                job['treePaths'] = paths
            return paths
        return job['treePaths']

    def thumbnail(self, key, candidate_id):
        """A small JPEG of one similar photo from this scan, read only if the file is unchanged."""
        with self.lock:
            entry = self._job(key)['candidates'].get(candidate_id)
        if entry is None or entry[0]['group'] != 'similar' or not isinstance(entry[1], tuple):
            raise FileNotFoundError('Photo is unavailable')
        path = entry[0]['path']
        if identity(os.stat(path, follow_symlinks=False)) != entry[1]:
            raise FileNotFoundError('Photo changed')
        from io import BytesIO
        from PIL import Image, ImageOps
        try:
            with open_photo(path) as source:
                if source.width * source.height > 80_000_000:
                    raise ValueError('Photo is too large to preview')
                source.draft('RGB', (360, 360))
                image = ImageOps.exif_transpose(source).convert('RGB')
                image.thumbnail((360, 360))
                output = BytesIO()
                image.save(output, 'JPEG', quality=80)
                return output.getvalue()
        except (OSError, Image.DecompressionBombError) as error:
            raise ValueError('Photo could not be previewed') from error

    def _persist(self, job):
        """Save a finished whole-Mac check so the page can open on it. Best effort: a failure keeps the old file."""
        if self.state_path is None or job['folder']:
            return
        with self.persist_lock:
            try:
                with self.lock:
                    private = {key: self._private_marker(candidate, signature)
                               for key, (candidate, signature) in job['candidates'].items()}
                    payload = json.dumps({'version': STATE_VERSION, 'checkedAt': job['checkedAt'], 'report': job['report'],
                                          'private': private, 'downloadsCutoff': job.get('downloadsCutoff')},
                                         separators=(',', ':'))
            except (TypeError, ValueError):
                return
            self._write_state(payload)

    @staticmethod
    def _private_marker(candidate, signature):
        """What a saved check keeps to re-check an item: a simulator's kind and id, a tool's id, else the identity."""
        if candidate['group'] in SIMCTL_GROUPS:
            return {'simctl': {key: signature[key] for key in ('simctl', 'identifier', 'udids') if key in signature}}
        if candidate['method'] == 'tool':
            return {'tool': signature.get('id') or signature.get('restoredTool')}
        return {'identity': list(signature)}

    @staticmethod
    def _simctl_marker(marker):
        """A saved simulator marker, re-validated: a known kind, and every id in Apple's UUID form."""
        if not isinstance(marker, dict):
            return None
        udids = marker.get('udids')
        if (marker.get('simctl') == 'unavailable' and set(marker) == {'simctl', 'udids'} and isinstance(udids, list)
                and 0 < len(udids) <= devices.UNAVAILABLE_LIMIT
                and all(isinstance(udid, str) and devices.RUNTIME_ID.fullmatch(udid) for udid in udids)):
            return {'simctl': 'unavailable', 'udids': list(udids)}
        identifier = marker.get('identifier')
        if (marker.get('simctl') == 'runtime' and set(marker) == {'simctl', 'identifier'} and isinstance(identifier, str)
                and devices.RUNTIME_ID.fullmatch(identifier)):
            return {'simctl': 'runtime', 'identifier': identifier}
        return None

    def _write_state(self, payload):
        folder = os.path.dirname(self.state_path)
        temporary = None
        try:
            os.makedirs(folder, mode=0o700, exist_ok=True)
            descriptor, temporary = tempfile.mkstemp(dir=folder, prefix='.storage-last-check-')
            with os.fdopen(descriptor, 'w', encoding='utf-8') as output:
                os.fchmod(output.fileno(), 0o600)
                output.write(payload)
            os.replace(temporary, self.state_path)
            temporary = None
        except OSError:
            pass
        finally:
            if temporary is not None:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass

    def _restore(self):
        """Load the saved last check as a new reviewable job. Items that changed or went away are left out."""
        if self.state_path is None:
            return None
        try:
            with open(self.state_path, 'rb') as source:
                data = source.read(STATE_MAX_BYTES + 1)
            if len(data) > STATE_MAX_BYTES:
                return None
            payload = json.loads(data)
            if not isinstance(payload, dict) or payload.get('version') != STATE_VERSION or not isinstance(payload.get('private'), dict):
                return None
            checked = payload.get('checkedAt')
            if isinstance(checked, bool) or not isinstance(checked, (int, float)):
                return None
            report = StorageReport.model_validate(payload['report']).model_dump()
        except (OSError, ValueError, KeyError, TypeError):
            return None
        private = payload['private']
        candidates, mapping = [], {}
        for candidate in report['candidates']:
            marker = private.get(candidate['id'])
            if not isinstance(marker, dict):
                continue
            if 'simctl' in marker:
                # Listed again by simctl just before anything runs; nothing on disk to compare here.
                simctl = self._simctl_marker(marker['simctl'])
                kind = {'ios-runtimes': 'runtime', 'ios-unavailable': 'unavailable'}.get(candidate['group'])
                if simctl is not None and simctl['simctl'] == kind:  # a marker of the other kind would run the wrong delete
                    candidates.append(candidate)
                    mapping[candidate['id']] = (candidate, simctl)
                continue
            if candidate['method'] == 'tool':
                if isinstance(marker.get('tool'), str):
                    candidates.append(candidate)
                    mapping[candidate['id']] = (candidate, {'restoredTool': marker['tool']})
                continue
            saved = marker.get('identity')
            try:
                current = identity(os.stat(candidate['path'], follow_symlinks=False))
            except (OSError, TypeError, ValueError):
                continue
            if not isinstance(saved, list) or len(saved) != len(current):
                continue
            # A cache folder is the same folder (its contents change all the time); a file must be unchanged.
            compared = 2 if candidate['method'] == 'delete' or candidate['group'] in FOLDER_GROUPS else len(current)
            if list(current)[:compared] != saved[:compared]:
                continue
            # Eligible rows are in home; the one exception is an old macOS installer directly in /Applications.
            name = os.path.basename(candidate['path'])
            installer = (candidate['group'] == 'leftovers'
                         and os.path.dirname(candidate['path']) == os.path.abspath(self.applications_root)
                         and name.startswith(devices.INSTALLER_PREFIX) and name.endswith('.app'))
            if candidate['eligible'] and not (candidate['path'].startswith(self.home + os.sep) or installer):
                continue
            signature = current
            candidates.append(candidate)
            mapping[candidate['id']] = (candidate, signature)
        # A set with one copy left is no longer a set.
        members = defaultdict(list)
        for candidate in candidates:
            if candidate['setId']:
                members[candidate['setId']].append(candidate['id'])
        lonely = {key for ids in members.values() if len(ids) < 2 for key in ids}
        candidates = [item for item in candidates if item['id'] not in lonely]
        report['candidates'] = candidates
        report['tree'] = self._recount_tree(report.get('tree') or [], candidates)
        cutoff = payload.get('downloadsCutoff')
        cutoff = float(cutoff) if isinstance(cutoff, (int, float)) and not isinstance(cutoff, bool) else None
        key = str(uuid.uuid4())
        future = concurrent.futures.Future()
        future.set_result(None)
        groups = {}
        for item in candidates:
            count, size = groups.get(item['group'], (0, 0))
            groups[item['group']] = (count + 1, size + item['sizeBytes'])
        self.jobs[key] = {'id': key, 'state': 'ready', 'progress': 100, 'created': self.clock(), 'startedAt': float(checked),
                          'checkedAt': float(checked), 'entriesScanned': report['entriesScanned'],
                          'candidateCount': len(candidates), 'candidateBytes': sum(item['sizeBytes'] for item in candidates),
                          'groups': groups, 'folder': False, 'cancel': threading.Event(), 'future': future,
                          'candidates': {item['id']: mapping[item['id']] for item in candidates},
                          'report': report, 'error': None, 'safeReady': True, 'phase': 'done',
                          'downloadsCutoff': cutoff}
        while len(self.jobs) > 8:
            self.jobs.pop(min(self.jobs, key=lambda name: self.jobs[name]['created']))
        return key

    def cancel(self, key):
        with self.lock:
            job = self._job(key)
            job['cancel'].set()
            return {'id': key, 'cancellationRequested': True}

    def _cache_roots(self):
        relative = ['.npm/_cacache', '.npm/_logs', '.cache/pip', '.cache/uv', '.cache/yarn',
                    '.yarn/cache', '.local/share/pnpm/store', 'Library/Caches',
                    '.gradle/caches', '.m2/repository', '.cargo/registry/cache',
                    '.cargo/registry/src', '.cargo/git/db',
                    '.claude/cache', '.claude/file-history', '.claude/paste-cache',
                    '.claude/jobs',
                    '.codex/cache', '.codex/.tmp', '.codex/sessions']
        if self.platform == 'darwin':
            relative += ['Library/Developer/Xcode/DerivedData',
                         'Library/Caches/com.openai.codex',
                         'Library/Caches/claude-cli-nodejs',
                         'Library/Caches/com.anthropic.claudefordesktop',
                         'Library/Caches/Codex']
            for folders in ASSISTANT_FOLDERS.values():
                relative += folders
        if self.platform == 'win32':
            relative += ['AppData/Local/Temp', 'AppData/Local/pip/Cache', 'AppData/Local/npm-cache']
        return [os.path.join(self.home, part) for part in relative]

    def _classification(self, path, developer=False):
        path = self._display_path(path)
        if any(path.startswith(root + os.sep) for root in self._cache_roots()):
            return 'caches'
        if developer:
            return 'developer'
        suffix = Path(path).suffix.lower()
        if suffix in MEDIA:
            return 'media'
        if suffix in DOCUMENTS:
            return 'documents'
        if '/Applications/' in path or suffix in {'.app', '.exe', '.dll'}:
            return 'applications'
        if path.startswith(('/System/', '/usr/', '/bin/', '/sbin/', '/Library/')):
            return 'system'
        return 'other'

    def _display_path(self, path):
        if self.platform == 'darwin' and path.startswith('/System/Volumes/Data/'):
            return path[len('/System/Volumes/Data'):]
        return path

    def _run(self, job, request):
        job['state'] = 'running'
        _set_thread_qos(request.background)
        try:
            report = self._scan(job, request)
            with self.lock:
                gone = job.get('cleaned')
                if gone:
                    report = self._without(report, gone)
                job['report'] = report
                job['state'] = 'cancelled' if job['cancel'].is_set() else 'ready'
                job['progress'] = 100
                job['phase'] = 'done'
                if job['state'] == 'ready':
                    job['checkedAt'] = self.clock()
            if job['state'] == 'ready':
                self._persist(job)
        except Exception:
            job['state'] = 'failed'
            job['error'] = 'Storage scan could not complete. No files were changed.'

    def _scan_roots(self, request):
        if request.folder is not None:
            return [os.path.realpath(request.folder)]
        if request.scope == 'home':
            return [self.home]
        return self._roots()

    def _add_candidate(self, job, candidates, candidate, signature):
        # Under the lock: a cleanup plan may read the candidates while the disk is still being checked.
        with self.lock:
            candidates.append(candidate)
            job['candidates'][candidate['id']] = (candidate, signature)
            # The live mapping, not the scan's list: a folder cleaned while the check runs has left the mapping.
            job['candidateCount'] = len(job['candidates'])
            job['candidateBytes'] += candidate['sizeBytes']
            count, size = job['groups'].get(candidate['group'], (0, 0))
            job['groups'][candidate['group']] = (count + 1, size + candidate['sizeBytes'])
            if candidate['method'] == 'delete':
                job['unitCount'] = job.get('unitCount', 0) + 1

    def _skipped(self, path, skipped):
        display = self._display_path(path)
        return any(item == path or item == display or display.startswith(item.rstrip(os.sep) + os.sep) for item in skipped)

    def _overlaps_skipped(self, path, skipped):
        """True when path is a skipped folder, lies inside one, or holds one. A whole-folder cleanup of such a path
        would reach the skipped folder, so it is never offered."""
        if self._skipped(path, skipped):
            return True
        prefixes = tuple(dict.fromkeys(value.rstrip(os.sep) + os.sep for value in (path, self._display_path(path))))
        return any(item.startswith(prefixes) for item in skipped)

    def _scan(self, job, request):
        started = time.monotonic()
        roots = self._scan_roots(request)
        folder_scope = request.folder is not None
        scope_root = roots[0] if folder_scope else self.home
        skipped = {os.path.realpath(path) for path in request.skipFolders} | set(request.skipFolders)
        candidates = []
        pool = concurrent.futures.ThreadPoolExecutor(max_workers=SCAN_WORKERS, thread_name_prefix='storage-walk')
        try:
            # Phase 1: the known cache folders, measured in parallel, so the safe groups are ready in seconds.
            seen = set()  # (device, inode) counted once, shared with the measured cache folders
            units = {} if folder_scope else self._fast_pass(job, candidates, pool, skipped, seen)
            with self.lock:
                job['safeReady'] = True
                job['phase'] = 'disk'
            if not folder_scope:
                started += self._ask_for_folders(job, skipped)
            # The Downloads pass shares the walk's deadline, so it can never spend the scan's whole budget on its own.
            walk_deadline = started + self.max_seconds * TRAVERSAL_SHARE
            downloads = [] if folder_scope else self._downloads_items(job, candidates, request.olderThanDays, skipped,
                                                                      walk_deadline)
            # Phase 2: the disk walk, for the breakdown, the Space map, duplicates and photos.
            walk = self._walk(job, request, roots, scope_root, skipped, units, downloads, candidates, pool, started, seen)
        finally:
            pool.shutdown(wait=False, cancel_futures=True)
        with self.lock:
            job['phase'] = 'extras'
        deadline = started + self.max_seconds
        # Developer devices, Claude history and installers are a few folders and two simctl answers: listed before the
        # duplicate pass, so a long walk never leaves them out.
        if not folder_scope and self.platform == 'darwin' and not job['cancel'].is_set():
            try:
                self._devices(job, candidates, skipped)
            except (OSError, ValueError, subprocess.TimeoutExpired):
                pass  # Best effort, like tool detection: an unreadable device folder never fails the whole check.
        if not job['cancel'].is_set():
            self._extras(job, candidates, walk['duplicatePool'], walk['photoPool'], scope_root, deadline)
        tools = self._tools() if not folder_scope and not job['cancel'].is_set() and time.monotonic() < deadline else []
        for tool in tools:
            if tool['cleanupSupported']:  # Docker build cache only; unchanged by the cleanup work.
                candidate = {'id': str(uuid.uuid4()), 'name': tool['id'] + ' tool-managed cache', 'path': tool['cachePath'],
                             'category': 'developer', 'sizeBytes': 0, 'modifiedAt': self.clock(), 'createdAt': None,
                             'method': 'tool', 'eligible': True, 'reason': 'Tool-managed permanent cache cleanup; size not measured.',
                             'impact': tool['impact'], 'group': 'package-caches', 'safe': True, 'unit': tool['id'],
                             'setId': None, 'keep': False, 'best': False}
                self._add_candidate(job, candidates, candidate, tool)
        tree = self._tree(walk['tree'], walk['treeRoots'], candidates)
        return {'scope': 'folder' if folder_scope else request.scope, 'volumes': walk['volumes'],
                'categories': [{'id': key, 'sizeBytes': size} for key, size in walk['counts'].items()],
                'logicalBytes': sum(walk['counts'].values()), 'candidates': candidates, 'coverage': walk['coverage'],
                'complete': not walk['truncated'] and all(item['state'] == 'complete' for item in walk['coverage']),
                'entriesScanned': walk['entries'], 'tools': [StorageTool.model_validate(tool).model_dump() for tool in tools],
                'mutationSupported': self.platform == 'darwin',
                'largestFiles': sorted((entry[3] for entry in walk['largestFiles']), key=lambda entry: (-entry['sizeBytes'], entry['path'])),
                'largestFolders': self._largest_folders(walk['tree']),
                'tree': tree,
                # Only a whole-computer check reads the folders System Data is made of.
                'systemData': self._system_data(walk) if request.scope == 'system' and not folder_scope else [],
                'limitations': ['Logical file sizes are estimates, not physical category usage.',
                                'Protected credentials, virtual environments, Trash and other mounted volumes are not traversed.',
                                'Cache folders are emptied for good; files changed in the last 24 hours or open in an app are kept.',
                                'iCloud and download-in-progress state in your Library caches is never offered.',
                                'Your own files go to the Trash; only current-user files are eligible.',
                                'Old downloads are top-level items in Downloads not opened, changed or added in the chosen number of days; a folder counts as recent when anything inside it is.',
                                'Duplicate files are confirmed by a full-content hash; one copy of each set is always kept. Photos libraries, app bundles and .git are skipped.',
                                'Similar photos are checked in Pictures, Desktop and Downloads only and are never selected for you.',
                                f'The Space map shows folders up to {TREE_DEPTH} levels deep from the last check; sizes are estimates.',
                                'Docker build-cache cleanup is permanent; Docker volumes and images are never deleted.',
                                'Android emulators and system images go to the Trash; iOS simulator runtimes and unavailable simulators are removed by Xcode for good. None is selected for you.',
                                'Claude session history moves only session transcripts older than 24 hours; memory notes are never moved.',
                                'System Data figures come from this check’s folder walk; what it could not read is shown as not measured.']}

    def _ask_for_folders(self, job, skipped):
        """Open the folders macOS asks about, one at a time, and return the seconds spent waiting for the answers. A stop
        does not wait for the answer; a refused folder is simply not read by the walk."""
        if self.platform != 'darwin':
            return 0
        began = time.monotonic()

        def touch():
            for name in ASKED_FOLDERS:
                path = os.path.join(self.home, name)
                if job['cancel'].is_set():
                    return
                if not self._skipped(path, skipped):
                    try:
                        with os.scandir(path) as entries:
                            next(entries, None)
                    except OSError:
                        pass

        asking = threading.Thread(target=touch, name='storage-ask', daemon=True)
        asking.start()
        while asking.is_alive() and not job['cancel'].is_set():
            asking.join(0.1)
        return time.monotonic() - began

    def _full_disk_access(self):
        """Whether macOS lets the check read everything: only then can this file be opened, and trying never asks."""
        try:
            with open(os.path.join(self.home, 'Library/Application Support/com.apple.TCC/TCC.db'), 'rb'):
                return True
        except OSError:
            return False

    def _devices(self, job, candidates, skipped):
        """Developer devices, Claude session history and old installers, each a never-selected candidate."""
        now = self.clock()

        def add(path, value, group, name, unit, size, used_at, reason, eligible, method=None, signature=None):
            if self._overlaps_skipped(path, skipped):
                return
            method = method or 'trash'
            candidate = {'id': str(uuid.uuid4()), 'name': name[:1024], 'path': path, 'category': 'developer',
                         'sizeBytes': max(0, int(size or 0)), 'modifiedAt': float(used_at or now),
                         'createdAt': getattr(value, 'st_birthtime', None) if value is not None else None,
                         'method': method if eligible else 'unsupported', 'eligible': eligible, 'reason': reason,
                         'impact': DEVICE_IMPACTS[group], 'group': group, 'safe': False, 'unit': unit[:256],
                         'setId': None, 'keep': False, 'best': False, 'fileCount': 0, 'freshCount': 0}
            self._add_candidate(job, candidates, candidate, signature if signature is not None else identity(value))

        def mine(value):
            return self.platform == 'darwin' and hasattr(os, 'getuid') and value.st_uid == os.getuid()

        emulators = devices.android_emulators(self.home, now)
        for item in emulators:
            add(item['path'], item['stat'], 'android-emulators', item['name'], item['name'], item['sizeBytes'],
                item['lastUsedAt'], 'Android emulator', mine(item['stat']) and self._in_home(item['path']))
        for item in devices.android_images(self.home, emulators, now):
            users = item['usedBy']
            reason = ('Used by ' + ', '.join(users[:3]) + (f' and {len(users) - 3} more' if len(users) > 3 else '')
                      if users else 'Used by no emulator')
            add(item['path'], item['stat'], 'android-images', item['label'], item['label'], item['sizeBytes'],
                item['lastUsedAt'], reason, mine(item['stat']) and self._in_home(item['path']))
        for project in devices.claude_projects(self.home, now, FRESH_SECONDS):
            try:
                value = os.lstat(project['path'])
            except OSError:
                continue
            add(project['path'], value, 'claude-history', project['label'], project['label'], project['oldBytes'],
                project['newestAt'], 'Claude session history', mine(value) and self._in_home(project['path']))
        if not self.system_facts:
            return
        for path in devices.installer_apps(self.applications_root):
            if self._overlaps_skipped(path, skipped):
                continue  # checked before measuring: a skipped installer is never walked
            try:
                value = os.lstat(path)
            except OSError:
                continue
            name = os.path.basename(path)[:-len('.app')]
            add(path, value, 'leftovers', name, name, measure_unit(path, now, 0)['totalBytes'], value.st_mtime,
                'Old macOS installer', mine(value))
        for item in self._simctl_runtimes():
            unit = f"{item['name']} ({item['build']})" if item['build'] else item['name']
            path = item['path'] or '/Library/Developer/CoreSimulator'  # Xcode gave no file: show the folder it uses
            add(path, None, 'ios-runtimes', item['name'], unit, item['sizeBytes'], item['lastUsedAt'],
                'iOS simulator runtime', item['deletable'], 'tool', {'simctl': 'runtime', 'identifier': item['identifier']})
        folder = os.path.join(self.home, 'Library', 'Developer', 'CoreSimulator', 'Devices')
        unavailable = [] if self._overlaps_skipped(folder, skipped) else self._simctl_unavailable()
        unavailable = unavailable[:devices.UNAVAILABLE_LIMIT]
        if unavailable:
            label = devices.count_label(len(unavailable), 'unavailable simulator')
            # The row names exactly these simulators; only they are ever deleted (never `simctl delete unavailable`).
            add(folder, None, 'ios-unavailable', label, 'Unavailable simulators', self._simulators_size(unavailable, now),
                now, 'Simulators whose runtime is gone', True, 'tool',
                {'simctl': 'unavailable', 'udids': [item['udid'] for item in unavailable]})

    def _simulators_size(self, simulators, now):
        return sum(measure_unit(item['dataPath'], now, 0)['totalBytes'] for item in simulators
                   if item['dataPath'] and self._in_home(item['dataPath']))

    def _has_simulators(self):
        """True when a CoreSimulator folder exists. Without one, xcrun is never run: on a Mac without Xcode or the
        Command Line Tools, /usr/bin/xcrun is a stub that asks the person to install them."""
        return any(os.path.isdir(folder) for folder in self.simulator_folders)

    def _simctl_runtimes(self):
        """The simulator runtimes simctl lists now; [] when it gives no answer or there are no simulators."""
        if not self._has_simulators():
            return []
        try:
            return devices.parse_runtimes(self._xcrun([XCRUN, 'simctl', 'runtime', 'list', '-j']))
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return []

    def _simctl_unavailable(self):
        """The simulators simctl lists as unavailable now; [] when it gives no answer or there are no simulators."""
        if not self._has_simulators():
            return []
        try:
            return devices.parse_unavailable(self._xcrun([XCRUN, 'simctl', 'list', 'devices', 'unavailable', '-j']))
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return []

    def _xcrun(self, argv):
        """Run Xcode's command-line tool (no shell). A seam: tests answer for simctl. Only a delete gets the long wait."""
        if not os.path.isfile(XCRUN):
            raise ValueError('Xcode command-line tools are unavailable')
        return self._command(argv, timeout=SIMCTL_TIMEOUT_SECONDS if 'delete' in argv else SIMCTL_LIST_TIMEOUT_SECONDS)

    def _snapshot_listing(self):
        """`tmutil listlocalsnapshots /` output, or '' when Time Machine cannot say."""
        if not os.path.isfile(TMUTIL):
            return ''
        try:
            return self._command([TMUTIL, 'listlocalsnapshots', '/'])
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return ''

    def _system_data(self, walk):
        """What else is in System Data, from the walk's folder sizes. A folder the walk did not reach is not measured."""
        if self.platform != 'darwin' or not self.system_facts:
            return []
        tree, truncated, unreadable = walk['tree'], walk['truncated'], walk.get('unreadable', [])

        def size(paths):
            found = [tree[path]['size'] for path in paths if path in tree]
            return sum(found) if found else None

        def missed(paths):
            # Something under one of these folders could not be read: its total is a lower bound.
            return any(folder == path or folder.startswith(path.rstrip(os.sep) + os.sep)
                       for folder in unreadable for path in paths)

        def row(key, label, measured, note, partial=False, sized=True):
            # sized=False: a row that never has a size (snapshots) keeps its note instead of "Could not be measured".
            return {'id': key, 'label': label, 'sizeBytes': measured,
                    'note': note if measured is not None or not sized else 'Could not be measured',
                    'partial': bool(partial or (truncated and measured is not None))}

        def walked(key, label, paths, note, partial=False):
            measured = size(paths)
            return row(key, label, measured, note, partial or (measured is not None and missed(paths)))
        home = self.home
        rows = [
            row('swap', 'Swap and sleep image', devices.swap_bytes(self.vm_folder), 'Memory macOS moved to disk · a restart frees it'),
            walked('app-data', 'App data', [os.path.join(home, 'Library', 'Application Support')],
                   'Application Support · belongs to your apps'),
            walked('system-temp', 'System temp and logs', ['/private/var'], '/private/var · a restart clears part of it'),
            walked('toolchains', 'Developer toolchains',
                   list(TOOLCHAIN_PATHS) + [os.path.join(home, part) for part in TOOLCHAIN_HOME_PATHS],
                   'Homebrew, Rust, Node versions, Android NDK and SDK platforms · in use'),
            walked('macos', 'Managed by macOS', ['/System/Library/AssetsV2'],
                   'Downloaded assets, Preboot and diagnostics · needs admin, measured in part', partial=True)]
        snapshots = devices.snapshot_count(self._snapshot_listing())
        if snapshots:
            rows.append(row('snapshots', f"Time Machine local snapshots · {devices.count_label(snapshots, 'snapshot')}", None,
                            'macOS removes them on its own when space is needed', sized=False))
        updates = walked('updates', 'Staged macOS updates', ['/Library/Updates', '/macOS Install Data'], 'macOS manages them')
        if updates['sizeBytes']:
            rows.append(updates)
        return [StorageSystemItem.model_validate(item).model_dump() for item in rows]

    def _fast_pass(self, job, candidates, pool, skipped, seen):
        """Measure every known cache folder in parallel and publish them as safe candidates. Returns them by identity."""
        # A folder that holds a skipped folder is not a unit: emptying it would reach the skipped folder. The walk then
        # goes through it like any other folder.
        specs = [spec for spec in unit_specs(self.home, self.platform) if not self._overlaps_skipped(spec[0], skipped)]
        now = self.clock()
        futures = {pool.submit(measure_unit, path, now, FRESH_SECONDS, cancelled=job['cancel'].is_set, linked=seen): (path, group, label)
                   for path, group, label in specs}
        units, offered = {}, 0
        for future in concurrent.futures.as_completed(futures):
            path, group, label = futures[future]
            try:
                measured = future.result()
                value = os.lstat(path)
            except OSError:
                continue
            if (value.st_dev, value.st_ino) != measured['identity']:
                continue  # Replaced while it was measured: these figures belong to another folder.
            units[(value.st_dev, value.st_ino)] = {'category': 'caches', **measured}
            if measured['totalBytes'] == 0 or offered >= MAX_UNIT_CANDIDATES:
                continue
            offered += 1
            self._add_candidate(job, candidates, self._unit_candidate(path, value, group, label, measured), identity(value))
        return units

    def _unit_candidate(self, path, value, group, label, measured):
        owned = value.st_uid == os.getuid() if hasattr(os, 'getuid') else False
        # Outside home (another volume's project) the size is reported, but nothing there is deleted.
        eligible = self.platform == 'darwin' and owned and measured['sizeBytes'] > 0 and self._in_home(path)
        return {'id': str(uuid.uuid4()), 'name': os.path.basename(path) or path, 'path': path,
                'category': 'developer' if group == 'build' else 'caches', 'sizeBytes': measured['sizeBytes'],
                'modifiedAt': measured['newestAt'] or value.st_mtime, 'createdAt': getattr(value, 'st_birthtime', None),
                'method': 'delete' if eligible else 'unsupported', 'eligible': eligible,
                'reason': UNIT_REASONS[group], 'impact': UNIT_IMPACTS[group], 'group': group, 'safe': True,
                'unit': label[:256], 'setId': None, 'keep': False, 'best': False,
                'fileCount': measured['fileCount'], 'freshCount': measured['freshCount']}

    def _in_home(self, path):
        return self._display_path(path).startswith(self.home + os.sep)

    def _downloads_items(self, job, candidates, older_than_days, skipped, deadline):
        """Old top-level items in Downloads, one candidate each (a folder as a whole). Returns their paths.

        Stops at deadline (time.monotonic) or on cancel. Spotlight is asked one window of SPOTLIGHT_WORKERS batches at
        a time, and no further window is asked for once enough candidates are found."""
        def stop():
            return job['cancel'].is_set() or time.monotonic() >= deadline
        folder = os.path.join(self.home, 'Downloads')
        cutoff = self.clock() - older_than_days * 86400
        with self.lock:
            job['downloadsCutoff'] = cutoff  # Checked again just before a Downloads folder moves to the Trash.
        listed = []
        try:
            with os.scandir(folder) as entries:
                for entry in entries:
                    if stop():
                        return []
                    try:
                        listed.append((entry.path, entry.name, entry.stat(follow_symlinks=False)))
                    except OSError:
                        continue  # One unreadable item is not offered; the rest still are.
        except OSError:
            return []
        items = sorted((path, value) for path, name, value in listed
                       if name.lower() not in DOWNLOAD_IGNORED_NAMES
                       and (stat.S_ISREG(value.st_mode) or stat.S_ISDIR(value.st_mode))
                       and not self._overlaps_skipped(path, skipped) and touched_at(value) < cutoff)
        offered = []
        window = SPOTLIGHT_BATCH * SPOTLIGHT_WORKERS
        for start in range(0, len(items), window):
            if stop() or len(offered) >= MAX_DOWNLOAD_CANDIDATES:
                break
            chunk = items[start:start + window]
            last_used = spotlight_last_used([path for path, value in chunk]) if self.platform == 'darwin' else {}
            for path, value in chunk:
                if stop() or len(offered) >= MAX_DOWNLOAD_CANDIDATES:
                    break
                if max(touched_at(value), last_used.get(path) or 0) >= cutoff:
                    continue
                size = value.st_size
                if stat.S_ISDIR(value.st_mode):
                    recent, size = folder_recently_used(path, cutoff, value.st_dev, stop=stop)
                    if recent:
                        continue
                candidate = self._candidate(path, value, 'downloads', 'Old download')
                candidate['sizeBytes'] = size
                self._add_candidate(job, candidates, candidate, identity(value))
                offered.append(self._display_path(path))
        return offered

    def _walk(self, job, request, roots, scope_root, skipped, units, downloads, candidates, pool, started, seen):
        folder_scope = request.folder is not None
        volumes, coverage = [], []
        counts = {name: 0 for name in CATEGORIES}
        entries, truncated = 0, False
        largest_files, tree, tree_roots = [], {}, []
        unreadable = []  # folders the walk could not list in full (bounded): a System Data total under one is partial
        extras = scope_root is not None
        walk_seconds = self.max_seconds * (TRAVERSAL_SHARE if extras else 1)
        duplicate_pool, photo_pool = [], []
        photo_roots = [scope_root] if folder_scope else [os.path.join(self.home, name) for name in PHOTO_FOLDERS]
        download_items = set(downloads)
        download_prefixes = tuple(path + os.sep for path in downloads)
        downloads_folder = os.path.join(self.home, 'Downloads') + os.sep
        now = self.clock()
        # A folder the user chose is read as chosen.
        leave_libraries = self.platform == 'darwin' and not folder_scope and not self._full_disk_access()
        asked_places = {os.path.join(self.home, *place.split('/')) for place in ASKED_PLACES}
        for root in roots:
            try:
                usage = shutil.disk_usage(root)
                root_device = os.stat(root).st_dev
            except OSError:
                coverage.append({'path': root, 'state': 'inaccessible', 'reason': 'Volume is unavailable or access was denied.'})
                continue
            root_display = os.sep if root == MACOS_DATA_VOLUME else root
            tree_roots.append(root_display)
            local = {name: 0 for name in CATEGORIES}
            allocated = {name: 0 for name in CATEGORIES}
            priority = [] if folder_scope else [
                path for path in [os.path.join(self.home, name) for name in PERSONAL_FOLDERS]
                if os.path.isdir(path) and os.stat(path).st_dev == root_device and not self._skipped(path, skipped)]
            pending = [(root, False)] + [(path, False) for path in priority]
            inflight = {}
            inaccessible = 0
            while pending or inflight:
                if job['cancel'].is_set() or entries >= self.max_entries or time.monotonic() - started >= walk_seconds:
                    truncated = True
                    break
                while pending and len(inflight) < SCAN_WORKERS * 2:
                    folder, project = pending.pop()
                    inflight[pool.submit(self._children, folder, max(1, self.max_entries - entries))] = (folder, project)
                done, ignored = concurrent.futures.wait(inflight, return_when=concurrent.futures.FIRST_COMPLETED)
                for future in done:
                    folder, parent_project = inflight.pop(future)
                    try:
                        children = future.result()
                    except OSError:
                        inaccessible += 1
                        if len(unreadable) < UNREADABLE_LIMIT:
                            unreadable.append(self._display_path(folder))
                        continue
                    if len(children) >= self.max_entries - entries:
                        truncated = True
                    project = parent_project or any(child.name in PROJECT_MARKERS for child in children)
                    for child in children:
                        if entries >= self.max_entries:
                            # Listings run in parallel, each with the budget left when it started: enforce it here.
                            truncated = True
                            break
                        entries += 1
                        job['entriesScanned'] = entries
                        if job['cancel'].is_set():
                            break
                        try:
                            value = child.stat(follow_symlinks=False)
                            if value.st_dev != root_device or stat.S_ISLNK(value.st_mode):
                                continue
                            signature = (value.st_dev, value.st_ino)
                            if signature in seen:
                                continue
                            seen.add(signature)
                            display = self._display_path(child.path)
                            if stat.S_ISDIR(value.st_mode):
                                unit = units.get(signature)
                                if unit is not None:
                                    # Measured in the fast pass: counted here, not walked again.
                                    local['caches'] += unit['logicalBytes']
                                    allocated['caches'] += unit['totalBytes']
                                    counts['caches'] += unit['logicalBytes']
                                    self._tree_add(tree, display, root_display, unit['logicalBytes'], 'caches', folder=True,
                                                   files=unit['totalCount'])
                                    continue
                                in_downloads = display.startswith(downloads_folder)
                                if in_downloads and child.name in {'node_modules', 'vendor'}:
                                    continue
                                if child.path in skipped or display in skipped:
                                    continue
                                if leave_libraries and (display in asked_places or child.name.lower().endswith(ASKED_LIBRARIES)):
                                    inaccessible += 1
                                    if len(unreadable) < UNREADABLE_LIMIT:
                                        unreadable.append(display)
                                    continue
                                if (child.name in GENERATED_FOLDERS and not self._overlaps_skipped(child.path, skipped)
                                        and self._generated(os.path.join(child.path, '_'))):
                                    measured = measure_unit(child.path, now, FRESH_SECONDS, cancelled=job['cancel'].is_set, linked=seen)
                                    local['developer'] += measured['logicalBytes']
                                    allocated['developer'] += measured['totalBytes']
                                    counts['developer'] += measured['logicalBytes']
                                    self._tree_add(tree, display, root_display, measured['logicalBytes'], 'developer', folder=True,
                                                   files=measured['totalCount'])
                                    # In Downloads only the whole top-level folder is offered (to the Trash); a build
                                    # folder inside it is never deleted on its own. Its size stays in the Space map.
                                    if (measured['totalBytes'] and not in_downloads and measured['identity'] == signature
                                            and job.get('unitCount', 0) < MAX_UNIT_CANDIDATES):
                                        project_name = os.path.basename(os.path.dirname(display)) or child.name
                                        self._add_candidate(job, candidates, self._unit_candidate(display, value, 'build', project_name, measured), identity(value))
                                    continue
                                if child.name not in PROTECTED and child.path not in roots and child.name not in {'proc', 'sys', 'dev'}:
                                    pending.append((child.path, project))
                                continue
                            if not stat.S_ISREG(value.st_mode):
                                continue
                            category = self._classification(child.path, project)
                            counts[category] += value.st_size
                            local[category] += value.st_size
                            allocated[category] += getattr(value, 'st_blocks', (value.st_size + 511) // 512) * 512
                            entry = self._largest_entry(child.path, value)
                            heapq.heappush(largest_files, (value.st_size, entry['path'], entries, entry))
                            if len(largest_files) > 100:
                                heapq.heappop(largest_files)
                            self._tree_add(tree, display, root_display, value.st_size, category)
                            in_download = display in download_items or display.startswith(download_prefixes)
                            if extras and value.st_nlink == 1 and not in_download:
                                if (value.st_size >= DUPLICATE_MIN_BYTES and len(duplicate_pool) < DUPLICATE_POOL_LIMIT
                                        and personal_file(display, scope_root, skip_library=not folder_scope)):
                                    duplicate_pool.append((child.path, value))
                                if (Path(child.name).suffix.lower() in IMAGE_EXTENSIONS and len(photo_pool) < DUPLICATE_POOL_LIMIT
                                        and any(personal_file(display, photo_root, skip_library=False) for photo_root in photo_roots)):
                                    photo_pool.append((child.path, value))
                        except OSError:
                            inaccessible += 1
                            if len(unreadable) < UNREADABLE_LIMIT:
                                unreadable.append(self._display_path(folder))
            for future in inflight:
                future.cancel()
            scanned = sum(local.values())
            used = usage.total - usage.free
            # Logical sizes can exceed physical usage (sparse/compressed files).
            # Never present those estimates as physical category measurements.
            # Allocated file bytes remain estimates (APFS clones/compression).
            # Clamp estimates to measured used space and leave the unscanned
            # remainder explicitly unclassified; capacity always reconciles.
            measured_bytes = sum(allocated.values())
            ratio = min(1, used / measured_bytes) if measured_bytes else 1
            physical = [{'id': key, 'sizeBytes': int(size * ratio)} for key, size in allocated.items()]
            residual = used - sum(item['sizeBytes'] for item in physical)
            physical.append({'id': 'unclassified', 'sizeBytes': residual})
            physical.append({'id': 'available', 'sizeBytes': usage.free})
            volumes.append({'path': root, 'capacityBytes': usage.total, 'usedBytes': used,
                            'availableBytes': usage.free, 'logicalBytes': scanned,
                            'categories': physical,
                            'logicalCategories': [{'id': key, 'sizeBytes': size} for key, size in local.items()],
                            'unclassifiedUsedBytes': residual, 'categoryBasis': 'allocated-estimate'})
            coverage.append({'path': root, 'state': 'partial',
                             'reason': 'Scan limit, skipped protected locations or inaccessible files; logical category estimates only.',
                             'inaccessibleCount': inaccessible})
        return {'volumes': volumes, 'coverage': coverage, 'counts': counts, 'entries': entries, 'truncated': truncated,
                'unreadable': unreadable[:UNREADABLE_LIMIT],
                'largestFiles': largest_files, 'tree': tree, 'treeRoots': tree_roots,
                'duplicatePool': duplicate_pool, 'photoPool': photo_pool}

    @staticmethod
    def _tree_add(tree, path, root, size, category, folder=False, files=1):
        """Add size (and files, the regular files it holds) to every folder from root down to path's folder (path
        itself for a folder), up to TREE_DEPTH."""
        if path != root and not path.startswith(root.rstrip(os.sep) + os.sep):
            return
        relative = [part for part in path[len(root):].split(os.sep) if part]
        if not folder:
            relative = relative[:-1]
        for depth in range(min(len(relative), TREE_DEPTH) + 1):
            key = os.path.join(root, *relative[:depth]) if depth else root
            node = tree.get(key)
            if node is None:
                if len(tree) >= TREE_FOLDER_LIMIT:
                    return
                node = tree[key] = {'size': 0, 'files': 0, 'cats': defaultdict(int)}
            node['size'] += size
            node['files'] += files
            node['cats'][category] += size

    def _largest_folders(self, tree):
        entries = []
        for path, node in sorted(tree.items(), key=lambda item: (-item[1]['size'], item[0]))[:100]:
            try:
                value = os.stat(path, follow_symlinks=False)
            except OSError:
                continue
            entry = self._largest_entry(path, value, partial=True)
            entry.update(sizeBytes=node['size'], fileCount=node['files'])
            entries.append(entry)
        return entries

    @staticmethod
    def _without(report, gone):
        """The report less the cleaned candidates: they leave the list, and the Space map's "can be freed" figures are
        counted again from the candidates that are left."""
        left = [item for item in report['candidates'] if item['id'] not in gone]
        return {**report, 'candidates': left, 'tree': StorageCleaner._recount_tree(report.get('tree') or [], left)}

    @staticmethod
    def _recount_tree(nodes, candidates):
        """The Space map with cleanableBytes rebuilt from candidates, the way _tree counts them: each folder gets the
        eligible candidates at or under it, capped at its own size. A folded "N more" block gets what its parent holds
        beyond its shown children and its own files, capped at its size and at its earlier figure."""
        folders, stack = set(), list(nodes)
        while stack:
            node = stack.pop()
            if node.get('path'):
                folders.add(node['path'])
            stack.extend(node.get('children') or [])
        under, direct = defaultdict(int), defaultdict(int)
        for item in candidates:
            if not item['eligible'] or (item.get('setId') and item.get('keep')):
                continue
            cursor = item['path'] if item['method'] == 'delete' or item['path'] in folders else os.path.dirname(item['path'])
            direct[cursor] += item['sizeBytes']
            while True:
                under[cursor] += item['sizeBytes']
                parent = os.path.dirname(cursor)
                if parent == cursor:
                    break
                cursor = parent

        def recount(node, parent_path, shown):
            if node.get('path'):
                cleanable = min(node['sizeBytes'], under.get(node['path'], 0))
            else:
                rest = under.get(parent_path, 0) - direct.get(parent_path, 0) - sum(under.get(path, 0) for path in shown)
                cleanable = max(0, min(node['sizeBytes'], node['cleanableBytes'], rest))
            children = node.get('children') or []
            paths = [child['path'] for child in children if child.get('path')]
            return {**node, 'cleanableBytes': cleanable,
                    'children': [recount(child, node.get('path'), paths) for child in children]}
        return [recount(node, None, []) for node in nodes]

    @staticmethod
    def _tree(tree, roots, candidates):
        """The Space map: each root's folders, largest first, TREE_CHILDREN per level, TREE_NODE_LIMIT nodes in all."""
        cleanable = defaultdict(int)
        for item in candidates:
            if not item['eligible'] or (item['setId'] and item['keep']):
                continue
            cursor = item['path'] if item['method'] == 'delete' or item['path'] in tree else os.path.dirname(item['path'])
            while True:
                if cursor in tree:
                    cleanable[cursor] += item['sizeBytes']
                parent = os.path.dirname(cursor)
                if parent == cursor:
                    break
                cursor = parent
        children = defaultdict(list)
        for path in tree:
            if path not in roots:
                children[os.path.dirname(path)].append(path)

        def node(path):
            entry = tree[path]
            category = max(entry['cats'].items(), key=lambda item: item[1])[0] if entry['cats'] else 'other'
            return {'name': os.path.basename(path) or path, 'path': path, 'sizeBytes': entry['size'],
                    'cleanableBytes': min(entry['size'], cleanable.get(path, 0)), 'category': category, 'children': []}

        result, budget, queue = [], TREE_NODE_LIMIT, []
        for root in roots:
            if root in tree and budget > 0:
                top = node(root)
                result.append(top)
                queue.append((root, top))
                budget -= 1
        while queue and budget > 0:
            path, parent = queue.pop(0)
            ranked = sorted(children.get(path, []), key=lambda key: (-tree[key]['size'], key))
            for key in ranked[:TREE_CHILDREN]:
                if budget <= 0:
                    break
                child = node(key)
                parent['children'].append(child)
                queue.append((key, child))
                budget -= 1
            rest = ranked[TREE_CHILDREN:]
            if rest and budget > 0:
                parent['children'].append({'name': f'{len(rest)} more', 'path': None,
                                           'sizeBytes': sum(tree[key]['size'] for key in rest),
                                           'cleanableBytes': sum(min(tree[key]['size'], cleanable.get(key, 0)) for key in rest),
                                           'category': 'other', 'children': []})
                budget -= 1
        return result

    def _extras(self, job, candidates, duplicate_pool, photo_pool, scope_root, deadline):
        """Fold duplicate files and similar photos into the results as "Your files" groups (never pre-selected)."""
        in_sets = set()
        for digest, members in find_duplicate_sets(duplicate_pool, deadline):
            keeper = keep_oldest(members)
            for path, value in members:
                candidate = self._candidate(path, value, 'duplicates', 'Duplicate file')
                candidate.update(setId=digest[:32], keep=path == keeper[0], unit=os.path.basename(keeper[0]))
                self._add_candidate(job, candidates, candidate, identity(value))
                in_sets.add(path)
        photos = [item for item in photo_pool if item[0] not in in_sets]
        if job['cancel'].is_set() or len(photos) < 2 or time.monotonic() > deadline - SIMILAR_MIN_SECONDS:
            return
        root = scope_root if os.path.isdir(scope_root) else self.home
        for members in find_similar_sets(photos, root):
            scores = [image_sharpness(path) for path, value in members]
            best = members[scores.index(max(scores))][0]
            set_id = hashlib.sha256('\0'.join(sorted(path for path, value in members)).encode('utf-8', 'surrogateescape')).hexdigest()[:32]
            for path, value in members:
                candidate = self._candidate(path, value, 'similar', 'Similar photo')
                candidate.update(setId=set_id, keep=path == best, best=path == best, unit=os.path.basename(best))
                self._add_candidate(job, candidates, candidate, identity(value))

    def _largest_entry(self, path, value, partial=False):
        path = self._display_path(path)
        return {'path': path, 'name': os.path.basename(path) or path, 'sizeBytes': value.st_size,
                'fileCount': 1, 'modifiedAt': value.st_mtime,
                'createdAt': getattr(value, 'st_birthtime', None), 'partial': partial}

    @staticmethod
    def _children(folder, limit):
        # Bind discovery to an opened, no-follow directory chain. A queued
        # pathname replaced by a link never redirects traversal.
        with open_parent(os.path.join(folder, 'placeholder')) as descriptor:
            with os.scandir(descriptor if descriptor is not None else folder) as iterator:
                children = []
                for child in iterator:
                    if len(children) >= limit:
                        break
                    try:
                        value = child.stat(follow_symlinks=False)
                        failure = None
                    except OSError as error:
                        value, failure = None, error
                    def captured_stat(follow_symlinks=False, value=value, failure=failure):
                        if failure is not None:
                            raise failure
                        return value
                    children.append(SimpleNamespace(name=child.name, path=os.path.join(folder, child.name), stat=captured_stat))
                return children

    @staticmethod
    def _generated(path):
        parts = Path(path).parts
        for index, part in enumerate(parts[:-1]):
            markers = {'node_modules': ('package.json',), '.next': ('package.json',), '.nuxt': ('package.json',),
                       'target': ('Cargo.toml', 'pom.xml'),
                       '__pycache__': ('pyproject.toml', 'setup.py', 'requirements.txt'),
                       '.pytest_cache': ('pyproject.toml', 'setup.py', 'requirements.txt'),
                       '.mypy_cache': ('pyproject.toml', 'setup.py', 'requirements.txt'),
                       '.ruff_cache': ('pyproject.toml', 'setup.py', 'requirements.txt')}.get(part)
            if markers:
                parent = os.path.join(*parts[:index])
                if any(os.path.isfile(os.path.join(parent, marker)) for marker in markers):
                    return True
        return False

    def _candidate(self, path, value, category, reason):
        path = self._display_path(path)
        owned = value.st_uid == os.getuid() if hasattr(os, 'getuid') else False
        home_path = path.startswith(self.home + os.sep)
        quiet = value.st_mtime < self.clock() - 7 * 86400
        # A file must have one name (a second hard link would keep its space); a folder moves as a whole.
        single = stat.S_ISDIR(value.st_mode) or value.st_nlink == 1
        eligible = self.platform == 'darwin' and owned and home_path and quiet and single
        impact = ('Personal download; review before moving.' if category == 'downloads'
                  else 'Exact copy of another file; one copy of each set is always kept.' if category == 'duplicates'
                  else 'Looks like another photo; check the set before moving it.' if category == 'similar'
                  else 'May require a rebuild or cache download; close the owning application first.')
        group, unit = candidate_group(path, self.home, reason, 'trash', category)
        return {'id': str(uuid.uuid4()), 'name': os.path.basename(path), 'path': path, 'category': category,
                'sizeBytes': value.st_size, 'modifiedAt': value.st_mtime,
                'createdAt': getattr(value, 'st_birthtime', None), 'method': 'trash' if eligible else 'unsupported',
                'eligible': eligible, 'reason': reason,
                'impact': impact, 'group': group, 'safe': group in SAFE_GROUPS, 'unit': unit[:256],
                'setId': None, 'keep': False, 'best': False}

    def _command(self, argv, pass_fds=(), timeout=None):
        environment = {key: value for key, value in os.environ.items()
                       if key in {'PATH', 'HOME', 'USER', 'TMPDIR', 'LANG', 'LC_ALL', 'SYSTEMROOT'}}
        environment['HOME'] = self.home
        environment['PATH'] = self._tool_search_path()
        with tempfile.TemporaryFile() as output:
            cleanup = any(part in {'clean', 'purge', 'prune'} for part in argv)
            process = subprocess.run(argv, stdout=output, stderr=subprocess.DEVNULL, shell=False,
                                     env=environment, timeout=timeout or (30 if cleanup else 5), check=False,
                                     pass_fds=pass_fds)
            if process.returncode:
                raise ValueError('Tool command failed')
            output.seek(0)
            result = output.read(1024 * 1024 + 1)
            if len(result) > 1024 * 1024:
                raise ValueError('Tool response exceeds limit')
            return result.decode('utf-8').strip()

    def _tool_search_path(self):
        """Include common interactive-shell install locations omitted by GUI launchers."""
        directories = list(os.environ.get('PATH', '').split(os.pathsep))
        directories.extend([os.path.join(self.home, '.local/bin'),
                            os.path.join(self.home, '.docker/bin'),
                            os.path.join(self.home, '.volta/bin'),
                            os.path.join(self.home, '.bun/bin'),
                            os.path.join(self.home, '.local/share/pnpm'),
                            os.path.join(self.home, 'Library/pnpm'),
                            os.path.join(self.home, '.asdf/shims'),
                            '/Applications/Docker.app/Contents/Resources/bin'])
        versioned_patterns = ('.nvm/versions/node/*/bin', '.fnm/node-versions/*/installation/bin')
        for pattern in versioned_patterns:
            paths = list(Path(self.home).glob(pattern))
            paths.sort(key=lambda item: item.stat().st_mtime if item.exists() else 0, reverse=True)
            directories.extend(str(path) for path in paths)
        directories.extend(['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin'])
        return os.pathsep.join(dict.fromkeys(path for path in directories if path and os.path.isdir(path)))

    def _tool_executable(self, name):
        search_path = self._tool_search_path()
        return shutil.which(name, path=search_path) or (
            shutil.which('pip3', path=search_path) if name == 'pip' else None)

    def _tool(self, name):
        """Whether a package tool or Docker is installed, and Docker's usage and build-cache prune.

        Package caches are measured and emptied as cache folders (Package caches), not by running the tool."""
        executable = self._tool_executable(name)
        result = {'id': name, 'available': executable is not None, 'cleanupSupported': False, 'usage': [],
                  'reason': 'Measured as a cache folder under Package caches.' if name != 'docker'
                  else 'Tool unavailable or cache location could not be safely validated.'}
        if name != 'docker' or executable is None or self.platform != 'darwin':
            return result
        executable = os.path.realpath(executable)
        value = os.stat(executable)
        if not stat.S_ISREG(value.st_mode) or value.st_mode & 0o022 or value.st_uid not in {0, os.getuid()}:
            return result
        context = self._command([executable, 'context', 'show'])
        if not context or len(context) > 128 or not all(character.isalnum() or character in '_.-' for character in context):
            return result
        data = json.loads(self._command([executable, 'context', 'inspect', context]))
        endpoint = data[0]['Endpoints']['docker']['Host']
        if not endpoint.startswith('unix:///'):
            result['reason'] = 'Remote Docker contexts are excluded.'
            return result
        socket = os.path.realpath(endpoint[len('unix://'):])
        checked_path(socket)
        socket_value = os.stat(socket)
        if not stat.S_ISSOCK(socket_value.st_mode) or socket_value.st_uid not in {0, os.getuid()}:
            return result
        endpoint = 'unix://' + socket
        result['usage'] = self._docker_usage(executable, endpoint)
        result.update(cleanupSupported=True, reason='Validated local tool cache.', cachePath=endpoint,
                      command=[executable, '--host', endpoint, 'builder', 'prune', '--force', '--filter', 'until=168h'],
                      executableIdentity=identity(value), scopeIdentity=identity(socket_value),
                      impact='Permanently prunes unused Docker build cache older than 7 days on this local daemon. '
                             'Volumes and images are not selected.')
        return result

    @staticmethod
    def _docker_count(value):
        text = str(value)
        if not re.fullmatch(r'\d{1,19}', text):
            return None
        number = int(text)
        return number if number <= 9223372036854775807 else None

    @staticmethod
    def _docker_bytes(value):
        if not isinstance(value, str) or len(value) > 96:
            return None
        match = re.fullmatch(r'\s*(\d{1,19}(?:\.\d{1,9})?)\s*([KMGTPE]?i?B)(?:\s*\(\d{1,3}(?:\.\d+)?%\))?\s*', value, re.IGNORECASE)
        if match is None:
            return None
        unit = match[2].lower()
        exponent = 'bkmgtpe'.index(unit[0]) if unit != 'b' else 0
        # The first character index has b=0,k=1,...; Docker SI units use
        # powers of 1000, explicit IEC iB units powers of 1024.
        size = Decimal(match[1]) * (1024 if 'i' in unit else 1000) ** exponent
        return int(size) if size <= 9223372036854775807 else None

    def _docker_usage(self, executable, endpoint):
        output = self._command([executable, '--host', endpoint, 'system', 'df', '--format', '{{json .}}'])
        lines = [line for line in output.splitlines() if line.strip()]
        if len(lines) > 16:
            raise ValueError('Docker usage response exceeds limit')
        result = []
        names = {'Images': ('images', 'Images'), 'Containers': ('containers', 'Containers'),
                 'Local Volumes': ('volumes', 'Volumes (inspection only)'), 'Build Cache': ('build-cache', 'Build cache')}
        for line in lines:
            entry = json.loads(line)
            if not isinstance(entry, dict):
                raise ValueError('Docker usage response must contain objects')
            category, label = names.get(entry.get('Type'), ('other', 'Other Docker data'))
            result.append({'id': category, 'label': label, 'totalCount': self._docker_count(entry.get('TotalCount')),
                           'activeCount': self._docker_count(entry.get('Active')),
                           'sizeBytes': self._docker_bytes(entry.get('Size')),
                           'reclaimableBytes': self._docker_bytes(entry.get('Reclaimable'))})
        return result

    def _tools(self):
        result = []
        for name in ('docker', 'npm', 'yarn', 'pnpm', 'pip', 'uv'):
            try:
                result.append(self._tool(name))
            except (OSError, ValueError, KeyError, IndexError, subprocess.TimeoutExpired):
                result.append({'id': name, 'available': self._tool_executable(name) is not None, 'cleanupSupported': False,
                               'reason': 'Tool unavailable or validation failed.'})
        return result

    def plan(self, request):
        with self.lock:
            job = self._job(request.scanId)
            early = job['state'] != 'ready'
            # While the disk is still being checked, the cache folders measured first can already be cleaned.
            if early and job['state'] not in {'queued', 'running'}:
                raise ValueError('A completed scan is required')
            if early and not job.get('safeReady'):
                # Not ready yet: wait and retry (409), unlike an invalid selection (422).
                raise ScanStillRunningError('A completed scan is required')
            if len(set(request.candidateIds)) != len(request.candidateIds):
                raise ValueError('Duplicate candidate')
            selected = []
            for key in request.candidateIds:
                if key not in job['candidates'] or not job['candidates'][key][0]['eligible']:
                    raise ValueError('Candidate is unavailable for cleanup')
                selected.append(job['candidates'][key])
            if early and any(item['method'] != 'delete' for item, signature in selected):
                raise ScanStillRunningError('Wait for the check to finish to clean your files.')
            # Never every copy: each duplicate or similar-photo set keeps at least one member that is not in
            # this plan. Execution checks again that such a copy still exists before moving anything.
            chosen = set(request.candidateIds)
            survivors = {}
            sets = {item.get('setId') for item, ignored in selected} - {None}
            for candidate, signature in job['candidates'].values():
                set_id = candidate.get('setId')
                if set_id in sets:
                    survivors.setdefault(set_id, [])
                    if (candidate['id'] not in chosen and isinstance(signature, tuple)
                            and self._unchanged(candidate['path'], signature)):
                        survivors[set_id].append((candidate['path'], signature))
            if any(not members for members in survivors.values()):
                raise LastCopyError('Keep at least one copy of every file')
            for index, (item, signature) in enumerate(selected):
                if isinstance(signature, dict) and 'restoredTool' in signature:
                    # A tool cache from a saved check is validated again now, never replayed from disk.
                    current = self._tool(signature['restoredTool'])
                    if not current.get('cleanupSupported') or current.get('cachePath') != item['path']:
                        raise ValueError('Candidate is unavailable for cleanup')
                    selected[index] = (item, current)
            for item, signature in selected:
                if item['method'] in {'tool', 'delete'} and any(
                        other['id'] != item['id'] and other['path'].startswith(item['path'] + os.sep)
                        for other, ignored in selected):
                    raise ValueError('Select either a complete cache or its individual files')
            now = self.clock()
            self.plans = {key: plan for key, plan in self.plans.items() if plan['expiresAt'] > now}
            if len(self.plans) >= 32:
                raise RuntimeError('Cleanup plan queue is full')
            key = str(uuid.uuid4())
            deleted = any(item['method'] == 'delete' for item, signature in selected)
            moved = any(item['method'] == 'trash' for item, signature in selected)
            simulators = any(item.get('group') in SIMCTL_GROUPS for item, signature in selected)
            pruned = any(item['method'] == 'tool' and item.get('group') not in SIMCTL_GROUPS for item, signature in selected)
            impact = ' '.join(part for part in (
                'Cache folders are deleted for good; apps rebuild them.' if deleted else '',
                'Docker build cache older than 7 days is pruned for good on this local daemon; volumes and images are '
                'kept.' if pruned else '',
                'Xcode removes the selected simulator runtimes or unavailable simulators for good.' if simulators else '',
                'Your files move to the Trash; their space comes back when the Trash is emptied.' if moved else '') if part)
            public = {'id': key, 'expiresAt': now + 300, 'items': [item for item, signature in selected],
                      'estimatedBytes': sum(item['sizeBytes'] for item, signature in selected), 'impact': impact}
            self.plans[key] = {**public, 'selected': selected, 'survivors': survivors, 'scanId': request.scanId,
                               'downloadsCutoff': job.get('downloadsCutoff')}
            return public

    @staticmethod
    def _unchanged(path, expected):
        try:
            return identity(os.stat(path, follow_symlinks=False)) == expected
        except OSError:
            return False

    def execute(self, key, credential):
        self.authorize(credential)
        with self.lock:
            plan = self.plans.pop(key, None)
        if plan is None or plan['expiresAt'] <= self.clock():
            raise FileNotFoundError('Cleanup plan expired or already used')
        if self.platform != 'darwin':
            raise PermissionError('Cleanup is not supported on this platform')
        progress = {'id': key, 'state': 'running', 'done': 0, 'total': len(plan['selected']), 'movedBytes': 0,
                    'stopRequested': False, 'stop': threading.Event(), 'phase': 'checking', 'currentId': None,
                    'currentBytes': 0, 'items': []}
        with self.lock:
            while len(self.executions) >= 32:
                self.executions.pop(next(iter(self.executions)))
            self.executions[key] = progress
        before = shutil.disk_usage(self.home).free
        outcomes = []

        def advance():
            # Called once per item, whatever became of it: the page reads this while the cleanup runs.
            latest, freed = outcomes[-1], sum(entry['sizeBytes'] for entry in outcomes)
            with self.lock:
                progress['items'].append({name: latest[name] for name in ('id', 'status', 'sizeBytes')})
                progress.update(done=progress['done'] + 1, movedBytes=freed, currentId=None, currentBytes=0)

        def report(freed):
            progress['currentBytes'] = freed
        folders = {item['id'] for item, expected in plan['selected'] if item['method'] == 'trash' and _is_folder(item['path'])}
        trash_items = [item['path'] for item, expected in plan['selected'] if item['method'] == 'trash' and item['id'] not in folders]
        # One lsof call for every file replaces one per file (up to 5 s each).
        # If it is unavailable or inconclusive, each file is checked on its own.
        try:
            open_paths = self._open_paths(trash_items) if trash_items else set()
        except (OSError, ValueError, subprocess.TimeoutExpired):
            open_paths = None
        # Cache folders and Downloads folders need every open file under them: a snapshot of this user's processes,
        # taken again before each folder once the last one is OPEN_SNAPSHOT_MAX_AGE_SECONDS old. No answer, nothing in
        # that folder is deleted or moved. A file opened after the snapshot is not seen (best effort, HLD §1.1).
        snapshot = {'files': None, 'at': None}

        def open_files():
            if snapshot['at'] is None or time.monotonic() - snapshot['at'] >= OPEN_SNAPSHOT_MAX_AGE_SECONDS:
                progress['phase'] = 'checking'
                try:
                    snapshot['files'] = self._open_snapshot()
                except ValueError:
                    snapshot['files'] = None
                snapshot['at'] = time.monotonic()
                progress['phase'] = 'working'
            return snapshot['files']
        progress['phase'] = 'working'
        retry = {}
        for item, expected in plan['selected']:
            if progress['stop'].is_set():
                outcomes.append({'id': item['id'], 'status': 'skipped', 'sizeBytes': 0, 'message': 'Stopped before this item.'})
                advance()
                continue
            if item.get('setId') and not any(self._unchanged(path, expected_identity)
                                             for path, expected_identity in plan['survivors'].get(item['setId'], [])):
                outcomes.append({'id': item['id'], 'status': 'skipped', 'sizeBytes': 0,
                                 'message': 'Kept: no other copy of this file is left.'})
                advance()
                continue
            progress['currentId'] = item['id']
            recorded = None  # set only by the two branches below that move one item to the Trash
            try:
                if item['method'] == 'delete':
                    outcome = self._purge_outcome(item, expected, open_files(), progress['stop'].is_set, report)
                    if outcome.pop('retry', False):
                        retry[item['id']] = outcome['sizeBytes']
                    outcomes.append(outcome)
                elif item['method'] == 'tool' and item.get('group') in SIMCTL_GROUPS:
                    outcomes.append(self._simctl_outcome(item, expected))
                elif item.get('group') == 'claude-history':
                    outcomes.append(self._claude_outcome(item, expected, open_files()))
                elif item['method'] == 'tool':
                    current = self._tool(expected['id'])
                    if {key: value for key, value in current.items() if key != 'usage'} != {key: value for key, value in expected.items() if key != 'usage'}:
                        raise FileExistsError('Tool cache or executable changed')
                    self._command(current['command'])
                    outcomes.append({'id': item['id'], 'status': 'cleaned', 'sizeBytes': 0,
                                     'message': 'Tool completed permanent cache cleanup; bytes were not measured.'})
                elif item['id'] in folders:
                    # Every folder but a developer device or installer is a Downloads folder: walked again before it moves.
                    if item.get('group') not in FOLDER_GROUPS:
                        self._ensure_folder_still_old(item['path'], expected, plan.get('downloadsCutoff'))
                    current = open_files()
                    if current is None:
                        raise ValueError('In-use detection was inconclusive')
                    if item.get('group') in FOLDER_GROUPS and current.holds(os.path.realpath(item['path'])):
                        # A running emulator (or an open file anywhere inside): said plainly, nothing moves.
                        outcomes.append({'id': item['id'], 'status': 'skipped', 'sizeBytes': 0, 'message': 'In use — kept.'})
                    else:
                        # The emulator's settings file is read before the folder moves: its path= must name this folder.
                        ini = devices.emulator_ini(item['path']) if item.get('group') == 'android-emulators' else None
                        recorded = move_to_trash(item['path'], expected, home=self.home, ledger=self.ledger,
                                                 open_files=current, size=item['sizeBytes'], rename=self._trash_move,
                                                 remember=self._remember)
                        if ini is not None and self._move_companion(ini, current) is False:
                            recorded = False  # the .ini moved without a restore record: say so on the row
                else:
                    recorded = self._trash(item['path'], expected, item['sizeBytes'], open_paths)
                if recorded is not None and item['method'] == 'trash':
                    outcomes.append({'id': item['id'], 'status': 'moved', 'sizeBytes': item['sizeBytes'],
                                     'message': 'Moved to Trash.' if recorded else UNRECORDED_TRASH_MESSAGE})
            except (OSError, ValueError, subprocess.TimeoutExpired) as error:
                outcomes.append({'id': item['id'], 'status': 'skipped' if isinstance(error, (FileExistsError, ValueError)) else 'failed',
                                 'sizeBytes': 0, 'message': kept_reason(error)})
            advance()
        progress['state'] = 'finished'
        # A cache folder that could not be emptied completely stays in its check, with what is left, for another try.
        self._forget(plan.get('scanId'), {item['id'] for item in outcomes
                                          if item['status'] in {'moved', 'deleted', 'cleaned'} and item['id'] not in retry})
        self._lighten(plan.get('scanId'), retry)
        moved = sum(item['sizeBytes'] for item in outcomes if item['status'] == 'moved')
        deleted = sum(item['sizeBytes'] for item in outcomes if item['status'] == 'deleted')
        return {'id': key, 'items': outcomes, 'movedBytes': moved + deleted,
                'measuredFreeSpaceChangeBytes': shutil.disk_usage(self.home).free - before,
                'trashOccupancyIncreaseBytes': moved, 'reclaimedBytes': deleted}

    def _forget(self, scan_id, gone):
        """Cleaned items leave their check: its candidates, tallies, report and saved copy (the menu-bar summary reads
        them, and a plan can never name them again). A check still running drops them from its report when it ends."""
        if not gone:
            return
        with self.lock:
            job = self.jobs.get(scan_id)
            if job is None:
                return
            job.setdefault('cleaned', set()).update(gone)
            for candidate_id in gone:
                entry = job['candidates'].pop(candidate_id, None)
                if entry is None:
                    continue
                candidate = entry[0]
                job['candidateCount'] = max(0, job['candidateCount'] - 1)
                job['candidateBytes'] = max(0, job['candidateBytes'] - candidate['sizeBytes'])
                count, size = job['groups'].get(candidate['group'], (0, 0))
                if count <= 1:
                    job['groups'].pop(candidate['group'], None)
                else:
                    job['groups'][candidate['group']] = (count - 1, max(0, size - candidate['sizeBytes']))
            ready = job['state'] == 'ready' and job['report'] is not None
            if ready:
                job['report'] = self._without(job['report'], gone)
        if ready:
            self._persist(job)

    def _lighten(self, scan_id, freed):
        """Cache folders emptied only in part stay in their check, smaller by what was freed (retry needs no new scan)."""
        if not freed:
            return
        with self.lock:
            job = self.jobs.get(scan_id)
            if job is None:
                return
            for candidate_id, size in freed.items():
                entry = job['candidates'].get(candidate_id)
                if entry is None:
                    continue
                candidate = entry[0]
                less = min(size, candidate['sizeBytes'])
                candidate['sizeBytes'] -= less
                job['candidateBytes'] = max(0, job['candidateBytes'] - less)
                count, total = job['groups'].get(candidate['group'], (0, 0))
                job['groups'][candidate['group']] = (count, max(0, total - less))
            ready = job['state'] == 'ready' and job['report'] is not None
            if ready:
                job['report'] = {**job['report'], 'tree': self._recount_tree(job['report'].get('tree') or [],
                                                                              job['report']['candidates'])}
        if ready:
            self._persist(job)

    def _ensure_folder_still_old(self, path, expected, cutoff):
        """Walk a Downloads folder again just before it moves: anything inside touched since the scan's cutoff, or a
        walk that cannot finish, keeps it. Raises FileExistsError (the item is skipped). The move itself still checks
        the folder's identity; a file saved between this walk and the move is not seen (HLD §1.3)."""
        if cutoff is None:
            raise FileExistsError('Downloads cutoff unavailable')
        try:
            value = os.lstat(path)
        except OSError as error:
            raise FileExistsError('Candidate changed') from error
        if not stat.S_ISDIR(value.st_mode) or (value.st_dev, value.st_ino) != tuple(expected[:2]):
            raise FileExistsError('Candidate changed')
        if touched_at(value) >= cutoff or folder_recently_used(path, cutoff, value.st_dev)[0]:
            raise FileExistsError('Folder was used after the check')

    def _open_snapshot(self):
        return lsof_snapshot()

    def _purge_outcome(self, item, expected, open_files, stopped=None, report=None):
        """Empty one cache folder and describe what happened, in the words the done screen shows. retry is True when
        something is left that another run may delete (a failure, or the purge budget or a stop was reached)."""
        if open_files is None:
            return {'id': item['id'], 'status': 'skipped', 'sizeBytes': 0,
                    'message': 'In-use check unavailable; nothing was deleted.'}
        if not self._in_home(item['path']):
            return {'id': item['id'], 'status': 'skipped', 'sizeBytes': 0,
                    'message': 'Only folders in your home folder are deleted.'}
        tally = purge_unit(item['path'], expected, now=self.clock(), open_files=open_files, stopped=stopped,
                           report=report)
        kept = tally['keptFresh'] + tally['keptOpen']
        retry = bool(tally['failed'] or tally.get('truncated'))
        if not tally['removed']:
            message = 'Kept: everything in it is in use or changed today.' if kept else 'Nothing was left to delete.'
            return {'id': item['id'], 'status': 'skipped', 'sizeBytes': 0, 'message': message}
        details = []
        if tally['keptOpen']:
            details.append(f"{tally['keptOpen']:,} {'file' if tally['keptOpen'] == 1 else 'files'} in use kept")
        if tally['keptFresh']:
            details.append(f"{tally['keptFresh']:,} changed today kept")
        if tally['failed']:
            details.append(f"{tally['failed']:,} could not be deleted")
        if tally.get('truncated'):
            details.append('not finished; clean it again for the rest')
        return {'id': item['id'], 'status': 'deleted', 'sizeBytes': tally['freed'], 'retry': retry,
                'message': 'Deleted' + (' · ' + ' · '.join(details) if details else '') + '.'}

    def _move_companion(self, path, open_files):
        """Best effort: a small file that belongs with a folder just moved (an emulator's .ini) follows it to the Trash.
        If it changed, is open or cannot move, it stays; the folder's move stands. Returns move_to_trash's answer (False:
        moved without a restore record), or None when it did not move."""
        try:
            value = os.lstat(path)
            if stat.S_ISREG(value.st_mode):
                return move_to_trash(path, identity(value), home=self.home, ledger=self.ledger, open_files=open_files,
                                     size=value.st_size, rename=self._trash_move, remember=self._remember)
        except (OSError, ValueError):
            pass
        return None

    def _claude_outcome(self, item, expected, open_files):
        """Move a Claude project's old session items to the Trash, one by one. Only UUID-named transcripts and session
        folders ever move; memory notes and every other name stay, and so does the project folder (P-007)."""
        def skipped(message):
            return {'id': item['id'], 'status': 'skipped', 'sizeBytes': 0, 'message': message}
        if open_files is None:
            return skipped('In-use check unavailable; nothing was moved.')
        path = item['path']
        if not self._in_home(path):
            return skipped('Only folders in your home folder are cleaned.')
        try:
            value = os.lstat(path)
        except OSError:
            return skipped('The project folder is gone.')
        if not stat.S_ISDIR(value.st_mode) or not engine_app_trash.same_item(value, expected):
            return skipped('The project folder changed since the check. Check again.')
        found = devices.session_items(path, self.clock(), FRESH_SECONDS)
        moved = count = in_use = failed = unrecorded = 0
        for session, session_value, size in found['old']:
            if open_files.holds(os.path.realpath(session)):
                in_use += 1
                continue
            try:
                recorded = move_to_trash(session, identity(session_value), home=self.home, ledger=self.ledger,
                                         open_files=open_files, size=size, rename=self._trash_move,
                                         remember=self._remember)
            except (OSError, ValueError):
                failed += 1
                continue
            count += 1
            moved += size
            unrecorded += recorded is False
        details = [devices.count_label(in_use, 'session') + ' in use kept' if in_use else '',
                   devices.count_label(found['freshCount'], 'session') + ' changed today kept' if found['freshCount'] else '',
                   f'{failed:,} could not be moved' if failed else '', 'memory notes kept']
        text = ' · '.join(part for part in details if part)
        if not count:
            return skipped(f'Nothing was moved · {text}.')
        note = (f" OfficeKit could not keep a restore record for {unrecorded:,} of them, so "
                f"{'it' if unrecorded == 1 else 'they'} cannot be put back from Restore from Trash." if unrecorded else '')
        return {'id': item['id'], 'status': 'moved', 'sizeBytes': moved,
                'message': f"Moved {devices.count_label(count, 'session item')} to the Trash · {text}.{note}"}

    def _simctl_outcome(self, item, expected):
        """Ask simctl again, then remove the runtime (or the unavailable simulators) only if it is still there."""
        def result(status, size, message):
            return {'id': item['id'], 'status': status, 'sizeBytes': size, 'message': message}
        # A listing with no answer reads as empty, so nothing is deleted.
        try:
            if expected['simctl'] == 'runtime':
                current = next((entry for entry in self._simctl_runtimes()
                                if entry['identifier'] == expected['identifier']), None)
                if current is None or not current['deletable']:
                    return result('skipped', 0, 'Changed since the check; Xcode removed nothing. Check again.')
                self._xcrun([XCRUN, 'simctl', 'runtime', 'delete', expected['identifier']])
            else:
                # Only the simulators this check listed, and only those still unavailable now: one that became
                # unavailable since (say, a runtime removed in this same cleanup) was never reviewed and stays.
                reviewed = set(expected['udids'])
                still = [entry for entry in self._simctl_unavailable() if entry['udid'] in reviewed]
                if not still:
                    return result('skipped', 0, 'No unavailable simulators are left.')
                size = self._simulators_size(still, self.clock())
                self._xcrun([XCRUN, 'simctl', 'delete', *sorted(entry['udid'] for entry in still)])
                return result('cleaned', size, 'Removed by Xcode; this can’t be put back.')
        except (OSError, ValueError, subprocess.TimeoutExpired):
            return result('failed', 0, 'Xcode could not remove it. Try again from Xcode › Settings › Components.')
        return result('cleaned', item['sizeBytes'], 'Removed by Xcode; this can’t be put back.')

    def execution_status(self, key):
        with self.lock:
            progress = self.executions.get(key)
            if progress is None:
                raise FileNotFoundError('Cleanup is not running')
            current = progress['currentBytes']
            return {**{name: progress[name] for name in ('id', 'state', 'phase', 'done', 'total', 'stopRequested',
                                                         'currentId')},
                    'currentBytes': current, 'movedBytes': progress['movedBytes'] + current,
                    'items': list(progress['items'])}

    def stop_execution(self, key):
        with self.lock:
            progress = self.executions.get(key)
            if progress is None:
                raise FileNotFoundError('Cleanup is not running')
            progress['stopRequested'] = True
            progress['stop'].set()
            return {'id': key, 'stopRequested': True}


    def _trash(self, path, expected, size_bytes=None, open_paths=None):
        """Move a candidate (a file, or a Downloads folder) to Trash and record it for restore.

        Returns False when the record could not be kept. open_paths is one lsof answer for the whole cleanup;
        without it this item is checked on its own."""
        if open_paths is None:
            cleaner = self

            class CheckedOnItsOwn:
                @staticmethod
                def holds(item):
                    cleaner._ensure_not_in_use(item)  # Raises ValueError when open or not certain.
                    return False
            open_files = CheckedOnItsOwn()
        else:
            open_files = OpenFiles(open_paths)
        return move_to_trash(path, expected, home=self.home, ledger=self.ledger, open_files=open_files,
                             size=size_bytes if size_bytes is not None else expected[2],
                             rename=self._trash_move, remember=self._remember)

    def _remember(self, path, name, destination, parent_fd, trash_fd, size):
        return engine_app_trash._remember(self.ledger, path, name, destination, parent_fd, trash_fd, size)

    @staticmethod
    def _ensure_not_in_use(path):
        executable = '/usr/sbin/lsof'
        if not os.path.isfile(executable):
            raise ValueError('In-use file detection is unavailable')
        # No PID/file contents leave the subprocess. lsof exit 1 with no stderr
        # means no matching open file; missing permission/tool errors fail closed.
        result = subprocess.run([executable, '-t', '--', path], stdout=subprocess.DEVNULL,
                                stderr=subprocess.PIPE, shell=False, timeout=5, check=False,
                                env={'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'C'})
        if result.returncode != 1 or result.stderr:
            raise ValueError('File is open or in-use detection was inconclusive')

    @staticmethod
    def _open_paths(paths, chunk=100):
        """Return the subset of paths that some process has open; fail closed on any doubt."""
        executable = '/usr/sbin/lsof'
        if not os.path.isfile(executable):
            raise ValueError('In-use file detection is unavailable')
        opened = set()
        for start in range(0, len(paths), chunk):
            batch = paths[start:start + chunk]
            result = subprocess.run([executable, '-n', '-P', '-Fn', '--', *batch], stdout=subprocess.PIPE,
                                    stderr=subprocess.PIPE, shell=False, timeout=30, check=False,
                                    env={'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'C'})
            if result.returncode not in (0, 1) or result.stderr:
                raise ValueError('In-use detection was inconclusive')
            opened.update(os.path.realpath(line[1:]) for line in result.stdout.decode('utf-8', 'surrogateescape').splitlines() if line.startswith('n'))
        return opened

    @staticmethod
    def _trash_move(source, destination, parent_fd, trash_fd):
        engine_app_trash._rename_across(source, destination, parent_fd, trash_fd)


storage_cleaner = StorageCleaner(state_path=os.path.join(
    str(Path.home()), 'Library', 'Application Support', 'OfficeKit', 'storage-last-check.json'))
