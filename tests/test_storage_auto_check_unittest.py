"""Storage results grouping, the saved last check, duplicate files and similar photos (UI/UX item 9)."""
import json
import os
import tempfile
import time
from pathlib import Path

import pytest

from officekit.engines import engine_storage_cleaner as engine
from officekit.engines.engine_app_trash import OpenFiles
from officekit.engines.engine_storage_cleaner import (
    LastCopyError, PlanRequest, ScanRequest, StorageCleaner, candidate_group, find_duplicate_sets,
    image_sharpness, keep_oldest, personal_file,
)

OLD = 1_600_000_000
# Cache freshness counts the status-change time, which writing a file sets to now: run three days ahead.
LATER = time.time() + 3 * 86400
FOREVER = 3650
MB = 1024 * 1024


def old_file(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    os.utime(path, (OLD, OLD))
    return path


def scan(service, **options):
    job = service.submit(ScanRequest(**options), 'secret')
    service.wait(job['id'])
    return service.status(job['id'])


@pytest.fixture
def home(tmp_path):
    root = tmp_path / 'home'
    (root / '.Trash').mkdir(parents=True)
    return root


def service_for(home, **options):
    options.setdefault('clock', lambda: LATER)
    service = StorageCleaner(native_token='secret', roots=[str(home)], home=str(home), platform='darwin', **options)
    service._tools = lambda: []
    return service


def test_candidates_are_grouped_into_safe_groups_and_your_files():
    home = '/Users/demo'
    cases = {
        ('/Users/demo/Library/Developer/Xcode/DerivedData/OldApp-ghxq/Build/x.o', 'Cache file', 'caches'): ('xcode', 'OldApp-ghxq'),
        ('/Users/demo/Library/Caches/com.google.Chrome/data', 'Cache file', 'caches'): ('app-caches', 'com.google.Chrome'),
        ('/Users/demo/Library/Caches/Homebrew/downloads/x.tar', 'Cache file', 'caches'): ('package-caches', 'Homebrew'),
        ('/Users/demo/.npm/_cacache/content/x', 'Cache file', 'caches'): ('package-caches', 'npm'),
        ('/Users/demo/code/site/node_modules/react/index.js', 'Generated project file', 'developer'): ('build', 'site'),
        ('/Users/demo/Downloads/setup.dmg', 'Old download', 'downloads'): ('downloads', 'setup.dmg'),
    }
    for (path, reason, category), expected in cases.items():
        assert candidate_group(path, home, reason, 'trash', category) == expected
    assert candidate_group('npm-cache', home, 'Tool', 'tool', 'developer') == ('package-caches', 'tool')
    assert engine.SAFE_GROUPS.isdisjoint(engine.YOUR_FILES_GROUPS)
    assert {'downloads', 'duplicates', 'similar'} == engine.YOUR_FILES_GROUPS


def test_personal_files_skip_libraries_bundles_hidden_and_git():
    root = '/Users/demo'
    assert personal_file('/Users/demo/Documents/tax.pdf', root)
    for path in ('/Users/demo/Library/Mail/x.pdf', '/Users/demo/.config/x', '/Users/demo/Documents/.DS_Store',
                 '/Users/demo/Pictures/Photos Library.photoslibrary/originals/a.jpg', '/Users/demo/Applications/Tool.app/Contents/x',
                 '/Users/demo/code/.git/objects/pack.pack', '/Users/demo/code/node_modules/x/big.bin', '/elsewhere/a.pdf'):
        assert not personal_file(path, root), path
    assert personal_file('/Volumes/Disk/Library/a.pdf', '/Volumes/Disk', skip_library=False)


def test_duplicates_are_confirmed_by_full_content_and_largest_first(tmp_path):
    same = b'a' * (200 * 1024)
    first = old_file(tmp_path / 'a' / 'one.bin', same)
    second = old_file(tmp_path / 'b' / 'two.bin', same)
    # Same size and the same first 64 KB, but different further on: never a duplicate.
    old_file(tmp_path / 'c' / 'near.bin', same[:-1] + b'b')
    files = [(str(path), os.stat(path)) for path in tmp_path.rglob('*.bin')]
    sets = find_duplicate_sets(files, time.monotonic() + 30)
    assert len(sets) == 1
    assert sorted(path for path, value in sets[0][1]) == sorted([str(first), str(second)])
    assert find_duplicate_sets(files, time.monotonic() - 1) == []


def test_keep_rule_defaults_to_the_oldest_copy(tmp_path):
    newer = old_file(tmp_path / 'new.bin', b'x')
    older = old_file(tmp_path / 'old.bin', b'x')
    os.utime(newer, (OLD + 100, OLD + 100))
    members = [(str(newer), os.stat(newer)), (str(older), os.stat(older))]
    assert keep_oldest(members)[0] == str(older) or getattr(os.stat(older), 'st_birthtime', 0) <= getattr(os.stat(newer), 'st_birthtime', 0)


def test_scan_folds_duplicates_into_your_files_and_keeps_one_copy(home):
    content = os.urandom(2 * MB)
    keep = old_file(home / 'Documents' / 'Finance' / 'Tax return.pdf', content)
    copy = old_file(home / 'Downloads' / 'Tax return.pdf', content)
    old_file(home / 'Pictures' / 'Photos Library.photoslibrary' / 'originals' / 'Tax return.pdf', content)
    old_file(home / 'Library' / 'Mail' / 'Tax return.pdf', content)
    service = service_for(home)
    status = scan(service, olderThanDays=FOREVER)
    duplicates = [item for item in status['report']['candidates'] if item['group'] == 'duplicates']
    assert sorted(item['path'] for item in duplicates) == sorted([str(keep), str(copy)])
    assert len({item['setId'] for item in duplicates}) == 1
    assert sum(item['keep'] for item in duplicates) == 1
    assert all(item['safe'] is False and item['eligible'] for item in duplicates)
    assert {'id': 'duplicates', 'count': 2, 'sizeBytes': 4 * MB} in status['groups']
    ids = [item['id'] for item in duplicates]
    with pytest.raises(LastCopyError):
        service.plan(PlanRequest(scanId=status['id'], candidateIds=ids))
    spare = next(item for item in duplicates if not item['keep'])
    kept = next(item for item in duplicates if item['keep'])
    plan = service.plan(PlanRequest(scanId=status['id'], candidateIds=[spare['id']]))
    # The kept copy goes away before the cleanup runs: the engine refuses to move the last copy.
    os.unlink(kept['path'])
    result = service.execute(plan['id'], 'secret')
    assert result['items'][0]['status'] == 'skipped'
    assert 'no other copy' in result['items'][0]['message']
    assert os.path.exists(spare['path'])


def test_moving_an_extra_copy_keeps_the_other(home):
    content = os.urandom(MB + 1)
    old_file(home / 'Documents' / 'a.mov', content)
    old_file(home / 'Desktop' / 'b.mov', content)
    service = service_for(home)
    status = scan(service, olderThanDays=FOREVER)
    spare = next(item for item in status['report']['candidates'] if item['group'] == 'duplicates' and not item['keep'])
    result = service.execute(service.plan(PlanRequest(scanId=status['id'], candidateIds=[spare['id']]))['id'], 'secret')
    assert result['items'][0]['status'] == 'moved'
    assert not os.path.exists(spare['path'])
    # A second plan for the remaining copy is refused: it is now the last one.
    kept = next(item for item in status['report']['candidates'] if item['group'] == 'duplicates' and item['keep'])
    with pytest.raises(LastCopyError):
        service.plan(PlanRequest(scanId=status['id'], candidateIds=[kept['id']]))


def test_skip_folders_and_one_folder_scope(home, tmp_path):
    content = os.urandom(MB + 5)
    old_file(home / 'Documents' / 'Skip' / 'a.bin', content)
    old_file(home / 'Documents' / 'b.bin', content)
    service = service_for(home)
    status = scan(service, olderThanDays=FOREVER, skipFolders=[str(home / 'Documents' / 'Skip')])
    assert not [item for item in status['report']['candidates'] if item['group'] == 'duplicates']
    drive = tmp_path / 'drive'
    old_file(drive / 'x' / 'one.bin', content)
    old_file(drive / 'y' / 'two.bin', content)
    status = scan(service, folder=str(drive))
    report = status['report']
    assert report['scope'] == 'folder'
    found = [item for item in report['candidates'] if item['group'] == 'duplicates']
    assert len(found) == 2
    # Outside the home folder, results are for inspection only (the existing Trash rules).
    assert not any(item['eligible'] for item in found)
    with pytest.raises(FileNotFoundError):
        service.submit(ScanRequest(folder=str(tmp_path / 'missing')), 'secret')


def _photo(path, seed, blur=False):
    from PIL import Image, ImageDraw, ImageFilter
    image = Image.new('RGB', (320, 240), (200, 170, 130))
    draw = ImageDraw.Draw(image)
    for index in range(12):
        x = (index * 37 + seed) % 300
        draw.rectangle((x, 20 + index * 15, x + 30, 40 + index * 15), fill=(20 + index * 10, 40, 90))
    if blur:
        image = image.filter(ImageFilter.GaussianBlur(4))
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, 'JPEG', quality=92)
    os.utime(path, (OLD, OLD))


def test_similar_photos_are_a_set_with_the_sharpest_marked_best(home):
    _photo(home / 'Pictures' / 'beach-1.jpg', 0)
    _photo(home / 'Pictures' / 'beach-2.jpg', 0, blur=True)
    _photo(home / 'Pictures' / 'Photos Library.photoslibrary' / 'beach-3.jpg', 0)
    from PIL import Image
    Image.new('RGB', (320, 240), (10, 200, 30)).save(home / 'Pictures' / 'green.jpg')
    assert image_sharpness(str(home / 'Pictures' / 'beach-1.jpg')) > image_sharpness(str(home / 'Pictures' / 'beach-2.jpg'))
    assert image_sharpness(str(home / 'missing.jpg')) == 0.0
    service = service_for(home)
    status = scan(service, olderThanDays=FOREVER)
    similar = [item for item in status['report']['candidates'] if item['group'] == 'similar']
    assert sorted(item['name'] for item in similar) == ['beach-1.jpg', 'beach-2.jpg']
    assert [item['name'] for item in similar if item['best']] == ['beach-1.jpg']
    assert all(item['keep'] == item['best'] and not item['safe'] for item in similar)
    thumbnail = service.thumbnail(status['id'], similar[0]['id'])
    assert thumbnail[:2] == b'\xff\xd8'
    other = next((item for item in status['report']['candidates'] if item['group'] != 'similar'), None)
    if other is not None:
        with pytest.raises(FileNotFoundError):
            service.thumbnail(status['id'], other['id'])


def _fake_heic_decoder(monkeypatch, calls):
    """Stands in for the macOS codec: Pillow cannot read HEIC, so the file holds a marker and the decoder draws a photo."""
    from officekit.engines.engine_similar_images import SimilarImageEngine

    def decode(path, pixel_budget=None):
        calls.append(path)
        if not open(path, 'rb').read().startswith(b'HEIC'):
            raise ValueError('Image could not be decoded')
        folder = tempfile.TemporaryDirectory(prefix='officekit-heic-test-')
        output = Path(folder.name) / 'decoded.jpg'
        _photo(output, 0)
        return folder, str(output)
    monkeypatch.setattr(SimilarImageEngine, '_macos_heic_copy', classmethod(lambda cls, path, budget=None: decode(path, budget)))


def test_iphone_heic_photos_get_a_preview_and_a_sharpness_score(home, monkeypatch):
    # Similar photos found HEIC sets but showed empty previews and picked "Sharpest" at random: Pillow cannot open HEIC.
    calls = []
    _fake_heic_decoder(monkeypatch, calls)
    _photo(home / 'Pictures' / 'beach-1.jpg', 0)
    _photo(home / 'Pictures' / 'beach-2.jpg', 0, blur=True)
    heic = home / 'Pictures' / 'IMG_7463.HEIC'
    heic.write_bytes(b'HEIC not readable by Pillow')
    assert image_sharpness(str(heic)) > 0
    service = service_for(home)
    status = scan(service, olderThanDays=FOREVER)
    similar = next(item for item in status['report']['candidates'] if item['group'] == 'similar')
    with service.lock:
        candidates = service._job(status['id'])['candidates']
        entry, _signature = candidates[similar['id']]
        candidates[similar['id']] = ({**entry, 'path': str(heic)}, engine.identity(os.stat(heic, follow_symlinks=False)))
    thumbnail = service.thumbnail(status['id'], similar['id'])
    assert thumbnail[:2] == b'\xff\xd8'
    assert str(heic) in calls
    leftover = [name for name in os.listdir(tempfile.gettempdir()) if name.startswith('officekit-heic-test-')]
    assert leftover == [], 'the decoded copy is removed'
    heic.write_bytes(b'broken')
    with service.lock:
        candidates[similar['id']] = (candidates[similar['id']][0], engine.identity(os.stat(heic, follow_symlinks=False)))
    with pytest.raises(ValueError):
        service.thumbnail(status['id'], similar['id'])
    assert image_sharpness(str(heic)) == 0.0


def test_last_check_is_saved_and_the_page_can_open_on_it(home):
    state = home / 'Library' / 'Application Support' / 'OfficeKit' / 'storage-last-check.json'
    downloads = home / 'Downloads'
    old_file(downloads / 'installer.dmg', b'1234')
    old_file(downloads / 'changed.zip', b'12')
    old_file(home / 'Library' / 'Caches' / 'com.example' / 'blob', b'abcdef')
    service = service_for(home, state_path=str(state))
    with pytest.raises(FileNotFoundError):
        service.latest()
    status = scan(service, olderThanDays=30)
    assert status['checkedAt'] is not None
    assert oct(state.stat().st_mode & 0o777) == '0o600'
    saved = json.loads(state.read_text())
    assert saved['version'] == 2 and set(saved['private']) == {item['id'] for item in status['report']['candidates']}
    assert service.latest()['id'] == status['id']
    unit = next(item for item in status['report']['candidates'] if item['name'] == 'com.example')
    summary = service.summary(status['id'])
    assert summary['safeBytes'] == unit['sizeBytes'] > 0 and summary['yourFilesBytes'] == 6
    assert summary['freeBytes'] > 0 and summary['capacityBytes'] >= summary['freeBytes']
    assert 'installer' not in json.dumps(summary)
    # A new session (app restart) opens on the saved check. A file that changed since is left out; a cache folder
    # whose contents changed is still the same folder and is kept.
    (downloads / 'changed.zip').write_bytes(b'123')
    os.utime(downloads / 'changed.zip', (OLD, OLD))
    old_file(home / 'Library' / 'Caches' / 'com.example' / 'more', b'gh')
    restarted = service_for(home, state_path=str(state))
    latest = restarted.latest()
    assert latest['state'] == 'ready' and latest['checkedAt'] == status['checkedAt']
    names = sorted(item['name'] for item in latest['report']['candidates'])
    assert names == ['com.example', 'installer.dmg']
    cache = next(item for item in latest['report']['candidates'] if item['name'] == 'com.example')
    assert cache['safe'] and cache['group'] == 'app-caches' and cache['unit'] == 'com.example' and cache['method'] == 'delete'
    restarted._open_snapshot = lambda: OpenFiles(())
    result = restarted.execute(restarted.plan(PlanRequest(scanId=latest['id'], candidateIds=[cache['id']]))['id'], 'secret')
    assert result['items'][0]['status'] == 'deleted'
    assert (home / 'Library' / 'Caches' / 'com.example').is_dir()
    assert not list((home / 'Library' / 'Caches' / 'com.example').iterdir())


def test_a_tampered_or_foreign_saved_check_is_ignored(home):
    state = home / 'state.json'
    service = service_for(home, state_path=str(state))
    for content in ('not json', json.dumps({'version': 2}), json.dumps({'version': 1, 'checkedAt': True, 'report': {}, 'private': {}})):
        state.write_text(content)
        with pytest.raises(FileNotFoundError):
            service.latest()
    outside = old_file(home.parent / 'outside.bin', b'x')
    status = scan(service, olderThanDays=30)
    saved = json.loads(state.read_text())
    assert status['state'] == 'ready'
    # A forged eligible item outside the home folder is never restored as cleanable.
    candidate = {'id': 'forged', 'name': 'outside.bin', 'path': str(outside), 'category': 'downloads', 'sizeBytes': 1,
                 'modifiedAt': OLD, 'createdAt': None, 'method': 'trash', 'eligible': True, 'reason': 'Old download',
                 'impact': 'x', 'group': 'downloads', 'safe': False, 'unit': 'outside.bin', 'setId': None, 'keep': False, 'best': False}
    saved['report']['candidates'].append(candidate)
    saved['private']['forged'] = {'identity': list(engine.identity(os.stat(outside)))}
    state.write_text(json.dumps(saved))
    restarted = service_for(home, state_path=str(state))
    assert 'forged' not in {item['id'] for item in restarted.latest()['report']['candidates']}


def test_reveal_needs_the_native_grant_and_a_scanned_item(home):
    old_file(home / 'Downloads' / 'a.zip', b'1')
    service = service_for(home)
    status = scan(service, olderThanDays=30)
    candidate = status['report']['candidates'][0]
    with pytest.raises(PermissionError):
        service.reveal(status['id'], candidate['id'], '')
    assert service.reveal(status['id'], candidate['id'], 'secret') == {'path': candidate['path']}
    with pytest.raises(FileNotFoundError):
        service.reveal(status['id'], 'unknown', 'secret')


def test_background_checks_run_at_background_priority(home, monkeypatch):
    calls = []
    monkeypatch.setattr(engine, '_set_thread_qos', calls.append)
    service = service_for(home)
    scan(service, background=True)
    scan(service)
    assert calls == [True, False]
