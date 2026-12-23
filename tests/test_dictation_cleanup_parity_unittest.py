"""Python's dictation cleanup answers the shared cases exactly as recorded.

The app cleans dictation in Rust (`src-tauri/src/dictation_cleanup.rs`) and replays the same file, so the two
cannot drift apart. After an intended change, record again with OFFICEKIT_RECORD_PARITY=1 and check the difference.
"""

import json
import os
from pathlib import Path

from officekit.engines.engine_dictation_cleanup import DictationCleanupEngine

FIXTURE = Path(__file__).parent / "fixtures" / "dictation-cleanup-parity.json"


def answer(case):
    try:
        text, steps = DictationCleanupEngine.clean_with_steps(
            case["transcript"],
            dictionary=case.get("dictionary"),
            mode="smart" if case.get("smart") else "rules",
            language=case.get("language"),
            words=case.get("words"),
        )
    except ValueError:
        return {"error": True}
    return {"text": text, **steps}


def test_python_cleans_the_shared_dictation_cases():
    cases = json.loads(FIXTURE.read_text(encoding="utf-8"))
    answers = [answer(case) for case in cases]
    if os.environ.get("OFFICEKIT_RECORD_PARITY"):
        recorded = [{**case, "answer": found} for case, found in zip(cases, answers)]
        FIXTURE.write_text(json.dumps(recorded, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        return
    assert len(cases) >= 60
    for case, found in zip(cases, answers):
        assert found == case["answer"], case["transcript"]
