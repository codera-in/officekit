"""Applications engine: discovery, leftovers, orphans, plans and moves to Trash.

Synthetic Applications folders and home only; the real /Applications and ~/.Trash are never touched.
"""
import concurrent.futures
import errno
import os
import plistlib
import subprocess
from types import SimpleNamespace

import pytest
from pydantic import ValidationError

from officekit.engines import engine_applications as module
from officekit.engines.engine_app_trash import OpenFiles
from officekit.engines.engine_applications import (
    ApplicationRemovalPlanRequest, ApplicationReport, ApplicationRevealRequest, ApplicationScanRequest,
    ApplicationScanStatus, ApplicationsEngine, ApplicationRemovalPlan, ApplicationRemovalExecution, parse_mdls,
)
from officekit.engines.engine_trash_ledger import TrashLedger

TOKEN = 'native-grant'


class ImmediateExecutor:
    def submit(self, function, *args):
        future = concurrent.futures.Future()
        try:
            future.set_result(function(*args))
        except Exception as error:  # pragma: no cover - the engine catches its own failures
            future.set_exception(error)
        return future


class FakeRunner:
    def __init__(self):
        self.ps = ''
        self.mdls = None
        self.mdfind = ''
        self.fail = set()
        self.calls = []

    def __call__(self, argv, **options):
        self.calls.append((list(argv), options))
        assert options['shell'] is False and options['env'] == {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'C'}
        command = os.path.basename(argv[0])
        if command in self.fail:
            raise subprocess.TimeoutExpired(argv, options['timeout'])
        if command == 'ps':
            output = self.ps
        elif command == 'mdls':
            output = self.mdls(argv[4:]) if callable(self.mdls) else '\0'.join('(null)' for _ in argv[4:])
        elif command == 'mdfind':
            output = self.mdfind
        else:  # pragma: no cover
            raise AssertionError(argv)
        return SimpleNamespace(returncode=0, stdout=output.encode(), stderr=b'')


def make_app(folder, name, bundle_id, version='1.0', display=None, app_store=False, payload=b'x' * 5000):
    bundle = folder / f'{name}.app'
    (bundle / 'Contents' / 'MacOS').mkdir(parents=True)
    info = {'CFBundleIdentifier': bundle_id, 'CFBundleName': name}
    if version:
        info['CFBundleShortVersionString'] = version
    if display:
        info['CFBundleDisplayName'] = display
    (bundle / 'Contents' / 'Info.plist').write_bytes(plistlib.dumps(info))
    (bundle / 'Contents' / 'MacOS' / name).write_bytes(payload)
    if app_store:
        (bundle / 'Contents' / '_MASReceipt').mkdir()
        (bundle / 'Contents' / '_MASReceipt' / 'receipt').write_bytes(b'r')
    return bundle


@pytest.fixture
def tree(tmp_path):
    home = tmp_path / 'home'
    (home / '.Trash').mkdir(parents=True)
    library = home / 'Library'
    for folder in ('Application Support', 'Caches', 'Containers', 'Preferences/ByHost', 'Saved Application State',
                   'Logs', 'HTTPStorages', 'WebKit', 'Application Scripts', 'Cookies'):
        (library / folder).mkdir(parents=True)
    apps = tmp_path / 'Applications'
    apps.mkdir()
    return SimpleNamespace(root=tmp_path, home=home, library=library, apps=apps)


def engine_for(tree, runner=None, **options):
    clock = options.pop('clock', None)
    return ApplicationsEngine(native_token=TOKEN, home=str(tree.home), roots=[str(tree.apps)], platform='darwin',
                              runner=runner or FakeRunner(), executor=ImmediateExecutor(),
                              ledger=TrashLedger(str(tree.root / 'ledger.json')),
                              **({'clock': clock} if clock else {}), **options)


def scan(engine):
    status = engine.submit(ApplicationScanRequest(), TOKEN)
    result = engine.status(status['id'])
    ApplicationScanStatus.model_validate(result)
    assert result['state'] == 'ready', result
    return result['id'], result['report']


def by_name(report, name):
    return next(app for app in report['apps'] if app['name'] == name)


# Discovery

def test_discovery_finds_root_and_vendor_bundles_and_skips_links(tree):
    make_app(tree.apps, 'Editor', 'com.example.editor', display='Editor Pro')
    vendor = tree.apps / 'Vendor'
    vendor.mkdir()
    make_app(vendor, 'Tool', 'com.vendor.tool')
    make_app(vendor / 'Deeper', 'Hidden', 'com.vendor.hidden')
    elsewhere = tree.root / 'elsewhere'
    elsewhere.mkdir()
    make_app(elsewhere, 'Linked', 'com.example.linked')
    os.symlink(elsewhere / 'Linked.app', tree.apps / 'Linked.app')
    os.symlink(elsewhere, tree.apps / 'LinkedVendor')
    broken = tree.apps / 'NoId.app' / 'Contents'
    broken.mkdir(parents=True)
    (broken / 'Info.plist').write_bytes(plistlib.dumps({'CFBundleName': 'NoId'}))
    ignored, report = scan(engine_for(tree))
    ApplicationReport.model_validate(report)
    names = sorted(app['name'] for app in report['apps'])
    assert names == ['Editor Pro', 'Tool']
    editor = by_name(report, 'Editor Pro')
    assert editor['version'] == '1.0' and editor['bundleId'] == 'com.example.editor'
    assert editor['source'] == 'other' and editor['removable'] and editor['reason'] == ''
    assert editor['appBytes'] > 0 and editor['sizeBytes'] == editor['appBytes'] + editor['leftoverBytes']
    assert report['totalBytes'] == sum(app['sizeBytes'] for app in report['apps'])


def test_name_falls_back_to_the_bundle_stem_and_version_may_be_missing(tree):
    bundle = tree.apps / 'Plain.app' / 'Contents'
    bundle.mkdir(parents=True)
    (bundle / 'Info.plist').write_bytes(plistlib.dumps({'CFBundleIdentifier': 'com.example.plain'}))
    ignored, report = scan(engine_for(tree))
    assert report['apps'][0]['name'] == 'Plain' and report['apps'][0]['version'] is None


def test_app_store_source(tree):
    make_app(tree.apps, 'Store', 'com.example.store', app_store=True)
    ignored, report = scan(engine_for(tree))
    assert by_name(report, 'Store')['source'] == 'app-store'


def test_apple_apps_are_listed_but_not_removable(tree):
    make_app(tree.apps, 'Pages', 'com.apple.iWork.Pages')
    ignored, report = scan(engine_for(tree))
    pages = by_name(report, 'Pages')
    assert pages['apple'] and not pages['removable'] and pages['reason'] == 'Part of macOS'


def test_running_app_is_not_removable(tree):
    bundle = make_app(tree.apps, 'Busy', 'com.example.busy')
    make_app(tree.apps, 'Busy Helper', 'com.example.busyhelper')
    runner = FakeRunner()
    runner.ps = f'/sbin/launchd\n{bundle}/Contents/MacOS/Busy\n'
    ignored, report = scan(engine_for(tree, runner))
    busy = by_name(report, 'Busy')
    assert busy['running'] and not busy['removable'] and busy['reason'] == 'Quit it first'
    # A bundle whose path only starts with the same letters is not running.
    assert by_name(report, 'Busy Helper')['removable']


def test_ps_failure_fails_closed(tree):
    make_app(tree.apps, 'Quiet', 'com.example.quiet')
    runner = FakeRunner()
    runner.fail.add('ps')
    ignored, report = scan(engine_for(tree, runner))
    quiet = by_name(report, 'Quiet')
    assert quiet['running'] and not quiet['removable']
    assert quiet['reason'] == 'Could not check whether it is running'


def test_app_in_a_read_only_folder_needs_an_administrator(tree):
    vendor = tree.apps / 'Locked'
    vendor.mkdir()
    make_app(vendor, 'Guarded', 'com.example.guarded')
    os.chmod(vendor, 0o555)
    try:
        ignored, report = scan(engine_for(tree))
    finally:
        os.chmod(vendor, 0o755)
    guarded = by_name(report, 'Guarded')
    assert not guarded['removable'] and guarded['reason'] == 'Needs an administrator; drag it to the Trash in Finder'


def test_uninstaller_inside_the_bundle_or_in_the_vendor_folder(tree):
    inside = make_app(tree.apps, 'Suite', 'com.example.suite')
    (inside / 'Contents' / 'Resources' / 'Suite UNINSTALLER.app').mkdir(parents=True)
    vendor = tree.apps / 'Acme'
    vendor.mkdir()
    make_app(vendor, 'Acme', 'com.acme.app')
    (vendor / 'Uninstall Acme.app').mkdir()
    # A sibling uninstaller only counts inside a vendor folder, not loose in the root.
    make_app(tree.apps, 'Loose', 'com.example.loose')
    (tree.apps / 'Uninstall Something.app').mkdir()
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    for name, path in (('Suite', inside / 'Contents' / 'Resources' / 'Suite UNINSTALLER.app'),
                       ('Acme', vendor / 'Uninstall Acme.app')):
        app = by_name(report, name)
        assert app['uninstaller'] and not app['removable'] and app['reason'] == 'Use its own uninstaller'
        assert engine.uninstaller(scan_id, app['id'], TOKEN) == {'path': str(path)}
    loose = by_name(report, 'Loose')
    assert not loose['uninstaller'] and loose['removable']
    with pytest.raises(ValueError):
        engine.uninstaller(scan_id, loose['id'], TOKEN)
    with pytest.raises(ValueError):
        engine.uninstaller(scan_id, 'unknown', TOKEN)


# Leftovers

def test_leftovers_match_the_exact_bundle_id_only(tree):
    make_app(tree.apps, 'Notes', 'com.example.notes')
    lib = tree.library
    (lib / 'Application Support' / 'com.example.notes').mkdir()
    (lib / 'Application Support' / 'com.example.notes' / 'db').write_bytes(b'd' * 9000)
    (lib / 'Caches' / 'com.example.notes').mkdir()
    (lib / 'Containers' / 'com.example.notes').mkdir()
    (lib / 'Preferences' / 'com.example.notes.plist').write_bytes(b'p')
    (lib / 'Preferences' / 'ByHost' / 'com.example.notes.1234-ABCD.plist').write_bytes(b'p')
    (lib / 'Saved Application State' / 'com.example.notes.savedState').mkdir()
    (lib / 'Logs' / 'com.example.notes').mkdir()
    (lib / 'HTTPStorages' / 'com.example.notes').mkdir()
    (lib / 'HTTPStorages' / 'com.example.notes.binarycookies').write_bytes(b'c')
    (lib / 'WebKit' / 'com.example.notes').mkdir()
    (lib / 'Application Scripts' / 'com.example.notes').mkdir()
    (lib / 'Cookies' / 'com.example.notes.binarycookies').write_bytes(b'c')
    # Similar names are not this app's.
    (lib / 'Application Support' / 'com.example.notesplus').mkdir()
    (lib / 'Caches' / 'com.example.notes.helper').mkdir()
    (lib / 'Preferences' / 'com.example.notes.helper.plist').write_bytes(b'p')
    (lib / 'Preferences' / 'ByHost' / 'com.example.notes.helper.1234.plist').write_bytes(b'p')
    target = tree.root / 'target'
    target.mkdir()
    os.symlink(target, lib / 'Logs' / 'com.example.notes.ignored')
    os.rmdir(lib / 'WebKit' / 'com.example.notes')
    os.symlink(target, lib / 'WebKit' / 'com.example.notes')
    ignored, report = scan(engine_for(tree, spotlight=False))
    notes = by_name(report, 'Notes')
    paths = sorted(os.path.relpath(item['path'], lib) for item in notes['leftovers'])
    assert paths == sorted([
        'Application Support/com.example.notes', 'Caches/com.example.notes', 'Containers/com.example.notes',
        'Preferences/com.example.notes.plist', 'Preferences/ByHost/com.example.notes.1234-ABCD.plist',
        'Saved Application State/com.example.notes.savedState', 'Logs/com.example.notes',
        'HTTPStorages/com.example.notes', 'HTTPStorages/com.example.notes.binarycookies',
        'Application Scripts/com.example.notes', 'Cookies/com.example.notes.binarycookies'])
    kinds = {os.path.relpath(item['path'], lib): item['kind'] for item in notes['leftovers']}
    assert kinds['Saved Application State/com.example.notes.savedState'] == 'Saved State'
    assert kinds['Preferences/ByHost/com.example.notes.1234-ABCD.plist'] == 'Preferences'
    assert notes['leftoverBytes'] == sum(item['sizeBytes'] for item in notes['leftovers']) > 0
    assert notes['sizeBytes'] == notes['appBytes'] + notes['leftoverBytes']


def test_unsafe_bundle_ids_get_no_leftovers(tree):
    make_app(tree.apps, 'Odd', '../../Documents')
    (tree.home / 'Documents').mkdir()
    ignored, report = scan(engine_for(tree, spotlight=False))
    assert by_name(report, 'Odd')['leftovers'] == []


# Orphans

def write_installed(tree, *ids):
    folder = tree.root / 'spotlight'
    folder.mkdir(exist_ok=True)
    paths = [str(make_app(folder, f'Installed{index}', bundle_id)) for index, bundle_id in enumerate(ids)]
    return '\n'.join(paths) + '\n'


def test_orphans_are_reverse_dns_entries_of_no_installed_app(tree):
    make_app(tree.apps, 'Kept', 'com.kept.app')
    lib = tree.library
    for path in ('Application Support/com.gone.app', 'Caches/com.gone.app', 'Containers/com.gone.app',
                 'Saved Application State/com.gone.app.savedState', 'WebKit/com.gone.app', 'Logs/com.gone.app',
                 'HTTPStorages/com.gone.app',
                 'Caches/com.kept.app.helper',         # an installed id followed by '.'
                 'Caches/com.spot',                     # a prefix of an installed id: not reverse-DNS enough
                 'Caches/com.spot.suite',               # a prefix of an installed id followed by '.'
                 'Caches/com.spot.suite.app',           # equal to an installed id
                 'Caches/COM.SPOT.SUITE.APP.cache',     # case does not matter
                 'Caches/com.apple.Safari',             # Apple's
                 'Caches/Firefox', 'Caches/com.gone',   # not reverse-DNS
                 'Application Support/com.spot.suite.application'):  # not '<id>.' so it is a different app
        (lib / path).mkdir(parents=True)
    (lib / 'Preferences' / 'com.gone.app.plist').write_bytes(b'p')
    (lib / 'Preferences' / 'com.other.thing.list').write_bytes(b'p')
    (lib / 'Preferences' / 'systemgroup.com.apple.icloud.sharedsettings.plist').write_bytes(b'p')  # macOS's own
    (lib / 'HTTPStorages' / 'com.gone.app.binarycookies').write_bytes(b'c')
    group = lib / 'Group Containers' / 'group.com.gone.app'
    group.mkdir(parents=True)
    target = tree.root / 'link-target'
    target.mkdir()
    os.symlink(target, lib / 'Caches' / 'com.linked.app')
    runner = FakeRunner()
    runner.mdfind = write_installed(tree, 'com.spot.suite.app')
    ignored, report = scan(engine_for(tree, runner))
    assert report['spotlight'] is True
    ApplicationReport.model_validate(report)
    ids = sorted(orphan['bundleId'] for orphan in report['orphans'])
    assert ids == ['com.gone.app', 'com.spot.suite.application']
    gone = next(orphan for orphan in report['orphans'] if orphan['bundleId'] == 'com.gone.app')
    kinds = sorted(item['kind'] for item in gone['items'])
    assert kinds == ['Application Support', 'Caches', 'Containers', 'HTTPStorages', 'HTTPStorages', 'Logs',
                     'Preferences', 'Saved State', 'WebKit']
    assert report['orphanBytes'] == sum(orphan['sizeBytes'] for orphan in report['orphans'])
    mdfind = next(argv for argv, options in runner.calls if argv[0] == '/usr/bin/mdfind')
    assert mdfind == ['/usr/bin/mdfind', "kMDItemContentType == 'com.apple.application-bundle'"]


@pytest.mark.parametrize('failure', ['raises', 'empty'])
def test_spotlight_failure_offers_no_orphans(tree, failure):
    (tree.library / 'Caches' / 'com.gone.app').mkdir()
    runner = FakeRunner()
    if failure == 'raises':
        runner.fail.add('mdfind')
    ignored, report = scan(engine_for(tree, runner))
    assert report['spotlight'] is False and report['orphans'] == [] and report['orphanBytes'] == 0


def test_spotlight_off_runs_no_spotlight_commands(tree):
    make_app(tree.apps, 'One', 'com.example.one')
    (tree.library / 'Caches' / 'com.gone.app').mkdir()
    runner = FakeRunner()
    ignored, report = scan(engine_for(tree, runner, spotlight=False))
    assert report['spotlight'] is False and report['orphans'] == []
    assert [argv[0] for argv, options in runner.calls] == ['/bin/ps']


# Last used

def test_parse_mdls_values_and_nulls():
    assert parse_mdls('2026-12-01 10:00:00 +0000\0(null)', 2) == [1796119200.0, None]
    assert parse_mdls('2026-12-01 10:00:00 +0000\0(null)\0', 2) == [1796119200.0, None]
    assert parse_mdls('garbage\0(null)', 2) == [None, None]
    assert parse_mdls('2026-12-01 10:00:00 +0000', 2) == [None, None]


def test_last_used_is_read_in_batches_of_fifty_and_fails_open(tree):
    for index in range(55):
        make_app(tree.apps, f'App{index:02d}', f'com.example.app{index:02d}', payload=b'x')
    runner = FakeRunner()
    batches = []

    def mdls(paths):
        batches.append(len(paths))
        if len(batches) == 2:
            return 'not\0enough'
        return '\0'.join('2026-12-01 10:00:00 +0000' for _ in paths)

    runner.mdls = mdls
    ignored, report = scan(engine_for(tree, runner, spotlight=True))
    assert batches == [50, 5]
    call = next(argv for argv, options in runner.calls if argv[0] == '/usr/bin/mdls')
    assert call[:4] == ['/usr/bin/mdls', '-raw', '-name', 'kMDItemLastUsedDate']
    values = [app['lastUsedAt'] for app in report['apps']]
    assert values.count(1796119200.0) == 50 and values.count(None) == 5


def test_mdls_timeout_leaves_last_used_empty(tree):
    make_app(tree.apps, 'One', 'com.example.one')
    runner = FakeRunner()
    runner.fail.add('mdls')
    ignored, report = scan(engine_for(tree, runner))
    assert report['apps'][0]['lastUsedAt'] is None


# Requests and plans

def test_request_validation():
    with pytest.raises(ValidationError):
        ApplicationScanRequest.model_validate({'roots': ['/']})
    with pytest.raises(ValidationError):
        ApplicationRemovalPlanRequest.model_validate({'scanId': 's'})
    with pytest.raises(ValidationError):
        ApplicationRemovalPlanRequest.model_validate({'scanId': 's', 'appIds': ['a', 'a']})
    with pytest.raises(ValidationError):
        ApplicationRemovalPlanRequest.model_validate({'scanId': 's', 'appIds': ['a'], 'orphanIds': ['a']})
    with pytest.raises(ValidationError):
        ApplicationRemovalPlanRequest.model_validate({'scanId': 's', 'appIds': [str(n) for n in range(51)]})
    with pytest.raises(ValidationError):
        ApplicationRemovalPlanRequest.model_validate({'scanId': 's', 'appIds': ['']})
    with pytest.raises(ValidationError):
        ApplicationRemovalPlanRequest.model_validate({'scanId': 's', 'appIds': ['a'], 'paths': ['/x']})
    with pytest.raises(ValidationError):
        ApplicationRevealRequest.model_validate({'itemId': 7})
    assert ApplicationRemovalPlanRequest.model_validate({'scanId': 's', 'orphanIds': ['o']}).appIds == []


def test_plan_rejects_unready_unknown_and_unremovable(tree):
    make_app(tree.apps, 'Pages', 'com.apple.Pages')
    make_app(tree.apps, 'Free', 'com.example.free')
    engine = engine_for(tree)
    with pytest.raises(FileNotFoundError):
        engine.plan(ApplicationRemovalPlanRequest(scanId='missing', appIds=['a']))
    scan_id, report = scan(engine)
    engine.jobs[scan_id]['state'] = 'running'
    with pytest.raises(ValueError, match='completed'):
        engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[by_name(report, 'Free')['id']]))
    engine.jobs[scan_id]['state'] = 'ready'
    for request in ({'appIds': ['unknown']}, {'appIds': [by_name(report, 'Pages')['id']]}, {'orphanIds': ['unknown']}):
        with pytest.raises(ValueError):
            engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, **request))
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[by_name(report, 'Free')['id']]))
    ApplicationRemovalPlan.model_validate(plan)
    assert plan['apps'][0]['name'] == 'Free' and plan['estimatedBytes'] == by_name(report, 'Free')['sizeBytes']


def test_only_one_scan_runs_at_a_time(tree):
    engine = engine_for(tree)
    engine.executor = concurrent.futures.ThreadPoolExecutor(max_workers=1)
    gate = concurrent.futures.Future()
    engine.executor.submit(gate.result)
    first = engine.submit(ApplicationScanRequest(), TOKEN)
    try:
        with pytest.raises(RuntimeError):
            engine.submit(ApplicationScanRequest(), TOKEN)
    finally:
        gate.set_result(None)
    engine.wait(first['id'])
    assert engine.status(first['id'])['state'] == 'ready'


def test_scan_failure_is_reported(tree, monkeypatch):
    engine = engine_for(tree)
    monkeypatch.setattr(engine, '_scan', lambda: (_ for _ in ()).throw(OSError('boom')))
    status = engine.submit(ApplicationScanRequest(), TOKEN)
    result = engine.status(status['id'])
    assert result['state'] == 'failed' and result['report'] is None and 'boom' not in result['error']


def test_plan_is_single_use_and_expires(tree, monkeypatch):
    make_app(tree.apps, 'Free', 'com.example.free')
    now = [1000.0]
    engine = engine_for(tree, clock=lambda: now[0])
    monkeypatch.setattr(module, 'lsof_snapshot', lambda **options: OpenFiles([]))
    scan_id, report = scan(engine)
    request = ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']])
    plan = engine.plan(request)
    assert plan['expiresAt'] == 1300.0
    now[0] = 1300.0
    with pytest.raises(FileNotFoundError):
        engine.execute(plan['id'], TOKEN)
    now[0] = 1000.0
    with pytest.raises(FileNotFoundError):
        engine.execute(plan['id'], TOKEN)
    plan = engine.plan(request)
    engine.execute(plan['id'], TOKEN)
    with pytest.raises(FileNotFoundError):
        engine.execute(plan['id'], TOKEN)


def test_plan_queue_is_bounded(tree):
    make_app(tree.apps, 'Free', 'com.example.free')
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    request = ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']])
    for ignored in range(32):
        engine.plan(request)
    with pytest.raises(RuntimeError):
        engine.plan(request)


# Execution

@pytest.fixture
def no_open_files(monkeypatch):
    monkeypatch.setattr(module, 'lsof_snapshot', lambda **options: OpenFiles([]))


def notes_tree(tree):
    bundle = make_app(tree.apps, 'Notes', 'com.example.notes')
    support = tree.library / 'Application Support' / 'com.example.notes'
    support.mkdir()
    (support / 'db').write_bytes(b'd' * 4096)
    preferences = tree.library / 'Preferences' / 'com.example.notes.plist'
    preferences.write_bytes(b'prefs')
    return bundle, support, preferences


def trash_names(tree):
    return sorted(name.split('-', 5)[-1] for name in os.listdir(tree.home / '.Trash'))


def test_execute_moves_the_bundle_and_its_leftovers_and_records_them(tree, no_open_files):
    bundle, support, preferences = notes_tree(tree)
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    notes = report['apps'][0]
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[notes['id']]))
    result = engine.execute(plan['id'], TOKEN)
    ApplicationRemovalExecution.model_validate(result)
    assert [item['status'] for item in result['items']] == ['moved'] * 3
    assert result['items'][0]['path'] == str(bundle) and result['items'][0]['message'] == 'Moved to Trash.'
    assert result['movedBytes'] == plan['estimatedBytes'] == notes['sizeBytes']
    assert not bundle.exists() and not support.exists() and not preferences.exists()
    assert trash_names(tree) == ['Notes.app', 'com.example.notes', 'com.example.notes.plist']
    records = engine.ledger.page(0, 10)['records']
    assert sorted(record['original_name'] for record in records) == ['Notes.app', 'com.example.notes',
                                                                      'com.example.notes.plist']


def test_two_copies_of_one_app_share_no_leftovers_and_removing_one_keeps_the_other(tree, no_open_files):
    # The settings belong to whichever copy is still installed: neither copy may take them to the Trash.
    bundle, support, preferences = notes_tree(tree)
    (tree.apps / 'Old').mkdir()
    copy = make_app(tree.apps / 'Old', 'Notes', 'com.example.notes')
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    copies = [app for app in report['apps'] if app['bundleId'] == 'com.example.notes']
    assert len(copies) == 2 and all(app['leftovers'] == [] for app in copies)
    target = next(app for app in copies if app['path'] == str(copy))
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[target['id']]))
    result = engine.execute(plan['id'], TOKEN)
    assert [item['path'] for item in result['items']] == [str(copy)]
    assert not copy.exists() and bundle.exists() and support.exists() and preferences.exists()


def test_an_app_owned_by_another_user_needs_an_administrator(tree, monkeypatch):
    make_app(tree.apps, 'Shared', 'com.example.shared')
    real = module._lstat

    def other_owner(path):
        value = real(path)
        if value is None or not str(path).endswith('Shared.app'):
            return value
        return SimpleNamespace(st_mode=value.st_mode, st_dev=value.st_dev, st_ino=value.st_ino, st_size=value.st_size,
                               st_mtime=value.st_mtime, st_uid=os.getuid() + 1)
    monkeypatch.setattr(module, '_lstat', other_owner)
    ignored, report = scan(engine_for(tree))
    shared = by_name(report, 'Shared')
    assert not shared['removable'] and shared['reason'] == 'Needs an administrator; drag it to the Trash in Finder'


def test_execute_moves_orphan_items(tree, no_open_files):
    orphan = tree.library / 'Caches' / 'com.gone.app'
    orphan.mkdir()
    runner = FakeRunner()
    runner.mdfind = write_installed(tree, 'com.kept.app')
    engine = engine_for(tree, runner)
    scan_id, report = scan(engine)
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, orphanIds=[report['orphans'][0]['id']]))
    assert plan['orphanIds'] == [report['orphans'][0]['id']] and plan['apps'] == []
    result = engine.execute(plan['id'], TOKEN)
    assert [item['status'] for item in result['items']] == ['moved'] and not orphan.exists()


def test_a_ledger_failure_reports_not_restorable(tree, no_open_files, monkeypatch):
    bundle = make_app(tree.apps, 'Solo', 'com.example.solo')
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    monkeypatch.setattr(engine.ledger, 'add', lambda **fields: (_ for _ in ()).throw(OSError('full')))
    result = engine.execute(plan['id'], TOKEN)
    assert result['items'][0]['status'] == 'moved' and not bundle.exists()
    assert 'cannot be put back' in result['items'][0]['message']


def test_an_item_changed_after_the_plan_is_skipped(tree, no_open_files):
    bundle, support, preferences = notes_tree(tree)
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    preferences.write_bytes(b'changed preferences')
    result = engine.execute(plan['id'], TOKEN)
    statuses = {os.path.basename(item['path']): (item['status'], item['message']) for item in result['items']}
    assert statuses['Notes.app'][0] == 'moved'
    assert statuses['com.example.notes.plist'] == ('skipped', 'It changed since the check. Check again.')
    assert preferences.exists()


def test_a_replaced_bundle_keeps_its_leftovers(tree, no_open_files):
    bundle, support, preferences = notes_tree(tree)
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    os.rename(bundle, tree.root / 'Old.app')
    make_app(tree.apps, 'Notes', 'com.example.notes')
    result = engine.execute(plan['id'], TOKEN)
    assert [item['status'] for item in result['items']] == ['skipped'] * 3
    assert bundle.exists() and support.exists() and preferences.exists()
    assert result['movedBytes'] == 0


def test_lsof_failure_skips_everything(tree, monkeypatch):
    bundle, support, preferences = notes_tree(tree)

    def unavailable(**options):
        raise ValueError('In-use detection was inconclusive')

    monkeypatch.setattr(module, 'lsof_snapshot', unavailable)
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    result = engine.execute(plan['id'], TOKEN)
    assert {(item['status'], item['message']) for item in result['items']} == {
        ('skipped', 'In-use check unavailable; nothing was moved.')}
    assert len(result['items']) == 3 and result['movedBytes'] == 0
    assert bundle.exists() and support.exists() and preferences.exists() and trash_names(tree) == []


def test_open_files_are_skipped(tree, monkeypatch):
    bundle, support, preferences = notes_tree(tree)
    monkeypatch.setattr(module, 'lsof_snapshot', lambda **options: OpenFiles([str(support / 'db')]))
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    result = engine.execute(plan['id'], TOKEN)
    statuses = {os.path.basename(item['path']): item['status'] for item in result['items']}
    assert statuses == {'Notes.app': 'moved', 'com.example.notes': 'skipped', 'com.example.notes.plist': 'moved'}
    assert {item['reason'] for item in result['items'] if item['status'] == 'skipped'} == {'open'}
    assert support.exists()


@pytest.mark.parametrize('code, path_kind, reason, words', [
    (errno.EPERM, 'app', 'app-management', 'macOS did not let OfficeKit move this app'),
    (errno.EPERM, 'locked', 'locked', 'locked'),
    (errno.EACCES, 'app', 'admin', 'administrator'),
    (errno.EIO, 'app', 'failed', 'Could not be moved to Trash.'),
])
def test_an_app_macos_will_not_let_go_says_why_and_stays(tree, no_open_files, monkeypatch, code, path_kind, reason, words):
    bundle, support, preferences = notes_tree(tree)
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    monkeypatch.setattr(module, '_locked', lambda path: path_kind == 'locked')

    def refused(*arguments, **options):
        raise OSError(code, os.strerror(code))

    monkeypatch.setattr(module, 'move_to_trash', refused)
    result = engine.execute(plan['id'], TOKEN)
    app, *rest = result['items']
    assert app['status'] == 'failed' and app['reason'] == reason and words in app['message']
    assert {(item['status'], item['reason']) for item in rest} == {('skipped', 'kept')}
    assert result['movedBytes'] == 0
    assert bundle.exists() and support.exists() and preferences.exists() and trash_names(tree) == []


def test_removal_progress_names_the_app_and_lists_what_is_done(tree, monkeypatch):
    bundle, support, preferences = notes_tree(tree)
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    app_id = report['apps'][0]['id']
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[app_id]))
    with pytest.raises(FileNotFoundError):
        engine.execution_status(plan['id'])
    seen = []

    def snapshot(**options):
        seen.append(engine.execution_status(plan['id']))
        return OpenFiles([])

    monkeypatch.setattr(module, 'lsof_snapshot', snapshot)
    real = module.move_to_trash

    def move(*arguments, **options):
        seen.append(engine.execution_status(plan['id']))
        return real(*arguments, **options)

    monkeypatch.setattr(module, 'move_to_trash', move)
    result = engine.execute(plan['id'], TOKEN)
    assert seen[0] == {'id': plan['id'], 'state': 'running', 'phase': 'checking', 'done': 0, 'total': 3,
                       'movedBytes': 0, 'currentId': None, 'stopRequested': False, 'items': []}
    assert seen[1]['phase'] == 'working' and seen[1]['currentId'] == app_id
    assert [entry['done'] for entry in seen[1:]] == [0, 1, 2]
    status = engine.execution_status(plan['id'])
    assert status['state'] == 'finished' and status['done'] == 3 and status['movedBytes'] == result['movedBytes'] > 0
    assert [item['status'] for item in status['items']] == ['moved'] * 3 and 'path' not in status['items'][0]


def test_stop_keeps_the_items_after_the_one_being_moved_and_says_so(tree, no_open_files, monkeypatch):
    bundle, support, preferences = notes_tree(tree)
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    with pytest.raises(FileNotFoundError):
        engine.stop_execution(plan['id'])
    real = module.move_to_trash

    def move(*arguments, **options):
        assert engine.stop_execution(plan['id']) == {'id': plan['id'], 'stopRequested': True}
        return real(*arguments, **options)

    monkeypatch.setattr(module, 'move_to_trash', move)
    result = engine.execute(plan['id'], TOKEN)
    assert [(item['status'], item['reason']) for item in result['items']] == [
        ('moved', ''), ('skipped', 'stopped'), ('skipped', 'stopped')]
    assert result['movedBytes'] == result['items'][0]['sizeBytes'] > 0
    assert not bundle.exists() and support.exists() and preferences.exists()
    assert ApplicationRemovalExecution(**result) and engine.execution_status(plan['id'])['stopRequested'] is True


@pytest.mark.parametrize('ps_fails', [False, True])
def test_an_app_started_before_execution_is_skipped(tree, no_open_files, ps_fails):
    bundle, support, preferences = notes_tree(tree)
    runner = FakeRunner()
    engine = engine_for(tree, runner)
    scan_id, report = scan(engine)
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    if ps_fails:
        runner.fail.add('ps')
    else:
        runner.ps = f'{bundle}/Contents/MacOS/Notes\n'
    result = engine.execute(plan['id'], TOKEN)
    assert {(item['status'], item['message']) for item in result['items']} == {('skipped', 'Quit Notes first.')}
    assert bundle.exists() and support.exists()


def test_execute_needs_macos(tree):
    make_app(tree.apps, 'Free', 'com.example.free')
    engine = engine_for(tree)
    engine.platform = 'linux'
    scan_id, report = scan(engine)
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    with pytest.raises(PermissionError):
        engine.execute(plan['id'], TOKEN)


# Authorization, reveal and construction

@pytest.mark.parametrize('credential', [None, '', 'wrong', 7])
def test_native_authorization_is_required(tree, credential):
    engine = engine_for(tree)
    with pytest.raises(PermissionError):
        engine.submit(ApplicationScanRequest(), credential)
    scan_id, report = scan(engine)
    with pytest.raises(PermissionError):
        engine.execute('plan', credential)
    with pytest.raises(PermissionError):
        engine.reveal(scan_id, 'item', credential)
    with pytest.raises(PermissionError):
        engine.uninstaller(scan_id, 'app', credential)


def test_an_engine_without_a_token_refuses_everyone(tree):
    engine = engine_for(tree)
    engine.native_token = ''
    with pytest.raises(PermissionError):
        engine.submit(ApplicationScanRequest(), '')


def test_reveal_returns_only_paths_found_by_the_scan(tree):
    bundle, support, preferences = notes_tree(tree)
    (tree.library / 'Caches' / 'com.gone.app').mkdir()
    runner = FakeRunner()
    runner.mdfind = write_installed(tree, 'com.kept.app')
    engine = engine_for(tree, runner)
    scan_id, report = scan(engine)
    notes = report['apps'][0]
    assert engine.reveal(scan_id, notes['id'], TOKEN) == {'path': str(bundle)}
    leftover = next(item for item in notes['leftovers'] if item['path'] == str(support))
    assert engine.reveal(scan_id, leftover['id'], TOKEN) == {'path': str(support)}
    orphan = report['orphans'][0]
    assert engine.reveal(scan_id, orphan['id'], TOKEN) == {'path': orphan['items'][0]['path']}
    assert engine.reveal(scan_id, orphan['items'][0]['id'], TOKEN) == {'path': orphan['items'][0]['path']}
    for item_id in ('unknown', str(bundle)):
        with pytest.raises(ValueError):
            engine.reveal(scan_id, item_id, TOKEN)
    with pytest.raises(FileNotFoundError):
        engine.reveal('other-scan', notes['id'], TOKEN)


def test_default_construction_does_no_io(tmp_path, monkeypatch):
    monkeypatch.setattr(module.os, 'scandir', lambda *args: (_ for _ in ()).throw(AssertionError('I/O')))
    engine = ApplicationsEngine(home=str(tmp_path))
    assert engine._roots() == ['/Applications', str(tmp_path / 'Applications')]
    assert engine.ledger.path == str(tmp_path / 'Library' / 'Application Support' / 'OfficeKit' / 'trash-ledger.json')
    assert not os.path.exists(engine.ledger.path)
    assert isinstance(module.applications_engine, ApplicationsEngine)


# Review round 2

def test_a_fifo_in_place_of_info_plist_does_not_block_the_check(tree):
    import threading
    bundle = tree.apps / 'Pipe.app' / 'Contents'
    bundle.mkdir(parents=True)
    os.mkfifo(bundle / 'Info.plist')
    result = []
    reader = threading.Thread(target=lambda: result.append(module.read_info(str(tree.apps / 'Pipe.app'))), daemon=True)
    reader.start()
    reader.join(2)
    blocked = reader.is_alive()
    if blocked:  # unblock the stuck reader before failing
        os.close(os.open(bundle / 'Info.plist', os.O_WRONLY | os.O_NONBLOCK))
        reader.join(2)
    assert not blocked and result == [None]


def test_a_copy_outside_the_scanned_folders_keeps_the_shared_settings(tree, no_open_files):
    bundle, support, preferences = notes_tree(tree)
    downloads = tree.root / 'Downloads'
    downloads.mkdir()
    other = make_app(downloads, 'Notes', 'com.example.notes')
    runner = FakeRunner()
    runner.mdfind = f'{bundle}\n{other}\n'
    engine = engine_for(tree, runner)
    scan_id, report = scan(engine)
    notes = by_name(report, 'Notes')
    assert notes['leftovers'] == []
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[notes['id']]))
    result = engine.execute(plan['id'], TOKEN)
    assert [item['path'] for item in result['items']] == [str(bundle)]
    assert support.exists() and preferences.exists()


def test_a_single_copy_found_by_spotlight_keeps_its_leftovers(tree):
    bundle, support, preferences = notes_tree(tree)
    trashed = tree.home / '.Trash'
    make_app(trashed, 'Notes', 'com.example.notes')
    runner = FakeRunner()
    runner.mdfind = f'{bundle}\n{trashed / "Notes.app"}\n'
    ignored, report = scan(engine_for(tree, runner))
    paths = sorted(item['path'] for item in by_name(report, 'Notes')['leftovers'])
    assert paths == sorted([str(support), str(preferences)])


def replace(path):
    os.rename(path, str(path) + '.old')
    if str(path).endswith('.app'):
        make_app(path.parent, path.name[:-len('.app')], 'com.example.notes')
    elif path.suffix == '.plist':
        path.write_bytes(b'new prefs')
    else:
        path.mkdir()


@pytest.mark.parametrize('which', ['app', 'leftover'])
def test_an_app_or_leftover_replaced_before_the_plan_is_rejected(tree, which):
    bundle, support, preferences = notes_tree(tree)
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    replace(bundle if which == 'app' else preferences)
    with pytest.raises(module.ItemUnavailableError):
        engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    assert engine.plans == {}


def test_an_orphan_item_replaced_before_the_plan_is_rejected(tree):
    orphan = tree.library / 'Caches' / 'com.gone.app'
    orphan.mkdir()
    runner = FakeRunner()
    runner.mdfind = write_installed(tree, 'com.kept.app')
    engine = engine_for(tree, runner)
    scan_id, report = scan(engine)
    replace(orphan)
    with pytest.raises(module.ItemUnavailableError):
        engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, orphanIds=[report['orphans'][0]['id']]))


def test_an_edited_leftover_is_still_planned(tree):
    bundle, support, preferences = notes_tree(tree)
    engine = engine_for(tree)
    scan_id, report = scan(engine)
    (support / 'db').write_bytes(b'more data')
    preferences.write_bytes(b'edited prefs')
    plan = engine.plan(ApplicationRemovalPlanRequest(scanId=scan_id, appIds=[report['apps'][0]['id']]))
    assert len(engine.plans[plan['id']]['groups'][0]['entries']) == 3


def test_officekit_never_offers_to_remove_itself(tree):
    make_app(tree.apps, 'OfficeKit', 'app.officekit.desktop')
    ignored, report = scan(engine_for(tree))
    assert report['apps'][0]['removable'] is False and report['apps'][0]['reason'].startswith('This is OfficeKit')
