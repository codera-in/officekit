import os
import time

import pytest

from officekit.engines import engine_storage_units as units
from officekit.engines.engine_app_trash import OpenFiles
from officekit.engines.engine_file_selections import identity
from officekit.engines.engine_storage_cleaner import StorageCleaner

NATIVE = 'native-grant'


def _service(tmp_path, monkeypatch, count):
    home = tmp_path / 'home'
    (home / '.Trash').mkdir(parents=True)
    (home / 'Documents').mkdir()
    service = StorageCleaner(native_token=NATIVE, home=str(home), platform='darwin')
    selected = []
    for index in range(count):
        source = home / 'Documents' / f'file-{index}.txt'
        source.write_bytes(b'data')
        item = {'id': f'i{index}', 'method': 'trash', 'path': str(source), 'sizeBytes': 4}
        selected.append((item, identity(os.stat(source))))
    service.plans['plan-1'] = {'id': 'plan-1', 'expiresAt': time.time() + 600, 'selected': selected}
    return service


def test_progress_is_reported_and_finishes(tmp_path, monkeypatch):
    service = _service(tmp_path, monkeypatch, 3)
    monkeypatch.setattr(service, '_open_paths', lambda paths: set())
    monkeypatch.setattr(service, '_trash', lambda path, expected, size_bytes=None, open_paths=None: True)
    result = service.execute('plan-1', NATIVE)
    status = service.execution_status('plan-1')
    items = status.pop('items')
    assert status == {'id': 'plan-1', 'state': 'finished', 'done': 3, 'total': 3, 'movedBytes': 12,
                      'stopRequested': False, 'phase': 'working', 'currentId': None, 'currentBytes': 0}
    assert items == [{'id': f'i{index}', 'status': 'moved', 'sizeBytes': 4} for index in range(3)]
    assert [item['status'] for item in result['items']] == ['moved'] * 3


def test_stop_skips_remaining_items_and_keeps_the_result_shape(tmp_path, monkeypatch):
    service = _service(tmp_path, monkeypatch, 3)
    monkeypatch.setattr(service, '_open_paths', lambda paths: set())

    def trash(path, expected, size_bytes=None, open_paths=None):
        service.stop_execution('plan-1')
        return True

    monkeypatch.setattr(service, '_trash', trash)
    result = service.execute('plan-1', NATIVE)
    assert [item['status'] for item in result['items']] == ['moved', 'skipped', 'skipped']
    assert result['items'][1]['message'] == 'Stopped before this item.'
    assert result['movedBytes'] == 4
    status = service.execution_status('plan-1')
    assert status['stopRequested'] is True and status['done'] == 3


def test_unknown_execution_is_not_found_and_old_ones_are_trimmed(tmp_path, monkeypatch):
    service = _service(tmp_path, monkeypatch, 1)
    with pytest.raises(FileNotFoundError):
        service.execution_status('missing')
    with pytest.raises(FileNotFoundError):
        service.stop_execution('missing')
    for index in range(40):
        service.executions[f'old-{index}'] = {}
    monkeypatch.setattr(service, '_open_paths', lambda paths: set())
    monkeypatch.setattr(service, '_trash', lambda path, expected, size_bytes=None, open_paths=None: True)
    service.execute('plan-1', NATIVE)
    assert len(service.executions) <= 32 and 'plan-1' in service.executions


def test_batched_in_use_result_skips_an_open_file(tmp_path, monkeypatch):
    service = _service(tmp_path, monkeypatch, 1)
    path = service.plans['plan-1']['selected'][0][0]['path']
    monkeypatch.setattr(service, '_open_paths', lambda paths: {os.path.realpath(path)})
    result = service.execute('plan-1', NATIVE)
    assert result['items'][0]['status'] == 'skipped'
    assert os.path.exists(path)


def test_progress_names_the_item_and_counts_bytes_inside_it(tmp_path, monkeypatch):
    """One large cache folder can take minutes: the page must see it move before the folder is finished."""
    home = tmp_path / 'home'
    service = _service(tmp_path, monkeypatch, 0)
    folder = home / 'Library/Caches/com.example.app'
    folder.mkdir(parents=True)
    old = time.time() - 40 * 86400
    for index in range(3):
        (folder / f'old-{index}.bin').write_bytes(b'x' * 9000)
        os.utime(folder / f'old-{index}.bin', (old, old))
    value = os.stat(folder)
    item = {'id': 'cache', 'method': 'delete', 'path': str(folder), 'sizeBytes': 36864}
    service.plans['plan-1'] = {'id': 'plan-1', 'expiresAt': time.time() + 600,
                               'selected': [(item, (value.st_dev, value.st_ino))]}
    seen = []

    def snapshot():
        seen.append(service.execution_status('plan-1'))
        return OpenFiles(())

    monkeypatch.setattr(service, '_open_snapshot', snapshot)
    monkeypatch.setattr(units, 'changed_at', lambda value: old)
    real = os.unlink

    def unlink(name, **options):
        real(name, **options)
        seen.append(service.execution_status('plan-1'))

    monkeypatch.setattr(units.os, 'unlink', unlink)
    result = service.execute('plan-1', NATIVE)
    assert result['items'][0]['status'] == 'deleted'
    assert seen[0]['phase'] == 'checking' and seen[0]['currentId'] == 'cache' and seen[0]['done'] == 0
    working = seen[1:]
    assert [entry['phase'] for entry in working] == ['working'] * 3
    assert [entry['done'] for entry in working] == [0, 0, 0]
    assert working[0]['currentBytes'] < working[1]['currentBytes'] < working[2]['currentBytes']
    assert all(entry['movedBytes'] == entry['currentBytes'] for entry in working)
    status = service.execution_status('plan-1')
    assert status['currentBytes'] == 0 and status['movedBytes'] == result['movedBytes']
