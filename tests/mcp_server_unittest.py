import asyncio
import base64
import io
import json
from pathlib import Path

import pytest
from reportlab.pdfgen import canvas

from officekit.mcp.paths import PathPolicy, PathPolicyError
from officekit.mcp.server import OfficeKitMcpServer, enabled_groups, tool_definitions
from officekit.mcp.registry import GROUPS


def make_server(tmp_path, **env):
    allowed = tmp_path / "in"
    allowed.mkdir(exist_ok=True)
    environment = {
        "OFFICEKIT_MCP_ALLOWED_DIRS": str(allowed),
        "OFFICEKIT_MCP_OUTPUT_DIR": str(tmp_path / "out"),
        **env,
    }
    return OfficeKitMcpServer(environment), allowed


def call(server, name, **arguments):
    return asyncio.run(server.call_tool(name, arguments))


def text_of(result):
    return result["content"][0]["text"]


def write_pdf(path: Path, pages):
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer)
    for label in pages:
        pdf.drawString(72, 720, label)
        pdf.showPage()
    pdf.save()
    path.write_bytes(buffer.getvalue())


def test_initialize_and_list_tools_without_importing_the_app(tmp_path):
    server, _ = make_server(tmp_path)
    reply = asyncio.run(server.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}}))
    assert reply["result"]["protocolVersion"] == "2025-06-18"
    listed = asyncio.run(server.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}))
    names = [tool["name"] for tool in listed["result"]["tools"]]
    assert names == ["officekit_help", *(f"officekit_{group}" for group in GROUPS)]
    assert asyncio.run(server.handle({"jsonrpc": "2.0", "method": "notifications/initialized"})) is None
    unknown = asyncio.run(server.handle({"jsonrpc": "2.0", "id": 3, "method": "nope"}))
    assert unknown["error"]["code"] == -32601


def test_tool_groups_can_be_limited_and_unknown_groups_fail():
    assert enabled_groups({"OFFICEKIT_MCP_TOOLS": "pdf, calc"}) == ["pdf", "calc"]
    assert enabled_groups({}) == list(GROUPS)
    with pytest.raises(ValueError):
        enabled_groups({"OFFICEKIT_MCP_TOOLS": "pdf,rm"})


def test_tool_definitions_stay_within_the_token_budget():
    serialized = json.dumps(tool_definitions(list(GROUPS)), separators=(",", ":"))
    # ~4 characters per token; the budget protects agents' context windows.
    assert len(serialized) / 4 < 1500


def test_calculator_runs_in_process_with_api_validation(tmp_path):
    server, _ = make_server(tmp_path)
    ok = call(server, "officekit_calc", action="loan-emi", params={"principal": 100000, "annual_interest_rate": 8, "tenure_years": 5})
    assert "isError" not in ok and "emi" in text_of(ok).lower()
    bad = call(server, "officekit_calc", action="loan-emi", params={"principal": -1, "annual_interest_rate": 8, "tenure_years": 5})
    assert bad["isError"] and "422" in text_of(bad)


def test_help_describes_json_and_form_actions(tmp_path):
    server, _ = make_server(tmp_path)
    described = json.loads(text_of(call(server, "officekit_help", group="calc", action="units-convert")))
    assert described["category"]["enum"][0] == "length"
    assert "page_ranges" in text_of(call(server, "officekit_help", group="pdf", action="text"))
    assert call(server, "officekit_help", group="pdf", action="nope")["isError"]


def test_pdf_text_and_merge_write_outputs_without_overwriting(tmp_path):
    server, allowed = make_server(tmp_path)
    first, second = allowed / "a.pdf", allowed / "b.pdf"
    write_pdf(first, ["alpha page"])
    write_pdf(second, ["beta page"])

    extracted = call(server, "officekit_pdf", action="text", file=str(first))
    assert "alpha page" in text_of(extracted)

    merged = call(server, "officekit_pdf", action="merge", files=[str(first), str(second)])
    saved = Path(json.loads(text_of(merged))["saved"])
    assert saved.parent == (tmp_path / "out").resolve() and saved.read_bytes().startswith(b"%PDF")
    again = Path(json.loads(text_of(call(server, "officekit_pdf", action="merge", files=[str(first), str(second)])))["saved"])
    assert again != saved and saved.exists() and again.exists()


def test_paths_outside_allowed_folders_and_hidden_files_are_rejected(tmp_path):
    server, allowed = make_server(tmp_path)
    outside = tmp_path / "secret.pdf"
    write_pdf(outside, ["x"])
    rejected = call(server, "officekit_pdf", action="text", file=str(outside))
    assert rejected["isError"] and "outside the allowed folders" in text_of(rejected)

    hidden = allowed / ".private.pdf"
    write_pdf(hidden, ["x"])
    assert call(server, "officekit_pdf", action="text", file=str(hidden))["isError"]

    link = allowed / "link.pdf"
    link.symlink_to(outside)
    assert call(server, "officekit_pdf", action="text", file=str(link))["isError"]


def test_invalid_arguments_return_tool_errors(tmp_path):
    server, allowed = make_server(tmp_path)
    assert call(server, "officekit_pdf", action="nope")["isError"]
    assert call(server, "officekit_pdf", action="merge", files=[])["isError"]
    assert call(server, "officekit_calc", action="loan-emi", params="x")["isError"]
    assert call(server, "officekit_missing")["isError"]
    limited = OfficeKitMcpServer({"OFFICEKIT_MCP_TOOLS": "calc"})
    assert asyncio.run(limited.call_tool("officekit_pdf", {"action": "text"}))["isError"]


def test_every_registered_action_targets_a_route_the_app_serves():
    import app as api

    # OpenAPI lists every route; `app.routes` nests included routers (PDF tools, developer tools).
    served = {(method.upper(), path) for path, operations in api.app.openapi()["paths"].items() for method in operations}
    for group in GROUPS.values():
        for name, action in group["actions"].items():
            assert (action.method, action.path) in served, name


def test_clipboard_history_and_other_sensitive_data_are_never_exposed(tmp_path):
    from officekit.mcp.registry import Action, assert_no_sensitive_actions

    assert_no_sensitive_actions()  # the shipped registry is clean
    for path in ("/api/clipboard/items", "/api/clipboard/snippets", "/api/dictate/cleanup", "/api/history"):
        bad = {"x": {"description": "", "actions": {"leak": Action("GET", path, "none")}}}
        with pytest.raises(ValueError):
            assert_no_sensitive_actions(bad)
    server, _ = make_server(tmp_path)
    assert call(server, "officekit_clipboard")["isError"]
    assert not any("clipboard" in tool["name"] for tool in tool_definitions(server.groups))


def test_pii_scan_never_returns_raw_personal_data_but_redact_still_works(tmp_path):
    server, allowed = make_server(tmp_path)
    sample = allowed / "note.txt"
    sample.write_text("Mail jane.doe@example.com card 4111 1111 1111 1111.")
    scan = call(server, "officekit_privacy", action="pii-scan", file=str(sample))
    body = text_of(scan)
    assert "jane.doe@example.com" not in body and "4111 1111 1111 1111" not in body
    matches = json.loads(body)["matches"]
    assert {m["type"] for m in matches} >= {"email", "card"} and all("•" in m["value"] for m in matches)

    ids = json.dumps([m["id"] for m in matches])
    redacted = call(server, "officekit_privacy", action="pii-redact", file=str(sample), params={"selected_ids": ids, "mode": "redact"})
    assert "isError" not in redacted
    assert "jane.doe@example.com" not in text_of(redacted) and "4111" not in text_of(redacted)


def test_secret_generators_are_not_offered_to_agents():
    from officekit.mcp.registry import exclusion_reason

    assert not {"password", "passphrase"} & {word for name in GROUPS["dev"]["actions"] for word in name.split("-")}
    assert "secret" in exclusion_reason("POST", "/api/crypto/password")
    assert "secret" in exclusion_reason("POST", "/api/crypto/passphrase")
    assert not any("/crypto/password" in a.path or "/crypto/passphrase" in a.path
                   for group in GROUPS.values() for a in group["actions"].values())


def saved_path(result):
    return Path(json.loads(text_of(result))["saved"])


def pdf_page_count(path):
    from pypdf import PdfReader

    return len(PdfReader(str(path)).pages)


def test_two_file_tools_take_their_files_in_order(tmp_path):
    server, allowed = make_server(tmp_path)
    old, new = allowed / "old.pdf", allowed / "new.pdf"
    write_pdf(old, ["Total 100", "Page two"])
    write_pdf(new, ["Total 250", "Page two"])

    compared = call(server, "officekit_pdf", action="compare", files=[str(old), str(new)],
                    params={"options": {"whitespace": "ignore"}})
    assert "isError" not in compared, text_of(compared)
    assert "250" in text_of(compared)

    interleaved = call(server, "officekit_pdf", action="interleave", files=[str(old), str(new)],
                       params={"options": {"reverse_b": False, "uneven": "append"}})
    assert "isError" not in interleaved, text_of(interleaved)
    assert pdf_page_count(saved_path(interleaved)) == 4

    for files in ([str(old)], [str(old), str(new), str(old)]):
        wrong = call(server, "officekit_pdf", action="compare", files=files, params={"options": {"whitespace": "ignore"}})
        assert wrong["isError"] and "takes files in this order: old, new" in text_of(wrong)


def test_optional_file_slots_can_be_left_out(tmp_path):
    server, allowed = make_server(tmp_path)
    source = allowed / "report.pdf"
    write_pdf(source, ["Quarterly report"])
    stamped = call(server, "officekit_pdf", action="watermark", file=str(source), params={"options": {
        "kind": "text", "text": "DRAFT", "font_size": 48, "color": "#888888", "opacity": 30, "angle": 45,
        "position": "center"}})
    assert "isError" not in stamped, text_of(stamped)
    assert saved_path(stamped).read_bytes().startswith(b"%PDF")

    written = call(server, "officekit_pdf", action="document-to-pdf", params={
        "text": "# Notes\n\nHello from an agent.", "source_format": "markdown",
        "options": {"page": "a4", "margin_mm": 20, "font_size": 11, "page_numbers": False, "toc": False}})
    assert "isError" not in written, text_of(written)
    assert saved_path(written).read_bytes().startswith(b"%PDF")


def test_images_inside_json_results_are_saved_not_inlined(tmp_path):
    server, _ = make_server(tmp_path)
    result = call(server, "officekit_dev", action="qr-code", params={"payload": "https://example.com", "size_px": 512})
    assert "isError" not in result, text_of(result)
    body = json.loads(text_of(result))
    saved = Path(body["data"]["saved"])
    assert saved.parent == (tmp_path / "out").resolve() and saved.read_bytes().startswith(b"\x89PNG")
    assert len(text_of(result)) < 600, "the image must not be inlined into the agent's context"
    assert body["format"] == "png"


def test_text_tools_keep_base64_output_that_looks_like_a_file(tmp_path):
    # CodeRabbit: Base64 of text starting "%PDF-" decodes to PDF magic; it is still the requested result.
    server, _ = make_server(tmp_path)
    content = "%PDF-" + "A" * 379
    result = call(server, "officekit_dev", action="devtools", params={"operation": "base64_encode", "content": content})
    assert "isError" not in result, text_of(result)
    body = json.loads(text_of(result))
    assert base64.b64decode(body["result"]).decode() == content
    assert not list((tmp_path / "out").glob("*")) if (tmp_path / "out").exists() else True


def test_an_encoder_keeps_its_encoded_result(tmp_path):
    from PIL import Image

    server, allowed = make_server(tmp_path)
    image = allowed / "noise.png"
    Image.effect_noise((64, 64), 80).convert("RGB").save(image)
    result = call(server, "officekit_dev", action="data-uri-encode", file=str(image))
    assert "isError" not in result, text_of(result)
    assert "data:image/png;base64," in text_of(result) and len(text_of(result)) > 512


@pytest.mark.parametrize("text,expected", [
    ("data:image/png;base64," + "iVBORw0KGgo" + "A" * 601, ".png"),  # valid base64 length
    ("A" * 600, None),  # base64 of nothing recognisable stays as text
    ("short", None),
    ("<svg xmlns='http://www.w3.org/2000/svg'>" + " " * 600 + "</svg>", ".svg"),
])
def test_only_long_encoded_files_are_recognised(text, expected):
    from officekit.mcp.server import _decode_encoded

    decoded = _decode_encoded(text)
    assert (decoded[1] if decoded else None) == expected


def test_new_text_and_calculator_tools_run_end_to_end(tmp_path):
    server, _ = make_server(tmp_path)
    cased = call(server, "officekit_dev", action="text-case", params={"text": "hello agent world", "style": "kebab"})
    assert "hello-agent-world" in text_of(cased)
    listed = text_of(call(server, "officekit_help", group="calc"))
    assert "roi: Return on investment" in listed and "loan-emi:" in listed


def test_path_policy_defaults_are_user_folders_and_output_dir(tmp_path):
    policy = PathPolicy({}, cwd=tmp_path, home=tmp_path / "home")
    assert (tmp_path / "home" / "OfficeKit Output").resolve() in policy.roots
    assert (tmp_path / "home" / "Downloads").resolve() in policy.roots
    with pytest.raises(PathPolicyError):
        policy.read_file("")
