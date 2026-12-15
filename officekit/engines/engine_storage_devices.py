"""Developer devices, Claude session history and System Data facts for the Storage analyser (HLD storage-system-data).

Pure finders: each reads the disk or parses a tool's JSON and returns plain data. The cleaner turns them into
candidates and does every move or delete itself, with its own identity, ownership and in-use checks."""
import datetime
import json
import os
import re
import stat

from officekit.engines.engine_storage_units import changed_at, measure_unit

# A Claude session item is named by its session UUID: the transcript file, or the folder of its side files.
# Nothing else in a project folder (memory/, notes, settings) is ever a session item (P-007).
SESSION_NAME = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\.jsonl)?')
CLAUDE_PROJECT_LIMIT = 1000
EMULATOR_LIMIT = 200
IMAGE_LIMIT = 200
RUNTIME_LIMIT = 64
INSTALLER_LIMIT = 16
UNAVAILABLE_LIMIT = 256  # unavailable simulators one row names (and the only ones it ever deletes)
INSTALLER_PREFIX = 'Install macOS'
# A simulator runtime identifier as simctl prints it; checked when listed and again when a saved check is restored.
RUNTIME_ID = re.compile(r'[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}')
INI_MAX_BYTES = 64 * 1024


def count_label(count, noun):
    """"1 snapshot", "3 snapshots"."""
    return f"{count:,} {noun}{'' if count == 1 else 's'}"


def is_session_name(name):
    return SESSION_NAME.fullmatch(name) is not None


def _entries(path):
    """(name, full path, lstat) for each entry of a folder, sorted; links are reported as links, never followed.
    An entry that vanishes or cannot be read is left out; an unreadable folder gives []."""
    try:
        names = sorted(os.listdir(path))
    except OSError:
        return []
    found = []
    for name in names:
        full = os.path.join(path, name)
        try:
            found.append((name, full, os.lstat(full)))
        except OSError:
            continue
    return found


def _subfolders(path):
    return [full for name, full, value in _entries(path) if stat.S_ISDIR(value.st_mode)]


def session_items(folder, now, fresh_seconds):
    """The session items in one Claude project folder: old ones (path, stat, allocated bytes) and a count of fresh ones.

    A session is fresh when its transcript or anything in its folder changed within fresh_seconds (P-004: the newest
    of modified and status-change times). Links and anything not named by a session UUID are never items."""
    result = {'old': [], 'oldBytes': 0, 'freshCount': 0, 'newestAt': None}
    cutoff = now - fresh_seconds
    for name, path, value in _entries(folder):
        if not is_session_name(name):
            continue
        if stat.S_ISREG(value.st_mode) and name.endswith('.jsonl'):
            newest = changed_at(value)
            allocated = getattr(value, 'st_blocks', (value.st_size + 511) // 512) * 512
        elif stat.S_ISDIR(value.st_mode) and not name.endswith('.jsonl'):
            measured = measure_unit(path, now, fresh_seconds)
            # A folder too big to measure in full, or with a part it could not read, may hold a file changed today:
            # treat it as fresh, never as old.
            incomplete = measured['truncated'] or measured['unreadable']
            newest = now if incomplete else max(changed_at(value), measured['newestAt'] or 0)
            allocated = measured['totalBytes']
        else:
            continue
        result['newestAt'] = max(result['newestAt'] or 0, newest)
        if newest >= cutoff:
            result['freshCount'] += 1
            continue
        result['old'].append((path, value, allocated))
        result['oldBytes'] += allocated
    return result


def claude_projects(home, now, fresh_seconds):
    """Claude project folders under ~/.claude/projects that hold old session items, with what would move."""
    root = os.path.join(home, '.claude', 'projects')
    projects = []
    for path in _subfolders(root)[:CLAUDE_PROJECT_LIMIT]:
        items = session_items(path, now, fresh_seconds)
        if items['oldBytes'] > 0:
            projects.append({'path': path, 'label': project_label(home, os.path.basename(path)), **items})
    return projects


def project_label(home, name):
    """"-Users-ada-Work-app" → "Work-app": the encoded home prefix is dropped; the rest stays as Claude wrote it."""
    encoded = home.replace(os.sep, '-')
    if name == encoded:
        return 'home'
    if name.startswith(encoded + '-'):
        name = name[len(encoded) + 1:]
    return name.lstrip('-') or 'home'


def _ini_values(path):
    """key=value lines of a small Android .ini file (spaces around = allowed). Empty when unreadable or too big."""
    try:
        value = os.lstat(path)
        if not stat.S_ISREG(value.st_mode) or value.st_size > INI_MAX_BYTES:
            return {}
        with open(path, encoding='utf-8', errors='replace') as source:
            lines = source.read(INI_MAX_BYTES).splitlines()
    except OSError:
        return {}
    values = {}
    for line in lines:
        if '=' in line:
            key, text = line.split('=', 1)
            values[key.strip()] = text.strip()
    return values


def emulator_ini(folder):
    """The <name>.ini beside an emulator folder, only when its path= names that folder; else None."""
    if not folder.endswith('.avd'):
        return None
    ini = folder[:-len('.avd')] + '.ini'
    named = _ini_values(ini).get('path')
    return ini if named and os.path.normpath(named) == os.path.normpath(folder) else None


def android_emulators(home, now):
    """Each ~/.android/avd/<name>.avd folder: size, last use and the system image it runs."""
    found = []
    for path in _subfolders(os.path.join(home, '.android', 'avd'))[:EMULATOR_LIMIT]:
        if not path.endswith('.avd'):
            continue
        try:
            value = os.lstat(path)
        except OSError:
            continue
        measured = measure_unit(path, now, 0)
        sysdir = _ini_values(os.path.join(path, 'config.ini')).get('image.sysdir.1', '').strip('/')
        found.append({'path': path, 'name': os.path.basename(path)[:-len('.avd')], 'stat': value,
                      'sizeBytes': measured['totalBytes'], 'lastUsedAt': measured['newestAt'] or value.st_mtime,
                      'sysdir': sysdir})
    return found


def android_images(home, emulators, now):
    """Each system image under ~/Library/Android/sdk/system-images/<api>/<tag>/<abi>, and the emulators that use it."""
    root = os.path.join(home, 'Library', 'Android', 'sdk', 'system-images')
    found = []
    for api in _subfolders(root):
        for tag in _subfolders(api):
            for path in _subfolders(tag):
                if len(found) >= IMAGE_LIMIT:
                    return found
                try:
                    value = os.lstat(path)
                except OSError:
                    continue
                relative = os.path.relpath(path, os.path.dirname(root)).replace(os.sep, '/')
                users = sorted(item['name'] for item in emulators if item['sysdir'] == relative)
                measured = measure_unit(path, now, 0)
                found.append({'path': path, 'stat': value, 'sizeBytes': measured['totalBytes'],
                              'label': ' · '.join(os.path.relpath(path, root).split(os.sep)),
                              'usedBy': users, 'lastUsedAt': measured['newestAt'] or value.st_mtime})
    return found


def _when(text):
    try:
        return datetime.datetime.fromisoformat(str(text).replace('Z', '+00:00')).timestamp()
    except ValueError:
        return None


def parse_runtimes(text):
    """`xcrun simctl runtime list -j`: {identifier: {...}} → runtimes. Any other shape is no runtimes."""
    try:
        data = json.loads(text)
    except ValueError:
        return []
    if not isinstance(data, dict):
        return []
    runtimes = []
    for key, entry in list(data.items())[:RUNTIME_LIMIT]:
        if not isinstance(entry, dict) or entry.get('identifier') != key or not RUNTIME_ID.fullmatch(key):
            continue
        size = entry.get('sizeBytes')
        version, build = str(entry.get('version') or ''), str(entry.get('build') or '')
        platform = 'iOS' if 'iphone' in str(entry.get('platformIdentifier') or '') else str(entry.get('runtimeIdentifier') or 'Simulator').rsplit('.', 1)[-1].split('-')[0]
        runtimes.append({'identifier': key, 'name': f'{platform} {version}'.strip(), 'build': build[:32],
                         'sizeBytes': size if isinstance(size, int) and not isinstance(size, bool) and size >= 0 else 0,
                         'deletable': entry.get('deletable') is True, 'lastUsedAt': _when(entry.get('lastUsedAt')),
                         'path': entry.get('path') if isinstance(entry.get('path'), str) and entry['path'].startswith('/') else None})
    return runtimes


def parse_unavailable(text):
    """`xcrun simctl list devices unavailable -j`: every listed device, with its data folder. A udid not in Apple's
    UUID form is left out: udids go on simctl's command line."""
    try:
        data = json.loads(text)
    except ValueError:
        return []
    devices = data.get('devices') if isinstance(data, dict) else None
    if not isinstance(devices, dict):
        return []
    found = []
    for listed in devices.values():
        for device in listed if isinstance(listed, list) else []:
            if isinstance(device, dict) and isinstance(device.get('udid'), str) and RUNTIME_ID.fullmatch(device['udid']):
                found.append({'udid': device['udid'], 'name': str(device.get('name') or '')[:128],
                              'dataPath': device.get('dataPath') if isinstance(device.get('dataPath'), str) else None})
    return found


def installer_apps(applications):
    """Old macOS installers left in the Applications folder."""
    return [full for name, full, value in _entries(applications)
            if name.startswith(INSTALLER_PREFIX) and name.endswith('.app') and stat.S_ISDIR(value.st_mode)][:INSTALLER_LIMIT]


def swap_bytes(folder):
    """Bytes of the swap and sleep files macOS keeps on its VM volume; None when the folder cannot be listed."""
    try:
        os.listdir(folder)  # a folder that cannot be listed is not measured, never a measured zero
    except OSError:
        return None
    return sum(value.st_size for name, full, value in _entries(folder) if stat.S_ISREG(value.st_mode))


def snapshot_count(text):
    """Local Time Machine snapshots named in `tmutil listlocalsnapshots /` output."""
    return sum(1 for line in text.splitlines() if line.strip().startswith('com.apple.TimeMachine.'))
