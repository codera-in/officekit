"""Read-only macOS security status: firewall, FileVault, Gatekeeper, SIP, XProtect and automatic security updates.

Each source has a pure parser. Commands run with fixed argument vectors (no shell), a minimal environment and a
5 s timeout; anything unreadable is reported as `unknown`, never guessed.
"""
import concurrent.futures
import plistlib
import subprocess
import sys
import os
import time
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


ItemId = Literal['firewall', 'filevault', 'gatekeeper', 'sip', 'xprotect', 'auto-security-updates']
ItemState = Literal['on', 'off', 'current', 'outdated', 'unknown']

ITEM_ORDER = ('firewall', 'filevault', 'gatekeeper', 'sip', 'xprotect', 'auto-security-updates')
ITEM_NAMES = {
    'firewall': 'Firewall', 'filevault': 'FileVault', 'gatekeeper': 'Gatekeeper', 'sip': 'System Integrity Protection',
    'xprotect': 'XProtect', 'auto-security-updates': 'Automatic security updates',
}
COMMANDS = {
    'firewall': ('/usr/libexec/ApplicationFirewall/socketfilterfw', '--getglobalstate'),
    'filevault': ('/usr/bin/fdesetup', 'status'),
    'gatekeeper': ('/usr/sbin/spctl', '--status'),
    'sip': ('/usr/bin/csrutil', 'status'),
}
COMMAND_ENV = {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'C'}
COMMAND_TIMEOUT_SECONDS = 5
XPROTECT_STALE_DAYS = 30
SECONDS_PER_DAY = 86_400
DETAIL_MAX_CHARS = 200

XPROTECT_PLIST = '/Library/Apple/System/Library/CoreServices/XProtect.bundle/Contents/Info.plist'
SOFTWARE_UPDATE_PLIST = '/Library/Preferences/com.apple.SoftwareUpdate.plist'

# System Settings panes the native shell may open. The shell holds the same fixed URLs; this table is the documented source.
SETTINGS_PANES = {
    'firewall': 'x-apple.systempreferences:com.apple.Network-Settings.extension?Firewall',
    'filevault': 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?FileVault',
    'privacy-security': 'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension',
    'software-update': 'x-apple.systempreferences:com.apple.Software-Update-Settings.extension',
}
# The pane the UI offers ("Open Settings") when an item needs attention. None: no pane can change it (SIP needs Recovery).
ITEM_PANE = {
    'firewall': 'firewall', 'filevault': 'filevault', 'gatekeeper': 'privacy-security', 'sip': None,
    'xprotect': 'software-update', 'auto-security-updates': 'software-update',
}


class SecurityItem(BaseModel):
    model_config = ConfigDict(extra='forbid')
    id: ItemId
    state: ItemState
    detail: str = Field(max_length=DETAIL_MAX_CHARS)
    version: str | None = Field(default=None, max_length=64)


class SecurityStatus(BaseModel):
    model_config = ConfigDict(extra='forbid')
    checkedAt: float
    items: list[SecurityItem] = Field(min_length=len(ITEM_ORDER), max_length=len(ITEM_ORDER))
    onCount: int = Field(ge=0, le=len(ITEM_ORDER))
    attentionCount: int = Field(ge=0, le=len(ITEM_ORDER))

    @field_validator('items')
    @classmethod
    def _ordered(cls, items):
        if tuple(item.id for item in items) != ITEM_ORDER:
            raise ValueError('items must be ' + ', '.join(ITEM_ORDER) + ' in that order')
        return items


def unreadable(item_id):
    return 'unknown', f'{ITEM_NAMES[item_id]} status could not be read.'


def parse_firewall(text):
    lowered = (text or '').lower()
    if 'state = 1' in lowered or 'state = 2' in lowered or 'is enabled' in lowered or 'blocking all' in lowered:
        return 'on', 'Blocks unwanted incoming connections.'
    if 'state = 0' in lowered or 'is disabled' in lowered:
        return 'off', 'Incoming connections aren’t filtered.'
    return unreadable('firewall')


def parse_filevault(text):
    lowered = (text or '').lower()
    if 'encryption in progress' in lowered:
        return 'on', 'Encrypting the startup disk (FileVault is turning on).'
    if 'decryption in progress' in lowered:
        return 'off', 'Decrypting the startup disk (FileVault is turning off).'
    if 'filevault is on' in lowered:
        return 'on', 'The startup disk is encrypted.'
    if 'filevault is off' in lowered:
        return 'off', 'The startup disk isn’t encrypted.'
    return unreadable('filevault')


def parse_gatekeeper(text):
    lowered = (text or '').lower()
    if 'assessments enabled' in lowered:
        return 'on', 'Only apps from trusted developers open without a warning.'
    if 'assessments disabled' in lowered:
        return 'off', 'Apps from anywhere open without a check.'
    return unreadable('gatekeeper')


def parse_sip(text):
    lowered = (text or '').lower()
    if 'custom configuration' in lowered:
        return 'off', 'Some protections are turned off (custom configuration).'
    if 'status: enabled' in lowered:
        return 'on', 'Protected system files can’t be changed.'
    if 'status: disabled' in lowered:
        return 'off', 'System files aren’t protected.'
    return unreadable('sip')


PARSERS = {'firewall': parse_firewall, 'filevault': parse_filevault, 'gatekeeper': parse_gatekeeper, 'sip': parse_sip}


def _age_words(days):
    if days == 0:
        return 'today'
    if days == 1:
        return '1 day ago'
    return f'{days} days ago'


def read_xprotect(path, now):
    """(state, detail, version) from XProtect's Info.plist version and modification date."""
    try:
        with open(path, 'rb') as handle:
            info = plistlib.load(handle)
        modified = os.stat(path).st_mtime
    except (OSError, plistlib.InvalidFileException, ValueError):
        return 'unknown', 'XProtect could not be read.', None
    version = info.get('CFBundleShortVersionString') if isinstance(info, dict) else None
    if not isinstance(version, str) or not version.strip():
        return 'unknown', 'XProtect could not be read.', None
    version = version.strip()[:64]
    days = max(0, int((now - modified) // SECONDS_PER_DAY))
    state = 'current' if days <= XPROTECT_STALE_DAYS else 'outdated'
    return state, f'Malware definitions {version}, updated {_age_words(days)}.', version


def _turned_off(value):
    return value is False or (type(value) is int and value == 0)


def read_software_update(path):
    """(state, detail) for automatic security responses and system files. Missing keys or file mean on (macOS default)."""
    try:
        with open(path, 'rb') as handle:
            prefs = plistlib.load(handle)
    except FileNotFoundError:
        prefs = {}
    except (OSError, plistlib.InvalidFileException, ValueError):
        return unreadable('auto-security-updates')
    if not isinstance(prefs, dict):
        return unreadable('auto-security-updates')
    if _turned_off(prefs.get('CriticalUpdateInstall')) or _turned_off(prefs.get('ConfigDataInstall')):
        return 'off', 'Security responses or system files don’t install automatically.'
    return 'on', 'Security responses and system files install automatically.'


class SecurityCheck:
    def __init__(self, runner=subprocess.run, clock=time.time, xprotect_plist=XPROTECT_PLIST,
                 softwareupdate_plist=SOFTWARE_UPDATE_PLIST, platform=None):
        self.runner = runner
        self.clock = clock
        self.xprotect_plist = xprotect_plist
        self.softwareupdate_plist = softwareupdate_plist
        self.platform = platform

    def _command_item(self, item_id):
        try:
            completed = self.runner(
                list(COMMANDS[item_id]), capture_output=True, text=True, timeout=COMMAND_TIMEOUT_SECONDS,
                env=dict(COMMAND_ENV), shell=False, check=False,
            )
        except (OSError, subprocess.SubprocessError, ValueError):
            return unreadable(item_id)
        output = (getattr(completed, 'stdout', '') or '') + '\n' + (getattr(completed, 'stderr', '') or '')
        return PARSERS[item_id](output)

    def status(self):
        checked_at = float(self.clock())
        if (self.platform or sys.platform) != 'darwin':
            items = [SecurityItem(id=item_id, state='unknown', detail='Available on macOS only.') for item_id in ITEM_ORDER]
            return SecurityStatus(checkedAt=checked_at, items=items, onCount=0, attentionCount=0)
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(COMMANDS)) as pool:
            futures = {item_id: pool.submit(self._command_item, item_id) for item_id in COMMANDS}
            xprotect_state, xprotect_detail, xprotect_version = read_xprotect(self.xprotect_plist, checked_at)
            updates = read_software_update(self.softwareupdate_plist)
            results = {item_id: future.result() for item_id, future in futures.items()}
        items = [SecurityItem(id=item_id, state=results[item_id][0], detail=results[item_id][1])
                 for item_id in COMMANDS]
        items.append(SecurityItem(id='xprotect', state=xprotect_state, detail=xprotect_detail, version=xprotect_version))
        items.append(SecurityItem(id='auto-security-updates', state=updates[0], detail=updates[1]))
        return SecurityStatus(
            checkedAt=checked_at, items=items,
            onCount=sum(item.state in ('on', 'current') for item in items),
            attentionCount=sum(item.state in ('off', 'outdated') for item in items),
        )


security_check = SecurityCheck()
