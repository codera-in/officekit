"""Cache folders as cleanup units: which folders, how much they hold, and how they are emptied.

A unit is a folder that only holds data its app rebuilds (a browser profile's cache, DerivedData for one project, one
app's ~/Library/Caches folder). Emptying it deletes files for good, so the space comes back at once. Files changed in
the last 24 hours, files some process has open, files of another owner, protected folders (.git, …) and anything behind
a link are kept. The unit
folder itself stays, so the app keeps its folder.
"""
import os
import re
import stat

from officekit.engines.engine_file_selections import checked_path, open_parent

FRESH_SECONDS = 24 * 3600


def changed_at(value):
    """When a file last changed: the newer of its modified and status-change times. Package tools keep an archive's
    old modified time when they extract or download a file, so only the status-change time shows it is new."""
    return max(value.st_mtime, value.st_ctime)
UNIT_ENTRY_LIMIT = 500_000
PURGE_DEPTH_LIMIT = 256
# Folders never measured or emptied inside a unit (a checkout's .git inside node_modules, a virtual environment, keys).
# The disk walk skips the same names (engine_storage_cleaner.PROTECTED).
PROTECTED_FOLDERS = frozenset({'.ssh', '.aws', '.gnupg', '.venv', 'venv', 'env', '.git', '.Trash', 'Trash',
                               '$Recycle.Bin'})

# Sync and transfer state that lives in ~/Library/Caches: iCloud Drive and CloudKit bookkeeping, background downloads
# in flight, Apple ID and Family Sharing state. Never offered, whatever its size.
SYNC_STATE_CACHES = frozenset({'com.apple.bird', 'CloudKit', 'com.apple.cloudd', 'com.apple.nsurlsessiond',
                               'com.apple.akd', 'FamilyCircle'})
# ~/Library/Caches folders reviewed under Browser caches rather than App caches.
BROWSER_CACHE_FOLDERS = {'Google': 'Chrome', 'BraveSoftware': 'Brave', 'Microsoft Edge': 'Edge', 'Arc': 'Arc',
                         'company.thebrowser.Browser': 'Arc', 'com.apple.Safari': 'Safari', 'Firefox': 'Firefox',
                         'Vivaldi': 'Vivaldi', 'com.operasoftware.Opera': 'Opera'}
# Chromium "User Data" folders under ~/Library/Application Support, with the browser's name.
CHROMIUM_USER_DATA = (('Google/Chrome', 'Chrome'), ('BraveSoftware/Brave-Browser', 'Brave'),
                      ('Microsoft Edge', 'Edge'), ('Arc/User Data', 'Arc'), ('Vivaldi', 'Vivaldi'),
                      ('com.operasoftware.Opera', 'Opera'))
CHROMIUM_PROFILE_CACHES = ('Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnGraphiteCache', 'DawnWebGPUCache',
                           'Service Worker/CacheStorage', 'Service Worker/ScriptCache')
CHROMIUM_USER_DATA_CACHES = ('GrShaderCache', 'ShaderCache', 'GraphiteDawnCache')
CHROMIUM_PROFILE = re.compile(r'^(Default|Profile \d+|Guest Profile|System Profile)$')
# ~/Library/Caches folders reviewed under Package caches.
PACKAGE_CACHE_FOLDERS = {'pip': 'pip', 'uv': 'uv', 'Yarn': 'Yarn', 'pnpm': 'pnpm', 'Homebrew': 'Homebrew',
                         'CocoaPods': 'CocoaPods'}
# Home-relative package caches outside ~/Library/Caches.
PACKAGE_CACHE_PATHS = (('.npm/_cacache', 'npm'), ('.cache/pip', 'pip'), ('.cache/uv', 'uv'), ('.cache/yarn', 'Yarn'),
                       ('.yarn/cache', 'Yarn'), ('.local/share/pnpm/store', 'pnpm'), ('Library/pnpm/store', 'pnpm'),
                       ('.gradle/caches', 'Gradle'), ('.m2/repository', 'Maven'), ('.cargo/registry/cache', 'Cargo'),
                       ('.cargo/registry/src', 'Cargo'), ('.cargo/git/db', 'Cargo'))
# AI assistant caches and history, deleted as folders like other caches (owner decision, 2026-12-15). Only the
# folders named here: credentials, settings, skills and worktrees beside them are never offered.
ASSISTANT_CACHE_FOLDERS = {'com.openai.codex': 'Codex', 'Codex': 'Codex', 'claude-cli-nodejs': 'Claude',
                           'com.anthropic.claudefordesktop': 'Claude', 'com.anthropic.claudefordesktop.ShipIt': 'Claude'}
# ~/.claude/projects and ~/.cursor/projects are never units: they hold each project's memory and notes the user
# wrote, next to the transcripts (review round 2, CR-8).
ASSISTANT_HOME_PATHS = (('.claude/cache', 'Claude'), ('.claude/file-history', 'Claude'), ('.claude/paste-cache', 'Claude'),
                        ('.claude/jobs', 'Claude'), ('.codex/cache', 'Codex'), ('.codex/.tmp', 'Codex'),
                        ('.codex/sessions', 'Codex'))
# AI assistant folders reviewed as cache or history. Credentials, settings, skills, knowledge and git
# worktrees sit next to these folders and are deliberately not listed: only what is named here is offered.
_VSCODE_CACHE_FOLDERS = ('Cache', 'CachedData', 'Code Cache', 'GPUCache', 'logs')
ASSISTANT_FOLDERS = {
    'Antigravity': ['.gemini/antigravity/' + name for name in ('brain', 'conversations', 'cache', 'crashes', 'log', 'scratch')]
                   + ['Library/Application Support/Antigravity/' + name for name in _VSCODE_CACHE_FOLDERS],
    'Gemini': ['.gemini/tmp', '.gemini/logs'],
    'Cursor': ['.cursor/cache']
              + ['Library/Application Support/Cursor/' + name for name in _VSCODE_CACHE_FOLDERS],
    'Windsurf': ['.windsurf/cache']
                + ['Library/Application Support/Windsurf/' + name for name in _VSCODE_CACHE_FOLDERS],
}
DEVICE_SUPPORT_PLATFORMS = ('iOS', 'watchOS', 'tvOS', 'visionOS')


def _subfolders(path):
    """Real (non-link) subfolders of path, sorted by name. Missing or unreadable folders have none."""
    try:
        with os.scandir(path) as entries:
            return sorted(entry.path for entry in entries if entry.is_dir(follow_symlinks=False))
    except OSError:
        return []


def _real_folder(path):
    try:
        return stat.S_ISDIR(os.lstat(path).st_mode)
    except OSError:
        return False


def unit_specs(home, platform):
    """Every cache unit on this Mac as (path, group, label). Labels are the rows people review."""
    specs = []
    library = os.path.join(home, 'Library')
    if platform == 'darwin':
        derived = os.path.join(library, 'Developer', 'Xcode', 'DerivedData')
        for path in _subfolders(derived):
            name = os.path.basename(path)
            if name in {'ModuleCache.noindex', 'SymbolCache.noindex'}:
                specs.append((path, 'xcode', 'DerivedData · shared caches'))
            else:
                specs.append((path, 'xcode', 'DerivedData · ' + re.sub(r'-[a-z]{20,}$', '', name)))
        for platform_name in DEVICE_SUPPORT_PLATFORMS:
            for path in _subfolders(os.path.join(library, 'Developer', 'Xcode', platform_name + ' DeviceSupport')):
                specs.append((path, 'xcode', f'{platform_name} device support · {os.path.basename(path)}'))
        simulator = os.path.join(library, 'Developer', 'CoreSimulator', 'Caches')
        if _real_folder(simulator):
            specs.append((simulator, 'xcode', 'Simulator caches'))
        support = os.path.join(library, 'Application Support')
        for relative, browser in CHROMIUM_USER_DATA:
            user_data = os.path.join(support, relative)
            if not _real_folder(user_data):
                continue
            for name in CHROMIUM_USER_DATA_CACHES:
                path = os.path.join(user_data, name)
                if _real_folder(path):
                    specs.append((path, 'browser', browser))
            profiles = [path for path in _subfolders(user_data) if CHROMIUM_PROFILE.match(os.path.basename(path))]
            for profile in profiles:
                label = browser if os.path.basename(profile) == 'Default' else f'{browser} · {os.path.basename(profile)}'
                for name in CHROMIUM_PROFILE_CACHES:
                    path = os.path.join(profile, name)
                    if _real_folder(path):
                        specs.append((path, 'browser', label))
        for path in _subfolders(os.path.join(library, 'Caches')):
            name = os.path.basename(path)
            if name in SYNC_STATE_CACHES:
                continue
            if name in ASSISTANT_CACHE_FOLDERS:
                specs.append((path, 'assistant', ASSISTANT_CACHE_FOLDERS[name]))
            elif name in BROWSER_CACHE_FOLDERS:
                specs.append((path, 'browser', BROWSER_CACHE_FOLDERS[name]))
            elif name in PACKAGE_CACHE_FOLDERS:
                specs.append((path, 'package-caches', PACKAGE_CACHE_FOLDERS[name]))
            else:
                specs.append((path, 'app-caches', name))
        logs = os.path.join(library, 'Logs')
        if _real_folder(logs):
            specs.append((logs, 'logs', 'Logs'))
        for label, folders in ASSISTANT_FOLDERS.items():
            specs.extend((os.path.join(home, folder), 'assistant', label) for folder in folders
                         if _real_folder(os.path.join(home, folder)))
    for relative, label in ASSISTANT_HOME_PATHS:
        path = os.path.join(home, relative)
        if _real_folder(path):
            specs.append((path, 'assistant', label))
    for relative, label in PACKAGE_CACHE_PATHS:
        path = os.path.join(home, relative)
        if _real_folder(path):
            specs.append((path, 'package-caches', label))
    return _distinct(specs)


def _distinct(specs):
    """One spec per folder (by device and inode), and never a unit inside another unit."""
    seen, result = set(), []
    for path, group, label in specs:
        try:
            value = os.lstat(path)
        except OSError:
            continue
        key = (value.st_dev, value.st_ino)
        if key in seen:
            continue
        seen.add(key)
        result.append((path, group, label))
    paths = sorted(path for path, group, label in result)
    nested = {path for index, path in enumerate(paths)
              if any(path.startswith(other + os.sep) for other in paths[:index])}
    return [spec for spec in result if spec[0] not in nested]


def measure_unit(path, now, fresh_seconds=FRESH_SECONDS, limit=UNIT_ENTRY_LIMIT, cancelled=None, linked=None):
    """What emptying a unit would free. Bytes are allocated sizes (st_blocks), so they match what a clean frees.

    Returns sizeBytes and fileCount (regular single-link files not changed for fresh_seconds), totalBytes, logicalBytes
    and totalCount (every regular file), freshCount, newestAt, truncated, unreadable (something inside could not be
    listed or read, so the totals are a lower bound), and identity: the (device, inode) of the folder
    that was measured, so a caller can tell when the path no longer names it. Protected folders inside (.git, …) are
    not counted. linked is the caller's set of (device, inode) already counted: a hard-linked file seen elsewhere is not
    counted twice."""
    result = {'sizeBytes': 0, 'fileCount': 0, 'totalBytes': 0, 'logicalBytes': 0, 'totalCount': 0, 'freshCount': 0,
              'newestAt': None, 'truncated': False, 'unreadable': False, 'identity': None}
    try:
        root = os.lstat(path)
    except OSError:
        return result
    if not stat.S_ISDIR(root.st_mode):
        return result
    result['identity'] = (root.st_dev, root.st_ino)
    cutoff, seen, stack = now - fresh_seconds, 0, [path]
    while stack:
        if cancelled is not None and cancelled():
            result['truncated'] = True
            break
        folder = stack.pop()
        try:
            with os.scandir(folder) as entries:
                for entry in entries:
                    seen += 1
                    if seen > limit:
                        result['truncated'] = True
                        return result
                    try:
                        value = entry.stat(follow_symlinks=False)
                    except OSError:
                        result['unreadable'] = True
                        continue
                    if stat.S_ISDIR(value.st_mode):
                        if value.st_dev == root.st_dev and entry.name not in PROTECTED_FOLDERS:
                            stack.append(entry.path)
                        continue
                    if not stat.S_ISREG(value.st_mode):
                        continue
                    if value.st_nlink > 1 and linked is not None:
                        if (value.st_dev, value.st_ino) in linked:
                            continue
                        linked.add((value.st_dev, value.st_ino))
                    allocated = getattr(value, 'st_blocks', (value.st_size + 511) // 512) * 512
                    result['totalBytes'] += allocated
                    result['logicalBytes'] += value.st_size
                    result['totalCount'] += 1
                    result['newestAt'] = max(result['newestAt'] or 0, changed_at(value))
                    if changed_at(value) >= cutoff:
                        result['freshCount'] += 1
                    elif value.st_nlink == 1:
                        result['sizeBytes'] += allocated
                        result['fileCount'] += 1
        except OSError:
            result['unreadable'] = True  # a folder inside could not be listed: the totals are a lower bound
            continue
    return result


def purge_unit(path, expected, *, now, open_files, uid=None, fresh_seconds=FRESH_SECONDS, limit=UNIT_ENTRY_LIMIT,
               stopped=None, report=None):
    """Delete what a unit holds, keeping the unit folder. expected is the unit's (device, inode).

    Returns {'freed', 'removed', 'keptFresh', 'keptOpen', 'failed', 'truncated'}. At most limit entries are looked at,
    and stopped() is asked before each one: past either, truncated is True and the rest stays for another run. report(freed)
    is told the bytes freed so far after each file, so a large folder shows it is moving. Raises
    FileExistsError when the folder at path is no longer the unit that was checked."""
    checked_path(path)
    uid = os.getuid() if uid is None else uid
    tally = {'freed': 0, 'removed': 0, 'keptFresh': 0, 'keptOpen': 0, 'failed': 0, 'truncated': False,
             'budget': limit, 'stopped': stopped, 'report': report}
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    with open_parent(path) as parent_fd:
        try:
            descriptor = os.open(os.path.basename(path), flags, dir_fd=parent_fd)
        except OSError as error:
            raise FileExistsError('Cache folder changed') from error
        try:
            value = os.fstat(descriptor)
            if (value.st_dev, value.st_ino) != tuple(expected[:2]) or value.st_uid != uid:
                raise FileExistsError('Cache folder changed')
            _purge_folder(descriptor, path, value.st_dev, now - fresh_seconds, open_files, uid, tally, 0)
        finally:
            os.close(descriptor)
    del tally['budget'], tally['stopped'], tally['report']
    return tally


def _still_old(name, descriptor, checked, cutoff, uid):
    """True when name in the held folder is still the file that passed the checks, and still old.

    Read again just before the unlink, without following a link. Narrows, but cannot close, the window in which an app
    replaces the file: macOS has no unlink bound to an inode."""
    value = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
    return (stat.S_ISREG(value.st_mode) and (value.st_dev, value.st_ino) == (checked.st_dev, checked.st_ino)
            and value.st_uid == uid and changed_at(value) < cutoff)


def _purge_folder(descriptor, display, device, cutoff, open_files, uid, tally, depth):
    if depth > PURGE_DEPTH_LIMIT:
        tally['failed'] += 1
        return
    try:
        names = os.listdir(descriptor)
    except OSError:
        tally['failed'] += 1
        return
    for name in names:
        if tally['budget'] <= 0 or (tally['stopped'] is not None and tally['stopped']()):
            tally['truncated'] = True
            return
        tally['budget'] -= 1
        child = os.path.join(display, name)
        try:
            value = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
        except FileNotFoundError:
            continue
        except OSError:
            tally['failed'] += 1
            continue
        if stat.S_ISDIR(value.st_mode):
            if name in PROTECTED_FOLDERS:
                continue  # Kept whole: a checkout's .git, a virtual environment, keys.
            if value.st_dev != device:
                tally['failed'] += 1
                continue
            try:
                inner = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=descriptor)
            except OSError:
                tally['failed'] += 1
                continue
            try:
                opened = os.fstat(inner)
                if (opened.st_dev, opened.st_ino) != (value.st_dev, value.st_ino):
                    tally['failed'] += 1
                    continue
                _purge_folder(inner, child, device, cutoff, open_files, uid, tally, depth + 1)
            finally:
                os.close(inner)
            try:
                os.rmdir(name, dir_fd=descriptor)
            except OSError:
                pass  # Something was kept inside, or the app recreated it.
            continue
        if stat.S_ISLNK(value.st_mode):
            # A link is removed as a name; what it points to is never touched.
            try:
                os.unlink(name, dir_fd=descriptor)
                tally['removed'] += 1
            except OSError:
                tally['failed'] += 1
            continue
        if not stat.S_ISREG(value.st_mode):
            continue
        if value.st_uid != uid:
            tally['failed'] += 1
            continue
        if changed_at(value) >= cutoff:
            tally['keptFresh'] += 1
            continue
        if open_files.holds(child):
            tally['keptOpen'] += 1
            continue
        try:
            still_old = _still_old(name, descriptor, value, cutoff, uid)
        except FileNotFoundError:
            continue
        except OSError:
            tally['failed'] += 1
            continue
        if not still_old:
            tally['keptFresh'] += 1
            continue
        try:
            os.unlink(name, dir_fd=descriptor)
        except FileNotFoundError:
            continue
        except OSError:
            tally['failed'] += 1
            continue
        tally['removed'] += 1
        if value.st_nlink == 1:
            tally['freed'] += getattr(value, 'st_blocks', (value.st_size + 511) // 512) * 512
            if tally['report'] is not None:
                tally['report'](tally['freed'])
