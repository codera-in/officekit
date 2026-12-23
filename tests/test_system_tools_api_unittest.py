"""Applications, Startup items and Security check routes: native grant passed through, fixed path-free errors."""
from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

import app as api
from officekit.engines.engine_applications import CheckRunningError, ItemUnavailableError
from officekit.engines.engine_security_check import SecurityCheck
from officekit.engines.engine_storage_cleaner import ScanStillRunningError

GRANT = {'X-OfficeKit-Native-Grant': 'grant'}
STATUS = {'id': 'scan', 'state': 'queued', 'report': None, 'error': None, 'startedAt': 1.0, 'checkedAt': None}
ITEM = {'id': 'a' * 32, 'label': 'com.example.agent', 'name': 'Example', 'publisher': None, 'scope': 'user',
        'enabled': True, 'loaded': True, 'broken': False, 'switchable': True, 'program': '/Applications/Example.app'}


@pytest.fixture
def client(monkeypatch):
    apps, startup = Mock(), Mock()
    monkeypatch.setattr(api, 'applications_engine', apps)
    monkeypatch.setattr(api, 'startup_items', startup)
    monkeypatch.setattr(api, 'security_check', SecurityCheck(platform='linux', clock=lambda: 5.0))
    with TestClient(api.app) as test_client:
        yield test_client, apps, startup


def test_application_scan_routes_pass_the_grant_and_return_locations(client):
    test_client, apps, startup = client
    apps.submit.return_value = STATUS
    response = test_client.post('/api/application-scans', json={}, headers=GRANT)
    assert response.status_code == 201 and response.headers['location'] == '/api/application-scans/scan'
    assert apps.submit.call_args.args[1] == 'grant'
    apps.status.return_value = STATUS
    assert test_client.get('/api/application-scans/scan').json() == STATUS
    apps.reveal.return_value = {'path': '/Applications/Example.app'}
    assert test_client.post('/api/application-scans/scan/reveals', json={'itemId': 'i'}, headers=GRANT).json() == \
        {'path': '/Applications/Example.app'}
    apps.reveal.assert_called_once_with('scan', 'i', 'grant')
    apps.uninstaller.return_value = {'path': '/Applications/Example Uninstaller.app'}
    assert test_client.post('/api/application-scans/scan/uninstallers', json={'appId': 'a'}, headers=GRANT).status_code == 200
    apps.uninstaller.assert_called_once_with('scan', 'a', 'grant')


def test_application_removal_plan_and_execution(client):
    test_client, apps, startup = client
    apps.plan.return_value = {'id': 'plan', 'expiresAt': 9.0, 'apps': [{'id': 'a', 'name': 'Example', 'sizeBytes': 4}],
                              'orphanIds': [], 'estimatedBytes': 4}
    response = test_client.post('/api/application-removal-plans', json={'scanId': 'scan', 'appIds': ['a']})
    assert response.status_code == 201 and response.headers['location'] == '/api/application-removal-plans/plan'
    apps.execute.return_value = {'id': 'plan', 'items': [], 'movedBytes': 0}
    assert test_client.post('/api/application-removal-plans/plan/execution', json={}, headers=GRANT).status_code == 200
    apps.execution_status.return_value = {'id': 'plan', 'state': 'running', 'phase': 'working', 'done': 1, 'total': 2,
                                          'movedBytes': 5, 'stopRequested': False, 'currentId': 'a',
                                          'items': [{'id': 'a', 'status': 'moved', 'sizeBytes': 5}]}
    assert test_client.get('/api/application-removal-plans/plan/execution').json()['currentId'] == 'a'
    apps.execution_status.side_effect = FileNotFoundError
    assert test_client.get('/api/application-removal-plans/plan/execution').status_code == 404
    apps.execute.assert_called_once_with('plan', 'grant')
    for body in ({'scanId': 'scan'}, {'scanId': 'scan', 'appIds': ['a', 'a']}, {'scanId': 'scan', 'appIds': ['a'], 'x': 1},
                 {'scanId': 'scan', 'appIds': ['a'] * 51}):
        assert test_client.post('/api/application-removal-plans', json=body).status_code == 422


@pytest.mark.parametrize('failure,status', [(PermissionError, 403), (FileNotFoundError, 404), (RuntimeError, 409),
                                            (ValueError, 422), (ItemUnavailableError, 404), (CheckRunningError, 409),
                                            (OSError, 500)])
def test_application_and_startup_errors_never_carry_paths(client, failure, status):
    test_client, apps, startup = client
    for owner in (apps.submit, apps.status, apps.plan, apps.execute, apps.reveal, apps.uninstaller, startup.set):
        owner.side_effect = failure('/Users/demo/secret')
    responses = [
        test_client.post('/api/application-scans', json={}, headers=GRANT),
        test_client.get('/api/application-scans/scan'),
        test_client.post('/api/application-removal-plans', json={'scanId': 'scan', 'orphanIds': ['o']}),
        test_client.post('/api/application-removal-plans/plan/execution', json={}, headers=GRANT),
        test_client.post('/api/application-scans/scan/reveals', json={'itemId': 'i'}, headers=GRANT),
        test_client.post('/api/application-scans/scan/uninstallers', json={'appId': 'a'}, headers=GRANT),
        test_client.post('/api/startup-item-changes', json={'itemId': 'a' * 32, 'enabled': False}, headers=GRANT),
    ]
    for response in responses:
        assert response.status_code == status
        assert 'secret' not in response.text


def test_startup_items_list_and_change(client):
    test_client, apps, startup = client
    startup.list.return_value = {'items': [ITEM], 'checkedAt': 3.0}
    assert test_client.get('/api/startup-items').json()['items'][0]['label'] == 'com.example.agent'
    startup.set.return_value = dict(ITEM, enabled=False)
    response = test_client.post('/api/startup-item-changes', json={'itemId': 'a' * 32, 'enabled': False}, headers=GRANT)
    assert response.status_code == 200 and response.json()['enabled'] is False
    startup.set.assert_called_once_with('a' * 32, False, 'grant')
    for body in ({'itemId': 'zz', 'enabled': True}, {'itemId': 'a' * 32, 'enabled': 'yes'}, {'itemId': 'a' * 32}):
        assert test_client.post('/api/startup-item-changes', json=body, headers=GRANT).status_code == 422


def test_security_status_is_read_only_and_typed(client):
    test_client, apps, startup = client
    body = test_client.get('/api/security-status').json()
    assert body['checkedAt'] == 5.0 and len(body['items']) == 6
    assert {item['state'] for item in body['items']} == {'unknown'}


def test_a_plan_of_files_while_the_check_runs_is_a_clear_conflict(monkeypatch):
    service = Mock()
    service.plan.side_effect = ScanStillRunningError('/Users/demo/Downloads/a.dmg')
    monkeypatch.setattr(api, 'storage_cleaner', service)
    with TestClient(api.app) as test_client:
        response = test_client.post('/api/storage-cleanup-plans', json={'scanId': 'scan', 'candidateIds': ['a']})
    assert response.status_code == 409
    assert response.json()['detail'] == 'Wait for the check to finish to clean your files.'
