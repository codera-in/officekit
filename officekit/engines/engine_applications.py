"""Applications: list installed apps with their size, last use and leftovers, and move chosen ones to Trash.

No client path is accepted: every path the API returns or moves was found by a scan. Apple's apps, running apps,
apps that need an administrator and apps with their own uninstaller are listed but never moved. Leftovers are matched
by exact bundle id; leftovers of removed apps are offered only when Spotlight can say which apps are installed.
Removal uses the shared move-to-Trash (identity check, in-use check, Trash ledger) so Restore from Trash can undo it.
"""
import collections
import concurrent.futures
import datetime
import errno
import hashlib
import os
import plistlib
import re
import stat
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictStr, model_validator

from officekit.engines.engine_app_trash import (  # noqa: F401
    ItemOpenError, lsof_snapshot, move_to_trash, parse_last_used, parse_mdls, tree_size)
from officekit.engines.engine_file_selections import identity
from officekit.engines.engine_license_gate import is_native_grant_valid
from officekit.engines.engine_trash_ledger import TrashLedger

COMMAND_ENV = {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'C'}
PS = '/bin/ps'
MDLS = '/usr/bin/mdls'
MDFIND = '/usr/bin/mdfind'
PS_TIMEOUT_SECONDS = 5
SPOTLIGHT_TIMEOUT_SECONDS = 10
MDLS_CHUNK = 50
SIZE_WORKERS = 4
SCAN_TTL_SECONDS = 1800
MAX_SCANS = 8
PLAN_TTL_SECONDS = 300
MAX_PLANS = 32
MAX_APPS = 2000
MAX_ORPHANS = 1000
MAX_LEFTOVERS = 64
MAX_SPOTLIGHT_APPS = 10_000
INFO_PLIST_MAX_BYTES = 4 * 1024 * 1024

NOT_RESTORABLE_MESSAGE = ('Moved to Trash. OfficeKit could not keep a restore record for it, so it cannot be put '
                          'back from Restore from Trash.')
MOVED_MESSAGE = 'Moved to Trash.'
STOPPED_MESSAGE = 'Stopped before this item.'
CHANGED_MESSAGE = 'It changed since the check. Check again.'
OPEN_MESSAGE = 'It is open in another app. Close it, then try again.'
IN_USE_UNAVAILABLE_MESSAGE = 'In-use check unavailable; nothing was moved.'
APP_KEPT_MESSAGE = 'Kept because the app itself was not moved.'
FAILED_MESSAGE = 'Could not be moved to Trash.'
LOCKED_MESSAGE = 'It is locked. Untick Locked in Finder › Get Info, then try again.'
ADMIN_MESSAGE = 'It needs an administrator. Drag it to the Trash in Finder, which asks for the password.'
# macOS guards installed apps: another app may move them only when it is allowed in App Management.
APP_MANAGEMENT_MESSAGE = 'macOS did not let OfficeKit move this app. Allow OfficeKit in App Management, then try again.'

REASON_SELF = 'This is OfficeKit. To remove it, quit it and drag it to the Trash.'
REASON_APPLE = 'Part of macOS'
REASON_RUNNING = 'Quit it first'
REASON_RUNNING_UNKNOWN = 'Could not check whether it is running'
REASON_ADMIN = 'Needs an administrator; drag it to the Trash in Finder'
REASON_UNINSTALLER = 'Use its own uninstaller'

# A bundle id is used as a file name below ~/Library, so only plain reverse-DNS characters are accepted.
SAFE_BUNDLE_ID = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$')
REVERSE_DNS = re.compile(r'^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+){2,}$')

# (folder under ~/Library, kind, name suffix) for a leftover named <bundle id><suffix>.
LEFTOVER_RULES = (
    ('Application Support', 'Application Support', ''),
    ('Caches', 'Caches', ''),
    ('Containers', 'Containers', ''),
    ('Preferences', 'Preferences', '.plist'),
    ('Saved Application State', 'Saved State', '.savedState'),
    ('Logs', 'Logs', ''),
    ('HTTPStorages', 'HTTPStorages', ''),
    ('HTTPStorages', 'HTTPStorages', '.binarycookies'),
    ('WebKit', 'WebKit', ''),
    ('Application Scripts', 'Application Scripts', ''),
    ('Cookies', 'Cookies', '.binarycookies'),
)
# Folders searched for leftovers of removed apps: (folder, kind, suffix stripped to get the id, suffix required).
# Group Containers are never searched: they are shared between apps of one developer.
ORPHAN_RULES = (
    ('Application Support', 'Application Support', '', False),
    ('Caches', 'Caches', '', False),
    ('Containers', 'Containers', '', False),
    ('Saved Application State', 'Saved State', '.savedState', True),
    ('Preferences', 'Preferences', '.plist', True),
    ('HTTPStorages', 'HTTPStorages', '.binarycookies', False),
    ('WebKit', 'WebKit', '', False),
    ('Logs', 'Logs', '', False),
)

class ApplicationScanRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')


class ApplicationLeftover(BaseModel):
    id: str
    path: str
    kind: str
    sizeBytes: int = Field(ge=0)


class ApplicationItem(BaseModel):
    id: str
    name: str
    bundleId: str
    version: str | None
    path: str
    sizeBytes: int = Field(ge=0)
    appBytes: int = Field(ge=0)
    leftoverBytes: int = Field(ge=0)
    lastUsedAt: float | None = Field(allow_inf_nan=False)
    source: Literal['app-store', 'other']
    apple: bool
    running: bool
    removable: bool
    reason: str
    uninstaller: bool
    leftovers: list[ApplicationLeftover] = Field(max_length=MAX_LEFTOVERS)


class ApplicationOrphan(BaseModel):
    id: str
    bundleId: str
    sizeBytes: int = Field(ge=0)
    items: list[ApplicationLeftover] = Field(max_length=MAX_LEFTOVERS)


class ApplicationReport(BaseModel):
    apps: list[ApplicationItem] = Field(max_length=MAX_APPS)
    orphans: list[ApplicationOrphan] = Field(max_length=MAX_ORPHANS)
    totalBytes: int = Field(ge=0)
    orphanBytes: int = Field(ge=0)
    spotlight: bool


class ApplicationScanStatus(BaseModel):
    id: str
    state: Literal['queued', 'running', 'ready', 'failed']
    report: ApplicationReport | None
    error: str | None
    startedAt: float = Field(allow_inf_nan=False)
    checkedAt: float | None = Field(allow_inf_nan=False)


class ApplicationRemovalPlanRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    scanId: StrictStr = Field(min_length=1, max_length=64)
    appIds: list[StrictStr] = Field(default_factory=list, max_length=50)
    orphanIds: list[StrictStr] = Field(default_factory=list, max_length=200)

    @model_validator(mode='after')
    def _ids(self):
        ids = self.appIds + self.orphanIds
        if not ids:
            raise ValueError('Choose at least one app or leftover')
        if any(not 1 <= len(value) <= 64 for value in ids):
            raise ValueError('Item id must be 1 to 64 characters')
        if len(set(ids)) != len(ids):
            raise ValueError('Duplicate item')
        return self


class ApplicationPlanApp(BaseModel):
    id: str
    name: str
    sizeBytes: int = Field(ge=0)


class ApplicationRemovalPlan(BaseModel):
    id: str
    expiresAt: float = Field(allow_inf_nan=False)
    apps: list[ApplicationPlanApp] = Field(max_length=50)
    orphanIds: list[str] = Field(max_length=200)
    estimatedBytes: int = Field(ge=0)


class ApplicationOutcome(BaseModel):
    id: str
    path: str
    status: Literal['moved', 'skipped', 'failed']
    sizeBytes: int = Field(ge=0)
    message: str
    # Why it stayed, for the page to offer the right next step. Empty when it moved.
    reason: Literal['', 'app-management', 'admin', 'locked', 'open', 'running', 'changed', 'no-check', 'kept', 'stopped',
                    'failed']


class ApplicationProgressItem(BaseModel):
    id: str
    status: Literal['moved', 'skipped', 'failed']
    sizeBytes: int = Field(ge=0)


class ApplicationRemovalProgress(BaseModel):
    id: str
    state: Literal['running', 'finished']
    # checking: asking macOS which files are open. working: the current app is being moved.
    phase: Literal['checking', 'working']
    done: int = Field(ge=0)
    total: int = Field(ge=0)
    movedBytes: int = Field(ge=0)
    stopRequested: bool
    currentId: str | None
    items: list[ApplicationProgressItem]


class ApplicationRemovalStop(BaseModel):
    id: str
    stopRequested: bool


class ApplicationRemovalExecution(BaseModel):
    id: str
    items: list[ApplicationOutcome]
    movedBytes: int = Field(ge=0)


class ApplicationRevealRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    itemId: StrictStr = Field(min_length=1, max_length=64)


class ApplicationUninstallerRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    appId: StrictStr = Field(min_length=1, max_length=64)


class ApplicationPath(BaseModel):
    path: str


class CheckRunningError(ValueError):
    """The applications check has not finished: 409, as for the storage routes."""


class ItemUnavailableError(ValueError):
    """The app, leftover or item is not (or no longer) in this check: 404."""


def _item_id(kind, value):
    return hashlib.sha256(f'{kind}\0{value}'.encode('utf-8', 'surrogateescape')).hexdigest()[:24]


def _lstat(path):
    try:
        return os.lstat(path)
    except OSError:
        return None


def _real_dir(path):
    value = _lstat(path)
    return value is not None and stat.S_ISDIR(value.st_mode)


def _listing(folder):
    """Names in folder, or [] when it is missing or unreadable."""
    try:
        with os.scandir(folder) as entries:
            return sorted(entry.name for entry in entries)
    except OSError:
        return []


def read_info(bundle):
    """(bundle id, name, version) from Contents/Info.plist, or None when it is missing, linked or has no bundle id."""
    path = os.path.join(bundle, 'Contents', 'Info.plist')
    try:
        # O_NONBLOCK: a FIFO in place of the plist must be rejected by the fstat check below, not wait for a writer.
        descriptor = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
    except OSError:
        return None
    try:
        with os.fdopen(descriptor, 'rb') as handle:
            if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
                return None
            data = handle.read(INFO_PLIST_MAX_BYTES + 1)
        if len(data) > INFO_PLIST_MAX_BYTES:
            return None
        info = plistlib.loads(data)
    except Exception:
        return None
    if not isinstance(info, dict):
        return None
    bundle_id = info.get('CFBundleIdentifier')
    if not isinstance(bundle_id, str) or not bundle_id.strip():
        return None
    stem = os.path.basename(bundle)[:-len('.app')]
    name = next((value for value in (info.get('CFBundleDisplayName'), info.get('CFBundleName'))
                 if isinstance(value, str) and value.strip()), stem)
    version = info.get('CFBundleShortVersionString')
    return bundle_id.strip()[:255], name.strip()[:255], version.strip()[:64] if isinstance(version, str) and version.strip() else None


def _origin_of(snapshot):
    """Device, inode and birth time: what stays the same while an item is edited and changes when it is replaced."""
    return snapshot[0], snapshot[1], snapshot[5]


def _origin(path):
    try:
        return _origin_of(identity(os.stat(path, follow_symlinks=False)))
    except OSError:
        return None


def _uninstaller_in(folder, exclude=None):
    for name in _listing(folder):
        path = os.path.join(folder, name)
        if (name.lower().endswith('.app') and 'uninstall' in name.lower() and path != exclude and _real_dir(path)):
            return path
    return None


def _installed_match(candidate, installed, installed_prefixes):
    """True when candidate equals an installed id, extends one ('<id>.helper') or is a prefix of one."""
    if candidate in installed_prefixes:
        return True
    parts = candidate.split('.')
    return any('.'.join(parts[:end]) in installed for end in range(1, len(parts) + 1))


def _kept(entry, status, reason, message):
    return {'id': entry[0], 'path': entry[1], 'status': status, 'sizeBytes': 0, 'message': message, 'reason': reason}


def _locked(path):
    """True for an item locked in Finder (or by its installer): macOS refuses to rename it, whoever asks."""
    try:
        return bool(os.lstat(path).st_flags & (stat.UF_IMMUTABLE | stat.SF_IMMUTABLE))
    except (OSError, AttributeError):
        return False


class ApplicationsEngine:
    def __init__(self, native_token=None, home=None, roots=None, platform=None, clock=time.time,
                 runner=subprocess.run, ledger=None, executor=None, spotlight=True):
        self.native_token = native_token if native_token is not None else os.environ.get('OFFICEKIT_NATIVE_GRANT_TOKEN', '')
        self.home = os.path.abspath(home or str(Path.home()))
        self.roots = roots
        self.platform = platform or sys.platform
        self.clock = clock
        self.runner = runner
        # The same ledger the Storage analyser writes, so Restore from Trash lists both.
        self.ledger = ledger if ledger is not None else TrashLedger(
            os.path.join(self.home, 'Library', 'Application Support', 'OfficeKit', 'trash-ledger.json'))
        self.executor = executor or concurrent.futures.ThreadPoolExecutor(max_workers=1, thread_name_prefix='applications')
        self.spotlight = spotlight
        self.lock = threading.RLock()
        self.jobs = {}
        self.plans = {}
        self.executions = {}

    def authorize(self, credential):
        if not is_native_grant_valid(credential, self.native_token):
            raise PermissionError('Native applications authorization required')

    # Jobs

    def submit(self, request, credential):
        self.authorize(credential)
        with self.lock:
            now = self.clock()
            self.jobs = {key: job for key, job in self.jobs.items() if now - job['created'] < SCAN_TTL_SECONDS}
            if any(job['state'] in {'queued', 'running'} for job in self.jobs.values()):
                raise RuntimeError('An applications check is already running')
            while len(self.jobs) >= MAX_SCANS:
                self.jobs.pop(min(self.jobs, key=lambda name: self.jobs[name]['created']))
            key = str(uuid.uuid4())
            job = {'id': key, 'state': 'queued', 'created': now, 'startedAt': now, 'checkedAt': None,
                   'report': None, 'error': None, 'apps': {}, 'items': {}, 'orphans': {}}
            self.jobs[key] = job
            job['future'] = self.executor.submit(self._run, job)
            return self.status(key)

    def holds(self):
        """A finished check holds too: its items can be cleaned only while this process remembers them."""
        with self.lock:
            now = self.clock()
            held = []
            for job in self.jobs.values():
                left = job['created'] + SCAN_TTL_SECONDS - now
                if job['state'] in {'queued', 'running'}:
                    held.append(('scan', None))
                elif job['state'] == 'ready' and left > 0:
                    held.append(('scan', left))
            return held + [('cleanup', plan['expiresAt'] - now) for plan in self.plans.values() if plan['expiresAt'] > now]

    def _job(self, key):
        job = self.jobs.get(key) if isinstance(key, str) else None
        if job is None or self.clock() - job['created'] >= SCAN_TTL_SECONDS:
            raise FileNotFoundError('Applications check expired')
        return job

    def _ready(self, key):
        job = self._job(key)
        if job['state'] != 'ready':
            raise CheckRunningError('A completed applications check is required')
        return job

    def wait(self, key):
        self._job(key)['future'].result(timeout=60)

    def status(self, key):
        with self.lock:
            job = self._job(key)
            return {name: job[name] for name in ('id', 'state', 'report', 'error', 'startedAt', 'checkedAt')}

    def _run(self, job):
        with self.lock:
            job['state'] = 'running'
        try:
            report, apps, items, orphans, origins = self._scan()
        except Exception:
            with self.lock:
                job['state'] = 'failed'
                job['error'] = 'The applications check could not finish.'
            return
        with self.lock:
            job.update(report=report, apps=apps, items=items, orphans=orphans, origins=origins, state='ready',
                       checkedAt=self.clock())

    # Commands

    def _command(self, argv, timeout):
        """stdout of an argument-vector command, or None when it failed, timed out or wrote errors and no output."""
        try:
            result = self.runner(argv, stdout=subprocess.PIPE, stderr=subprocess.PIPE, shell=False, timeout=timeout,
                                 check=False, env=dict(COMMAND_ENV))
        except (OSError, subprocess.TimeoutExpired, ValueError):
            return None
        if result.returncode != 0 or not isinstance(result.stdout, (bytes, str)):
            return None
        output = result.stdout
        return output.decode('utf-8', 'surrogateescape') if isinstance(output, bytes) else output

    def _process_paths(self):
        """Executable paths of every process, or None when ps gave no certain answer."""
        output = self._command([PS, '-axo', 'comm='], PS_TIMEOUT_SECONDS)
        if output is None:
            return None
        return [line.strip() for line in output.splitlines() if line.strip()]

    @staticmethod
    def _running(bundle, processes):
        prefix = bundle.rstrip(os.sep) + os.sep
        return any(process.startswith(prefix) for process in processes)

    def _last_used(self, bundles):
        if not self.spotlight:
            return [None] * len(bundles)
        values = []
        for start in range(0, len(bundles), MDLS_CHUNK):
            chunk = bundles[start:start + MDLS_CHUNK]
            output = self._command([MDLS, '-raw', '-name', 'kMDItemLastUsedDate', *chunk], SPOTLIGHT_TIMEOUT_SECONDS)
            values.extend([None] * len(chunk) if output is None else parse_mdls(output, len(chunk)))
        return values

    def _spotlight_apps(self):
        """{bundle id: real paths of its installed copies} for every application Spotlight knows, or None when
        Spotlight gave no answer. Copies in the Trash are not installed."""
        if not self.spotlight:
            return None
        output = self._command([MDFIND, "kMDItemContentType == 'com.apple.application-bundle'"], SPOTLIGHT_TIMEOUT_SECONDS)
        if output is None:
            return None
        paths = [line for line in output.splitlines() if line.startswith('/')][:MAX_SPOTLIGHT_APPS]
        # No application at all means the index is off or empty: every leftover would look orphaned.
        if not paths:
            return None
        trash = os.path.join(os.path.realpath(self.home), '.Trash') + os.sep
        apps = {}
        for path in paths:
            info = read_info(path)
            real = os.path.realpath(path)
            if info is not None:
                copies = apps.setdefault(info[0], set())
                if not real.startswith(trash):
                    copies.add(real)
        return apps

    # Scan

    def _roots(self):
        roots = self.roots if self.roots is not None else ['/Applications', os.path.join(self.home, 'Applications')]
        return list(dict.fromkeys(os.path.abspath(root) for root in roots))

    def _bundles(self):
        """(root, bundle path) of .app bundles in each root and one vendor folder deep. Links are never followed."""
        found = []
        for root in self._roots():
            if not _real_dir(root):
                continue
            for name in _listing(root):
                path = os.path.join(root, name)
                if not _real_dir(path) or name.startswith('.'):
                    continue
                if name.lower().endswith('.app'):
                    found.append((root, path))
                    continue
                for child in _listing(path):
                    child_path = os.path.join(path, child)
                    if child.lower().endswith('.app') and not child.startswith('.') and _real_dir(child_path):
                        found.append((root, child_path))
        return found[:MAX_APPS * 2]

    def _leftovers(self, bundle_id):
        """Leftover (path, kind) pairs of an exact bundle id, never through a link."""
        if not SAFE_BUNDLE_ID.match(bundle_id) or '..' in bundle_id:
            return []
        library = os.path.join(self.home, 'Library')
        pairs = []
        for folder, kind, suffix in LEFTOVER_RULES:
            pairs.append((os.path.join(library, folder, bundle_id + suffix), kind))
        by_host = os.path.join(library, 'Preferences', 'ByHost')
        prefix = bundle_id + '.'
        for name in _listing(by_host):
            middle = name[len(prefix):-len('.plist')] if name.startswith(prefix) and name.endswith('.plist') else ''
            if middle and '.' not in middle:
                pairs.append((os.path.join(by_host, name), 'Preferences'))
        result = []
        for path, kind in pairs:
            value = _lstat(path)
            if value is not None and (stat.S_ISDIR(value.st_mode) or stat.S_ISREG(value.st_mode)):
                result.append((path, kind))
        return result[:MAX_LEFTOVERS]

    def _app(self, root, bundle, info, processes):
        bundle_id, name, version = info
        apple = bundle_id.lower().startswith('com.apple.')
        parent = os.path.dirname(bundle)
        uninstaller = _uninstaller_in(os.path.join(bundle, 'Contents', 'Resources'))
        if uninstaller is None and parent != root:
            uninstaller = _uninstaller_in(parent, exclude=bundle)
        running = True if processes is None else self._running(bundle, processes)
        value = _lstat(bundle)
        writable = (value is not None and value.st_uid == os.getuid() and os.access(bundle, os.W_OK)
                    and os.access(parent, os.W_OK))
        if apple:
            reason = REASON_APPLE
        elif bundle_id.lower() == 'app.officekit.desktop':
            reason = REASON_SELF
        elif uninstaller is not None:
            reason = REASON_UNINSTALLER
        elif processes is None:
            reason = REASON_RUNNING_UNKNOWN
        elif running:
            reason = REASON_RUNNING
        elif not writable:
            reason = REASON_ADMIN
        else:
            reason = ''
        source = 'app-store' if os.path.isfile(os.path.join(bundle, 'Contents', '_MASReceipt', 'receipt')) else 'other'
        return {'id': _item_id('app', bundle), 'name': name, 'bundleId': bundle_id, 'version': version, 'path': bundle,
                'sizeBytes': 0, 'appBytes': 0, 'leftoverBytes': 0, 'lastUsedAt': None, 'source': source,
                'apple': apple, 'running': running, 'removable': not reason, 'reason': reason,
                'uninstaller': uninstaller is not None, 'leftovers': []}, uninstaller

    def _orphans(self, installed):
        lowered = {value.lower() for value in installed}
        prefixes = set()
        for value in lowered:
            parts = value.split('.')
            prefixes.update('.'.join(parts[:end]) for end in range(1, len(parts)))
        library = os.path.join(self.home, 'Library')
        groups = {}
        for folder, kind, suffix, required in ORPHAN_RULES:
            base = os.path.join(library, folder)
            for name in _listing(base):
                if suffix and name.endswith(suffix):
                    candidate = name[:-len(suffix)]
                elif required:
                    continue
                else:
                    candidate = name
                key = candidate.lower()
                # Apple's own, also behind a prefix: "systemgroup.com.apple.icloud…" belongs to macOS, not a removed app.
                if (not REVERSE_DNS.match(candidate) or '.com.apple.' in f'.{key}.'
                        or _installed_match(key, lowered, prefixes)):
                    continue
                path = os.path.join(base, name)
                value = _lstat(path)
                if value is None or not (stat.S_ISDIR(value.st_mode) or stat.S_ISREG(value.st_mode)):
                    continue
                group = groups.setdefault(key, {'bundleId': candidate, 'items': []})
                if len(group['items']) < MAX_LEFTOVERS:
                    group['items'].append((path, kind))
        return [groups[key] for key in sorted(groups)][:MAX_ORPHANS]

    def _scan(self):
        processes = self._process_paths()
        apps, bundles, uninstallers = [], [], {}
        for root, bundle in self._bundles():
            info = read_info(bundle)
            if info is None:
                continue
            app, uninstaller = self._app(root, bundle, info, processes)
            apps.append(app)
            bundles.append(bundle)
            if uninstaller is not None:
                uninstallers[app['id']] = uninstaller
            if len(apps) >= MAX_APPS:
                break
        ids = [app['bundleId'] for app in apps]
        spotlight = self._spotlight_apps()
        installed = None if spotlight is None else set(spotlight)
        shared = collections.Counter(ids)
        if spotlight is not None:
            # A copy outside the scanned folders (found by Spotlight) is still installed and still uses the settings.
            scanned = {os.path.realpath(bundle) for bundle in bundles}
            for bundle_id in shared:
                shared[bundle_id] += len(spotlight.get(bundle_id, set()) - scanned)
        leftovers = {app['id']: ([] if shared[app['bundleId']] > 1 else self._leftovers(app['bundleId'])) for app in apps}
        origins = {path: _origin(path) for path in bundles}
        origins.update((path, _origin(path)) for pairs in leftovers.values() for path, kind in pairs)
        sized = bundles + [path for pairs in leftovers.values() for path, kind in pairs]
        with concurrent.futures.ThreadPoolExecutor(max_workers=SIZE_WORKERS, thread_name_prefix='application-size') as pool:
            sizes = dict(zip(sized, pool.map(lambda path: tree_size(path)[0], sized)))
        for app, last_used in zip(apps, self._last_used(bundles)):
            app['lastUsedAt'] = last_used
            app['appBytes'] = sizes.get(app['path'], 0)
            app['leftovers'] = [{'id': _item_id('leftover', path), 'path': path, 'kind': kind, 'sizeBytes': sizes.get(path, 0)}
                                for path, kind in leftovers[app['id']]]
            app['leftoverBytes'] = sum(item['sizeBytes'] for item in app['leftovers'])
            app['sizeBytes'] = app['appBytes'] + app['leftoverBytes']
        apps.sort(key=lambda app: (-app['sizeBytes'], app['name'].lower()))
        orphans = []
        if installed is not None:
            for group in self._orphans(installed | set(ids)):
                origins.update((path, _origin(path)) for path, kind in group['items'])
                items = [{'id': _item_id('leftover', path), 'path': path, 'kind': kind, 'sizeBytes': tree_size(path)[0]}
                         for path, kind in group['items']]
                orphans.append({'id': _item_id('orphan', group['bundleId'].lower()), 'bundleId': group['bundleId'],
                                'sizeBytes': sum(item['sizeBytes'] for item in items), 'items': items})
        report = ApplicationReport.model_validate({
            'apps': apps, 'orphans': orphans, 'totalBytes': sum(app['sizeBytes'] for app in apps),
            'orphanBytes': sum(orphan['sizeBytes'] for orphan in orphans), 'spotlight': installed is not None,
        }).model_dump()
        app_map = {app['id']: {**app, 'uninstallerPath': uninstallers.get(app['id'])} for app in report['apps']}
        items = {app['id']: app['path'] for app in report['apps']}
        for app in report['apps']:
            items.update((item['id'], item['path']) for item in app['leftovers'])
        orphan_map = {orphan['id']: orphan for orphan in report['orphans']}
        for orphan in report['orphans']:
            items.update((item['id'], item['path']) for item in orphan['items'])
            if orphan['items']:
                items[orphan['id']] = orphan['items'][0]['path']
        return report, app_map, items, orphan_map, origins

    # Removal

    @staticmethod
    def _snapshot(path):
        try:
            return identity(os.stat(path, follow_symlinks=False))
        except OSError:
            return None

    def _current(self, job, path):
        """Identity of path now, or None when it is gone. Raises when another item has replaced the one the check saw:
        its name, eligibility and leftovers were judged on the old item, so it needs another check."""
        snapshot = self._snapshot(path)
        if snapshot is not None and _origin_of(snapshot) != job['origins'].get(path):
            raise ItemUnavailableError('Item was replaced since the check')
        return snapshot

    def plan(self, request):
        with self.lock:
            job = self._ready(request.scanId)
            groups, public_apps = [], []
            for key in request.appIds:
                app = job['apps'].get(key)
                if app is None:
                    raise ItemUnavailableError('Application is not in this check')
                if not app['removable']:
                    raise ValueError('Application is unavailable for removal')
                expected = self._current(job, app['path'])
                if expected is None:
                    raise ItemUnavailableError('Application is no longer there')
                entries = [(app['id'], app['path'], expected, app['appBytes'])]
                for item in app['leftovers']:
                    snapshot = self._current(job, item['path'])
                    if snapshot is not None:
                        entries.append((item['id'], item['path'], snapshot, item['sizeBytes']))
                groups.append({'id': app['id'], 'app': {'id': app['id'], 'name': app['name'], 'path': app['path']}, 'entries': entries})
                public_apps.append({'id': app['id'], 'name': app['name'], 'sizeBytes': sum(entry[3] for entry in entries)})
            for key in request.orphanIds:
                orphan = job['orphans'].get(key)
                if orphan is None:
                    raise ItemUnavailableError('Leftover is not in this check')
                entries = []
                for item in orphan['items']:
                    snapshot = self._current(job, item['path'])
                    if snapshot is not None:
                        entries.append((item['id'], item['path'], snapshot, item['sizeBytes']))
                groups.append({'id': orphan['id'], 'app': None, 'entries': entries})
            now = self.clock()
            self.plans = {key: plan for key, plan in self.plans.items() if plan['expiresAt'] > now}
            if len(self.plans) >= MAX_PLANS:
                raise RuntimeError('Removal plan queue is full')
            key = str(uuid.uuid4())
            public = {'id': key, 'expiresAt': now + PLAN_TTL_SECONDS, 'apps': public_apps,
                      'orphanIds': list(request.orphanIds),
                      'estimatedBytes': sum(entry[3] for group in groups for entry in group['entries'])}
            self.plans[key] = {**public, 'groups': groups}
            return public

    def execute(self, key, credential):
        self.authorize(credential)
        with self.lock:
            plan = self.plans.pop(key, None) if isinstance(key, str) else None
        if plan is None or plan['expiresAt'] <= self.clock():
            raise FileNotFoundError('Removal plan expired or already used')
        if self.platform != 'darwin':
            raise PermissionError('Removing applications is supported on macOS only')
        outcomes = []
        progress = {'id': key, 'state': 'running', 'phase': 'checking', 'done': 0,
                    'total': sum(len(group['entries']) for group in plan['groups']), 'movedBytes': 0, 'currentId': None,
                    'stopRequested': False, 'items': []}
        with self.lock:
            while len(self.executions) >= MAX_PLANS:
                self.executions.pop(next(iter(self.executions)))
            self.executions[key] = progress

        def record(outcome):
            outcomes.append(outcome)
            with self.lock:
                progress['items'].append({name: outcome[name] for name in ('id', 'status', 'sizeBytes')})
                progress.update(done=len(outcomes), movedBytes=progress['movedBytes'] + outcome['sizeBytes'])

        def skip(entries, reason, message):
            for entry in entries:
                record(_kept(entry, 'skipped', reason, message))

        try:
            self._remove(plan['groups'], progress, record, skip)
        finally:
            progress.update(state='finished', currentId=None)
        return {'id': key, 'items': outcomes, 'movedBytes': progress['movedBytes']}

    def _remove(self, groups, progress, record, skip):
        try:
            open_files = lsof_snapshot(runner=self.runner)
        except ValueError:
            for group in groups:
                skip(group['entries'], 'no-check', IN_USE_UNAVAILABLE_MESSAGE)
            return
        processes = self._process_paths()
        progress['phase'] = 'working'
        for group in groups:
            app = group['app']
            if progress['stopRequested']:
                skip(group['entries'], 'stopped', STOPPED_MESSAGE)
                continue
            progress['currentId'] = group['id']
            if app is not None and (processes is None or self._running(app['path'], processes)):
                skip(group['entries'], 'running', f"Quit {app['name']} first.")
                continue
            for index, entry in enumerate(group['entries']):
                if progress['stopRequested']:
                    # What already moved stays moved and is reported as moved.
                    skip(group['entries'][index:], 'stopped', STOPPED_MESSAGE)
                    break
                outcome = self._move(entry, open_files)
                record(outcome)
                if app is not None and index == 0 and outcome['status'] != 'moved':
                    # Never strip the settings of an app that is still installed.
                    skip(group['entries'][1:], 'kept', APP_KEPT_MESSAGE)
                    break

    def execution_status(self, key):
        with self.lock:
            progress = self.executions.get(key)
            if progress is None:
                raise FileNotFoundError('Removal is not running')
            return {**progress, 'items': list(progress['items'])}

    def stop_execution(self, key):
        """Cancel: the item being moved finishes, the ones after it stay where they are."""
        with self.lock:
            progress = self.executions.get(key)
            if progress is None:
                raise FileNotFoundError('Removal is not running')
            progress['stopRequested'] = True
            return {'id': key, 'stopRequested': True}

    def _move(self, entry, open_files):
        item_id, path, expected, size = entry
        try:
            recorded = move_to_trash(path, expected, home=self.home, ledger=self.ledger, open_files=open_files, size=size)
        except ItemOpenError:
            return _kept(entry, 'skipped', 'open', OPEN_MESSAGE)
        except (FileExistsError, ValueError):
            return _kept(entry, 'skipped', 'changed', CHANGED_MESSAGE)
        except OSError as error:
            if error.errno == errno.EPERM and _locked(path):
                return _kept(entry, 'failed', 'locked', LOCKED_MESSAGE)
            if error.errno == errno.EPERM and path.endswith('.app'):
                return _kept(entry, 'failed', 'app-management', APP_MANAGEMENT_MESSAGE)
            if error.errno in {errno.EACCES, errno.EPERM}:
                return _kept(entry, 'failed', 'admin', ADMIN_MESSAGE)
            return _kept(entry, 'failed', 'failed', FAILED_MESSAGE)
        return {'id': item_id, 'path': path, 'status': 'moved', 'sizeBytes': size, 'reason': '',
                'message': MOVED_MESSAGE if recorded else NOT_RESTORABLE_MESSAGE}

    # Shell helpers

    def reveal(self, scan_id, item_id, credential):
        self.authorize(credential)
        with self.lock:
            path = self._ready(scan_id)['items'].get(item_id)
        if path is None:
            raise ItemUnavailableError('Item is not part of this check')
        return {'path': path}

    def uninstaller(self, scan_id, app_id, credential):
        self.authorize(credential)
        with self.lock:
            app = self._ready(scan_id)['apps'].get(app_id)
        if app is None:
            raise ItemUnavailableError('Application is not in this check')
        if not app['uninstallerPath']:
            raise ValueError('This app has no uninstaller')
        return {'path': app['uninstallerPath']}


applications_engine = ApplicationsEngine()
