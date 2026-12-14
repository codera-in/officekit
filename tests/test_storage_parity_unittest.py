"""Storage cleaner parity: cache folders deleted at once, new groups, sync-state exclusion, old downloads,
the fast pass, the Space map tree and the shared Trash helper. Everything runs on a disposable fixture home."""
import os
import subprocess
import threading
import time
from types import SimpleNamespace

import pytest

from officekit.engines import engine_app_trash as trash
from officekit.engines import engine_storage_cleaner as engine
from officekit.engines import engine_storage_units as units
from officekit.engines.engine_app_trash import OpenFiles, lsof_snapshot, move_to_trash, parse_lsof, parse_mdls
from officekit.engines.engine_storage_cleaner import (
    PlanRequest, RevealRequest, ScanRequest, StorageCleaner, StorageReport, folder_recently_used,
    spotlight_last_used,
)
from officekit.engines.engine_trash_ledger import TrashLedger

OLD = 1_600_000_000
DAY = 86400


def write(path, content=b'x' * 5000, when=OLD):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    if when is not None:
        os.utime(path, (when, when))
    return path


@pytest.fixture
def home(tmp_path):
    root = tmp_path / 'home'
    (root / '.Trash').mkdir(parents=True)
    return root


def service_for(home, **options):
    service = StorageCleaner(native_token='secret', roots=[str(home)], home=str(home), platform='darwin', **options)
    service._tools = lambda: []
    service._open_snapshot = lambda: OpenFiles(())
    service._open_paths = lambda paths, chunk=100: set()
    return service


def scan(service, **options):
    job = service.submit(ScanRequest(**options), 'secret')
    service.wait(job['id'])
    return service.status(job['id'])


def by_unit(status, label):
    return next(item for item in status['report']['candidates'] if item['unit'] == label)


# ---- cache units -------------------------------------------------------------------------------------------------

def test_unit_specs_cover_xcode_browsers_logs_packages_and_skip_sync_state(home):
    library = home / 'Library'
    write(library / 'Developer/Xcode/DerivedData/MyApp-abcdefghijklmnopqrstuv/Build/x')
    write(library / 'Developer/Xcode/DerivedData/ModuleCache.noindex/x')
    write(library / 'Developer/Xcode/iOS DeviceSupport/17.4 (21E213)/Symbols/x')
    write(library / 'Developer/CoreSimulator/Caches/dyld/x')
    write(library / 'Application Support/Google/Chrome/Default/Cache/Cache_Data/x')
    write(library / 'Application Support/Google/Chrome/Profile 1/Code Cache/js/x')
    write(library / 'Application Support/Google/Chrome/Default/History')
    write(library / 'Application Support/Google/Chrome/GrShaderCache/x')
    write(library / 'Caches/com.apple.Safari/x')
    write(library / 'Caches/com.example.app/x')
    write(library / 'Caches/Homebrew/downloads/x')
    write(library / 'Caches/com.apple.bird/x')
    write(library / 'Caches/CloudKit/x')
    write(library / 'Caches/com.apple.nsurlsessiond/x')
    write(library / 'Caches/claude-cli-nodejs/x')
    write(library / 'Logs/DiagnosticReports/x.ips')
    write(home / '.npm/_cacache/x')
    specs = {label: (os.path.relpath(path, home), group) for path, group, label in units.unit_specs(str(home), 'darwin')}
    assert specs['DerivedData · MyApp'][1] == 'xcode'
    assert specs['DerivedData · shared caches'][1] == 'xcode'
    assert specs['iOS device support · 17.4 (21E213)'][1] == 'xcode'
    assert specs['Simulator caches'][1] == 'xcode'
    assert specs['Chrome · Profile 1'] == ('Library/Application Support/Google/Chrome/Profile 1/Code Cache', 'browser')
    assert specs['Safari'] == ('Library/Caches/com.apple.Safari', 'browser')
    assert specs['com.example.app'] == ('Library/Caches/com.example.app', 'app-caches')
    assert specs['Homebrew'][1] == specs['npm'][1] == 'package-caches'
    assert specs['Logs'] == ('Library/Logs', 'logs')
    every = [path for path, group, label in units.unit_specs(str(home), 'darwin')]
    for kept in ('com.apple.bird', 'CloudKit', 'com.apple.nsurlsessiond', 'claude-cli-nodejs', 'History'):
        assert not any(os.path.basename(path) == kept for path in every)
    # Chrome's Default profile and its shader cache are units too; History (personal) is never one.
    assert sum(1 for path in every if '/Google/Chrome/' in path) == 3
    assert units.unit_specs(str(home), 'linux') == [(str(home / '.npm/_cacache'), 'package-caches', 'npm')]


def test_distinct_drops_duplicates_links_and_nested_units(home):
    outer = home / 'outer'
    (outer / 'inner').mkdir(parents=True)
    alias = home / 'alias'
    alias.symlink_to(outer)
    specs = units._distinct([(str(outer), 'app-caches', 'outer'), (str(outer / 'inner'), 'app-caches', 'inner'),
                             (str(outer), 'browser', 'again'), (str(home / 'missing'), 'logs', 'missing')])
    assert specs == [(str(outer), 'app-caches', 'outer')]
    assert units._real_folder(str(alias)) is False


def test_measure_unit_counts_old_single_link_files_and_reports_fresh_ones(home):
    folder = home / 'unit'
    old = write(folder / 'a/old.bin')
    write(folder / 'fresh.bin', when=None)
    os.link(old, folder / 'linked.bin')
    (folder / 'link').symlink_to(old)
    now = time.time()
    result = units.measure_unit(str(folder), now)
    assert result['fileCount'] == 0  # the old file has two names now, so deleting one frees nothing
    assert result['freshCount'] == 1
    assert result['logicalBytes'] == 15000 and result['totalBytes'] >= 15000
    os.unlink(folder / 'linked.bin')
    result = units.measure_unit(str(folder), now)
    assert result['fileCount'] == 1 and result['sizeBytes'] >= 5000
    assert units.measure_unit(str(folder), now, limit=1)['truncated'] is True
    assert units.measure_unit(str(folder), now, cancelled=lambda: True)['truncated'] is True
    assert units.measure_unit(str(home / 'missing'), now)['totalBytes'] == 0
    assert units.measure_unit(str(old), now)['totalBytes'] == 0
    shared = set()
    os.link(old, folder / 'again.bin')
    first = units.measure_unit(str(folder), now, linked=shared)
    second = units.measure_unit(str(folder), now, linked=shared)
    assert first['logicalBytes'] == 10000 and second['logicalBytes'] == 5000


def test_purge_unit_deletes_old_files_and_keeps_fresh_open_and_linked_targets(home, tmp_path):
    folder = home / 'Library/Caches/com.example.app'
    old = write(folder / 'deep/nested/old.bin')
    write(folder / 'fresh.bin', when=None)
    held = write(folder / 'held.bin')
    outside = write(tmp_path / 'outside.txt', b'keep me')
    (folder / 'pointer').symlink_to(outside)
    expected = (folder.stat().st_dev, folder.stat().st_ino)
    tally = units.purge_unit(str(folder), expected, now=time.time(), open_files=OpenFiles([str(held)]))
    assert tally['removed'] == 2 and tally['keptFresh'] == 1 and tally['keptOpen'] == 1 and tally['failed'] == 0
    assert tally['freed'] >= 5000
    assert not old.exists() and not (folder / 'deep').exists()
    assert (folder / 'fresh.bin').exists() and held.exists() and folder.is_dir()
    assert outside.read_bytes() == b'keep me'  # a link is removed as a name; its target is never touched
    with pytest.raises(FileExistsError):
        units.purge_unit(str(folder), (0, 0), now=time.time(), open_files=OpenFiles(()))
    with pytest.raises(FileExistsError):
        units.purge_unit(str(home / 'missing'), expected, now=time.time(), open_files=OpenFiles(()))
    with pytest.raises(FileExistsError):
        units.purge_unit(str(folder), expected, now=time.time(), open_files=OpenFiles(()), uid=os.getuid() + 1)


def test_purge_unit_never_follows_a_folder_swapped_for_a_link(home, tmp_path, monkeypatch):
    folder = home / 'Library/Caches/com.example.app'
    write(folder / 'sub/old.bin')
    victim = write(tmp_path / 'victim/precious.txt', b'precious')
    expected = (folder.stat().st_dev, folder.stat().st_ino)
    original = os.stat

    def swap(name, *args, **kwargs):
        value = original(name, *args, **kwargs)
        if name == 'sub' and kwargs.get('dir_fd') is not None and (folder / 'sub').is_dir() \
                and not (folder / 'sub').is_symlink():
            os.rename(folder / 'sub', folder / 'moved')
            os.symlink(victim.parent, folder / 'sub')
        return value
    monkeypatch.setattr(units.os, 'stat', swap)
    tally = units.purge_unit(str(folder), expected, now=time.time(), open_files=OpenFiles(()))
    assert victim.read_bytes() == b'precious'
    assert tally['failed'] >= 1


def test_purge_unit_counts_failures_it_cannot_resolve(home, monkeypatch):
    folder = home / 'unit'
    write(folder / 'a.bin')
    expected = (folder.stat().st_dev, folder.stat().st_ino)
    monkeypatch.setattr(units, 'PURGE_DEPTH_LIMIT', -1)
    assert units.purge_unit(str(folder), expected, now=time.time(), open_files=OpenFiles(()))['failed'] == 1
    monkeypatch.setattr(units, 'PURGE_DEPTH_LIMIT', 256)
    original = os.unlink
    monkeypatch.setattr(units.os, 'unlink', lambda *args, **kwargs: (_ for _ in ()).throw(PermissionError()))
    assert units.purge_unit(str(folder), expected, now=time.time(), open_files=OpenFiles(()))['failed'] == 1
    monkeypatch.setattr(units.os, 'unlink', original)


# ---- scan: fast pass, groups, tree ------------------------------------------------------------------------------

def test_scan_offers_cache_folders_as_delete_units_ready_before_the_walk(home, monkeypatch):
    write(home / 'Library/Caches/com.example.app/blob')
    write(home / 'Library/Caches/com.apple.bird/state')
    write(home / 'Library/Logs/old.log')
    write(home / 'Library/Application Support/Google/Chrome/Default/Cache/data')
    service = service_for(home)
    observed = {}
    original = service._walk

    def walk(job, *args):
        observed['safeReady'] = job['safeReady']
        observed['phase'] = job['phase']
        observed['groups'] = dict(job['groups'])
        return original(job, *args)
    monkeypatch.setattr(service, '_walk', walk)
    status = scan(service)
    assert observed['safeReady'] is True and observed['phase'] == 'disk'
    assert set(observed['groups']) == {'app-caches', 'logs', 'browser'}
    assert status['phase'] == 'done' and status['safeReady'] is True
    app = by_unit(status, 'com.example.app')
    assert app['method'] == 'delete' and app['safe'] and app['group'] == 'app-caches' and app['fileCount'] == 1
    assert app['impact'].startswith('Deleted for good.')
    assert by_unit(status, 'Logs')['group'] == 'logs'
    assert by_unit(status, 'Chrome')['group'] == 'browser'
    assert not any('com.apple.bird' in item['path'] for item in status['report']['candidates'])
    StorageReport.model_validate(status['report'])


def test_a_unit_with_only_fresh_files_is_shown_but_not_eligible(home):
    write(home / 'Library/Caches/com.example.busy/blob', when=None)
    status = scan(service_for(home))
    unit = by_unit(status, 'com.example.busy')
    assert unit['eligible'] is False and unit['method'] == 'unsupported' and unit['freshCount'] == 1


def test_caches_are_counted_once_and_appear_in_the_space_map(home):
    write(home / 'Library/Caches/com.example.app/blob', b'c' * 7000)
    write(home / 'Documents/report.pdf', b'd' * 3000)
    os.link(home / 'Documents/report.pdf', home / 'Documents/copy.pdf')
    status = scan(service_for(home))
    report = status['report']
    assert report['logicalBytes'] == 10000
    root = report['tree'][0]
    assert root['path'] == str(home) and root['sizeBytes'] == 10000
    library = next(child for child in root['children'] if child['name'] == 'Library')
    assert library['category'] == 'caches' and library['cleanableBytes'] > 0
    documents = next(child for child in root['children'] if child['name'] == 'Documents')
    assert documents['category'] == 'documents' and documents['cleanableBytes'] == 0
    assert any(entry['path'] == str(home / 'Documents') for entry in report['largestFolders'])


def test_tree_keeps_twelve_children_and_folds_the_rest(home, monkeypatch):
    for index in range(15):
        write(home / f'folder-{index:02}/file', b'x' * (index + 1))
    report = scan(service_for(home))['report']
    children = report['tree'][0]['children']
    assert len(children) == engine.TREE_CHILDREN + 1
    rest = children[-1]
    assert rest['path'] is None and rest['name'] == '3 more' and rest['sizeBytes'] == 1 + 2 + 3
    monkeypatch.setattr(engine, 'TREE_NODE_LIMIT', 2)
    assert len(scan(service_for(home))['report']['tree'][0]['children']) == 1


def test_generated_project_folders_become_build_units(home):
    project = home / 'Projects/site'
    write(project / 'package.json', b'{}')
    write(project / 'node_modules/left-pad/index.js')
    status = scan(service_for(home))
    unit = by_unit(status, 'site')
    assert unit['group'] == 'build' and unit['method'] == 'delete' and unit['category'] == 'developer'
    assert unit['path'] == str(project / 'node_modules')


def test_assistant_caches_stay_file_by_file_trash_candidates(home):
    write(home / 'Library/Caches/claude-cli-nodejs/session.json')
    status = scan(service_for(home))
    item = next(item for item in status['report']['candidates'] if item['name'] == 'session.json')
    assert item['group'] == 'assistant' and item['method'] == 'trash'


# ---- old downloads ----------------------------------------------------------------------------------------------

def test_downloads_are_judged_as_top_level_items(home):
    downloads = home / 'Downloads'
    write(downloads / 'old.dmg')
    write(downloads / 'new.zip', when=None)
    write(downloads / 'old-folder/a.txt')
    write(downloads / 'mixed-folder/a.txt')
    write(downloads / 'mixed-folder/b.txt', when=None)
    write(downloads / '.DS_Store')
    for folder in ('old-folder', 'mixed-folder'):
        os.utime(downloads / folder, (OLD, OLD))
    status = scan(service_for(home), olderThanDays=30)
    names = sorted(item['name'] for item in status['report']['candidates'] if item['group'] == 'downloads')
    assert names == ['old-folder', 'old.dmg']
    folder = next(item for item in status['report']['candidates'] if item['name'] == 'old-folder')
    assert folder['sizeBytes'] == 5000 and folder['method'] == 'trash'
    # Files inside an offered Downloads folder are not offered again as duplicates.
    assert not any(item['path'].startswith(str(downloads / 'old-folder') + os.sep)
                   for item in status['report']['candidates'])


def test_a_download_opened_recently_in_spotlight_is_kept(home, monkeypatch):
    write(home / 'Downloads/opened.pdf')
    monkeypatch.setattr(engine, 'spotlight_last_used', lambda paths: {path: time.time() for path in paths})
    status = scan(service_for(home), olderThanDays=30)
    assert not any(item['group'] == 'downloads' for item in status['report']['candidates'])


def test_an_old_downloads_folder_moves_to_the_trash_whole(home):
    write(home / 'Downloads/old-folder/a.txt')
    os.utime(home / 'Downloads/old-folder', (OLD, OLD))
    service = service_for(home)
    status = scan(service, olderThanDays=30)
    folder = next(item for item in status['report']['candidates'] if item['name'] == 'old-folder')
    plan = service.plan(PlanRequest(scanId=status['id'], candidateIds=[folder['id']]))
    result = service.execute(plan['id'], 'secret')
    assert result['items'][0]['status'] == 'moved'
    assert not (home / 'Downloads/old-folder').exists()
    moved = [path for path in (home / '.Trash').iterdir() if path.name.endswith('old-folder')]
    assert len(moved) == 1 and (moved[0] / 'a.txt').exists()
    assert service.ledger.page(0, 10)['total'] == 1


def test_folder_recently_used_bounds(tmp_path):
    folder = tmp_path / 'folder'
    write(folder / 'a/b.txt')
    os.utime(folder / 'a', (OLD, OLD))  # a subfolder's own times count too
    device = folder.stat().st_dev
    assert folder_recently_used(str(folder), OLD + DAY, device) == (False, 5000)
    assert folder_recently_used(str(folder), OLD - DAY, device)[0] is True
    assert folder_recently_used(str(folder), OLD + DAY, device, limit=1)[0] is True
    assert folder_recently_used(str(tmp_path / 'missing'), OLD, device)[0] is True


def test_spotlight_dates_parse_and_fail_soft():
    assert parse_mdls('2024-01-02 03:04:05 +0000', 1) == [1704164645.0]
    assert parse_mdls('(null)\x002024-01-02 03:04:05 +0000', 2) == [None, 1704164645.0]
    assert parse_mdls('', 2) == [None, None]
    calls = []

    def runner(argv, **kwargs):
        calls.append(argv)
        assert kwargs['shell'] is False and argv[:5] == ['/usr/bin/mdls', '-raw', '-name', 'kMDItemLastUsedDate', '--']
        return SimpleNamespace(returncode=0, stdout=b'2024-01-02 03:04:05 +0000')
    assert spotlight_last_used(['/a'], runner=runner) == {'/a': 1704164645.0}
    assert spotlight_last_used(['/a'], runner=lambda *a, **k: SimpleNamespace(returncode=1, stdout=b'')) == {}

    def slow(*args, **kwargs):
        raise subprocess.TimeoutExpired('mdls', 10)
    assert spotlight_last_used(['/a'], runner=slow) == {}


# ---- plan and execute ---------------------------------------------------------------------------------------------

def test_deleting_a_cache_unit_frees_space_and_keeps_in_use_files(home):
    folder = home / 'Library/Caches/com.example.app'
    write(folder / 'old.bin', b'o' * 9000)
    held = write(folder / 'held.bin')
    write(folder / 'fresh.bin', when=None)
    service = service_for(home)
    service._open_snapshot = lambda: OpenFiles([str(held)])
    status = scan(service)
    unit = by_unit(status, 'com.example.app')
    plan = service.plan(PlanRequest(scanId=status['id'], candidateIds=[unit['id']]))
    assert 'deleted for good' in plan['impact']
    result = service.execute(plan['id'], 'secret')
    item = result['items'][0]
    assert item['status'] == 'deleted' and item['sizeBytes'] >= 9000
    assert item['message'] == 'Deleted · 2 files in use kept.'
    assert result['reclaimedBytes'] == item['sizeBytes'] and result['trashOccupancyIncreaseBytes'] == 0
    assert not (folder / 'old.bin').exists() and held.exists() and (folder / 'fresh.bin').exists()
    assert not list((home / '.Trash').iterdir())


def test_no_in_use_answer_means_nothing_is_deleted(home):
    write(home / 'Library/Caches/com.example.app/old.bin')
    service = service_for(home)

    def unavailable():
        raise ValueError('lsof failed')
    service._open_snapshot = unavailable
    status = scan(service)
    unit = by_unit(status, 'com.example.app')
    result = service.execute(service.plan(PlanRequest(scanId=status['id'], candidateIds=[unit['id']]))['id'], 'secret')
    assert result['items'][0] == {'id': unit['id'], 'status': 'skipped', 'sizeBytes': 0,
                                  'message': 'In-use check unavailable; nothing was deleted.'}
    assert (home / 'Library/Caches/com.example.app/old.bin').exists()


def test_purge_outcome_messages(home):
    service = service_for(home)
    item = {'id': 'u', 'path': str(home / 'unit')}
    tallies = iter([{'freed': 0, 'removed': 0, 'keptFresh': 1, 'keptOpen': 0, 'failed': 0},
                    {'freed': 0, 'removed': 0, 'keptFresh': 0, 'keptOpen': 0, 'failed': 0},
                    {'freed': 4096, 'removed': 1, 'keptFresh': 0, 'keptOpen': 1, 'failed': 2},
                    {'freed': 4096, 'removed': 3, 'keptFresh': 0, 'keptOpen': 0, 'failed': 0}])
    engine.purge_unit, original = (lambda *args, **kwargs: next(tallies)), engine.purge_unit
    try:
        assert service._purge_outcome(item, (0, 0), OpenFiles(()))['message'] == \
            'Kept: everything in it is in use or changed today.'
        assert service._purge_outcome(item, (0, 0), OpenFiles(()))['message'] == 'Nothing was left to delete.'
        assert service._purge_outcome(item, (0, 0), OpenFiles(()))['message'] == \
            'Deleted · 1 file in use kept · 2 could not be deleted.'
        assert service._purge_outcome(item, (0, 0), OpenFiles(()))['message'] == 'Deleted.'
    finally:
        engine.purge_unit = original


def test_a_unit_replaced_after_the_scan_is_skipped(home):
    folder = home / 'Library/Caches/com.example.app'
    write(folder / 'old.bin')
    service = service_for(home)
    status = scan(service)
    unit = by_unit(status, 'com.example.app')
    os.rename(folder, home / 'elsewhere')
    write(folder / 'new.bin')
    result = service.execute(service.plan(PlanRequest(scanId=status['id'], candidateIds=[unit['id']]))['id'], 'secret')
    assert result['items'][0]['status'] == 'skipped'
    assert (folder / 'new.bin').exists() and (home / 'elsewhere/old.bin').exists()


def test_caches_can_be_cleaned_while_the_disk_is_still_checked_but_files_cannot(home, monkeypatch):
    write(home / 'Library/Caches/com.example.app/old.bin')
    write(home / 'Downloads/old.dmg')
    service = service_for(home)
    release, reached = threading.Event(), threading.Event()
    original = service._walk

    def slow_walk(*args):
        reached.set()
        release.wait(10)
        return original(*args)
    monkeypatch.setattr(service, '_walk', slow_walk)
    job = service.submit(ScanRequest(olderThanDays=30), 'secret')
    assert reached.wait(10)
    try:
        candidates = {item['group']: item for item, signature in service.jobs[job['id']]['candidates'].values()}
        status = service.status(job['id'])
        assert status['state'] == 'running' and status['safeReady'] is True
        plan = service.plan(PlanRequest(scanId=job['id'], candidateIds=[candidates['app-caches']['id']]))
        assert plan['items'][0]['method'] == 'delete'
        with pytest.raises(RuntimeError, match='Wait for the check to finish'):
            service.plan(PlanRequest(scanId=job['id'], candidateIds=[candidates['downloads']['id']]))
    finally:
        release.set()
        service.wait(job['id'])
    service.jobs[job['id']]['safeReady'] = False
    service.jobs[job['id']]['state'] = 'running'
    with pytest.raises(ValueError, match='completed scan'):
        service.plan(PlanRequest(scanId=job['id'], candidateIds=[candidates['app-caches']['id']]))


def test_a_cache_folder_cleaned_while_the_check_runs_is_not_in_its_finished_report(home, monkeypatch):
    write(home / 'Library/Caches/com.example.app/old.bin', b'o' * 9000)
    write(home / 'Library/Caches/com.other.app/old.bin', b'o' * 9000)
    service = service_for(home)
    release, reached = threading.Event(), threading.Event()
    original = service._walk

    def slow_walk(*args):
        reached.set()
        release.wait(10)
        return original(*args)
    monkeypatch.setattr(service, '_walk', slow_walk)
    job = service.submit(ScanRequest(olderThanDays=30), 'secret')
    assert reached.wait(10)
    try:
        status = service.status(job['id'], True)
        cleaned = next(item for item in status['safeCandidates'] if item['name'] == 'com.example.app')
        plan = service.plan(PlanRequest(scanId=job['id'], candidateIds=[cleaned['id']]))
        assert service.execute(plan['id'], 'secret')['items'][0]['status'] == 'deleted'
        assert all(item['id'] != cleaned['id'] for item in service.status(job['id'], True)['safeCandidates'])
    finally:
        release.set()
        service.wait(job['id'])
    report = service.status(job['id'])['report']
    names = {item['name'] for item in report['candidates']}
    assert 'com.example.app' not in names and 'com.other.app' in names
    with pytest.raises(ValueError, match='unavailable'):
        service.plan(PlanRequest(scanId=job['id'], candidateIds=[cleaned['id']]))


def test_a_cache_unit_and_a_file_inside_it_cannot_share_a_plan(home):
    write(home / 'Library/Caches/claude-cli-nodejs/a.json')
    service = service_for(home)
    status = scan(service)
    job = service.jobs[status['id']]
    file_item = next(item for item, signature in job['candidates'].values() if item['name'] == 'a.json')
    unit = dict(file_item, id='unit', method='delete', path=str(home / 'Library/Caches/claude-cli-nodejs'))
    job['candidates']['unit'] = (unit, (0, 0, 0, 0, 0, 0))
    with pytest.raises(ValueError, match='complete cache'):
        service.plan(PlanRequest(scanId=status['id'], candidateIds=['unit', file_item['id']]))


def test_a_saved_check_keeps_a_cache_folder_whose_contents_changed(home):
    state = home / 'state.json'
    write(home / 'Library/Caches/com.example.app/old.bin')
    status = scan(service_for(home, state_path=str(state)))
    write(home / 'Library/Caches/com.example.app/new.bin')
    latest = service_for(home, state_path=str(state)).latest()
    assert latest['safeReady'] is True and latest['phase'] == 'done'
    assert [item['unit'] for item in latest['report']['candidates']] == ['com.example.app']
    assert latest['checkedAt'] == status['checkedAt']


# ---- reveal --------------------------------------------------------------------------------------------------------

def test_reveal_accepts_only_space_map_folders_from_this_scan(home):
    write(home / 'Documents/a.pdf')
    service = service_for(home)
    status = scan(service)
    assert service.reveal(status['id'], None, 'secret', str(home / 'Documents')) == {'path': str(home / 'Documents')}
    with pytest.raises(FileNotFoundError):
        service.reveal(status['id'], None, 'secret', '/etc')
    with pytest.raises(PermissionError):
        service.reveal(status['id'], None, 'wrong', str(home / 'Documents'))
    for body in ({}, {'candidateId': 'a', 'nodePath': '/x'}, {'nodePath': 'relative'}, {'nodePath': '/a\x00b'}):
        with pytest.raises(ValueError):
            RevealRequest.model_validate(body)


# ---- shared Trash helper ---------------------------------------------------------------------------------------

def test_open_files_match_exact_paths_and_folders():
    files = OpenFiles(['/a/b/c.txt', '/d', 'relative'])
    assert files.holds('/a/b/c.txt') and files.holds('/a/b') and files.holds('/a/') and '/d' in files
    assert not files.holds('/a/bc') and not files.holds('/e') and not files.holds('relative')
    assert parse_lsof('p12\nn/a/b\nfcwd\nn/c\nnot-a-path\n') == ['/a/b', '/c']


def test_lsof_snapshot_fails_closed(tmp_path):
    fake = tmp_path / 'lsof'
    fake.write_text('fixture')
    ok = SimpleNamespace(returncode=0, stdout=b'p1\nn' + str(fake).encode() + b'\n', stderr=b'')
    seen = {}

    def runner(argv, **kwargs):
        seen.update(argv=argv, shell=kwargs['shell'])
        return ok
    assert lsof_snapshot(str(fake), runner).holds(os.path.realpath(fake))
    assert seen == {'argv': [str(fake), '-Fn', '-w', '-u', str(os.getuid())], 'shell': False}
    assert not lsof_snapshot(str(fake), lambda *a, **k: SimpleNamespace(returncode=1, stdout=b'', stderr=b'')).holds('/x')
    for result in (SimpleNamespace(returncode=2, stdout=b'', stderr=b''),
                   SimpleNamespace(returncode=0, stdout=b'', stderr=b'warning')):
        with pytest.raises(ValueError):
            lsof_snapshot(str(fake), lambda *a, result=result, **k: result)

    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired('lsof', 30)
    with pytest.raises(ValueError):
        lsof_snapshot(str(fake), timeout)
    with pytest.raises(ValueError):
        lsof_snapshot(str(tmp_path / 'missing'), runner)


def test_move_to_trash_refuses_open_changed_and_special_items(home):
    ledger = TrashLedger(str(home / 'ledger.json'))
    folder = write(home / 'Downloads/folder/inner.txt').parent
    expected = trash.identity(folder.stat())
    with pytest.raises(ValueError):
        move_to_trash(str(folder), expected, home=str(home), ledger=ledger,
                      open_files=OpenFiles([str(folder / 'inner.txt')]), size=1)
    with pytest.raises(FileExistsError):
        move_to_trash(str(folder), (0,) * 6, home=str(home), ledger=ledger, open_files=OpenFiles(()), size=1)
    pipe = home / 'Downloads/pipe'
    os.mkfifo(pipe)
    with pytest.raises(ValueError):
        move_to_trash(str(pipe), trash.identity(pipe.stat()), home=str(home), ledger=ledger,
                      open_files=OpenFiles(()), size=0)
    assert move_to_trash(str(folder), expected, home=str(home), ledger=ledger, open_files=OpenFiles(()), size=5)
    assert ledger.page(0, 10)['records'][0]['size'] == 5
    with pytest.raises(FileNotFoundError):
        move_to_trash(str(pipe), (0,) * 6, home=str(home / 'nowhere'), ledger=ledger, open_files=OpenFiles(()), size=0)


def test_move_to_trash_reports_a_lost_record_and_rolls_back_a_failed_move(home):
    ledger = TrashLedger(str(home / 'ledger.json'))
    file = write(home / 'Downloads/a.txt')

    def broken(*args):
        raise OSError('ledger unavailable')
    ledger.add = broken
    assert move_to_trash(str(file), trash.identity(file.stat()), home=str(home), ledger=ledger,
                         open_files=OpenFiles(()), size=1) is False
    other = write(home / 'Downloads/b.txt')

    def refuse(*args):
        raise OSError('busy')
    with pytest.raises(OSError):
        move_to_trash(str(other), trash.identity(other.stat()), home=str(home), ledger=ledger,
                      open_files=OpenFiles(()), size=1, rename=refuse)
    assert other.exists()


def test_tree_size_counts_allocated_bytes_and_stops_at_the_limit(tmp_path):
    write(tmp_path / 'app/a', b'x' * 5000)
    write(tmp_path / 'app/b/c', b'x' * 100)
    size, count = trash.tree_size(str(tmp_path / 'app'), 100)
    assert count == 2 and size >= 5100
    assert trash.tree_size(str(tmp_path / 'app'), 1)[1] <= 1


# ---- branches that only failures reach ---------------------------------------------------------------------------

def test_a_saved_docker_prune_is_checked_again_before_it_is_planned(home):
    state = home / 'state.json'
    tool = {'id': 'docker', 'available': True, 'cleanupSupported': True, 'reason': 'Validated local tool cache.',
            'cachePath': 'unix:///fixture.sock', 'command': ['/bin/docker', 'builder', 'prune'], 'usage': [],
            'impact': 'Permanently prunes unused Docker build cache older than 7 days on this local daemon.'}
    service = service_for(home, state_path=str(state))
    service._tools = lambda: [tool]
    scan(service)
    restarted = service_for(home, state_path=str(state))
    latest = restarted.latest()
    candidate = next(item for item in latest['report']['candidates'] if item['method'] == 'tool')
    restarted._tool = lambda name: dict(tool)
    plan = restarted.plan(PlanRequest(scanId=latest['id'], candidateIds=[candidate['id']]))
    assert plan['items'][0]['method'] == 'tool'
    restarted._tool = lambda name: dict(tool, cleanupSupported=False)
    with pytest.raises(ValueError):
        restarted.plan(PlanRequest(scanId=latest['id'], candidateIds=[candidate['id']]))


def test_the_open_file_snapshot_comes_from_lsof(home, monkeypatch):
    monkeypatch.setattr(engine, 'lsof_snapshot', lambda: OpenFiles(['/x']))
    assert StorageCleaner(home=str(home), platform='darwin')._open_snapshot().holds('/x')


def test_cancelling_stops_the_downloads_pass_and_the_walk(home, monkeypatch):
    for index in range(3):
        write(home / f'Downloads/old-{index}.dmg')
    write(home / 'Documents/a.pdf')
    service = service_for(home)
    original = engine.spotlight_last_used

    def cancel_all(paths):
        for job in service.jobs.values():
            job['cancel'].set()
        return original(paths)
    monkeypatch.setattr(engine, 'spotlight_last_used', cancel_all)
    status = scan(service, olderThanDays=30)
    assert status['state'] == 'cancelled'
    assert not any(item['group'] == 'downloads' for item in (status['report'] or {}).get('candidates', []))


def test_a_cancel_during_a_folder_listing_stops_that_listing(home, monkeypatch):
    for index in range(5):
        write(home / f'file-{index}')
    service = service_for(home)
    original = service._children

    def children(folder, limit):
        result = original(folder, limit)
        for job in service.jobs.values():
            job['cancel'].set()
        return result
    monkeypatch.setattr(service, '_children', children)
    status = scan(service)
    assert status['state'] == 'cancelled'


def test_the_entry_limit_stops_the_walk_with_folders_still_queued(home):
    for index in range(30):
        write(home / f'folder-{index:02}/sub/file')
    service = service_for(home)
    service.max_entries = 40
    report = scan(service)['report']
    assert report['complete'] is False and report['entriesScanned'] <= 40


def test_purge_folder_failure_branches(home, monkeypatch):
    folder = home / 'unit'
    write(folder / 'sub/a.bin')
    write(folder / 'b.bin')
    (folder / 'pipe').parent.mkdir(exist_ok=True)
    os.mkfifo(folder / 'pipe')
    (folder / 'dangling').symlink_to(home / 'nowhere')
    expected = (folder.stat().st_dev, folder.stat().st_ino)
    now = time.time()
    real_listdir, real_stat, real_open, real_unlink, real_rmdir = os.listdir, os.stat, os.open, os.unlink, os.rmdir

    def run(**patches):
        for name, function in patches.items():
            monkeypatch.setattr(units.os, name, function)
        try:
            return units.purge_unit(str(folder), expected, now=now, open_files=OpenFiles(()))
        finally:
            for name, function in (('listdir', real_listdir), ('stat', real_stat), ('open', real_open),
                                   ('unlink', real_unlink), ('rmdir', real_rmdir)):
                monkeypatch.setattr(units.os, name, function)

    def no_list(descriptor):
        raise PermissionError()
    assert run(listdir=no_list)['failed'] == 1

    def gone(name, *args, **kwargs):
        if kwargs.get('dir_fd') is not None and name == 'b.bin':
            raise FileNotFoundError()
        if kwargs.get('dir_fd') is not None and name == 'pipe':
            raise PermissionError()
        return real_stat(name, *args, **kwargs)

    def link_refused(name, *args, **kwargs):
        if name == 'dangling':
            raise PermissionError()
        return real_unlink(name, *args, **kwargs)
    tally = run(stat=gone, unlink=link_refused)
    assert tally['failed'] == 2  # the unreadable pipe and the link that could not be removed
    assert (folder / 'b.bin').exists()

    def no_open(name, flags, *args, **kwargs):
        if name == 'sub':
            raise PermissionError()
        return real_open(name, flags, *args, **kwargs)
    write(folder / 'sub/a.bin')
    assert run(open=no_open)['failed'] == 1

    def other_device(name, *args, **kwargs):
        value = real_stat(name, *args, **kwargs)
        if name == 'sub' and kwargs.get('dir_fd') is not None:
            return SimpleNamespace(st_mode=value.st_mode, st_dev=-1, st_ino=value.st_ino)
        return value
    assert run(stat=other_device)['failed'] == 1
    write(folder / 'b.bin')

    def vanished(name, *args, **kwargs):
        if name == 'b.bin':
            raise FileNotFoundError()
        return real_unlink(name, *args, **kwargs)
    tally = run(unlink=vanished)
    assert tally['removed'] >= 1 and (folder / 'b.bin').exists()

    def stays(name, *args, **kwargs):
        raise OSError('not empty')
    write(folder / 'sub/c.bin')
    run(rmdir=stays)
    assert (folder / 'sub').is_dir()


def test_purge_keeps_files_owned_by_someone_else(home, monkeypatch):
    folder = home / 'unit'
    write(folder / 'a.bin')
    expected = (folder.stat().st_dev, folder.stat().st_ino)
    real_stat = os.stat

    def foreign(name, *args, **kwargs):
        value = real_stat(name, *args, **kwargs)
        if name == 'a.bin':
            return SimpleNamespace(st_mode=value.st_mode, st_dev=value.st_dev, st_ino=value.st_ino, st_uid=-2,
                                   st_mtime=value.st_mtime, st_nlink=1, st_size=value.st_size)
        return value
    monkeypatch.setattr(units.os, 'stat', foreign)
    tally = units.purge_unit(str(folder), expected, now=time.time(), open_files=OpenFiles(()))
    assert tally['failed'] == 1 and (folder / 'a.bin').exists()


def test_measure_skips_entries_it_cannot_read(home, monkeypatch):
    folder = home / 'unit'
    write(folder / 'a.bin')

    class Broken:
        name = path = 'x'

        def stat(self, **kwargs):
            raise PermissionError()

    class Listing:
        def __enter__(self):
            return iter([Broken()])

        def __exit__(self, *args):
            return False
    monkeypatch.setattr(units.os, 'scandir', lambda path: Listing())
    assert units.measure_unit(str(folder), time.time())['totalBytes'] == 0

    def refused(path):
        raise PermissionError()
    monkeypatch.setattr(units.os, 'scandir', refused)
    assert units.measure_unit(str(folder), time.time())['totalBytes'] == 0


def test_purge_skips_a_subfolder_replaced_between_stat_and_open(home, monkeypatch):
    folder = home / 'unit'
    write(folder / 'sub/a.bin')
    expected = (folder.stat().st_dev, folder.stat().st_ino)
    real_fstat = os.fstat
    calls = {'count': 0}

    def swapped(descriptor):
        value = real_fstat(descriptor)
        calls['count'] += 1
        if calls['count'] == 2:  # the first is the unit itself, the second the subfolder just opened
            return SimpleNamespace(st_dev=value.st_dev, st_ino=-1, st_uid=value.st_uid)
        return value
    monkeypatch.setattr(units.os, 'fstat', swapped)
    tally = units.purge_unit(str(folder), expected, now=time.time(), open_files=OpenFiles(()))
    assert tally['failed'] == 1 and (folder / 'sub/a.bin').exists()


def test_a_saved_check_with_a_malformed_identity_is_left_out(home):
    import json
    state = home / 'state.json'
    write(home / 'Library/Caches/com.example.app/old.bin')
    scan(service_for(home, state_path=str(state)))
    saved = json.loads(state.read_text())
    for marker in saved['private'].values():
        marker['identity'] = marker['identity'][:3]
    state.write_text(json.dumps(saved))
    assert service_for(home, state_path=str(state)).latest()['report']['candidates'] == []


def test_the_status_lists_cache_folders_only_when_asked_while_the_check_runs(home, monkeypatch):
    write(home / 'Library/Caches/com.example.app/old.bin')
    write(home / 'Downloads/old.dmg')
    service = service_for(home)
    release, reached = threading.Event(), threading.Event()
    original = service._walk

    def slow_walk(*args):
        reached.set()
        release.wait(10)
        return original(*args)
    monkeypatch.setattr(service, '_walk', slow_walk)
    job = service.submit(ScanRequest(olderThanDays=30), 'secret')
    assert reached.wait(10)
    try:
        assert service.status(job['id'])['safeCandidates'] == []
        early = service.status(job['id'], True)['safeCandidates']
        assert [item['unit'] for item in early] == ['com.example.app']
        assert all(item['method'] == 'delete' for item in early)
    finally:
        release.set()
        service.wait(job['id'])
    assert service.status(job['id'], True)['safeCandidates'] == []
