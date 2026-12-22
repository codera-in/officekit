"""Every OfficeKit tool reaches AI agents through every consumer, or is excluded on purpose.

The rule (AGENTS.md, "AI agent tools"): each API route is either an action in
`officekit/mcp/registry.py` or listed in `NOT_FOR_AGENTS` with a reason. Adding a route
fails here until someone makes that choice, and the default answer is to expose it. Once it
is an action, the checks below make sure every consumer offers it: the MCP tools, the CLI the
skill runs, the agent token's allow-list, the skill text, the Settings group lists and the docs.
"""
import importlib
import json
import re
from functools import lru_cache
from pathlib import Path

import pytest
from pydantic import BaseModel

from officekit.mcp import cli, session
from officekit.mcp.server import option_model
from officekit.mcp.registry import GROUPS, NOT_FOR_AGENTS, exclusion_reason
from officekit.tool_catalog.__main__ import AGENT_ROUTES_PATH, agent_routes
from officekit.mcp.server import tool_definitions

ROOT = Path(__file__).resolve().parents[1]
METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")


@lru_cache(maxsize=1)
def spec():
    import app as api

    return api.app.openapi()


def served_routes():
    """Every route the app serves. OpenAPI, not `app.routes`: included routers are nested there."""
    return {(method.upper(), path) for path, operations in spec()["paths"].items()
            for method in operations if method.upper() in METHODS}


def actions():
    return [(group, name, action) for group, entry in GROUPS.items() for name, action in entry["actions"].items()]


def registered_routes():
    return {(action.method, action.path) for _, _, action in actions()}


def resolve(schema):
    if "$ref" in schema:
        return spec()["components"]["schemas"][schema["$ref"].rsplit("/", 1)[-1]]
    return schema


def _is_binary(schema):
    schema = resolve(schema)
    for option in schema.get("anyOf", [schema]):
        option = resolve(option)
        if option.get("format") == "binary" or option.get("contentMediaType") == "application/octet-stream":
            return "one"
        items = resolve(option.get("items", {})) if option.get("type") == "array" else {}
        if items.get("format") == "binary" or items.get("contentMediaType") == "application/octet-stream":
            return "many"
    return None


def multipart_fields(action):
    """(file fields as {name: (one|many, required)}, other field names) of a form route."""
    operation = spec()["paths"][action.path][action.method.lower()]
    schema = resolve(operation["requestBody"]["content"]["multipart/form-data"]["schema"])
    required = set(schema.get("required", []))
    files, params = {}, set()
    for name, prop in schema.get("properties", {}).items():
        kind = _is_binary(prop)
        if kind:
            files[name] = (kind, name in required)
        else:
            params.add(name)
    return files, params


# The rule -----------------------------------------------------------------

def test_every_route_is_offered_to_agents_or_excluded_with_a_reason():
    registered = registered_routes()
    undecided = sorted(f"{method} {path}" for method, path in served_routes()
                       if (method, path) not in registered and exclusion_reason(method, path) is None)
    assert not undecided, (
        "New API routes must be offered to AI agents or excluded on purpose. Add each one to GROUPS in "
        "officekit/mcp/registry.py (the default), or to NOT_FOR_AGENTS with the reason:\n  " + "\n  ".join(undecided))


def test_no_route_is_both_an_action_and_excluded():
    both = sorted(f"{method} {path}" for method, path in registered_routes() if exclusion_reason(method, path))
    assert not both, f"Exposed and excluded at once: {both}"


def test_every_exclusion_still_matches_a_route_and_gives_a_real_reason():
    served = served_routes()
    for method, pattern, reason in NOT_FOR_AGENTS:
        assert any(exclusion_reason(m, p) == reason and (method in ("*", m)) and _matches(pattern, p)
                   for m, p in served), f"stale exclusion {method} {pattern}"
        assert len(reason) >= 20 and reason.rstrip().endswith((".", ")")), f"give a reason for {pattern}"


def _matches(pattern, path):
    from fnmatch import fnmatchcase

    return fnmatchcase(path, pattern)


# Each action matches the route it calls ------------------------------------

@pytest.mark.parametrize("group,name,action", actions(), ids=lambda value: value if isinstance(value, str) else "")
def test_action_matches_its_route(group, name, action):
    assert (action.method, action.path) in served_routes(), f"{group}/{name} calls a route the app does not serve"
    assert re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", name), f"{group}/{name}: use a short kebab-case name"
    assert action.summary and len(action.summary) <= 80, f"{group}/{name} needs a one-line summary"
    operation = spec()["paths"][action.path][action.method.lower()]
    content = operation.get("requestBody", {}).get("content", {})
    expected = ("form" if "multipart/form-data" in content else "json" if "application/json" in content
                else "query" if operation.get("parameters") else "none")
    assert action.kind == expected, f"{group}/{name} is {expected}, registered as {action.kind}"
    if action.kind != "form":
        assert not action.files and not action.options
        return
    files, params = multipart_fields(action)
    if action.files in ("file", "files"):
        assert set(files) == {action.files}, f"{group}/{name} uploads {sorted(files)}"
        assert files[action.files][0] == ("one" if action.files == "file" else "many")
    else:
        slots = [slot.rstrip("?") for slot in action.files]
        assert slots == list(files), f"{group}/{name} slots {slots} != {list(files)} (in form order)"
        for slot in action.files:
            kind, required = files[slot.rstrip("?")]
            assert kind == "one" and required == (not slot.endswith("?")), f"{group}/{name} slot {slot}"
    for field, model_path in action.options:
        assert field in params, f"{group}/{name}: {field} is not a form field"
        model, model_field = option_model(model_path)
        assert issubclass(model, BaseModel), model_path
        assert model_field is None or model_field in model.model_fields, model_path


# Every consumer offers every action ------------------------------------------

def test_the_agent_token_opens_exactly_the_registered_routes():
    assert session.AGENT_ROUTES == registered_routes()


def test_mcp_tools_offer_every_group_and_action():
    tools = {tool["name"]: tool for tool in tool_definitions(list(GROUPS))}
    for group, entry in GROUPS.items():
        offered = tools[f"officekit_{group}"]["inputSchema"]["properties"]["action"]["enum"]
        assert offered == list(entry["actions"]), group


def test_cli_accepts_every_group():
    parser = cli.build_parser()
    for group in GROUPS:
        assert parser.parse_args(["help", group]).group == group


def _quoted_list(source, pattern):
    match = re.search(pattern, source, re.S)
    assert match, pattern
    return re.findall(r"['\"]([a-z]+)['\"]", match.group(1))


def test_settings_group_lists_match_the_registry():
    rust = (ROOT / "src-tauri/src/agent_settings.rs").read_text(encoding="utf-8")
    js = (ROOT / "assets/officekit-agents.js").read_text(encoding="utf-8")
    assert set(_quoted_list(rust, r"TOOL_GROUPS: \[&str; \d+\] = \[(.*?)\];")) == set(GROUPS)
    assert re.search(rf"TOOL_GROUPS: \[&str; {len(GROUPS)}\]", rust)
    assert set(_quoted_list(js, r"GROUP_IDS = Object\.freeze\(\[(.*?)\]\)")) == set(GROUPS)


def test_skill_lists_every_group_and_action():
    skill = (ROOT / "assets/agent-skill/SKILL.md").read_text(encoding="utf-8")
    for group, entry in GROUPS.items():
        line = re.search(rf"^- `{group}`: (.+)$", skill, re.M)
        assert line, f"SKILL.md has no action line for {group}"
        assert line.group(1).split(", ") == list(entry["actions"]), f"SKILL.md {group} actions are out of date"


def test_docs_list_every_group_and_action():
    docs = (ROOT / "docs/MCP-AGENT-SUPPORT.md").read_text(encoding="utf-8")
    for group, entry in GROUPS.items():
        row = re.search(rf"^\| `officekit_{group}` \| (.+) \|$", docs, re.M)
        assert row, f"docs/MCP-AGENT-SUPPORT.md has no row for officekit_{group}"
        assert row.group(1).split(", ") == list(entry["actions"]), f"docs row for {group} is out of date"
    assert f"## Tools ({len(GROUPS) + 1})" in docs


def test_help_lists_a_groups_actions_for_skill_users(tmp_path):
    import asyncio

    from officekit.mcp.server import OfficeKitMcpServer

    server = OfficeKitMcpServer({"OFFICEKIT_MCP_ALLOWED_DIRS": str(tmp_path), "OFFICEKIT_MCP_OUTPUT_DIR": str(tmp_path)})
    for group, entry in GROUPS.items():
        listed = asyncio.run(server.call_tool("officekit_help", {"group": group}))["content"][0]["text"]
        for name, action in entry["actions"].items():
            assert f"{name}: {action.summary}" in listed


@pytest.mark.parametrize("group,name,action", [a for a in actions() if a[2].options],
                         ids=lambda value: value if isinstance(value, str) else "")
def test_help_documents_json_options(tmp_path, group, name, action):
    import asyncio

    from officekit.mcp.server import OfficeKitMcpServer

    server = OfficeKitMcpServer({"OFFICEKIT_MCP_ALLOWED_DIRS": str(tmp_path), "OFFICEKIT_MCP_OUTPUT_DIR": str(tmp_path)})
    described = asyncio.run(server.call_tool("officekit_help", {"group": group, "action": name}))
    assert "isError" not in described
    body = json.loads(described["content"][0]["text"])
    for field, _ in action.options:
        shown = body["params"][field]
        assert shown.get("fields") or shown.get("one_of"), f"{group}/{name}: help shows no fields for {field}"


def _help(tmp_path, group, name):
    import asyncio

    from officekit.mcp.server import OfficeKitMcpServer

    server = OfficeKitMcpServer({"OFFICEKIT_MCP_ALLOWED_DIRS": str(tmp_path), "OFFICEKIT_MCP_OUTPUT_DIR": str(tmp_path)})
    return json.loads(asyncio.run(server.call_tool("officekit_help", {"group": group, "action": name}))["content"][0]["text"])


def test_help_shows_each_operation_of_a_discriminated_list(tmp_path):
    operations = _help(tmp_path, "image", "rendition")["params"]["operations"]["fields"]["operations"]
    variants = {variant["type"]["const"]: variant for variant in operations["one_of"]}
    assert set(variants) == {"rotate", "flip", "grayscale", "adjust", "border", "density"}
    assert variants["rotate"]["degrees_cw"]["enum"] == [90, 180, 270]


def test_help_describes_a_bare_list_option_as_the_list_itself(tmp_path):
    # /api/screenshot/edit takes the list as the form value, not {"operations": [...]}.
    operations = _help(tmp_path, "image", "screenshot-edit")["params"]["operations"]
    assert operations["type"] == "array (JSON)" and operations["required"] is True
    assert "fields" not in operations
    kinds = {kind for variant in operations["one_of"] for kind in variant["type"].get("enum", [variant["type"].get("const")])}
    assert kinds >= {"rotate", "crop", "blur", "arrow", "text"}


def test_the_desktop_app_opens_the_same_routes_to_agents():
    assert AGENT_ROUTES_PATH.read_text(encoding="utf-8") == agent_routes(), (
        "Run python3 -m officekit.tool_catalog --write after changing the registry")
