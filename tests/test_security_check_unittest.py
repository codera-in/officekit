"""Security check engine: pure parsers, XProtect age, update preferences and the concurrent status run."""

import os
import plistlib
import subprocess
import tempfile
import threading
import unittest
from types import SimpleNamespace

from pydantic import ValidationError

import officekit.engines.engine_security_check as engine
from officekit.engines.engine_security_check import (
    ITEM_ORDER, ITEM_PANE, SETTINGS_PANES, SecurityCheck, SecurityItem, SecurityStatus, XPROTECT_STALE_DAYS,
    parse_filevault, parse_firewall, parse_gatekeeper, parse_sip, read_software_update, read_xprotect,
)

DAY = 86_400
NOW = 1_800_000_000.0

HEALTHY_OUTPUT = {
    'socketfilterfw': 'Firewall is enabled. (State = 1)\n',
    'fdesetup': 'FileVault is On.\n',
    'spctl': 'assessments enabled\n',
    'csrutil': 'System Integrity Protection status: enabled.\n',
}


def fake_runner(outputs, calls=None, raises=None):
    lock = threading.Lock()

    def run(argv, **kwargs):
        name = os.path.basename(argv[0])
        with lock:
            if calls is not None:
                calls.append((argv, kwargs))
        if raises and name in raises:
            raise raises[name]
        return SimpleNamespace(stdout=outputs.get(name, ''), stderr='', returncode=0)
    return run


class ParserTests(unittest.TestCase):
    def test_firewall(self):
        self.assertEqual(parse_firewall('Firewall is enabled. (State = 1)'),
                         ('on', 'Blocks unwanted incoming connections.'))
        self.assertEqual(parse_firewall('Firewall is blocking all non-essential incoming connections. (State = 2)')[0], 'on')
        self.assertEqual(parse_firewall('Firewall is disabled. (State = 0)'),
                         ('off', 'Incoming connections aren’t filtered.'))
        for text in ('', None, 'garbage', 'socketfilterfw: permission denied'):
            self.assertEqual(parse_firewall(text), ('unknown', 'Firewall status could not be read.'))

    def test_filevault(self):
        self.assertEqual(parse_filevault('FileVault is On.\n')[0], 'on')
        self.assertEqual(parse_filevault('FileVault is Off.\n')[0], 'off')
        state, detail = parse_filevault('FileVault is On.\nEncryption in progress: Percent completed = 42.1\n')
        self.assertEqual(state, 'on')
        self.assertIn('Encrypting', detail)
        state, detail = parse_filevault('FileVault is On.\nDecryption in progress: Percent completed = 10.0\n')
        self.assertEqual(state, 'off')
        self.assertIn('Decrypting', detail)
        self.assertEqual(parse_filevault(''), ('unknown', 'FileVault status could not be read.'))
        self.assertEqual(parse_filevault('Error: unexpected'), ('unknown', 'FileVault status could not be read.'))

    def test_gatekeeper(self):
        self.assertEqual(parse_gatekeeper('assessments enabled\n')[0], 'on')
        self.assertEqual(parse_gatekeeper('assessments disabled\n')[0], 'off')
        self.assertEqual(parse_gatekeeper('xyz'), ('unknown', 'Gatekeeper status could not be read.'))

    def test_sip(self):
        self.assertEqual(parse_sip('System Integrity Protection status: enabled.\n')[0], 'on')
        self.assertEqual(parse_sip('System Integrity Protection status: disabled.\n')[0], 'off')
        custom = ('System Integrity Protection status: unknown (Custom Configuration).\n\nConfiguration:\n'
                  '\tApple Internal: disabled\n\tKext Signing: disabled\n')
        self.assertEqual(parse_sip(custom), ('off', 'Some protections are turned off (custom configuration).'))
        self.assertEqual(parse_sip(''), ('unknown', 'System Integrity Protection status could not be read.'))

    def test_details_fit_the_dto(self):
        for detail in (parse_firewall('x')[1], parse_sip('x')[1], parse_filevault('FileVault is Off.')[1]):
            SecurityItem(id='sip', state='unknown', detail=detail)


class FileSourceTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = self.temporary.name

    def tearDown(self):
        self.temporary.cleanup()

    def write_plist(self, name, data):
        path = os.path.join(self.root, name)
        with open(path, 'wb') as handle:
            plistlib.dump(data, handle)
        return path

    def xprotect(self, age_seconds, version='5310'):
        path = self.write_plist('Info.plist', {'CFBundleShortVersionString': version})
        os.utime(path, (NOW - age_seconds, NOW - age_seconds))
        return path

    def test_xprotect_age_boundary(self):
        self.assertEqual(XPROTECT_STALE_DAYS, 30)
        self.assertEqual(read_xprotect(self.xprotect(30 * DAY), NOW),
                         ('current', 'Malware definitions 5310, updated 30 days ago.', '5310'))
        self.assertEqual(read_xprotect(self.xprotect(31 * DAY), NOW)[0], 'outdated')

    def test_xprotect_wording(self):
        self.assertEqual(read_xprotect(self.xprotect(60), NOW)[1], 'Malware definitions 5310, updated today.')
        self.assertEqual(read_xprotect(self.xprotect(DAY + 60), NOW)[1], 'Malware definitions 5310, updated 1 day ago.')
        self.assertEqual(read_xprotect(self.xprotect(-DAY), NOW)[0], 'current')

    def test_xprotect_missing_or_bad(self):
        missing = ('unknown', 'XProtect could not be read.', None)
        self.assertEqual(read_xprotect(os.path.join(self.root, 'absent.plist'), NOW), missing)
        self.assertEqual(read_xprotect(self.write_plist('noversion.plist', {'CFBundleVersion': '1'}), NOW), missing)
        garbage = os.path.join(self.root, 'garbage.plist')
        with open(garbage, 'wb') as handle:
            handle.write(b'not a plist')
        self.assertEqual(read_xprotect(garbage, NOW), missing)

    def test_software_update_keys(self):
        on = ('on', 'Security responses and system files install automatically.')
        off = ('off', 'Security responses or system files don’t install automatically.')
        self.assertEqual(read_software_update(os.path.join(self.root, 'absent.plist')), on)
        cases = [
            ({}, on),
            ({'CriticalUpdateInstall': True, 'ConfigDataInstall': True}, on),
            ({'CriticalUpdateInstall': True}, on),
            ({'CriticalUpdateInstall': False}, off),
            ({'ConfigDataInstall': False}, off),
            ({'CriticalUpdateInstall': True, 'ConfigDataInstall': False}, off),
            ({'CriticalUpdateInstall': 0, 'ConfigDataInstall': 1}, off),
            ({'AutomaticDownload': False}, on),
        ]
        for index, (prefs, expected) in enumerate(cases):
            with self.subTest(prefs=prefs):
                self.assertEqual(read_software_update(self.write_plist(f'su{index}.plist', prefs)), expected)

    def test_software_update_unreadable(self):
        garbage = os.path.join(self.root, 'garbage.plist')
        with open(garbage, 'wb') as handle:
            handle.write(b'\x00\x01junk')
        self.assertEqual(read_software_update(garbage)[0], 'unknown')
        self.assertEqual(read_software_update(self.write_plist('list.plist', [1, 2]))[0], 'unknown')


class StatusTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        root = self.temporary.name
        self.xprotect = os.path.join(root, 'Info.plist')
        with open(self.xprotect, 'wb') as handle:
            plistlib.dump({'CFBundleShortVersionString': '5310'}, handle)
        os.utime(self.xprotect, (NOW - 2 * DAY, NOW - 2 * DAY))
        self.updates = os.path.join(root, 'com.apple.SoftwareUpdate.plist')

    def tearDown(self):
        self.temporary.cleanup()

    def check(self, runner, platform='darwin'):
        return SecurityCheck(runner=runner, clock=lambda: NOW, xprotect_plist=self.xprotect,
                             softwareupdate_plist=self.updates, platform=platform)

    def test_healthy_mac_order_counts_and_command_vectors(self):
        calls = []
        status = self.check(fake_runner(HEALTHY_OUTPUT, calls)).status()
        self.assertEqual([item.id for item in status.items], list(ITEM_ORDER))
        self.assertEqual([item.state for item in status.items], ['on', 'on', 'on', 'on', 'current', 'on'])
        self.assertEqual((status.checkedAt, status.onCount, status.attentionCount), (NOW, 6, 0))
        self.assertEqual(status.items[4].version, '5310')
        self.assertEqual(len(calls), 4)
        argvs = sorted(tuple(argv) for argv, _ in calls)
        self.assertIn(('/usr/bin/csrutil', 'status'), argvs)
        self.assertIn(('/usr/libexec/ApplicationFirewall/socketfilterfw', '--getglobalstate'), argvs)
        for argv, kwargs in calls:
            self.assertIsInstance(argv, list)
            self.assertIs(kwargs['shell'], False)
            self.assertEqual(kwargs['timeout'], 5)
            self.assertEqual(kwargs['env'], {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'C'})

    def test_attention_counts(self):
        outputs = dict(HEALTHY_OUTPUT, socketfilterfw='Firewall is disabled. (State = 0)\n', spctl='garbage')
        os.utime(self.xprotect, (NOW - 40 * DAY, NOW - 40 * DAY))
        with open(self.updates, 'wb') as handle:
            plistlib.dump({'ConfigDataInstall': False}, handle)
        status = self.check(fake_runner(outputs)).status()
        states = {item.id: item.state for item in status.items}
        self.assertEqual(states, {'firewall': 'off', 'filevault': 'on', 'gatekeeper': 'unknown', 'sip': 'on',
                                  'xprotect': 'outdated', 'auto-security-updates': 'off'})
        self.assertEqual((status.onCount, status.attentionCount), (2, 3))

    def test_stderr_is_read(self):
        def runner(argv, **kwargs):
            name = os.path.basename(argv[0])
            return SimpleNamespace(stdout='', stderr=HEALTHY_OUTPUT[name], returncode=0)
        self.assertEqual(self.check(runner).status().onCount, 6)

    def test_one_command_timing_out_only_affects_that_item(self):
        raises = {'fdesetup': subprocess.TimeoutExpired(['/usr/bin/fdesetup'], 5), 'spctl': FileNotFoundError()}
        status = self.check(fake_runner(HEALTHY_OUTPUT, raises=raises)).status()
        states = {item.id: item.state for item in status.items}
        self.assertEqual(states['filevault'], 'unknown')
        self.assertEqual(status.items[1].detail, 'FileVault status could not be read.')
        self.assertEqual(states['gatekeeper'], 'unknown')
        self.assertEqual([states[i] for i in ('firewall', 'sip', 'xprotect', 'auto-security-updates')],
                         ['on', 'on', 'current', 'on'])
        self.assertEqual((status.onCount, status.attentionCount), (4, 0))

    def test_non_darwin_runs_nothing(self):
        calls = []
        status = self.check(fake_runner(HEALTHY_OUTPUT, calls), platform='linux').status()
        self.assertEqual(calls, [])
        self.assertEqual([item.id for item in status.items], list(ITEM_ORDER))
        self.assertTrue(all(item.state == 'unknown' and item.detail == 'Available on macOS only.' for item in status.items))
        self.assertEqual((status.onCount, status.attentionCount), (0, 0))

    def test_init_does_no_io(self):
        def runner(*args, **kwargs):
            raise AssertionError('runner called in __init__')
        SecurityCheck(runner=runner, clock=runner, xprotect_plist='/nonexistent', softwareupdate_plist='/nonexistent')
        self.assertIsInstance(engine.security_check, SecurityCheck)


class DtoTests(unittest.TestCase):
    def items(self):
        return [SecurityItem(id=item_id, state='unknown', detail='x') for item_id in ITEM_ORDER]

    def test_exactly_six_ordered_items(self):
        SecurityStatus(checkedAt=1.0, items=self.items(), onCount=0, attentionCount=0)
        with self.assertRaises(ValidationError):
            SecurityStatus(checkedAt=1.0, items=self.items()[:5], onCount=0, attentionCount=0)
        with self.assertRaises(ValidationError):
            SecurityStatus(checkedAt=1.0, items=self.items() + self.items()[:1], onCount=0, attentionCount=0)
        with self.assertRaises(ValidationError):
            SecurityStatus(checkedAt=1.0, items=list(reversed(self.items())), onCount=0, attentionCount=0)

    def test_item_fields_are_bounded(self):
        with self.assertRaises(ValidationError):
            SecurityItem(id='bluetooth', state='on', detail='x')
        with self.assertRaises(ValidationError):
            SecurityItem(id='sip', state='enabled', detail='x')
        with self.assertRaises(ValidationError):
            SecurityItem(id='sip', state='on', detail='x' * 201)
        with self.assertRaises(ValidationError):
            SecurityItem(id='sip', state='on', detail='x', extra=1)

    def test_pane_tables(self):
        self.assertEqual(set(ITEM_PANE), set(ITEM_ORDER))
        self.assertTrue(all(pane is None or pane in SETTINGS_PANES for pane in ITEM_PANE.values()))
        self.assertIsNone(ITEM_PANE['sip'])
        self.assertTrue(all(url.startswith('x-apple.systempreferences:') for url in SETTINGS_PANES.values()))


if __name__ == '__main__':
    unittest.main()
