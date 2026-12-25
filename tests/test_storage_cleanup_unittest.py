"""Storage cleanup: cache folders deleted at once, new groups, sync-state exclusion, old downloads,
the fast pass, the Space map tree and the shared Trash helper. Everything runs on a disposable fixture home."""
import json
import os
import subprocess
import sys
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
# Writing a file sets its status-change time to now, and freshness counts that time, so these tests run three
# days ahead: a fixture file is old unless it is written at LATER.
LATER = time.time() + 3 * DAY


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


def service_for(home, **options):
    options.setdefault('clock', lambda: LATER)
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


# The real Trash move goes through macOS renameatx_np; the engine's platform='darwin' does not change the host libc.
native_trash = pytest.mark.skipif(sys.platform != 'darwin', reason='The native Trash move needs macOS')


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
    assert specs['Claude'] == ('Library/Caches/claude-cli-nodejs', 'assistant')
    for kept in ('com.apple.bird', 'CloudKit', 'com.apple.nsurlsessiond', 'History'):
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
    now = LATER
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
    tally = units.purge_unit(str(folder), expected, now=LATER, open_files=OpenFiles([str(held)]))
    assert tally['removed'] == 2 and tally['keptFresh'] == 1 and tally['keptOpen'] == 1 and tally['failed'] == 0
    assert tally['freed'] >= 5000
    assert not old.exists() and not (folder / 'deep').exists()
    assert (folder / 'fresh.bin').exists() and held.exists() and folder.is_dir()
    assert outside.read_bytes() == b'keep me'  # a link is removed as a name; its target is never touched
    with pytest.raises(FileExistsError):
        units.purge_unit(str(folder), (0, 0), now=LATER, open_files=OpenFiles(()))
    with pytest.raises(FileExistsError):
        units.purge_unit(str(home / 'missing'), expected, now=LATER, open_files=OpenFiles(()))
    with pytest.raises(FileExistsError):
        units.purge_unit(str(folder), expected, now=LATER, open_files=OpenFiles(()), uid=os.getuid() + 1)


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
    tally = units.purge_unit(str(folder), expected, now=LATER, open_files=OpenFiles(()))
    assert victim.read_bytes() == b'precious'
    assert tally['failed'] >= 1


PERSONAL_BROWSER_FILES = ('Cookies', 'Login Data', 'Bookmarks', 'History', 'Web Data', 'Preferences',
                          'Local Storage/leveldb/000003.log', 'IndexedDB/https_example.org_0/x', 'Extensions/abc/1.0/x',
                          'Sessions/Session_1', 'Favicons', 'Network/Cookies')


def test_browser_cookies_saved_logins_bookmarks_and_history_are_never_inside_a_unit(home):
    # PM-9: only the named cache folders of a browser profile are units, so a cleanup can never reach a login.
    library = home / 'Library'
    personal = []
    for relative, _ in units.CHROMIUM_USER_DATA:
        user_data = library / 'Application Support' / relative
        for profile in ('Default', 'Profile 2', 'Guest Profile'):
            write(user_data / profile / 'Cache/Cache_Data/x')
            write(user_data / profile / 'Service Worker/CacheStorage/x')
            personal += [write(user_data / profile / name) for name in PERSONAL_BROWSER_FILES]
            personal.append(write(user_data / profile / 'Service Worker/Database/x'))
        write(user_data / 'GrShaderCache/x')
        personal.append(write(user_data / 'Local State'))
    personal += [write(library / 'Safari' / name) for name in ('Bookmarks.plist', 'History.db', 'LocalStorage/x')]
    personal += [write(library / 'Cookies/Cookies.binarycookies')]
    personal += [write(library / 'Application Support/Firefox/Profiles/a.default' / name)
                 for name in ('cookies.sqlite', 'logins.json', 'key4.db', 'places.sqlite')]
    write(library / 'Caches/com.apple.Safari/x')
    write(library / 'Caches/Firefox/Profiles/a.default/cache2/x')
    specs = units.unit_specs(str(home), 'darwin')
    browser = [path for path, group, _ in specs if group == 'browser']
    assert len(browser) == len(units.CHROMIUM_USER_DATA) * 7 + 2  # 3 profiles × 2 caches + 1 shader cache, + Safari, Firefox
    cache_names = set(units.CHROMIUM_PROFILE_CACHES) | set(units.CHROMIUM_USER_DATA_CACHES)
    for path in browser:
        relative = os.path.relpath(path, home)
        assert relative.startswith('Library/Caches/') or any(relative.endswith('/' + name) for name in cache_names)
    for kept in personal:
        assert not any(str(kept) == path or str(kept).startswith(path + os.sep) for path, _, _ in specs), kept


def test_purge_unit_refuses_a_unit_path_that_is_a_link_to_the_real_folder(home, tmp_path, monkeypatch):
    # QA-4: the unit itself is opened without following a link, even when the link leads to the very folder checked.
    # The path check also refuses links; it is stepped over here so the no-follow open is proven on its own.
    monkeypatch.setattr(units, 'checked_path', lambda path: path)
    real = tmp_path / 'real-cache'
    kept = write(real / 'old.bin')
    link = home / 'Library/Caches/com.example.link'
    link.parent.mkdir(parents=True, exist_ok=True)
    link.symlink_to(real)
    expected = (real.stat().st_dev, real.stat().st_ino)
    with pytest.raises(FileExistsError):
        units.purge_unit(str(link), expected, now=LATER, open_files=OpenFiles(()))
    assert kept.exists()


def test_purge_unit_does_not_follow_a_swapped_subfolder_even_if_the_identity_check_were_fooled(home, tmp_path, monkeypatch):
    # QA-4: O_NOFOLLOW on each subfolder stops the swap on its own; fstat here lies that the link's target is the
    # subfolder that was listed, so only the no-follow open stands between the purge and the victim.
    folder = home / 'Library/Caches/com.example.app'
    write(folder / 'sub/old.bin')
    victim = write(tmp_path / 'victim/precious.txt', b'precious')
    victim_id = (victim.parent.stat().st_dev, victim.parent.stat().st_ino)
    expected = (folder.stat().st_dev, folder.stat().st_ino)
    listed = {}
    original_stat, original_fstat = os.stat, os.fstat

    def swap(name, *args, **kwargs):
        value = original_stat(name, *args, **kwargs)
        if name == 'sub' and kwargs.get('dir_fd') is not None and not (folder / 'sub').is_symlink():
            listed['sub'] = value
            os.rename(folder / 'sub', folder / 'moved')
            os.symlink(victim.parent, folder / 'sub')
        return value

    def lying_fstat(descriptor):
        value = original_fstat(descriptor)
        return listed['sub'] if 'sub' in listed and (value.st_dev, value.st_ino) == victim_id else value
    monkeypatch.setattr(units.os, 'stat', swap)
    monkeypatch.setattr(units.os, 'fstat', lying_fstat)
    tally = units.purge_unit(str(folder), expected, now=LATER, open_files=OpenFiles(()))
    assert victim.read_bytes() == b'precious'
    assert tally['failed'] >= 1


def test_purge_unit_counts_failures_it_cannot_resolve(home, monkeypatch):
    folder = home / 'unit'
    write(folder / 'a.bin')
    expected = (folder.stat().st_dev, folder.stat().st_ino)
    monkeypatch.setattr(units, 'PURGE_DEPTH_LIMIT', -1)
    assert units.purge_unit(str(folder), expected, now=LATER, open_files=OpenFiles(()))['failed'] == 1
    monkeypatch.setattr(units, 'PURGE_DEPTH_LIMIT', 256)
    original = os.unlink
    monkeypatch.setattr(units.os, 'unlink', lambda *args, **kwargs: (_ for _ in ()).throw(PermissionError()))
    assert units.purge_unit(str(folder), expected, now=LATER, open_files=OpenFiles(()))['failed'] == 1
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


@pytest.mark.parametrize('kept', ['.claude/projects/-Users-demo-repo/memory/MEMORY.md',
                                  '.claude/projects/-Users-demo-repo/session.jsonl',
                                  '.cursor/projects/repo/notes.md'])
def test_an_assistant_project_memory_is_never_inside_a_unit(home, kept):
    # CR-8: a project's memory sits beside its transcripts, so the projects folders are never units at all.
    write(home / '.claude/cache/x')
    write(home / '.cursor/cache/x')
    note = write(home / kept)
    specs = units.unit_specs(str(home), 'darwin')
    assert any(label == 'Claude' for _, _, label in specs)
    assert not any(str(note).startswith(path + os.sep) for path, _, _ in specs)


def test_assistant_caches_are_deleted_as_folders_and_their_settings_are_never_offered(home):
    # Owner decision 2026-12-15: AI assistant caches and history are deleted like other caches.
    write(home / 'Library/Caches/claude-cli-nodejs/session.json')
    write(home / '.claude/file-history/repo/edit.json')
    write(home / '.claude/projects/repo/memory/MEMORY.md')
    write(home / '.codex/sessions/2026/rollout.jsonl')
    write(home / '.cursor/cache/blob')
    for kept in ('.claude/settings.json', '.claude/.credentials.json', '.codex/auth.json', '.cursor/mcp.json'):
        write(home / kept)
    status = scan(service_for(home))
    found = {item['path'][len(str(home)) + 1:]: item for item in status['report']['candidates'] if item['group'] == 'assistant'}
    assert set(found) == {'Library/Caches/claude-cli-nodejs', '.claude/file-history', '.codex/sessions', '.cursor/cache'}
    assert all(item['method'] == 'delete' and item['safe'] for item in found.values())
    assert found['.claude/file-history']['unit'] == 'Claude' and found['.codex/sessions']['unit'] == 'Codex'
    assert 'cannot be resumed' in found['.codex/sessions']['impact']
    for kept in ('.claude/settings.json', '.claude/.credentials.json', '.codex/auth.json', '.cursor/mcp.json',
                 '.claude/projects/repo/memory/MEMORY.md'):
        assert not any(str(home / kept).startswith(item['path'] + os.sep) or item['path'] == str(home / kept)
                       for item in status['report']['candidates'])


# A literal list, not the engine's constant: dropping a name from the constant must fail this test (QA-1).
@pytest.mark.parametrize('folder', ['com.apple.bird', 'CloudKit', 'com.apple.cloudd', 'com.apple.nsurlsessiond',
                                    'com.apple.akd', 'FamilyCircle'])
def test_no_sync_state_folder_is_ever_offered(home, folder):
    # AC4: iCloud, CloudKit and Family Sharing state rebuilds slowly or not at all; nothing under it is a candidate.
    write(home / 'Library/Caches' / folder / 'state.db')
    write(home / 'Library/Caches' / folder / 'nested/blob.bin')
    write(home / 'Library/Caches' / folder / 'nested/blob copy.bin')  # same content: a duplicate pair
    status = scan(service_for(home), olderThanDays=30)
    under = str(home / 'Library/Caches' / folder)
    assert not [item for item in status['report']['candidates'] if item['path'] == under or item['path'].startswith(under + os.sep)]


def test_a_file_extracted_today_with_an_old_modified_time_is_kept(home):
    # Package tools keep an archive's modified time; the status-change time (set now by writing) says it is new.
    folder = home / 'Library/Caches/Homebrew'
    write(folder / 'downloads/bottle.tar.gz', when=OLD)
    service = service_for(home, clock=time.time)
    unit = by_unit(scan(service), 'Homebrew')
    assert unit['freshCount'] == 1 and unit['fileCount'] == 0
    expected = (folder.stat().st_dev, folder.stat().st_ino)
    tally = units.purge_unit(str(folder), expected, now=time.time(), open_files=OpenFiles(()))
    assert tally['keptFresh'] == 1 and tally['removed'] == 0
    assert (folder / 'downloads/bottle.tar.gz').exists()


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


def test_a_downloads_folder_with_one_recently_opened_file_is_kept(home):
    # AC5: opening a file sets only its access time; the folder is still in use.
    downloads = home / 'Downloads'
    opened = write(downloads / 'project/notes.txt')
    os.utime(opened, (LATER, OLD))
    os.utime(downloads / 'project', (OLD, OLD))
    status = scan(service_for(home), olderThanDays=30)
    assert not any(item['group'] == 'downloads' for item in status['report']['candidates'])


def test_a_download_added_recently_is_kept_even_with_an_old_modified_time():
    # A file copied into Downloads keeps its old modified time; its added (birth) time is new.
    value = SimpleNamespace(st_mtime=OLD, st_atime=OLD, st_birthtime=LATER)
    assert engine.touched_at(value) == LATER


def test_a_download_opened_recently_in_spotlight_is_kept(home, monkeypatch):
    write(home / 'Downloads/opened.pdf')
    monkeypatch.setattr(engine, 'spotlight_last_used', lambda paths: {path: time.time() for path in paths})
    status = scan(service_for(home), olderThanDays=30)
    assert not any(item['group'] == 'downloads' for item in status['report']['candidates'])


@native_trash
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


@pytest.mark.parametrize('answer', ['open inside', 'no answer'])
def test_a_downloads_folder_with_an_open_file_inside_is_kept(home, answer):
    # CR-3: lsof on the folder itself misses files open inside it; the user's snapshot covers the whole folder.
    inner = write(home / 'Downloads/old-folder/deep/a.txt')
    os.utime(home / 'Downloads/old-folder/deep', (OLD, OLD))
    os.utime(home / 'Downloads/old-folder', (OLD, OLD))
    service = service_for(home)
    status = scan(service, olderThanDays=30)
    folder = next(item for item in status['report']['candidates'] if item['name'] == 'old-folder')

    def no_answer():
        raise ValueError('In-use detection was inconclusive')
    service._open_snapshot = (lambda: OpenFiles([os.path.realpath(inner)])) if answer == 'open inside' else no_answer
    result = service.execute(service.plan(PlanRequest(scanId=status['id'], candidateIds=[folder['id']]))['id'], 'secret')
    assert result['items'][0]['status'] == 'skipped'
    assert inner.exists() and service.ledger.page(0, 10)['total'] == 0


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


def test_spotlight_batches_run_side_by_side_and_keep_each_path_with_its_own_date():
    # QA-6: batches overlap (a gate holds every worker until four have started), and a failed batch loses only itself.
    paths = [f'/d/{index}' for index in range(engine.SPOTLIGHT_BATCH * 5 + 3)]
    started = threading.Barrier(engine.SPOTLIGHT_WORKERS, timeout=5)

    def runner(argv, **kwargs):
        batch = argv[5:]
        if batch[0] == paths[0] or batch[0] == paths[engine.SPOTLIGHT_BATCH * 3]:
            started.wait()
        if batch[0] == paths[engine.SPOTLIGHT_BATCH]:
            started.wait()
            return SimpleNamespace(returncode=1, stdout=b'')
        if batch[0] == paths[engine.SPOTLIGHT_BATCH * 2]:
            started.wait()
        stamps = [f'2024-01-02 03:04:{int(path.rsplit("/", 1)[1]) % 60:02d} +0000' for path in batch]
        return SimpleNamespace(returncode=0, stdout='\x00'.join(stamps).encode())
    found = spotlight_last_used(paths, runner=runner)
    failed = set(paths[engine.SPOTLIGHT_BATCH:engine.SPOTLIGHT_BATCH * 2])
    assert set(found) == set(paths) - failed
    assert all(found[path] == 1704164640.0 + int(path.rsplit('/', 1)[1]) % 60 for path in found)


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
    assert item['message'] == 'Deleted · 1 file in use kept · 1 changed today kept.'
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
    # Not ready yet is "wait and retry" (409), not an invalid selection (422).
    with pytest.raises(engine.ScanStillRunningError, match='completed scan'):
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
    # The Space map no longer counts the freed folder as "can be freed" (CR-4).

    def find(nodes, path):
        for node in nodes:
            if node['path'] == path:
                return node
            found = find(node['children'], path)
            if found:
                return found
    caches = find(report['tree'], str(home / 'Library/Caches'))
    # Before the cleanup both folders were freeable, which capped "can be freed" at the whole Caches folder.
    assert 0 < caches['cleanableBytes'] < caches['sizeBytes']
    assert find(report['tree'], str(home / 'Library/Caches/com.other.app'))['cleanableBytes'] > 0
    assert find(report['tree'], str(home / 'Library/Caches/com.example.app'))['cleanableBytes'] == 0
    with pytest.raises(ValueError, match='unavailable'):
        service.plan(PlanRequest(scanId=job['id'], candidateIds=[cleaned['id']]))


def test_a_cache_unit_and_a_file_inside_it_cannot_share_a_plan(home):
    write(home / 'Downloads/a.json')
    service = service_for(home)
    status = scan(service, olderThanDays=30)
    job = service.jobs[status['id']]
    file_item = next(item for item, signature in job['candidates'].values() if item['name'] == 'a.json')
    unit = dict(file_item, id='unit', method='delete', path=str(home / 'Downloads'))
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
    assert seen == {'argv': [str(fake), '-n', '-P', '-Fn', '-w', '-u', str(os.getuid())], 'shell': False}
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


def test_move_to_trash_refuses_a_link_even_when_its_own_identity_matches(home, tmp_path, monkeypatch):
    # QA-5: the link check stands on its own; the path check is stepped over and the expected identity is the link's.
    monkeypatch.setattr(trash, 'checked_path', lambda path: path)
    target = write(tmp_path / 'outside/precious.txt', b'precious')
    link = home / 'Downloads/link.txt'
    link.parent.mkdir(parents=True, exist_ok=True)
    link.symlink_to(target)
    ledger = TrashLedger(str(home / 'ledger.json'))
    with pytest.raises(FileExistsError):
        move_to_trash(str(link), trash.identity(os.lstat(link)), home=str(home), ledger=ledger,
                      open_files=OpenFiles(()), size=1)
    assert link.is_symlink() and target.read_bytes() == b'precious'


@native_trash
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


@native_trash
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
    # The limit holds inside one wide folder too, not only between folders.
    for index in range(3):
        write(tmp_path / f'flat/{index}', b'x' * 100)
    assert trash.tree_size(str(tmp_path / 'flat'), 1)[1] == 1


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
    now = LATER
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
    tally = units.purge_unit(str(folder), expected, now=LATER, open_files=OpenFiles(()))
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
    assert units.measure_unit(str(folder), LATER)['totalBytes'] == 0

    def refused(path):
        raise PermissionError()
    monkeypatch.setattr(units.os, 'scandir', refused)
    assert units.measure_unit(str(folder), LATER)['totalBytes'] == 0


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
    tally = units.purge_unit(str(folder), expected, now=LATER, open_files=OpenFiles(()))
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


# ---- PR 71 review: skipped folders, identities, Downloads limits, in-use freshness, protected descendants -----------

def offered_paths(status):
    return {item['path'] for item in status['report']['candidates'] if item['eligible']}


def test_a_cache_folder_holding_a_skipped_folder_is_not_offered(home):
    folder = home / 'Library/Caches/com.example.app'
    write(folder / 'keep/old.bin')
    write(folder / 'other.bin')
    status = scan(service_for(home), skipFolders=[str(folder / 'keep')])
    assert str(folder) not in offered_paths(status)


def test_a_generated_folder_holding_a_skipped_folder_is_not_offered(home):
    project = home / 'Projects/site'
    write(project / 'package.json', b'{}')
    write(project / 'node_modules/left-pad/index.js')
    write(project / 'node_modules/keep/index.js')
    status = scan(service_for(home), skipFolders=[str(project / 'node_modules/keep')])
    assert str(project / 'node_modules') not in offered_paths(status)


def test_a_downloads_folder_holding_a_skipped_folder_is_not_offered(home):
    downloads = home / 'Downloads'
    write(downloads / 'old-folder/keep/a.txt')
    for folder in ('old-folder/keep', 'old-folder'):
        os.utime(downloads / folder, (OLD, OLD))
    status = scan(service_for(home), olderThanDays=30, skipFolders=[str(downloads / 'old-folder/keep')])
    assert str(downloads / 'old-folder') not in offered_paths(status)


def test_a_cache_folder_replaced_after_it_was_measured_is_not_offered(home, monkeypatch):
    folder = home / 'Library/Caches/com.example.app'
    write(folder / 'old.bin', b'o' * 9000)
    original = engine.measure_unit

    def measure_then_swap(path, *args, **kwargs):
        result = original(path, *args, **kwargs)
        if path == str(folder):
            os.rename(folder, home / 'measured')
            write(folder / 'other.bin')
        return result
    monkeypatch.setattr(engine, 'measure_unit', measure_then_swap)
    status = scan(service_for(home))
    assert not any(item['path'] == str(folder) and item['method'] == 'delete' for item in status['report']['candidates'])


def test_a_generated_folder_outside_home_is_reported_but_never_deleted(home, tmp_path):
    external = tmp_path / 'external'
    write(external / 'site/package.json', b'{}')
    modules = external / 'site/node_modules'
    write(modules / 'left-pad/index.js')
    service = service_for(home)
    service.roots = [str(home), str(external)]
    status = scan(service)
    unit = next(item for item in status['report']['candidates'] if item['path'] == str(modules))
    assert unit['eligible'] is False and unit['method'] == 'unsupported' and unit['sizeBytes'] > 0
    # Checked again where the purge runs: a candidate outside home is never emptied.
    outcome = service._purge_outcome({'id': 'u', 'path': str(modules)}, (modules.stat().st_dev, modules.stat().st_ino),
                                     OpenFiles(()))
    assert outcome['status'] == 'skipped' and (modules / 'left-pad/index.js').exists()


def test_the_downloads_pass_stops_at_the_scan_deadline(home, monkeypatch):
    for index in range(3):
        write(home / f'Downloads/old-{index}.dmg')
    calls = []
    monkeypatch.setattr(engine, 'spotlight_last_used', lambda paths: calls.append(paths) or {})
    service = service_for(home)
    service.max_seconds = 0
    status = scan(service, olderThanDays=30)
    assert calls == []
    assert not any(item['group'] == 'downloads' for item in status['report']['candidates'])


def test_the_downloads_pass_asks_spotlight_a_bounded_window_at_a_time(home, monkeypatch):
    window = engine.SPOTLIGHT_BATCH * engine.SPOTLIGHT_WORKERS
    for index in range(window * 2 + 1):
        write(home / f'Downloads/old-{index:04}.dmg', b'x')
    service = service_for(home)
    calls = []

    def cancel_after_first(paths):
        calls.append(len(paths))
        for job in service.jobs.values():
            job['cancel'].set()
        return {}
    monkeypatch.setattr(engine, 'spotlight_last_used', cancel_after_first)
    scan(service, olderThanDays=30)
    assert calls == [window]


def test_folder_recently_used_treats_a_stop_as_recent(tmp_path):
    folder = tmp_path / 'folder'
    write(folder / 'a.txt')
    assert folder_recently_used(str(folder), OLD + DAY, folder.stat().st_dev, stop=lambda: True)[0] is True


def test_a_generated_folder_inside_downloads_is_never_a_delete_candidate(home):
    downloads = home / 'Downloads'
    write(downloads / 'project/Cargo.toml', b'[package]')
    write(downloads / 'project/target/debug/app')
    for folder in ('project/target/debug', 'project/target', 'project'):
        os.utime(downloads / folder, (OLD, OLD))
    status = scan(service_for(home), olderThanDays=30)
    candidates = status['report']['candidates']
    assert not any(item['group'] == 'build' for item in candidates)
    assert any(item['path'] == str(downloads / 'project') and item['method'] == 'trash' for item in candidates)


def test_the_in_use_snapshot_is_refreshed_before_each_cache_folder(home, monkeypatch):
    write(home / 'Library/Caches/com.first.app/old.bin')
    held = write(home / 'Library/Caches/com.second.app/old.bin')
    monkeypatch.setattr(engine, 'OPEN_SNAPSHOT_MAX_AGE_SECONDS', 0, raising=False)
    service = service_for(home)
    status = scan(service)
    answers = iter([OpenFiles(()), OpenFiles([str(held)])])
    service._open_snapshot = lambda: next(answers)
    ids = [by_unit(status, 'com.first.app')['id'], by_unit(status, 'com.second.app')['id']]
    result = service.execute(service.plan(PlanRequest(scanId=status['id'], candidateIds=ids))['id'], 'secret')
    assert result['items'][0]['status'] == 'deleted'
    assert held.exists()  # opened after the first snapshot, seen by the second


def test_a_downloads_folder_changed_after_the_scan_is_kept(home):
    write(home / 'Downloads/old-folder/a.txt')
    os.utime(home / 'Downloads/old-folder', (OLD, OLD))
    service = service_for(home)
    status = scan(service, olderThanDays=30)
    folder = next(item for item in status['report']['candidates'] if item['name'] == 'old-folder')
    saved = write(home / 'Downloads/old-folder/deep/new.txt', when=None)
    os.utime(home / 'Downloads/old-folder/deep', (OLD, OLD))
    os.utime(home / 'Downloads/old-folder', (OLD, OLD))
    result = service.execute(service.plan(PlanRequest(scanId=status['id'], candidateIds=[folder['id']]))['id'], 'secret')
    assert result['items'][0]['status'] == 'skipped'
    assert saved.exists() and service.ledger.page(0, 10)['total'] == 0


def test_a_protected_folder_inside_a_unit_is_neither_counted_nor_deleted(home):
    folder = home / 'Projects/site/node_modules'
    write(folder / 'dep/index.js')
    kept = write(folder / 'dep/.git/objects/pack.bin')
    measured = units.measure_unit(str(folder), LATER)
    assert measured['logicalBytes'] == 5000
    tally = units.purge_unit(str(folder), (folder.stat().st_dev, folder.stat().st_ino), now=LATER,
                             open_files=OpenFiles(()))
    assert tally['removed'] == 1 and not (folder / 'dep/index.js').exists()
    assert kept.exists()


def test_a_file_replaced_between_its_check_and_its_unlink_is_kept(home):
    folder = home / 'unit'
    target = write(folder / 'old.bin')

    class ReplacesTheFile(OpenFiles):
        def holds(self, path):
            if path.endswith('old.bin'):
                os.unlink(target)
                write(target, b'new', when=None)
            return False
    tally = units.purge_unit(str(folder), (folder.stat().st_dev, folder.stat().st_ino), now=LATER,
                             open_files=ReplacesTheFile(()))
    assert target.read_bytes() == b'new' and tally['removed'] == 0


def test_a_unit_purge_stops_at_its_budget_and_on_a_stop_request(home):
    folder = home / 'unit'
    for index in range(5):
        write(folder / f'{index}.bin')
    expected = (folder.stat().st_dev, folder.stat().st_ino)
    tally = units.purge_unit(str(folder), expected, now=LATER, open_files=OpenFiles(()), limit=2)
    assert tally['truncated'] is True and tally['removed'] == 2
    tally = units.purge_unit(str(folder), expected, now=LATER, open_files=OpenFiles(()), stopped=lambda: True)
    assert tally['truncated'] is True and tally['removed'] == 0


def test_a_partly_failed_cache_folder_stays_available_to_retry(home, monkeypatch):
    write(home / 'Library/Caches/com.example.app/old.bin', b'o' * 9000)
    service = service_for(home)
    status = scan(service)
    unit = by_unit(status, 'com.example.app')
    before = unit['sizeBytes']
    monkeypatch.setattr(engine, 'purge_unit', lambda *args, **kwargs: {
        'freed': 4096, 'removed': 1, 'keptFresh': 0, 'keptOpen': 0, 'failed': 1})
    result = service.execute(service.plan(PlanRequest(scanId=status['id'], candidateIds=[unit['id']]))['id'], 'secret')
    assert result['items'][0]['status'] == 'deleted'
    again = service.plan(PlanRequest(scanId=status['id'], candidateIds=[unit['id']]))
    assert again['items'][0]['sizeBytes'] == max(0, before - 4096)
    assert service.status(status['id'])['candidateBytes'] == max(0, before - 4096)


def test_a_plan_with_a_docker_prune_says_it_is_permanent(home):
    tool = {'id': 'docker', 'available': True, 'cleanupSupported': True, 'reason': 'Validated local tool cache.',
            'cachePath': 'unix:///fixture.sock', 'command': ['/bin/docker', 'builder', 'prune'], 'usage': [],
            'impact': 'Permanently prunes unused Docker build cache older than 7 days on this local daemon.'}
    service = service_for(home)
    service._tools = lambda: [tool]
    status = scan(service)
    candidate = next(item for item in status['report']['candidates'] if item['method'] == 'tool')
    impact = service.plan(PlanRequest(scanId=status['id'], candidateIds=[candidate['id']]))['impact']
    assert 'Docker' in impact and 'for good' in impact


def test_a_plan_before_the_cache_folders_are_measured_is_a_wait(home):
    service = service_for(home)
    service.jobs['early'] = {'id': 'early', 'state': 'running', 'created': LATER, 'safeReady': False, 'candidates': {}}
    with pytest.raises(engine.ScanStillRunningError):
        service.plan(PlanRequest(scanId='early', candidateIds=['x']))


def test_the_live_count_leaves_out_a_folder_cleaned_during_the_check(home, monkeypatch):
    write(home / 'Library/Caches/com.example.app/old.bin', b'o' * 9000)
    write(home / 'Downloads/old.dmg')
    service = service_for(home)
    release, reached = threading.Event(), threading.Event()
    original = service._downloads_items

    def slow_downloads(*args):
        reached.set()
        release.wait(10)
        return original(*args)
    monkeypatch.setattr(service, '_downloads_items', slow_downloads)
    job = service.submit(ScanRequest(olderThanDays=30), 'secret')
    assert reached.wait(10)
    try:
        cleaned = service.status(job['id'], True)['safeCandidates'][0]
        plan = service.plan(PlanRequest(scanId=job['id'], candidateIds=[cleaned['id']]))
        assert service.execute(plan['id'], 'secret')['items'][0]['status'] == 'deleted'
    finally:
        release.set()
        service.wait(job['id'])
    status = service.status(job['id'])
    assert status['candidateCount'] == len(status['report']['candidates']) == 1


def test_space_map_cleanable_bytes_are_recomputed_from_what_is_left():
    def item(key, path, size):
        return {'id': key, 'path': path, 'sizeBytes': size, 'eligible': True, 'setId': None, 'keep': False,
                'method': 'delete'}

    def folder(path, size, cleanable, children=()):
        return {'name': os.path.basename(path) or path, 'path': path, 'sizeBytes': size, 'cleanableBytes': cleanable,
                'category': 'caches', 'children': list(children)}
    first, second = item('a', '/a/x', 80), item('b', '/a/y', 80)
    report = {'candidates': [first, second],
              'tree': [folder('/', 1000, 160, [folder('/a', 100, 100, [
                  {'name': '2 more', 'path': None, 'sizeBytes': 100, 'cleanableBytes': 100, 'category': 'caches',
                   'children': []}])])]}
    root = StorageCleaner._without(report, {'a'})['tree'][0]
    assert root['cleanableBytes'] == 80
    assert root['children'][0]['cleanableBytes'] == 80
    assert root['children'][0]['children'][0]['cleanableBytes'] == 80


def test_a_restored_check_recounts_its_space_map(home):
    state = home / 'state.json'
    write(home / 'Library/Caches/com.example.app/old.bin', b'o' * 9000)
    write(home / 'Library/Caches/com.other.app/old.bin', b'o' * 9000)
    scan(service_for(home, state_path=str(state)))
    os.rename(home / 'Library/Caches/com.example.app', home / 'gone')
    latest = service_for(home, state_path=str(state)).latest()
    left = sum(item['sizeBytes'] for item in latest['report']['candidates'] if item['eligible'])
    assert latest['report']['tree'][0]['cleanableBytes'] == left


def test_a_measured_cache_folder_counts_every_file_in_it(home):
    folder = home / 'Library/Caches/com.example.app'
    for index in range(3):
        write(folder / f'{index}.bin')
    status = scan(service_for(home))
    entry = next(item for item in status['report']['largestFolders'] if item['path'] == str(folder))
    assert entry['fileCount'] == 3


def test_the_saved_check_is_never_overwritten_by_an_older_report(home, monkeypatch):
    state = home / 'state.json'
    write(home / 'Library/Caches/com.example.app/old.bin')
    write(home / 'Library/Caches/com.other.app/old.bin')
    service = service_for(home, state_path=str(state))
    status = scan(service)
    job = service.jobs[status['id']]
    unit = by_unit(status, 'com.example.app')
    original = os.replace
    writing, release, calls = threading.Event(), threading.Event(), []

    def replace(source, target):
        calls.append(target)
        if len(calls) == 1:
            writing.set()
            release.wait(2)
        return original(source, target)
    monkeypatch.setattr(engine.os, 'replace', replace)
    stale = threading.Thread(target=service._persist, args=(job,))
    stale.start()
    assert writing.wait(5)
    forget = threading.Thread(target=service._forget, args=(status['id'], {unit['id']}))
    forget.start()
    forget.join(0.5)
    release.set()
    stale.join(5)
    forget.join(5)
    saved = json.loads(state.read_text())
    assert unit['id'] not in {item['id'] for item in saved['report']['candidates']}


def test_a_long_download_name_still_fits_the_trash(home):
    ledger = TrashLedger(str(home / 'ledger.json'))
    name = 'a' * 250 + '.txt'
    file = write(home / 'Downloads' / name)

    def rename(source, destination, parent_fd, trash_fd):
        os.rename(source, destination, src_dir_fd=parent_fd, dst_dir_fd=trash_fd)
    assert move_to_trash(str(file), trash.identity(file.stat()), home=str(home), ledger=ledger,
                         open_files=OpenFiles(()), size=1, rename=rename)
    moved = [path.name for path in (home / '.Trash').iterdir()]
    assert len(moved) == 1 and len(os.fsencode(moved[0])) <= 255
    assert ledger.page(0, 10)['records'][0]['original_name'] == name
