"""Tests for the shared coded-error route factory."""

import json

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel, ConfigDict

from officekit.routes.coded_errors import INVALID, coded_error, coded_route


class Fixed(Exception):
    pass


class Dynamic(Exception):
    pass


class Specific(Dynamic):
    pass


class Unhandled(Exception):
    pass


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")
    n: int


def client(route_class):
    router = APIRouter(route_class=route_class)

    @router.post("/a")
    def a(body: Body):
        raise {1: Fixed(), 2: Dynamic(), 3: Specific(), 4: Unhandled(), 5: ValueError("input text")}.get(body.n, Fixed())

    @router.post("/b")
    def b(body: Body):
        raise Fixed()

    app = FastAPI()
    app.include_router(router)
    return TestClient(app, raise_server_exceptions=False)


def test_coded_error_body_shape():
    response = coded_error(409, "Busy.", "busy", position=3)
    assert response.status_code == 409
    assert json.loads(response.body) == {"detail": "Busy.", "code": "busy", "position": 3}
    assert json.loads(coded_error(422, "Bad.", None).body) == {"detail": "Bad."}


def test_route_maps_validation_fixed_dynamic_and_subclass_first():
    route = coded_route(
        {
            Fixed: (418, "Fixed.", "fixed"),
            Specific: lambda error: coded_error(409, "Specific.", "specific"),
            Dynamic: lambda error: None,
            ValueError: INVALID,
        },
        invalid={"detail": "Invalid.", "code": "invalid"},
    )
    test = client(route)
    assert test.post("/a", json={"n": "x"}).json() == {"detail": "Invalid.", "code": "invalid"}
    assert test.post("/a", json={"n": 1, "extra": 1}).status_code == 422
    fixed = test.post("/a", json={"n": 1})
    assert (fixed.status_code, fixed.json()) == (418, {"detail": "Fixed.", "code": "fixed"})
    assert test.post("/a", json={"n": 3}).json() == {"detail": "Specific.", "code": "specific"}
    # A callable answering None re-raises; an unmapped exception is not caught.
    assert test.post("/a", json={"n": 2}).status_code == 500
    assert test.post("/a", json={"n": 4}).status_code == 500
    invalid = test.post("/a", json={"n": 5})
    assert (invalid.status_code, invalid.json()) == (422, {"detail": "Invalid.", "code": "invalid"})
    assert "input text" not in invalid.text


def test_route_with_per_path_invalid_leaves_other_paths_unwrapped():
    route = coded_route({Fixed: INVALID}, invalid_by_path={"/a": {"detail": "A only.", "code": None}})
    test = client(route)
    assert test.post("/a", json={"n": 1}).json() == {"detail": "A only."}
    assert test.post("/b", json={"n": 1}).status_code == 500
    assert test.post("/b", json={}).json()["detail"] != "A only."


@pytest.mark.parametrize("n", [1, 3])
def test_route_without_matching_path_is_unchanged(n):
    route = coded_route({Fixed: INVALID}, invalid_by_path={})
    assert client(route).post("/a", json={"n": n}).status_code == 500
