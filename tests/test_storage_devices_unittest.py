"""Storage: developer devices, Claude session history, old installers and the System Data list
(docs/hld/storage-system-data.md). Everything runs on a disposable fixture home with fake simctl and lsof answers."""
import json
import os
import pathlib
import re
import sys
import time

import pytest

from officekit.engines import engine_storage_cleaner as engine
from officekit.engines import engine_storage_devices as devices
from officekit.engines.engine_app_trash import OpenFiles
from officekit.engines.engine_storage_cleaner import PlanRequest, ScanRequest, StorageCleaner, StorageReport

OLD = 1_600_000_000
DAY = 86400
# Writing a file sets its status-change time to now; the engine runs three days ahead so fixtures written now are old,
# and a file written at LATER is fresh (P-004 method).
LATER = time.time() + 3 * DAY
SESSION = '0f8fad5b-d9cb-469f-a165-70867728950e'
SESSION_TWO = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
RUNTIME = '4B871967-8945-4EF6-8684-26593BFCD657'
UDID = 'A1B2C3D4-0000-4000-8000-000000000001'
UDID_TWO = 'A1B2C3D4-0000-4000-8000-000000000002'
native_trash = pytest.mark.skipif(sys.platform != 'darwin', reason='The native Trash move needs macOS')


def write(path, content=b'x' * 5000, when=OLD):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    when = LATER if when is None else when
    os.utime(path, (when, when))
    return path


@pytest.fixture
def home(tmp_path):
    root = tmp_path / 'home'
    (root / '.Trash').mkdir(parents=True)
    return root


class FakeXcrun:
    """Answers `simctl runtime list -j` and `simctl list devices unavailable -j`, and records every command."""

    def __init__(self, runtimes=None, unavailable=()):
        self.runtimes = runtimes if runtimes is not None else {}
        self.unavailable = list(unavailable)
        self.calls = []

    def __call__(self, argv):
        self.calls.append(list(argv))
        if argv[1:4] == ['simctl', 'runtime', 'list']:
            return json.dumps(self.runtimes)
        if argv[1:5] == ['simctl', 'list', 'devices', 'unavailable']:
            return json.dumps({'devices': {'com.apple.CoreSimulator.SimRuntime.iOS-17-0': self.unavailable}})
        if argv[1:4] == ['simctl', 'runtime', 'delete'] or argv[1:3] == ['simctl', 'delete']:
            return ''
        raise ValueError('unexpected command')

    @property
    def deletes(self):
        return [call for call in self.calls if 'delete' in call]


def runtime(deletable=True, size=8_837_333_817):
    return {RUNTIME: {'identifier': RUNTIME, 'version': '18.5', 'build': '22F77', 'deletable': deletable,
                      'sizeBytes': size, 'lastUsedAt': '2026-12-04T14:18:31Z', 'state': 'Ready',
                      'platformIdentifier': 'com.apple.platform.iphonesimulator',
                      'path': '/Library/Developer/CoreSimulator/Cryptex/Images/bundle/x/Restore/044-89417-100.dmg'}}


def service_for(home, xcrun=None, applications=None, **options):
    options.setdefault('clock', lambda: LATER)
    service = StorageCleaner(native_token='secret', roots=[str(home)], home=str(home), platform='darwin', **options)
    service._tools = lambda: []
    service._open_snapshot = lambda: OpenFiles(())
    service._open_paths = lambda paths, chunk=100: set()
    service.system_facts = True  # a fixture home, with fake simctl, Time Machine, Applications and VM answers
    service.simulator_folders = (str(home),)  # a CoreSimulator folder "exists", so the fake xcrun is asked
    service._xcrun = xcrun or FakeXcrun()
    service._snapshot_listing = lambda: ''
    service.applications_root = str(applications or (home / 'Applications'))
    service.vm_folder = str(home / 'no-vm')
    return service


def scan(service, **options):
    job = service.submit(ScanRequest(**options), 'secret')
    service.wait(job['id'])
    return service.status(job['id'])


def in_group(status, group):
    return [item for item in status['report']['candidates'] if item['group'] == group]


def clean(service, status, items):
    plan = service.plan(PlanRequest(scanId=status['id'], candidateIds=[item['id'] for item in items]))
    return service.execute(plan['id'], 'secret')


def emulator(home, name='Pixel_7', image='system-images/android-35/google_apis/arm64-v8a/'):
    folder = home / '.android/avd' / f'{name}.avd'
    write(folder / 'userdata-qemu.img', b'u' * 20000)
    write(folder / 'config.ini', f'image.sysdir.1 = {image}\n'.encode())
    write(home / '.android/avd' / f'{name}.ini', f'avd.ini.encoding=UTF-8\npath={folder}\ntarget=android-35\n'.encode())
    return folder


def claude_project(home, name='-Users-ada-Work-app'):
    folder = home / '.claude/projects' / name
    write(folder / f'{SESSION}.jsonl', b's' * 9000)
    write(folder / SESSION / 'subagents/agent-1.jsonl', b'a' * 4000)
    write(folder / 'memory/MEMORY.md', b'- notes the user wrote')
    write(folder / 'memory/feedback.md', b'how to work')
    write(folder / 'CLAUDE.md', b'project notes')
    write(folder / 'notes-0f8fad5b.jsonl', b'not a session name')
    return folder


# ---- finders ------------------------------------------------------------------------------------------------------

def test_session_names_are_uuid_transcripts_or_uuid_folders_only():
    # Literal names (P-005): the matcher is proven against the names that must never move.
    assert devices.is_session_name(f'{SESSION}.jsonl') and devices.is_session_name(SESSION)
    for name in ('memory', 'MEMORY.md', 'CLAUDE.md', f'{SESSION}.md', f'x{SESSION}.jsonl', f'{SESSION}.jsonl.bak',
                 SESSION.upper() + '.jsonl', 'notes-0f8fad5b.jsonl', f'{SESSION}.jsonl/'):
        assert not devices.is_session_name(name), name


def test_project_label_drops_the_encoded_home(home):
    assert devices.project_label('/Users/ada', '-Users-ada-Work-app') == 'Work-app'
    assert devices.project_label('/Users/ada', '-Users-ada') == 'home'
    assert devices.project_label('/Users/ada', '-private-tmp-x') == 'private-tmp-x'


def test_emulator_ini_moves_only_when_it_names_the_folder(home):
    folder = emulator(home)
    assert devices.emulator_ini(str(folder)) == str(home / '.android/avd/Pixel_7.ini')
    write(home / '.android/avd/Pixel_7.ini', b'path=/somewhere/else.avd\n')
    assert devices.emulator_ini(str(folder)) is None
    assert devices.emulator_ini(str(home / 'not-an-emulator')) is None


def test_images_say_which_emulators_use_them(home):
    emulator(home, 'Pixel_7', 'system-images/android-35/google_apis/arm64-v8a/')
    write(home / 'Library/Android/sdk/system-images/android-35/google_apis/arm64-v8a/system.img', b'i' * 30000)
    write(home / 'Library/Android/sdk/system-images/android-30/google_apis/arm64-v8a/system.img', b'i' * 10000)
    found = devices.android_emulators(str(home), LATER)
    images = {item['label']: item for item in devices.android_images(str(home), found, LATER)}
    assert images['android-35 · google_apis · arm64-v8a']['usedBy'] == ['Pixel_7']
    assert images['android-30 · google_apis · arm64-v8a']['usedBy'] == []
    assert all(item['sizeBytes'] > 0 for item in images.values())


def test_runtime_and_unavailable_parsers_accept_only_the_expected_shapes():
    parsed = devices.parse_runtimes(json.dumps(runtime()))
    assert parsed == [{'identifier': RUNTIME, 'name': 'iOS 18.5', 'build': '22F77', 'sizeBytes': 8_837_333_817,
                       'deletable': True, 'lastUsedAt': parsed[0]['lastUsedAt'], 'path': parsed[0]['path']}]
    assert parsed[0]['lastUsedAt'] > 1_700_000_000
    assert devices.parse_runtimes('not json') == [] and devices.parse_runtimes('[]') == []
    assert devices.parse_runtimes(json.dumps({'abc': {'identifier': 'abc'}})) == []
    assert devices.parse_unavailable(json.dumps({'devices': {'r': [{'udid': UDID, 'name': 'iPhone', 'dataPath': '/d'}]}})) == [
        {'udid': UDID, 'name': 'iPhone', 'dataPath': '/d'}]
    assert devices.parse_unavailable('{"devices": []}') == [] and devices.parse_unavailable('x') == []


def test_snapshot_count_and_swap_bytes(home):
    assert devices.snapshot_count('Snapshots for disk /:\ncom.apple.TimeMachine.2026-12-14-101010.local\n'
                                  'com.apple.TimeMachine.2026-12-15-101010.local\n') == 2
    assert devices.snapshot_count('Snapshots for disk /:\n') == 0
    write(home / 'vm/swapfile0', b's' * 4096)
    write(home / 'vm/sleepimage', b's' * 1024)
    assert devices.swap_bytes(str(home / 'vm')) == 5120
    assert devices.swap_bytes(str(home / 'missing')) is None


# ---- the check -----------------------------------------------------------------------------------------------------

def test_devices_claude_and_installers_are_listed_never_safe_never_counted_by_the_summary(home):
    emulator(home)
    write(home / 'Library/Android/sdk/system-images/android-35/google_apis/arm64-v8a/system.img', b'i' * 30000)
    claude_project(home)
    write(home / 'Applications/Install macOS Tahoe.app/Contents/x', b'p' * 8000)
    write(home / 'Downloads/old.zip', b'd' * 7000)
    xcrun = FakeXcrun(runtime(), unavailable=[{'udid': UDID, 'name': 'iPhone 8', 'dataPath': str(home / 'Library/Developer/CoreSimulator/Devices/U1/data')}])
    write(home / 'Library/Developer/CoreSimulator/Devices/U1/data/x', b'v' * 6000)
    service = service_for(home, xcrun)
    status = scan(service, olderThanDays=30)
    groups = {group: in_group(status, group) for group in ('android-emulators', 'android-images', 'ios-runtimes',
                                                          'ios-unavailable', 'claude-history', 'leftovers')}
    assert all(groups.values()), {key: len(value) for key, value in groups.items()}
    for items in groups.values():
        assert all(item['safe'] is False for item in items)
    assert groups['android-emulators'][0]['method'] == 'trash' and groups['android-emulators'][0]['eligible']
    assert groups['android-images'][0]['reason'] == 'Used by Pixel_7'
    runtime_item = groups['ios-runtimes'][0]
    assert (runtime_item['method'], runtime_item['sizeBytes'], runtime_item['unit']) == ('tool', 8_837_333_817, 'iOS 18.5 (22F77)')
    assert groups['ios-unavailable'][0]['sizeBytes'] > 0 and groups['ios-unavailable'][0]['method'] == 'tool'
    assert groups['claude-history'][0]['unit'] == 'Users-ada-Work-app'  # not under this fixture home: kept whole
    # AC8: the weekly check's figures are what they would be without any of the new groups.
    summary = service.summary(status['id'])
    downloads = sum(item['sizeBytes'] for item in in_group(status, 'downloads'))
    assert summary['safeBytes'] == 0 and summary['yourFilesBytes'] == downloads
    StorageReport.model_validate(status['report'])


def test_claude_size_counts_old_sessions_only(home):
    folder = claude_project(home)
    write(folder / f'{SESSION_TWO}.jsonl', b'n' * 3000, when=None)  # today: kept
    status = scan(service_for(home))
    item = in_group(status, 'claude-history')[0]
    expected = sum(os.lstat(path).st_blocks * 512 for path in (folder / f'{SESSION}.jsonl', folder / SESSION / 'subagents/agent-1.jsonl'))
    assert item['sizeBytes'] == expected
    assert item['eligible'] and item['method'] == 'trash'


def test_a_project_with_only_fresh_sessions_is_not_listed(home):
    write(home / '.claude/projects/-p' / f'{SESSION}.jsonl', when=None)
    write(home / '.claude/projects/-p/memory/MEMORY.md')
    assert in_group(scan(service_for(home)), 'claude-history') == []


def test_nothing_new_on_a_folder_check(home):
    emulator(home)
    claude_project(home)
    xcrun = FakeXcrun(runtime())
    status = scan(service_for(home, xcrun), folder=str(home / '.android'))
    assert not [item for item in status['report']['candidates'] if item['group'] in engine.DEVICE_GROUPS | {'claude-history', 'leftovers'}]
    assert xcrun.calls == [] and status['report']['systemData'] == []


def test_a_skipped_folder_hides_what_is_inside_it(home):
    emulator(home)
    claude_project(home)
    status = scan(service_for(home), skipFolders=[str(home / '.android'), str(home / '.claude')])
    assert in_group(status, 'android-emulators') == [] and in_group(status, 'claude-history') == []


def test_a_root_owned_installer_is_listed_but_not_eligible(home, monkeypatch):
    write(home / 'Applications/Install macOS Tahoe.app/Contents/x')
    service = service_for(home)
    real = os.getuid
    monkeypatch.setattr(engine.os, 'getuid', lambda: real() + 1)
    item = in_group(scan(service), 'leftovers')[0]
    assert item['eligible'] is False and item['method'] == 'unsupported'


# ---- cleanup -------------------------------------------------------------------------------------------------------

@native_trash
def test_claude_cleanup_moves_old_sessions_and_never_a_memory_note(home):
    folder = claude_project(home)
    write(folder / f'{SESSION_TWO}.jsonl', b'n' * 3000, when=None)  # changed today
    service = service_for(home)
    status = scan(service)
    result = clean(service, status, in_group(status, 'claude-history'))
    assert len(result['items']) == 1 and result['items'][0]['status'] == 'moved'  # one outcome per row (QA-1)
    assert not (folder / f'{SESSION}.jsonl').exists() and not (folder / SESSION).exists()
    # P-007: every file that is not a session item stays, and so does the project folder and today's session.
    for kept in ('memory/MEMORY.md', 'memory/feedback.md', 'CLAUDE.md', 'notes-0f8fad5b.jsonl', f'{SESSION_TWO}.jsonl'):
        assert (folder / kept).exists(), kept
    assert service.ledger.page(0, 10)['total'] == 2
    assert '1 session changed today kept' in result['items'][0]['message']


@native_trash
def test_claude_cleanup_keeps_a_session_with_an_open_file_inside(home):
    folder = claude_project(home)
    service = service_for(home)
    status = scan(service)
    # P-006: the open file is inside the session folder, not the folder itself.
    service._open_snapshot = lambda: OpenFiles([os.path.realpath(folder / SESSION / 'subagents/agent-1.jsonl')])
    result = clean(service, status, in_group(status, 'claude-history'))
    assert (folder / SESSION).exists() and not (folder / f'{SESSION}.jsonl').exists()
    assert '1 session in use kept' in result['items'][0]['message']


@native_trash
def test_claude_cleanup_moves_nothing_without_an_in_use_answer(home):
    folder = claude_project(home)
    service = service_for(home)
    status = scan(service)
    service._open_snapshot = lambda: (_ for _ in ()).throw(ValueError('no answer'))
    result = clean(service, status, in_group(status, 'claude-history'))
    # Exactly one row, skipped with nothing counted: never a second "moved" row (QA-1).
    assert [(item['status'], item['sizeBytes']) for item in result['items']] == [('skipped', 0)]
    assert (folder / f'{SESSION}.jsonl').exists()


@native_trash
def test_claude_cleanup_skips_a_session_name_that_is_now_a_link(home):
    folder = claude_project(home)
    service = service_for(home)
    status = scan(service)
    (folder / f'{SESSION}.jsonl').unlink()
    target = write(home / 'Documents/precious.txt')
    os.symlink(target, folder / f'{SESSION}.jsonl')
    clean(service, status, in_group(status, 'claude-history'))
    assert target.exists() and os.path.islink(folder / f'{SESSION}.jsonl')


@native_trash
def test_an_emulator_moves_to_the_trash_with_its_ini(home):
    folder = emulator(home)
    service = service_for(home)
    status = scan(service)
    result = clean(service, status, in_group(status, 'android-emulators'))
    assert result['items'][0]['status'] == 'moved'
    assert not folder.exists() and not (home / '.android/avd/Pixel_7.ini').exists()
    names = sorted(path.name.split('-', 5)[-1] for path in (home / '.Trash').iterdir())
    assert names == ['Pixel_7.avd', 'Pixel_7.ini'] and service.ledger.page(0, 10)['total'] == 2


@native_trash
def test_a_running_emulator_is_kept(home):
    folder = emulator(home)
    service = service_for(home)
    status = scan(service)
    service._open_snapshot = lambda: OpenFiles([os.path.realpath(folder / 'userdata-qemu.img')])
    result = clean(service, status, in_group(status, 'android-emulators'))
    assert result['items'] == [{'id': in_group(status, 'android-emulators')[0]['id'], 'status': 'skipped', 'sizeBytes': 0,
                                'message': 'In use — kept.'}]  # AC3
    assert folder.exists() and (home / '.android/avd/Pixel_7.ini').exists()


@native_trash
def test_a_system_image_moves_to_the_trash(home):
    image = write(home / 'Library/Android/sdk/system-images/android-30/google_apis/arm64-v8a/system.img').parent
    service = service_for(home)
    status = scan(service)
    item = in_group(status, 'android-images')[0]
    assert item['reason'] == 'Used by no emulator'
    assert clean(service, status, [item])['items'][0]['status'] == 'moved' and not image.exists()


def test_a_runtime_is_deleted_by_simctl_with_its_identifier_and_no_shell(home):
    xcrun = FakeXcrun(runtime())
    service = service_for(home, xcrun)
    status = scan(service)
    result = clean(service, status, in_group(status, 'ios-runtimes'))
    assert xcrun.deletes == [['/usr/bin/xcrun', 'simctl', 'runtime', 'delete', RUNTIME]]
    assert result['items'][0]['status'] == 'cleaned' and result['items'][0]['sizeBytes'] == 8_837_333_817


@pytest.mark.parametrize('change', ['gone', 'not deletable'])
def test_a_runtime_that_changed_since_the_check_is_not_deleted(home, change):
    xcrun = FakeXcrun(runtime())
    service = service_for(home, xcrun)
    status = scan(service)
    xcrun.runtimes = {} if change == 'gone' else runtime(deletable=False)
    result = clean(service, status, in_group(status, 'ios-runtimes'))
    assert xcrun.deletes == [] and result['items'][0]['status'] == 'skipped'


def test_a_runtime_that_is_not_deletable_is_listed_but_not_eligible(home):
    status = scan(service_for(home, FakeXcrun(runtime(deletable=False))))
    item = in_group(status, 'ios-runtimes')[0]
    assert item['eligible'] is False and item['method'] == 'unsupported'


def test_unavailable_simulators_are_deleted_by_simctl_only_while_some_remain(home):
    device = {'udid': UDID, 'name': 'iPhone 8', 'dataPath': str(home / 'Library/Developer/CoreSimulator/Devices/U1/data')}
    write(home / 'Library/Developer/CoreSimulator/Devices/U1/data/x')
    xcrun = FakeXcrun(unavailable=[device])
    service = service_for(home, xcrun)
    status = scan(service)
    assert clean(service, status, in_group(status, 'ios-unavailable'))['items'][0]['status'] == 'cleaned'
    assert xcrun.deletes == [['/usr/bin/xcrun', 'simctl', 'delete', UDID]]  # never `delete unavailable`
    xcrun.unavailable, xcrun.calls = [], []
    status = scan(service)
    assert in_group(status, 'ios-unavailable') == []


def test_no_unavailable_row_when_there_are_none(home):
    assert in_group(scan(service_for(home, FakeXcrun(runtime()))), 'ios-unavailable') == []


def test_plan_impact_names_the_permanent_simulator_removal(home):
    service = service_for(home, FakeXcrun(runtime()))
    status = scan(service)
    plan = service.plan(PlanRequest(scanId=status['id'], candidateIds=[in_group(status, 'ios-runtimes')[0]['id']]))
    assert 'Xcode removes the selected simulator runtimes or unavailable simulators for good.' in plan['impact']


def test_simulator_items_cannot_run_before_the_check_finishes(home):
    service = service_for(home, FakeXcrun(runtime()))
    status = scan(service)
    job = service.jobs[status['id']]
    job['state'] = 'running'
    with pytest.raises(engine.ScanStillRunningError):
        service.plan(PlanRequest(scanId=status['id'], candidateIds=[in_group(status, 'ios-runtimes')[0]['id']]))


# ---- saved check ---------------------------------------------------------------------------------------------------

def test_a_saved_check_keeps_simulator_rows_and_validates_them_again(home, tmp_path):
    xcrun = FakeXcrun(runtime())
    state = tmp_path / 'state.json'
    first = service_for(home, xcrun, state_path=str(state))
    scan(first)
    second = service_for(home, xcrun, state_path=str(state))
    restored = second.latest()
    item = in_group(restored, 'ios-runtimes')[0]
    xcrun.runtimes = {}
    result = clean(second, restored, [item])
    assert result['items'][0]['status'] == 'skipped' and xcrun.deletes == []


def test_a_saved_check_from_before_system_data_still_opens(home, tmp_path):
    state = tmp_path / 'state.json'
    first = service_for(home, state_path=str(state))
    write(home / 'Downloads/old.zip')
    scan(first, olderThanDays=30)
    payload = json.loads(state.read_text())
    payload['report'].pop('systemData')
    state.write_text(json.dumps(payload))
    restored = service_for(home, state_path=str(state)).latest()
    assert restored['report']['systemData'] == []


# ---- System Data ---------------------------------------------------------------------------------------------------

def test_system_data_reads_the_walk_and_says_what_it_could_not_measure(home):
    write(home / 'Library/Application Support/Notion/blob', b'n' * 40000)
    write(home / '.rustup/toolchains/stable/lib.a', b'r' * 30000)
    write(home / 'vm/swapfile0', b's' * 4096)
    service = service_for(home)
    service.vm_folder = str(home / 'vm')
    service._snapshot_listing = lambda: 'Snapshots for disk /:\ncom.apple.TimeMachine.2026-12-14-101010.local\n'
    items = {item['id']: item for item in scan(service)['report']['systemData']}
    assert items['swap']['sizeBytes'] == 4096
    assert items['app-data']['sizeBytes'] == 40000
    assert items['toolchains']['sizeBytes'] == 30000
    assert items['snapshots']['sizeBytes'] is None and '1 snapshot' in items['snapshots']['label']
    # Not reached by this check's walk: said so, never guessed.
    assert items['system-temp']['sizeBytes'] is None and items['system-temp']['note'] == 'Could not be measured'
    assert items['macos']['partial'] is True
    assert 'updates' not in items
    assert len(items) <= 8


def test_system_data_leaves_out_snapshots_when_there_are_none(home):
    items = {item['id'] for item in scan(service_for(home))['report']['systemData']}
    assert 'snapshots' not in items and 'swap' in items


def test_system_data_is_empty_off_macos(home):
    service = service_for(home)
    service.platform = 'linux'
    assert scan(service)['report']['systemData'] == []


def test_system_data_is_only_for_a_whole_computer_check(home):
    # ARCH-1: a home-folder check does not read what System Data is made of.
    assert scan(service_for(home), scope='home')['report']['systemData'] == []


# ---- review round 1 ------------------------------------------------------------------------------------------------

class Recorder:
    def __init__(self, answer=''):
        self.calls, self.answer = [], answer

    def __call__(self, *args):
        self.calls.append(args)
        return self.answer


def test_a_check_with_its_own_roots_never_reads_this_macs_simulators_snapshots_or_applications(home):
    # QA-3: the seam every other storage test relies on, tested without service_for.
    write(home / 'Applications/Install macOS Tahoe.app/Contents/x')
    service = StorageCleaner(native_token='secret', roots=[str(home)], home=str(home), platform='darwin',
                             clock=lambda: LATER)
    assert service.system_facts is False
    service._tools = lambda: []
    service._open_snapshot = lambda: OpenFiles(())
    service._open_paths = lambda paths, chunk=100: set()
    service._xcrun, service._snapshot_listing = Recorder(json.dumps(runtime())), Recorder()
    service.applications_root = str(home / 'Applications')
    service.simulator_folders = (str(home),)
    status = scan(service)
    assert service._xcrun.calls == [] and service._snapshot_listing.calls == []
    assert not [item for item in status['report']['candidates'] if item['group'] in {'leftovers', 'ios-runtimes', 'ios-unavailable'}]
    assert status['report']['systemData'] == []


def test_xcrun_is_never_run_without_a_core_simulator_folder(home):
    # DEVOPS-1: /usr/bin/xcrun is a stub that offers to install the developer tools on a Mac without them.
    xcrun = FakeXcrun(runtime(), unavailable=[{'udid': UDID, 'name': 'x', 'dataPath': None}])
    service = service_for(home, xcrun)
    service.simulator_folders = (str(home / 'no-CoreSimulator'), str(home / 'neither'))
    status = scan(service)
    assert xcrun.calls == [] and in_group(status, 'ios-runtimes') == [] and in_group(status, 'ios-unavailable') == []


def test_xcrun_waits_long_only_for_a_delete_and_refuses_without_the_tool(home, monkeypatch):
    service = service_for(home)
    del service._xcrun  # the real method, with _command recorded
    seen = []
    service._command = lambda argv, pass_fds=(), timeout=None: seen.append((argv[2], timeout)) or ''
    monkeypatch.setattr(engine.os.path, 'isfile', lambda path: True)
    service._xcrun([engine.XCRUN, 'simctl', 'runtime', 'list', '-j'])
    service._xcrun([engine.XCRUN, 'simctl', 'runtime', 'delete', RUNTIME])
    assert seen == [('runtime', engine.SIMCTL_LIST_TIMEOUT_SECONDS), ('runtime', engine.SIMCTL_TIMEOUT_SECONDS)]
    monkeypatch.setattr(engine.os.path, 'isfile', lambda path: False)
    with pytest.raises(ValueError):
        service._xcrun([engine.XCRUN, 'simctl', 'runtime', 'list', '-j'])


def test_only_real_macos_installers_are_leftovers(home):
    # QA-2: literal neighbours the filter must refuse.
    apps = home / 'Applications'
    write(apps / 'Install macOS Tahoe.app/Contents/x')
    write(apps / 'Xcode.app/Contents/x')
    write(apps / 'Installer Notes.app/Contents/x')
    write(apps / 'Install macOS Sonoma.app')  # a plain file, not an app bundle
    os.symlink(apps / 'Xcode.app', apps / 'Install macOS Linked.app')
    assert devices.installer_apps(str(apps)) == [str(apps / 'Install macOS Tahoe.app')]
    assert [item['name'] for item in in_group(scan(service_for(home)), 'leftovers')] == ['Install macOS Tahoe']


def test_no_installer_means_no_leftovers_row(home):
    write(home / 'Applications/Safari.app/Contents/x')
    assert in_group(scan(service_for(home)), 'leftovers') == []  # AC10


@native_trash
def test_claude_cleanup_skips_a_project_folder_replaced_since_the_check(home):
    # QA-4 (a): the project folder is a new folder with the old name; its session must stay.
    folder = claude_project(home)
    service = service_for(home)
    status = scan(service)
    os.rename(folder, home / 'moved-away')
    write(folder / f'{SESSION}.jsonl', b'new')
    result = clean(service, status, in_group(status, 'claude-history'))
    assert result['items'][0]['status'] == 'skipped' and 'changed since the check' in result['items'][0]['message']
    assert (folder / f'{SESSION}.jsonl').read_bytes() == b'new'


def test_claude_cleanup_refuses_a_project_outside_home(home, tmp_path):
    # QA-4 (b): straight to the outcome, so the in-home check is proven alone.
    outside = tmp_path / 'elsewhere'
    write(outside / f'{SESSION}.jsonl')
    service = service_for(home)
    value = os.lstat(outside)
    item = {'id': 'x', 'path': str(outside), 'group': 'claude-history'}
    result = service._claude_outcome(item, engine.identity(value), OpenFiles(()))
    assert result['status'] == 'skipped' and (outside / f'{SESSION}.jsonl').exists()


def test_a_session_folder_too_big_to_measure_counts_as_changed_today(home, monkeypatch):
    # CR-2: a truncated measurement may have missed a fresh file.
    folder = claude_project(home)
    real = devices.measure_unit
    monkeypatch.setattr(devices, 'measure_unit', lambda *args, **kwargs: {**real(*args, **kwargs), 'truncated': True})
    found = devices.session_items(str(folder), LATER, engine.FRESH_SECONDS)
    assert [os.path.basename(path) for path, value, size in found['old']] == [f'{SESSION}.jsonl']
    assert found['freshCount'] == 1


def test_runtime_ids_must_be_uuids(home):
    # CR-6
    assert devices.RUNTIME_ID.fullmatch(RUNTIME)
    for bad in ('-' * 36, '0' * 36, RUNTIME.lower(), '--all' + RUNTIME[5:]):
        assert not devices.RUNTIME_ID.fullmatch(bad), bad


@pytest.mark.parametrize('tamper', ['identifier', 'group'])
def test_a_tampered_saved_simulator_marker_is_dropped(home, tmp_path, tamper):
    # QA-5: the saved state is untrusted.
    xcrun = FakeXcrun(runtime())
    state = tmp_path / 'state.json'
    write(home / 'Downloads/old.zip')
    scan(service_for(home, xcrun, state_path=str(state)), olderThanDays=30)
    payload = json.loads(state.read_text())
    rows = {row['group']: row['id'] for row in payload['report']['candidates']}
    if tamper == 'identifier':
        payload['private'][rows['ios-runtimes']] = {'simctl': {'simctl': 'runtime', 'identifier': '--all'}}
    else:
        payload['private'][rows['downloads']] = {'simctl': {'simctl': 'unavailable', 'udids': [UDID]}}
    state.write_text(json.dumps(payload))
    restored = service_for(home, xcrun, state_path=str(state)).latest()
    dropped = 'ios-runtimes' if tamper == 'identifier' else 'downloads'
    assert in_group(restored, dropped) == []
    if tamper == 'group':  # QA-11: only the tampered row goes; the untampered runtime row stays
        assert len(in_group(restored, 'ios-runtimes')) == 1


def test_unavailable_simulators_gone_since_the_check_are_not_deleted(home):
    # QA-6
    write(home / 'Library/Developer/CoreSimulator/Devices/U1/data/x')
    xcrun = FakeXcrun(unavailable=[{'udid': UDID, 'name': 'iPhone 8', 'dataPath': None}])
    service = service_for(home, xcrun)
    status = scan(service)
    xcrun.unavailable = []
    result = clean(service, status, in_group(status, 'ios-unavailable'))
    assert result['items'][0]['status'] == 'skipped' and result['items'][0]['message'] == 'No unavailable simulators are left.'
    assert xcrun.deletes == []


@native_trash
def test_a_saved_check_keeps_an_emulator_whose_contents_changed(home, tmp_path):
    # QA-7: days later an emulator's files have changed; the folder is still the same folder.
    folder = emulator(home)
    state = tmp_path / 'state.json'
    scan(service_for(home, state_path=str(state)))
    write(folder / 'snapshots/default/ram.bin', b'r' * 100)
    second = service_for(home, state_path=str(state))
    restored = second.latest()
    assert len(in_group(restored, 'android-emulators')) == 1
    assert clean(second, restored, in_group(restored, 'android-emulators'))['items'][0]['status'] == 'moved'


def test_a_saved_check_keeps_an_installer_in_applications(home, tmp_path):
    # CR-3: the one eligible row that is not in home.
    applications = tmp_path / 'Applications'  # outside home, like /Applications
    write(applications / 'Install macOS Tahoe.app/Contents/x')
    state = tmp_path / 'state.json'
    assert len(in_group(scan(service_for(home, applications=applications, state_path=str(state))), 'leftovers')) == 1
    restored = service_for(home, applications=applications, state_path=str(state)).latest()
    assert [item['name'] for item in in_group(restored, 'leftovers')] == ['Install macOS Tahoe']
    # ARCH-6: a tampered saved row pointing at another app in Applications is dropped.
    write(applications / 'Xcode.app/Contents/x')
    payload = json.loads(state.read_text())
    row = next(item for item in payload['report']['candidates'] if item['group'] == 'leftovers')
    row['path'] = str(applications / 'Xcode.app')
    payload['private'][row['id']] = {'identity': list(engine.identity(os.lstat(applications / 'Xcode.app')))}
    state.write_text(json.dumps(payload))
    assert in_group(service_for(home, applications=applications, state_path=str(state)).latest(), 'leftovers') == []


def test_a_root_owned_emulator_is_listed_but_not_eligible(home, monkeypatch):
    # QA-9
    emulator(home)
    service = service_for(home)
    real = os.getuid
    monkeypatch.setattr(engine.os, 'getuid', lambda: real() + 1)
    item = in_group(scan(service), 'android-emulators')[0]
    assert item['eligible'] is False and item['method'] == 'unsupported'


def test_unavailable_simulator_data_outside_home_is_not_counted(home, tmp_path):
    # QA-9: only data folders in home are measured.
    outside = write(tmp_path / 'other/data/x', b'o' * 50000).parent
    inside = write(home / 'Library/Developer/CoreSimulator/Devices/U1/data/x', b'i' * 4096).parent
    xcrun = FakeXcrun(unavailable=[{'udid': UDID, 'name': 'a', 'dataPath': str(inside)},
                                   {'udid': UDID_TWO, 'name': 'b', 'dataPath': str(outside)}])
    item = in_group(scan(service_for(home, xcrun)), 'ios-unavailable')[0]
    assert 0 < item['sizeBytes'] < 50000 and item['name'] == '2 unavailable simulators'


@native_trash
@pytest.mark.parametrize('kind', ['folder', 'link'])
def test_an_emulator_ini_that_is_not_a_plain_file_stays(home, kind):
    # QA-9: the companion moves only when it is a regular file.
    folder = emulator(home)
    ini = home / '.android/avd/Pixel_7.ini'
    content = ini.read_bytes()
    service = service_for(home)
    status = scan(service)
    ini.unlink()
    if kind == 'folder':
        ini.mkdir()
    else:
        target = write(home / 'Documents/real.ini', content)
        os.symlink(target, ini)
    assert clean(service, status, in_group(status, 'android-emulators'))['items'][0]['status'] == 'moved'
    assert not folder.exists() and os.path.lexists(ini)


@native_trash
def test_the_companion_move_takes_only_a_plain_file(home):
    # QA-9, proven alone (P-005): emulator_ini already refuses a folder, so the companion's own check is called directly.
    folder = (home / '.android/avd/Pixel_7.ini')
    folder.mkdir(parents=True)
    service = service_for(home)
    service._move_companion(str(folder), OpenFiles(()))
    assert folder.is_dir() and service.ledger.page(0, 10)['total'] == 0


@native_trash
def test_restore_puts_back_the_emulator_and_its_ini(home):
    # AC2: both ledger records restore to their places.
    from officekit.engines.engine_file_selections import FileSelectionStore
    from officekit.engines.engine_trash_restore import TrashRestoreGrantRequest, TrashRestoreRequest, TrashRestorer
    folder = emulator(home)
    service = service_for(home)
    status = scan(service)
    clean(service, status, in_group(status, 'android-emulators'))
    restorer = TrashRestorer(service.ledger, str(home / '.Trash'), FileSelectionStore(native_token='secret'),
                             native_token='secret', clock=lambda: LATER)
    ids = [record['id'] for record in restorer.page(0, 10)['records']]
    grant = restorer.mint(TrashRestoreGrantRequest.model_validate({'recordIds': ids, 'destinationGrantId': None}), 'secret')
    result = restorer.restore(TrashRestoreRequest.model_validate({'recordIds': ids, 'restoreGrantId': grant['id']}), 'secret')
    assert [item['state'] for item in result['items']] == ['restored', 'restored']
    assert (folder / 'userdata-qemu.img').exists() and (home / '.android/avd/Pixel_7.ini').exists()


def test_the_page_accepts_as_many_candidates_as_the_engine_sends():
    # CR-1: the page's limit is the engine's MAX_CANDIDATES.
    source = (pathlib.Path(__file__).parent.parent / 'assets/officekit-storage.js').read_text()
    limit = re.search(r'const officekitStorageMaxCandidates = (\d+);', source)
    assert limit and int(limit.group(1)) == engine.MAX_CANDIDATES


# ---- PR review ------------------------------------------------------------------------------------------------------

unreadable_ok = pytest.mark.skipif(not hasattr(os, 'geteuid') or os.geteuid() == 0,
                                   reason='needs a folder this user cannot read')
NEW_GROUPS = {'android-emulators', 'android-images', 'claude-history', 'leftovers', 'ios-runtimes', 'ios-unavailable'}


@pytest.mark.parametrize('group, marker', [
    ('ios-runtimes', {'simctl': 'unavailable', 'udids': [UDID]}),
    ('ios-unavailable', {'simctl': 'runtime', 'identifier': RUNTIME}),
])
def test_a_saved_simulator_marker_of_the_other_kind_is_dropped(home, tmp_path, group, marker):
    # A runtime row must never run the delete for simulators, and the reverse.
    xcrun = FakeXcrun(runtime(), unavailable=[{'udid': UDID, 'name': 'iPhone 8', 'dataPath': None}])
    state = tmp_path / 'state.json'
    scan(service_for(home, xcrun, state_path=str(state)))
    payload = json.loads(state.read_text())
    row = next(item['id'] for item in payload['report']['candidates'] if item['group'] == group)
    payload['private'][row] = {'simctl': marker}
    state.write_text(json.dumps(payload))
    restored = service_for(home, xcrun, state_path=str(state)).latest()
    other = 'ios-unavailable' if group == 'ios-runtimes' else 'ios-runtimes'
    assert in_group(restored, group) == [] and len(in_group(restored, other)) == 1


def test_only_the_reviewed_unavailable_simulators_are_deleted(home):
    # One that became unavailable after the check (say, its runtime was removed) was never reviewed: it stays.
    xcrun = FakeXcrun(unavailable=[{'udid': UDID, 'name': 'iPhone 8', 'dataPath': None}])
    service = service_for(home, xcrun)
    status = scan(service)
    xcrun.unavailable.append({'udid': UDID_TWO, 'name': 'iPhone 15', 'dataPath': None})
    result = clean(service, status, in_group(status, 'ios-unavailable'))
    assert result['items'][0]['status'] == 'cleaned'
    assert xcrun.deletes == [['/usr/bin/xcrun', 'simctl', 'delete', UDID]]


def test_a_udid_not_in_uuid_form_is_never_listed():
    text = json.dumps({'devices': {'r': [{'udid': '--all', 'name': 'x'}, {'udid': 'all', 'name': 'y'}]}})
    assert devices.parse_unavailable(text) == []


def test_devices_and_claude_history_are_not_listed_off_macos(home):
    emulator(home)
    claude_project(home)
    write(home / 'Library/Android/sdk/system-images/android-35/google_apis/arm64-v8a/system.img')
    xcrun = FakeXcrun(runtime())
    service = service_for(home, xcrun)
    service.platform = 'linux'
    status = scan(service)
    assert [item for item in status['report']['candidates'] if item['group'] in NEW_GROUPS] == []
    assert xcrun.calls == []


@unreadable_ok
def test_a_session_folder_with_a_part_it_cannot_read_counts_as_changed_today(home):
    folder = claude_project(home)
    locked = folder / SESSION / 'subagents'
    locked.chmod(0)
    try:
        found = devices.session_items(str(folder), LATER, engine.FRESH_SECONDS)
    finally:
        locked.chmod(0o700)
    assert [os.path.basename(path) for path, value, size in found['old']] == [f'{SESSION}.jsonl']
    assert found['freshCount'] == 1


@unreadable_ok
def test_swap_is_not_measured_when_its_folder_cannot_be_listed(home):
    folder = write(home / 'vm/swapfile0', b's' * 4096).parent
    folder.chmod(0)
    try:
        assert devices.swap_bytes(str(folder)) is None
    finally:
        folder.chmod(0o700)
    (home / 'empty-vm').mkdir()
    assert devices.swap_bytes(str(home / 'empty-vm')) == 0


@unreadable_ok
def test_a_system_data_total_with_a_folder_it_could_not_read_is_partial(home):
    write(home / 'Library/Application Support/Notion/blob', b'n' * 40000)
    locked = write(home / 'Library/Application Support/Locked/secret', b'x' * 100).parent
    write(home / '.rustup/toolchains/stable/lib.a', b'r' * 30000)
    locked.chmod(0)
    try:
        items = {item['id']: item for item in scan(service_for(home))['report']['systemData']}
    finally:
        locked.chmod(0o700)
    assert items['app-data']['sizeBytes'] == 40000 and items['app-data']['partial'] is True
    assert items['toolchains']['partial'] is False  # read in full: not marked


def test_claude_sessions_moved_without_a_restore_record_say_so(home, monkeypatch):
    claude_project(home)
    service = service_for(home)
    status = scan(service)
    monkeypatch.setattr(engine, 'move_to_trash', lambda *args, **kwargs: False)  # moved; the record was not kept
    item = clean(service, status, in_group(status, 'claude-history'))['items'][0]
    assert item['status'] == 'moved'
    assert 'could not keep a restore record for 2 of them, so they cannot be put back' in item['message']


def test_an_emulator_whose_ini_moved_without_a_restore_record_says_so(home, monkeypatch):
    emulator(home)
    service = service_for(home)
    status = scan(service)
    monkeypatch.setattr(engine, 'move_to_trash', lambda path, *args, **kwargs: not str(path).endswith('.ini'))
    item = clean(service, status, in_group(status, 'android-emulators'))['items'][0]
    assert item['status'] == 'moved' and item['message'] == engine.UNRECORDED_TRASH_MESSAGE
