"""HTTP tests for the tools batch 1 text routes on the developer router (TB-8)."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from officekit.engines import engine_text_tools
from officekit.engines.engine_uploads import RequestBodyLimitMiddleware
from officekit.routes import developer
from officekit.routes.developer import BODY_LIMITS, FIXED_ERRORS

MARKER = "ZZ-ECHO-MARKER-7431"
TEXT_PATHS = (
    developer.TEXT_TRANSFORM_PATH,
    developer.LINE_OPERATIONS_PATH,
    developer.TEXT_REPLACE_PATH,
    developer.TEXT_EXTRACT_PATH,
)


@pytest.fixture(scope="module")
def client():
    app = FastAPI()
    app.add_middleware(RequestBodyLimitMiddleware, path_limits=BODY_LIMITS)
    app.include_router(developer.router)
    return TestClient(app)


def assert_fixed(response, path):
    assert response.status_code == 422
    assert response.json() == {"detail": developer.TEXT_TOOL_ERROR, "code": "text_invalid"}
    assert FIXED_ERRORS[path] == {"detail": developer.TEXT_TOOL_ERROR, "code": "text_invalid"}
    assert MARKER not in response.text


def test_text_routes_have_caps_messages_and_codes():
    for path in TEXT_PATHS:
        assert BODY_LIMITS[path] == 8 * 1024 * 1024
        assert FIXED_ERRORS[path] == {"detail": developer.TEXT_TOOL_ERROR, "code": "text_invalid"}


def test_text_transformations(client):
    response = client.post(developer.TEXT_TRANSFORM_PATH, json={"text": "Héllo World", "transform": "slug"})
    assert response.status_code == 200
    assert response.json() == {"result": "hello-world", "transform": "slug"}
    assert_fixed(client.post(developer.TEXT_TRANSFORM_PATH, json={"text": MARKER, "transform": "shout"}), developer.TEXT_TRANSFORM_PATH)
    assert_fixed(client.post(developer.TEXT_TRANSFORM_PATH, json={"text": MARKER, "transform": "slug", MARKER: 1}), developer.TEXT_TRANSFORM_PATH)
    assert_fixed(client.post(developer.TEXT_TRANSFORM_PATH, json={"text": "€" * 349_526, "transform": "slug"}), developer.TEXT_TRANSFORM_PATH)


def test_line_operations(client):
    body = {"text": "b\na\nb\n", "dedupe": True, "sort": "asc", "then": "keep"}
    response = client.post(developer.LINE_OPERATIONS_PATH, json=body)
    assert response.status_code == 200
    assert response.json() == {"result": "a\nb", "lines_in": 3, "lines_out": 2, "trimmed": 0, "removed_empty": 0, "removed_duplicates": 1}
    seeded = client.post(developer.LINE_OPERATIONS_PATH, json={"text": "1\n2\n3\n4\n5", "then": "shuffle", "seed": 3})
    assert seeded.json() == client.post(developer.LINE_OPERATIONS_PATH, json={"text": "1\n2\n3\n4\n5", "then": "shuffle", "seed": 3}).json()
    assert_fixed(client.post(developer.LINE_OPERATIONS_PATH, json={"text": MARKER, "trim": "yes"}), developer.LINE_OPERATIONS_PATH)
    assert_fixed(client.post(developer.LINE_OPERATIONS_PATH, json={"text": MARKER, "seed": -1}), developer.LINE_OPERATIONS_PATH)
    assert_fixed(client.post(developer.LINE_OPERATIONS_PATH, json={"text": "\n" * (engine_text_tools.MAX_LINES + 1)}), developer.LINE_OPERATIONS_PATH)


def test_a_replace_result_over_the_limit_is_the_fixed_422(client):
    body = {"text": MARKER + "a" * 1024, "find": "a", "replace": "b" * 4096}
    assert_fixed(client.post(developer.TEXT_REPLACE_PATH, json=body), developer.TEXT_REPLACE_PATH)


def test_text_replacements(client):
    response = client.post(developer.TEXT_REPLACE_PATH, json={"text": "a1 b2", "find": r"([a-z])(\d)", "replace": "$2$1", "pattern": True})
    assert response.status_code == 200
    assert response.json() == {"result": "1a 2b", "matches": 2, "lines_with_matches": 1, "spans": [{"start": 0, "end": 2}, {"start": 3, "end": 5}], "spans_truncated": False}
    assert_fixed(client.post(developer.TEXT_REPLACE_PATH, json={"text": MARKER, "find": ""}), developer.TEXT_REPLACE_PATH)
    assert_fixed(client.post(developer.TEXT_REPLACE_PATH, json={"text": MARKER, "find": "a" * 4097}), developer.TEXT_REPLACE_PATH)


def test_invalid_pattern_returns_its_position_only(client):
    response = client.post(developer.TEXT_REPLACE_PATH, json={"text": MARKER, "find": MARKER + "(", "pattern": True})
    assert response.status_code == 422
    body = response.json()
    assert body["detail"] == developer.PATTERN_ERROR
    assert body["code"] == "pattern_invalid"
    assert isinstance(body["position"], int)
    assert MARKER not in response.text


def test_pattern_timeout(client, monkeypatch):
    monkeypatch.setattr(engine_text_tools, "PATTERN_TIMEOUT_S", 0.05)
    response = client.post(developer.TEXT_EXTRACT_PATH, json={"text": "a" * 60 + "!", "kind": "pattern", "pattern": "(a|aa)+$"})
    assert response.status_code == 422
    assert response.json() == {"detail": developer.PATTERN_TIMEOUT_ERROR, "code": "pattern_timeout"}


def test_text_extractions(client):
    response = client.post(developer.TEXT_EXTRACT_PATH, json={"text": "a@x.io b@y.io a@x.io", "kind": "emails"})
    assert response.status_code == 200
    body = response.json()
    assert body["items"] == ["a@x.io", "b@y.io"]
    assert (body["total"], body["unique_count"], body["spans_truncated"]) == (3, 2, False)
    assert_fixed(client.post(developer.TEXT_EXTRACT_PATH, json={"text": MARKER, "kind": "emails", "pattern": "x"}), developer.TEXT_EXTRACT_PATH)
    assert_fixed(client.post(developer.TEXT_EXTRACT_PATH, json={"text": MARKER, "kind": "colours"}), developer.TEXT_EXTRACT_PATH)


def test_oversized_text_body_is_413(client):
    raw = b'{"text": "' + b"a" * (8 * 1024 * 1024) + b'", "transform": "slug"}'
    response = client.post(developer.TEXT_TRANSFORM_PATH, content=raw, headers={"content-type": "application/json"})
    assert response.status_code == 413
