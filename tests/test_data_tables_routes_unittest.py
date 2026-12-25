"""HTTP tests for the data-table routes (CSV workbench, tools batch 1 step 5)."""

import json
import unittest

from fastapi import FastAPI
from fastapi.testclient import TestClient

from officekit.engines import engine_data_tables as engine
from officekit.engines.engine_uploads import RequestBodyLimitMiddleware
from officekit.routes import data_tables
from officekit.routes.data_tables import BODY_LIMITS, MESSAGES

MARKER = "ZZ-ECHO-MARKER-7431"
CSV = f"id,name,amount\n007,Ada,10\n008,{MARKER},x\n007,Ada,10\n".encode()


class FakeClock:
    def __init__(self):
        self.now = 0.0

    def __call__(self):
        return self.now


def build_client():
    app = FastAPI()
    app.add_middleware(RequestBodyLimitMiddleware, path_limits=BODY_LIMITS)
    app.include_router(data_tables.router)
    return TestClient(app)


class DataTableRouteTests(unittest.TestCase):
    def setUp(self):
        self.clock = FakeClock()
        self.original_store = engine.STORE
        engine.STORE = engine.TableStore(clock=self.clock)
        self.client = build_client()

    def tearDown(self):
        engine.STORE = self.original_store

    def upload(self, content=CSV, name="people.csv", **form):
        return self.client.post("/api/data-tables", files={"file": (name, content, "text/csv")}, data=form)

    def table_id(self):
        response = self.upload()
        self.assertEqual(response.status_code, 201)
        return response.json()["id"]

    def assertNoEcho(self, response):
        self.assertNotIn(MARKER, response.text)

    def test_upload_returns_201_location_and_text_columns(self):
        response = self.upload()
        self.assertEqual(response.status_code, 201)
        body = response.json()
        self.assertEqual(response.headers["location"], f"/api/data-tables/{body['id']}")
        self.assertEqual(body["name"], "people.csv")
        self.assertEqual(body["row_count"], 3)
        self.assertEqual(body["columns"], [{"name": "id", "type": "text"}, {"name": "name", "type": "text"}, {"name": "amount", "type": "text"}])
        fetched = self.client.get(f"/api/data-tables/{body['id']}")
        self.assertEqual(fetched.status_code, 200)
        self.assertEqual(fetched.json(), body)

    def test_upload_rejects_unsupported_invalid_and_oversized_files(self):
        unsupported = self.upload(b"%PDF", "x.pdf")
        self.assertEqual(unsupported.status_code, 415)
        self.assertEqual(unsupported.json()["code"], "unsupported_type")
        invalid = self.upload(f'[{{"{MARKER}": 1}},'.encode(), "x.json")
        self.assertEqual(invalid.status_code, 422)
        self.assertEqual(invalid.json()["code"], "file_invalid")
        self.assertNoEcho(invalid)
        bad_token = self.upload(null_token="\x01")
        self.assertEqual(bad_token.status_code, 422)
        too_big = self.client.post("/api/data-tables", content=b"x" * 10, headers={"content-length": str(BODY_LIMITS["/api/data-tables"] + 1), "content-type": "multipart/form-data; boundary=x"})
        self.assertEqual(too_big.status_code, 413)

    def test_upload_accepts_sheet_name_only_for_xlsx_and_a_null_token(self):
        self.assertEqual(self.upload(sheet_name="Sheet1").status_code, 422)
        response = self.upload(b"a,b\nNULL,x\n", null_token="NULL")
        self.assertEqual(response.status_code, 201)
        view = self.client.post(f"/api/data-tables/{response.json()['id']}/views", json={"steps": []})
        self.assertEqual(view.json()["rows"], [[None, "x"]])

    def test_view_with_steps_filter_sort_and_highlight(self):
        table_id = self.table_id()
        body = {
            "steps": [{"op": "case", "column": "name", "style": "upper"}, {"op": "fill_blanks", "column": "amount", "with": "value", "value": "0"}],
            "filter": [{"column": "id", "op": "eq", "value": "007"}],
            "sort": {"column": "name", "direction": "asc"},
            "highlight": "none",
            "offset": 0,
            "limit": 1,
        }
        response = self.client.post(f"/api/data-tables/{table_id}/views", json=body)
        self.assertEqual(response.status_code, 200, response.text)
        result = response.json()
        self.assertEqual(result["rows"], [["007", "ADA", "10"]])
        self.assertEqual(result["matching_rows"], 2)
        self.assertEqual(result["step_counts"], [2, 0])
        self.assertEqual(result["marks"]["duplicates"], 1)
        duplicates = self.client.post(f"/api/data-tables/{table_id}/views", json={"steps": [], "highlight": "duplicates"})
        self.assertEqual(duplicates.json()["row_numbers"], [1, 3])
        self.assertEqual(duplicates.json()["duplicate_rows"], [3])

    def test_profile_rule_check_chart_and_export(self):
        table_id = self.table_id()
        profile = self.client.post(f"/api/data-tables/{table_id}/profiles", json={"steps": []})
        self.assertEqual(profile.status_code, 200)
        self.assertEqual(profile.json()["columns"][0]["name"], "id")
        rules = self.client.post(f"/api/data-tables/{table_id}/rule-checks", json={"steps": [], "rules": [{"column": "amount", "kind": "number_range", "min": 0, "max": 100}]})
        self.assertEqual(rules.json(), {"rules": [{"index": 0, "failing": 1}], "failing_rows": [2], "total_failing": 1})
        chart = self.client.post(f"/api/data-tables/{table_id}/charts", json={"steps": [], "kind": "bar", "group_by": "id", "value": {"agg": "count"}})
        self.assertEqual(chart.json(), {"series": [{"label": "007", "value": 2.0}, {"label": "008", "value": 1.0}], "other": None})
        export = self.client.post(f"/api/data-tables/{table_id}/exports", json={"steps": [{"op": "dedupe"}], "target_format": "csv"})
        self.assertEqual(export.status_code, 200)
        self.assertEqual(export.headers["content-type"], "text/csv; charset=utf-8")
        self.assertIn('filename="people.csv"', export.headers["content-disposition"])
        self.assertEqual(export.content.decode().splitlines()[1], "007,Ada,10")

    def test_chart_on_text_values_is_not_numeric_without_echo(self):
        table_id = self.table_id()
        response = self.client.post(f"/api/data-tables/{table_id}/charts", json={"steps": [], "kind": "bar", "group_by": "id", "value": {"agg": "sum", "column": "name"}})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json(), {"detail": MESSAGES["not_numeric"], "code": "not_numeric"})
        self.assertNoEcho(response)

    def test_pattern_errors_report_position_or_timeout_only(self):
        table_id = self.table_id()
        bad = self.client.post(f"/api/data-tables/{table_id}/views", json={"steps": [{"op": "replace", "column": "name", "find": f"({MARKER}", "replace": "", "pattern": True}]})
        self.assertEqual(bad.status_code, 422)
        self.assertEqual(bad.json()["code"], "pattern_invalid")
        self.assertIsInstance(bad.json()["position"], int)
        self.assertNoEcho(bad)
        original = engine.PATTERN_TIMEOUT_S
        try:
            slow_csv = ("a\n" + "a" * 40 + "b\n").encode()
            slow_id = self.upload(slow_csv, "slow.csv").json()["id"]
            engine.PATTERN_TIMEOUT_S = 0.05
            slow = self.client.post(f"/api/data-tables/{slow_id}/rule-checks", json={"steps": [], "rules": [{"column": "a", "kind": "pattern", "pattern": "(a|aa)+$"}]})
        finally:
            engine.PATTERN_TIMEOUT_S = original
        self.assertEqual(slow.status_code, 422)
        self.assertEqual(slow.json(), {"detail": MESSAGES["pattern_timeout"], "code": "pattern_timeout"})

    def test_unknown_or_expired_tables_are_404_table_expired(self):
        missing = self.client.post("/api/data-tables/00000000-0000-4000-8000-000000000000/views", json={"steps": []})
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(missing.json(), {"detail": MESSAGES["table_expired"], "code": "table_expired"})
        self.assertEqual(self.client.get("/api/data-tables/not-a-uuid").status_code, 404)
        table_id = self.table_id()
        self.clock.now += engine.DATA_TABLE_IDLE_S
        expired = self.client.post(f"/api/data-tables/{table_id}/profiles", json={"steps": []})
        self.assertEqual(expired.status_code, 404)
        self.assertEqual(expired.json()["code"], "table_expired")

    def test_delete_is_idempotent_204(self):
        table_id = self.table_id()
        self.assertEqual(self.client.delete(f"/api/data-tables/{table_id}").status_code, 204)
        self.assertEqual(self.client.delete(f"/api/data-tables/{table_id}").status_code, 204)
        self.assertEqual(self.client.get(f"/api/data-tables/{table_id}").status_code, 404)

    def test_request_bounds_and_strict_dtos_give_the_fixed_message(self):
        table_id = self.table_id()
        url = f"/api/data-tables/{table_id}/views"
        cases = [
            {"steps": [{"op": "dedupe"}] * (engine.MAX_STEPS + 1)},
            {"steps": [], "filter": [{"column": "id", "op": "blank"}] * (engine.MAX_FILTERS + 1)},
            {"steps": [], "limit": engine.MAX_VIEW_LIMIT + 1},
            {"steps": [], "offset": -1},
            {"steps": [], "extra": True},
            {"steps": [{"op": "explode"}]},
            {"steps": [{"op": "fill_blanks", "column": "id", "with": "value"}]},
            {"steps": [], "filter": [{"column": "id", "op": "eq"}]},
            {"steps": [{"op": "split", "column": "name", "at": "text", "into": ["a", "b"]}]},
            {"steps": [{"op": "merge", "columns": ["id"], "into": "x"}]},
            {"steps": [], "highlight": "rule_failures"},
            {"steps": [], "limit": "5"},
            {"steps": [{"op": "case", "column": MARKER, "style": "upper"}]},
        ]
        for body in cases:
            with self.subTest(body=json.dumps(body)[:80]):
                response = self.client.post(url, json=body)
                self.assertEqual(response.status_code, 422)
                self.assertIn(response.json()["code"], {"invalid_request", "column_invalid"})
                self.assertIn(response.json()["detail"], {MESSAGES["invalid_request"], MESSAGES["column_invalid"]})
                self.assertNoEcho(response)
        rules = self.client.post(f"/api/data-tables/{table_id}/rule-checks", json={"steps": [], "rules": [{"column": "id", "kind": "required"}] * (engine.MAX_RULES + 1)})
        self.assertEqual(rules.status_code, 422)
        empty_rules = self.client.post(f"/api/data-tables/{table_id}/rule-checks", json={"steps": [], "rules": []})
        self.assertEqual(empty_rules.status_code, 422)
        bad_rule = self.client.post(f"/api/data-tables/{table_id}/rule-checks", json={"steps": [], "rules": [{"column": "id", "kind": "length", "min": 4, "max": 1}]})
        self.assertEqual(bad_rule.json()["code"], "invalid_request")
        bad_export = self.client.post(f"/api/data-tables/{table_id}/exports", json={"steps": [], "target_format": "pdf"})
        self.assertEqual(bad_export.status_code, 422)

    def test_a_replace_result_over_the_cell_limit_is_the_fixed_422(self):
        table_id = self.table_id()
        step = {"op": "replace", "column": "id", "find": "0", "replace": "z" * engine.MAX_CELL_TEXT_CHARS, "pattern": False}
        response = self.client.post(f"/api/data-tables/{table_id}/views", json={"steps": [step]})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.json(), {"detail": MESSAGES["invalid_request"], "code": "invalid_request"})

    def test_every_step_kind_is_accepted_by_the_dto(self):
        table_id = self.table_id()
        steps = [
            {"op": "trim", "columns": "all"},
            {"op": "trim", "columns": ["name"]},
            {"op": "case", "column": "name", "style": "title"},
            {"op": "fill_blanks", "column": "amount", "with": "previous"},
            {"op": "replace", "column": "name", "find": "a", "replace": "b", "pattern": False},
            {"op": "change_type", "column": "amount", "to": "number"},
            {"op": "split", "column": "name", "at": "first_space", "into": ["first", "last"]},
            {"op": "merge", "columns": ["first", "last"], "separator": " ", "into": "name"},
            {"op": "rename", "column": "name", "to": "who"},
            {"op": "dedupe", "keys": ["id"]},
            {"op": "keep_filtered", "filter": [{"column": "who", "op": "not_blank"}]},
            {"op": "sort", "column": "id", "direction": "desc"},
            {"op": "delete", "column": "amount"},
        ]
        response = self.client.post(f"/api/data-tables/{table_id}/views", json={"steps": steps})
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([c["name"] for c in response.json()["columns"]], ["id", "who"])
        self.assertEqual(len(response.json()["step_counts"]), len(steps))

    def test_inventory_caps_and_openapi(self):
        paths = {route.path for route in data_tables.router.routes}
        self.assertEqual(paths, {"/api/data-tables", "/api/data-tables/{table_id}", "/api/data-tables/{table_id}/views", "/api/data-tables/{table_id}/profiles", "/api/data-tables/{table_id}/rule-checks", "/api/data-tables/{table_id}/charts", "/api/data-tables/{table_id}/exports"})
        self.assertEqual(set(BODY_LIMITS), {"/api/data-tables", "/api/data-tables/*/views", "/api/data-tables/*/profiles", "/api/data-tables/*/rule-checks", "/api/data-tables/*/charts", "/api/data-tables/*/exports"})
        for limit in BODY_LIMITS.values():
            self.assertIs(type(limit), int)
        self.assertEqual(data_tables.EXPOSE_HEADERS, ())
        app = FastAPI()
        app.include_router(data_tables.router)
        schema = app.openapi()
        self.assertIn("TableView", schema["components"]["schemas"])


if __name__ == "__main__":
    unittest.main()
