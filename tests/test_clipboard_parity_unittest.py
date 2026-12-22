"""The Python clipboard routes answer the shared request list exactly as recorded.

The Rust store replays the same file (`src-tauri/src/clipboard_store_tests.rs`), so the two cannot drift
apart. After an intended change, record again with OFFICEKIT_RECORD_PARITY=1 and check the difference.
"""

import json
import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app as app_module
from officekit.engines.engine_clipboard import ClipboardStore

FIXTURE = Path(__file__).parent / "fixtures" / "clipboard-parity.json"
TIME_KEYS = {"created_at", "last_used_at", "updated_at", "exported_at", "capture_paused_until"}


def fill(value, names):
    if isinstance(value, str):
        for name, found in names.items():
            value = value.replace("{%s}" % name, found)
        return value
    if isinstance(value, dict):
        return {key: fill(item, names) for key, item in value.items()}
    if isinstance(value, list):
        return [fill(item, names) for item in value]
    return value


def plain(value, names, known):
    """The answer with ids and times replaced, so only behaviour is compared."""
    if isinstance(value, dict):
        out = {}
        for key, item in value.items():
            if key in TIME_KEYS and item is not None:
                out[key] = "<time>"
            elif key in ("id", "folder_id") and item not in known:
                out[key] = next((f"<{name}>" for name, found in names.items() if found == item), "<id>")
            else:
                out[key] = plain(item, names, known)
        return out
    if isinstance(value, list):
        return [plain(item, names, known) for item in value]
    return value


def test_python_answers_the_shared_clipboard_requests(tmp_path, monkeypatch):
    monkeypatch.setattr(app_module, "clipboard_store", ClipboardStore(db_path=str(tmp_path / "clipboard.db")))
    client = TestClient(app_module.app)
    steps = json.loads(FIXTURE.read_text(encoding="utf-8"))
    names, known = {}, {"default", "missing", "f1", "s1"}
    answers = []
    for step in steps:
        body = {"json": fill(step["body"], names)} if "body" in step else {}
        response = client.request(step["method"], fill(step["target"], names), **body)
        answer = response.json()
        for name, pointer in step.get("save", {}).items():
            found = answer
            for part in pointer.strip("/").split("/"):
                found = found[part]
            names[name] = found
        answers.append({"status": response.status_code, "answer": plain(answer, names, known)})
    if os.environ.get("OFFICEKIT_RECORD_PARITY") == "1":
        recorded = [
            json.dumps({**{k: v for k, v in step.items() if k != "expect"}, "expect": answer}, ensure_ascii=False)
            for step, answer in zip(steps, answers)
        ]
        FIXTURE.write_text("[\n" + ",\n".join(recorded) + "\n]\n", encoding="utf-8")
        pytest.skip("recorded")
    for step, answer in zip(steps, answers):
        assert answer == step["expect"], f"{step['method']} {step['target']}"
