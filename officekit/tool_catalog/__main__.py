"""Print the live merged tool catalogue as JSON for Node tests and doc scripts, or refresh the app's copy.

Usage: ``python3 -m officekit.tool_catalog --json``
       ``python3 -m officekit.tool_catalog --write`` after changing a tool, its search words or the search rules
"""

import json
import sys
from pathlib import Path

from officekit.engines import engine_comms
from officekit.engines.engine_comms import TOOL_REGISTRY
from officekit.mcp.session import AGENT_ROUTES
from officekit.tool_catalog import SLICES

ROOT = Path(__file__).resolve().parents[2]
# The desktop app answers tool search itself (src-tauri/src/tool_search.rs) from this copy.
SEARCH_INDEX_PATH = ROOT / "src-tauri" / "src" / "tool-search-index.json"
# The routes the agent token opens (src-tauri/src/agent_session.rs).
AGENT_ROUTES_PATH = ROOT / "src-tauri" / "src" / "agent-routes.json"
PARITY_PATH = ROOT / "tests" / "fixtures" / "tool-search-parity.json"
PARITY_QUERIES = (
    "", " ", "the", "of to", "zzzz", "p", "e", "pdf", "pdf e", "pdf ed", "e pdfzz", "p e", "PDF Éditor", "pdf page",
    "delete pdf", "delete pages pdf", "image converter", "converter image", "pdf to image", "image to pdf",
    "png to pdf", "pdf to csv", "csv to pdf", "table", "ocr", "unlock unlock pdf", "PDF passwords remove",
    "create archive", "make archive", "split & join", "what's slowing my mac", "sha-256", "20 20 20", "naïve café", "paßword", "PAẞWORD",
    "compress", "shrink photos", "convert", "find duplicates", "日本語", "a", "km to miles", "photo to", "to pdf",
)


def catalogue_payload():
    return {
        "tools": TOOL_REGISTRY,
        "slices": {module.__name__.rsplit(".", 1)[-1]: [tool["id"] for tool in module.TOOLS] for module in SLICES},
    }


def search_index():
    return {
        "tools": engine_comms.CommsEngine.search_tools(""),
        "context_terms": {tool: sorted(terms) for tool, terms in engine_comms.TOOL_SEARCH_CONTEXT_TERMS.items()},
        "synonyms": [sorted(group) for group in engine_comms.TOOL_SEARCH_SYNONYMS],
        "inflections": engine_comms.TOOL_SEARCH_INFLECTIONS,
        "stopwords": sorted(engine_comms.TOOL_SEARCH_STOPWORDS),
    }


def search_parity():
    """The answers the app's search must give: fixed queries, every tool name, and two search words of each tool."""
    queries = list(PARITY_QUERIES)
    for tool in engine_comms.CommsEngine.search_tools(""):
        queries += [tool["name"], *tool["keywords"][:1], *tool["keywords"][-1:]]
    return {query: [tool["id"] for tool in engine_comms.CommsEngine.search_tools(query)] for query in queries}


def rendered(payload):
    """One entry per line, so a change to one tool is a one-line diff."""
    def line(value):
        return json.dumps(value, ensure_ascii=False)

    parts = []
    for key, value in payload.items():
        if key == "tools" and value and isinstance(value[0], dict):
            parts.append(f"{line(key)}: [\n" + ",\n".join(line(item) for item in value) + "\n]")
        else:
            parts.append(f"{line(key)}: {line(value)}")
    return "{\n" + ",\n".join(parts) + "\n}\n"


def agent_routes():
    return "[\n" + ",\n".join(json.dumps(route) for route in sorted(AGENT_ROUTES)) + "\n]\n"


def main(argv):
    if argv == ["--write"]:
        SEARCH_INDEX_PATH.write_text(rendered(search_index()), encoding="utf-8")
        PARITY_PATH.write_text(rendered(search_parity()), encoding="utf-8")
        AGENT_ROUTES_PATH.write_text(agent_routes(), encoding="utf-8")
        return 0
    if argv != ["--json"]:
        sys.stderr.write("usage: python3 -m officekit.tool_catalog --json | --write\n")
        return 2
    sys.stdout.write(json.dumps(catalogue_payload(), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
