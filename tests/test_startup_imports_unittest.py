"""The API starts without the libraries only some tools use (ODS-3, ODS-14); each loads on first use."""

import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
# numpy is not listed: the JPEG XL plugin needs it and must register with Pillow before any image is opened.
ON_FIRST_USE = (
    "aiohttp", "dns", "lxml", "onnxruntime", "openpyxl", "pandas", "pdfminer", "pdfplumber",
    "pptx", "pyhanko", "pypdf", "rapidocr", "reportlab",
)


def test_starting_the_api_loads_no_tool_only_library(tmp_path):
    script = "import json, sys; import app; print(json.dumps(sorted({name.split('.')[0] for name in sys.modules})))"
    environment = {**os.environ, "HOME": str(tmp_path), "APPDATA": str(tmp_path), "PYTHONPATH": str(ROOT)}
    result = subprocess.run(
        [sys.executable, "-W", "ignore", "-c", script], cwd=ROOT, env=environment, capture_output=True, text=True, timeout=120,
    )
    assert result.returncode == 0, result.stderr[-2000:]
    loaded = set(json.loads(result.stdout.strip().splitlines()[-1]))
    assert "fastapi" in loaded
    assert loaded.isdisjoint(ON_FIRST_USE), f"imported at start: {sorted(loaded.intersection(ON_FIRST_USE))}"
