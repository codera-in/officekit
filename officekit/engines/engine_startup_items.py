"""Startup items: the launch agents that start at login, and switching them on or off.

Lists `*.plist` in ~/Library/LaunchAgents (scope user) and /Library/LaunchAgents (scope all).
LaunchDaemons and `com.apple.*` labels are never listed or touched. A switch runs launchctl with
an argument vector; only an all-users item that needs administrator rights goes through one
quoted shell string run by osascript.
"""
import collections
import hashlib
import os
import plistlib
import re
import shutil
import stat
import subprocess
import time
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictStr

from officekit.engines.engine_license_gate import is_native_grant_valid


MAX_ITEMS = 500
MAX_PLIST_BYTES = 256 * 1024
MAX_LABEL_CHARS = 512
MAX_PROGRAM_CHARS = 4096
LIST_TIMEOUT_SECONDS = 10
CODESIGN_TIMEOUT_SECONDS = 3
CHANGE_TIMEOUT_SECONDS = 10
ADMIN_TIMEOUT_SECONDS = 180
SAFE_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'
COMMAND_ENV = {'PATH': SAFE_PATH, 'LANG': 'C'}
LAUNCHCTL = '/bin/launchctl'
CODESIGN = '/usr/bin/codesign'
OSASCRIPT = '/usr/bin/osascript'
SWITCHABLE_LABEL = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$')
UNSAFE_PATH_CHARACTERS = frozenset('\x00\n\r"\'')
# launchctl errors that mean the agent was already loaded (bootstrap) or already unloaded (bootout).
ALREADY_IN_STATE_CODES = frozenset({5, 37})
ALREADY_IN_STATE = re.compile(r'(?:^|\D)(?:5|37):|already|No such process', re.IGNORECASE)
PERMISSION_PROBLEM = re.compile(r'not permitted|permission denied|not privileged|requires root', re.IGNORECASE)
ADMIN_CANCELLED = re.compile(r'User cancel+ed|-128')
DISABLED_LINE = re.compile(r'^\s*"([^"]+)"\s*=>\s*(enabled|disabled|true|false)\s*$')
LIST_PID = re.compile(r'^(?:-|\d+)$')
LIST_STATUS = re.compile(r'^-?\d+$')
DEVELOPER_ID = re.compile(r'^Authority=Developer ID Application: (.+?)(?: \([A-Z0-9]{10}\))?\s*$')


class StartupItem(BaseModel):
    model_config = ConfigDict(extra='forbid')

    id: StrictStr = Field(pattern=r'^[0-9a-f]{32}$')
    label: StrictStr = Field(min_length=1, max_length=MAX_LABEL_CHARS)
    name: StrictStr = Field(min_length=1, max_length=MAX_LABEL_CHARS)
    publisher: StrictStr | None = Field(default=None, max_length=256)
    scope: Literal['user', 'all']
    enabled: StrictBool
    loaded: StrictBool
    broken: StrictBool
    switchable: StrictBool
    program: StrictStr | None = Field(default=None, max_length=MAX_PROGRAM_CHARS)


class StartupItemList(BaseModel):
    model_config = ConfigDict(extra='forbid')

    items: list[StartupItem] = Field(max_length=MAX_ITEMS)
    checkedAt: float = Field(allow_inf_nan=False)


class StartupItemChangeRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')

    itemId: StrictStr = Field(pattern=r'^[0-9a-f]{32}$')
    enabled: StrictBool


def parse_print_disabled(text):
    """`launchctl print-disabled` output as {label: disabled}. Older systems print true (disabled) or false."""
    result = {}
    for line in (text or '').splitlines():
        match = DISABLED_LINE.match(line)
        if match:
            result[match.group(1)] = match.group(2) in ('disabled', 'true')
    return result


def parse_launchctl_list(text):
    """The labels in `launchctl list` output (PID, Status and Label separated by tabs, after a header)."""
    labels = set()
    for line in (text or '').splitlines():
        parts = line.split('\t')
        if len(parts) != 3:
            continue
        pid, status, label = (part.strip() for part in parts)
        if label and LIST_PID.match(pid) and LIST_STATUS.match(status):
            labels.add(label)
    return labels


def parse_codesign_publisher(text):
    """The Developer ID team name from `codesign -dv --verbose=2` output, or None."""
    for line in (text or '').splitlines():
        match = DEVELOPER_ID.match(line.strip())
        if match:
            return match.group(1).strip() or None
    return None


def shell_quote(argument):
    """One POSIX shell word whose value is exactly `argument`."""
    return "'" + argument.replace("'", "'\\''") + "'"


def admin_script(commands):
    """One shell command line running each argument vector in turn, every argument single-quoted."""
    if not commands or any(not command or not all(isinstance(part, str) for part in command) for command in commands):
        raise ValueError('Commands must be non-empty argument vectors')
    if any('\x00' in part for command in commands for part in command):
        raise ValueError('Arguments cannot contain NUL')
    return ' && '.join(' '.join(shell_quote(part) for part in command) for command in commands)


def applescript_string(text):
    """An AppleScript string literal whose value is exactly `text`."""
    return '"' + text.replace('\\', '\\\\').replace('"', '\\"') + '"'


def app_name(program):
    """The outermost app bundle's name in a program path (`/Applications/Foo.app/Contents/...` -> Foo), or None."""
    parts = Path(program).parts
    for part in parts[:-1]:
        if part.endswith('.app') and len(part) > 4:
            return part[:-4]
    return None


def safe_plist_path(path):
    return os.path.isabs(path) and not any(character in UNSAFE_PATH_CHARACTERS for character in path)


class StartupItemsEngine:
    def __init__(self, native_token=None, home=None, folders=None, runner=subprocess.run, uid=None,
                 clock=time.time, admin_runner=None):
        self.native_token = native_token if native_token is not None else os.environ.get('OFFICEKIT_NATIVE_GRANT_TOKEN', '')
        self.home = home
        self.folders = folders
        self.runner = runner
        self.admin_runner = admin_runner
        self.uid = uid
        self.clock = clock
        self.publishers = {}

    def authorize(self, credential):
        if not is_native_grant_valid(credential, self.native_token):
            raise PermissionError('Native startup item authorization required')

    def _folders(self):
        if self.folders is not None:
            return list(self.folders)
        home = os.path.abspath(self.home or str(Path.home()))
        return [(os.path.join(home, 'Library', 'LaunchAgents'), 'user'), ('/Library/LaunchAgents', 'all')]

    def _uid(self):
        return self.uid if self.uid is not None else os.getuid()

    def _run(self, argv, timeout):
        """A command's CompletedProcess, or None when it could not run."""
        try:
            return self.runner(argv, capture_output=True, text=True, timeout=timeout, env=dict(COMMAND_ENV),
                               shell=False, check=False)
        except (OSError, subprocess.SubprocessError, ValueError):
            return None

    def _output(self, argv):
        result = self._run(argv, LIST_TIMEOUT_SECONDS)
        if result is None or result.returncode != 0:
            return None
        return result.stdout or ''

    def _publisher(self, program):
        if program not in self.publishers:
            result = self._run([CODESIGN, '-dv', '--verbose=2', program], CODESIGN_TIMEOUT_SECONDS)
            publisher = None
            if result is not None:
                publisher = parse_codesign_publisher((result.stderr or '') + '\n' + (result.stdout or ''))
            self.publishers[program] = publisher
        return self.publishers[program]

    @staticmethod
    def _read_plist(path):
        try:
            descriptor = os.open(path, os.O_RDONLY | getattr(os, 'O_NOFOLLOW', 0) | getattr(os, 'O_NONBLOCK', 0))
        except OSError:
            return None
        try:
            info = os.fstat(descriptor)
            if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_PLIST_BYTES:
                return None
            data = os.read(descriptor, MAX_PLIST_BYTES + 1)
        except OSError:
            return None
        finally:
            os.close(descriptor)
        if len(data) > MAX_PLIST_BYTES:
            return None
        try:
            value = plistlib.loads(data)
        except Exception:  # plistlib raises several unrelated types for malformed input
            return None
        return value if isinstance(value, dict) else None

    @staticmethod
    def _program(plist):
        program = plist.get('Program')
        if not isinstance(program, str):
            arguments = plist.get('ProgramArguments')
            program = arguments[0] if isinstance(arguments, list) and arguments and isinstance(arguments[0], str) else None
        if not program or len(program) > MAX_PROGRAM_CHARS or '\x00' in program:
            return None
        return program

    def _scan(self):
        """[(StartupItem, plist path)] for every listed agent, in folder then file-name order."""
        disabled_text = self._output([LAUNCHCTL, 'print-disabled', f'gui/{self._uid()}'])
        overrides = parse_print_disabled(disabled_text) if disabled_text is not None else {}
        list_text = self._output([LAUNCHCTL, 'list'])
        loaded_labels = parse_launchctl_list(list_text) if list_text is not None else set()
        found = []
        seen = set()
        for folder, scope in self._folders():
            try:
                entries = sorted(os.scandir(folder), key=lambda entry: entry.name)
            except OSError:
                continue
            for entry in entries:
                if len(found) >= MAX_ITEMS:
                    return self._without_shared_switches(found)
                if not entry.name.endswith('.plist') or entry.is_symlink():
                    continue
                try:
                    if not entry.is_file(follow_symlinks=False) or entry.stat(follow_symlinks=False).st_size > MAX_PLIST_BYTES:
                        continue
                except OSError:
                    continue
                path = os.path.realpath(entry.path)
                if path in seen:
                    continue
                plist = self._read_plist(path)
                if plist is None:
                    continue
                label = plist.get('Label')
                if not isinstance(label, str) or not label or len(label) > MAX_LABEL_CHARS or label.startswith('com.apple.'):
                    continue
                seen.add(path)
                program = self._program(plist)
                resolved = None
                if program:
                    resolved = program if os.path.isabs(program) else shutil.which(program, path=SAFE_PATH)
                    resolved = resolved if resolved and os.path.exists(resolved) else None
                broken = resolved is None
                publisher = self._publisher(resolved) if resolved else None
                default_disabled = plist.get('Disabled', False) is True
                enabled = not overrides.get(label, default_disabled)
                name = app_name(program) if program else None
                if name is not None and len(name) > MAX_LABEL_CHARS:
                    name = None
                item = StartupItem(
                    id=hashlib.sha256(path.encode('utf-8', 'surrogateescape')).hexdigest()[:32],
                    label=label, name=name or label, publisher=publisher,
                    scope=scope, enabled=enabled, loaded=label in loaded_labels, broken=broken,
                    switchable=bool(SWITCHABLE_LABEL.match(label)) and safe_plist_path(path) and os.path.isfile(path),
                    program=program)
                found.append((item, path))
        return self._without_shared_switches(found)

    @staticmethod
    def _without_shared_switches(found):
        """Two plists with one label share one gui/<uid>/<label> switch, so switching one row would change the other:
        neither is switchable here (the row says it can't be switched)."""
        counts = collections.Counter(item.label for item, _ in found)
        return [(item.model_copy(update={'switchable': False}) if counts[item.label] > 1 else item, path)
                for item, path in found]

    def list(self):
        return StartupItemList(items=[item for item, _ in self._scan()], checkedAt=float(self.clock()))

    def _find(self, item_id):
        for item, path in self._scan():
            if item.id == item_id:
                return item, path
        raise FileNotFoundError('Startup item not found')

    def _admin(self, commands):
        script = admin_script(commands)
        argv = [OSASCRIPT, '-e', f'do shell script {applescript_string(script)} with administrator privileges']
        runner = self.admin_runner or self.runner
        try:
            result = runner(argv, capture_output=True, text=True, timeout=ADMIN_TIMEOUT_SECONDS, env=dict(COMMAND_ENV),
                            shell=False, check=False)
        except (OSError, subprocess.SubprocessError, ValueError):
            raise RuntimeError('macOS did not allow this change.') from None
        if result.returncode != 0:
            if ADMIN_CANCELLED.search((result.stderr or '') + (result.stdout or '')):
                raise PermissionError('The change was cancelled.')
            return False
        return True

    def set(self, item_id, enabled, credential):
        self.authorize(credential)
        request = StartupItemChangeRequest(itemId=item_id, enabled=enabled)
        item, path = self._find(request.itemId)
        if not item.switchable:
            raise ValueError('This startup item cannot be switched here.')
        uid = self._uid()
        toggle = [LAUNCHCTL, 'enable' if request.enabled else 'disable', f'gui/{uid}/{item.label}']
        load = [LAUNCHCTL, 'bootstrap' if request.enabled else 'bootout', f'gui/{uid}', path]
        result = self._run(toggle, CHANGE_TIMEOUT_SECONDS)
        if result is None or result.returncode != 0:
            message = '' if result is None else (result.stderr or '') + (result.stdout or '')
            if result is None or item.scope != 'all' or not PERMISSION_PROBLEM.search(message):
                raise RuntimeError('macOS did not allow this change.')
            succeeded = self._admin([toggle, load])
            refreshed, _ = self._find(item.id)
            # A failed bootstrap or bootout inside the script still counts when the switch itself took effect.
            if not succeeded and refreshed.enabled != request.enabled:
                raise RuntimeError('macOS did not allow this change.')
            return refreshed
        result = self._run(load, CHANGE_TIMEOUT_SECONDS)
        refreshed, _ = self._find(item.id)
        if result is not None and result.returncode == 0:
            return refreshed
        message = '' if result is None else (result.stderr or '') + (result.stdout or '')
        already = result is not None and (result.returncode in ALREADY_IN_STATE_CODES or ALREADY_IN_STATE.search(message))
        if refreshed.enabled == request.enabled and (refreshed.loaded == request.enabled or already):
            return refreshed
        raise RuntimeError('macOS did not allow this change.')


startup_items = StartupItemsEngine()
