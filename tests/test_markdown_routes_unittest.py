"""HTTP tests for the Markdown developer routes and the documents to PDF routes (tools batch 1, TB-9)."""

import io
import json

import pytest
from fastapi import APIRouter, FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from starlette.formparsers import MultiPartParser

from officekit.engines.engine_uploads import RequestBodyLimitMiddleware
from officekit.routes import developer, document_pdfs, slice_body_limits, slice_routers

MARKER = "ZZ-ECHO-MARKER-7431"
MARKDOWN_PATHS = (developer.MARKDOWN_RENDER_PATH, developer.MARKDOWN_CONVERT_PATH, developer.MARKDOWN_TOC_PATH)
OPTIONS = {"page": "a4", "margin_mm": 20, "font_size": 11, "page_numbers": True, "toc": False}


@pytest.fixture(scope="module")
def client():
    app = FastAPI()
    app.add_middleware(RequestBodyLimitMiddleware, path_limits={**developer.BODY_LIMITS, **document_pdfs.BODY_LIMITS})
    app.include_router(developer.router)
    app.include_router(document_pdfs.router)
    return TestClient(app)


def markdown_refused(response):
    assert response.status_code == 422
    assert response.json() == {"detail": developer.MARKDOWN_ERROR, "code": "markdown_invalid"}
    assert MARKER not in response.text


def test_markdown_routes_have_caps_messages_and_are_registered():
    for path in MARKDOWN_PATHS:
        assert developer.BODY_LIMITS[path] == 8 * 1024 * 1024
        assert developer.FIXED_ERRORS[path]["code"] == "markdown_invalid"
    limits = slice_body_limits()
    assert limits[document_pdfs.DOCUMENT_PDF_PATH] == limits[document_pdfs.DOCUMENT_PREVIEW_PATH] == 8 * 1024 * 1024
    assert document_pdfs.router in slice_routers()


def test_markdown_rendering(client):
    response = client.post(developer.MARKDOWN_RENDER_PATH, json={"markdown": "# Hi\n\n- [x] **a** [l](javascript:x)\n\n> q\n\n---\n\n![i](a.png)\n\n```js\nx\n```\n\n| t |\n|---|"})
    assert response.status_code == 200
    body = response.json()
    assert [block["type"] for block in body["blocks"]] == ["heading", "list", "quote", "rule", "image", "code", "plain"]
    link = body["blocks"][1]["items"][0]["blocks"][0]["spans"][2]
    assert link == {"type": "link", "href": None, "children": [{"type": "text", "text": "l"}]}
    assert body["outline"] == [{"level": 1, "text": "Hi", "anchor": "hi", "line": 1}]
    assert body["words"] == 6 and body["reading_minutes"] == 1
    page = client.post(developer.MARKDOWN_RENDER_PATH, json={"markdown": "x", "full_page": True, "title": "T"}).json()
    assert "<title>T</title>" in page["html"]


def test_markdown_conversion_and_toc(client):
    converted = client.post(developer.MARKDOWN_CONVERT_PATH, json={"html": "<h2>A</h2><script>x</script>"}).json()
    assert converted == {"markdown": "## A\n", "removed": {"scripts": 1, "styles": 0, "forms": 0, "comments": 0}}
    toc = client.post(developer.MARKDOWN_TOC_PATH, json={"markdown": "## A", "cursor": 0, "levels": "2"}).json()
    assert toc["action"] == "inserted" and toc["markdown"].startswith("<!-- toc -->")


def test_markdown_refusals_never_echo(client):
    markdown_refused(client.post(developer.MARKDOWN_RENDER_PATH, json={"markdown": MARKER, "extra": 1}))
    markdown_refused(client.post(developer.MARKDOWN_RENDER_PATH, json={"markdown": ">" * 40 + MARKER}))
    markdown_refused(client.post(developer.MARKDOWN_RENDER_PATH, json={"markdown": "x", "title": MARKER * 20}))
    markdown_refused(client.post(developer.MARKDOWN_CONVERT_PATH, json={"html": 5}))
    markdown_refused(client.post(developer.MARKDOWN_TOC_PATH, json={"markdown": MARKER, "cursor": -1, "levels": "2"}))
    markdown_refused(client.post(developer.MARKDOWN_TOC_PATH, json={"markdown": MARKER, "cursor": 0, "levels": "1-6"}))
    markdown_refused(client.post(developer.MARKDOWN_TOC_PATH, json={"markdown": MARKER, "cursor": "0", "levels": "2"}))
    too_big = client.post(developer.MARKDOWN_RENDER_PATH, content=b"x" * (8 * 1024 * 1024 + 1), headers={"content-type": "application/json"})
    assert too_big.status_code == 413


def post_document(client, path=document_pdfs.DOCUMENT_PDF_PATH, options=None, **parts):
    data = {"options": json.dumps(options if options is not None else OPTIONS)}
    files = {}
    for key, value in parts.items():
        if key == "file":
            files["file"] = value
        else:
            data[key] = value
    return client.post(path, data=data, files=files or None)


def refused(response, status, code):
    assert response.status_code == status
    assert response.json()["code"] == code
    assert MARKER not in response.text


def test_document_pdf_from_file_and_text(client):
    response = post_document(client, file=("notes.md", b"# Notes\n\nBody", "text/markdown"))
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/pdf"
    assert response.headers["x-officekit-page-count"] == "1"
    assert 'filename="notes.pdf"' in response.headers["content-disposition"]
    assert response.content.startswith(b"%PDF")
    text = post_document(client, text="plain words", source_format="text")
    assert text.status_code == 200 and 'filename="document.pdf"' in text.headers["content-disposition"]
    html = post_document(client, file=("PAGE.HTM", "﻿<p>hi</p>".encode(), "text/html"))
    assert html.status_code == 200


def test_document_preview(client):
    response = post_document(client, document_pdfs.DOCUMENT_PREVIEW_PATH, options={**OPTIONS, "preview_page": 1}, text="# A", source_format="markdown")
    assert response.status_code == 200
    assert response.headers["content-type"] == "image/png"
    assert response.headers["x-officekit-page-count"] == "1"
    assert max(Image.open(io.BytesIO(response.content)).size) == 800
    refused(post_document(client, document_pdfs.DOCUMENT_PREVIEW_PATH, text="# A", source_format="markdown"), 422, "document_invalid")


def test_document_refusals(client):
    refused(post_document(client, file=(f"{MARKER}.rtf", b"x", "text/rtf")), 415, "unsupported_type")
    refused(post_document(client, file=("a.md", b"x" * (4 * 1024 * 1024 + 1), "text/markdown")), 413, "too_large")
    refused(post_document(client, text="x" * (1024 * 1024 + 1), source_format="text"), 413, "too_large")
    refused(post_document(client, text=MARKER), 422, "document_invalid")
    refused(post_document(client, text=MARKER, source_format="rtf"), 422, "document_invalid")
    refused(post_document(client, text=MARKER, source_format="text", file=("a.md", b"x", "text/markdown")), 422, "document_invalid")
    refused(post_document(client, file=("a.md", b"x", "text/markdown"), source_format="markdown"), 422, "document_invalid")
    refused(post_document(client, file=("a.md", b"\xff\xfe" + MARKER.encode(), "text/markdown")), 422, "document_invalid")
    refused(post_document(client, options={**OPTIONS, "margin_mm": 5}, text=MARKER, source_format="text"), 422, "document_invalid")
    refused(post_document(client, options={**OPTIONS, "extra": True}, text=MARKER, source_format="text"), 422, "document_invalid")
    refused(post_document(client, options="{" + MARKER, text="x", source_format="text"), 422, "document_invalid")
    refused(post_document(client, options={**OPTIONS, "title": MARKER * 300}, text="x", source_format="text"), 422, "document_invalid")
    refused(post_document(client, text="漢字", source_format="text"), 422, "unsupported_script")
    refused(post_document(client), 422, "document_invalid")


def test_document_options_over_the_byte_cap(client):
    padded = json.dumps({**OPTIONS, "title": "é" * 199}, ensure_ascii=False) + " " * 3700
    assert len(padded) <= document_pdfs.MAX_OPTIONS_BYTES < len(padded.encode())
    refused(post_document(client, options=padded, text="x", source_format="text"), 422, "document_invalid")
    with pytest.raises(document_pdfs._Refused) as error:
        document_pdfs._options(padded, document_pdfs.DocumentPdfOptions)
    assert error.value.response.status_code == 422


def test_document_options_use_the_strict_parser(client):
    body = json.dumps(OPTIONS)[1:-1]
    duplicate = "{" + body + ', "font_size": 12}'
    not_a_number = "{" + body.replace('"margin_mm": 20', '"margin_mm": NaN') + "}"
    assert "NaN" in not_a_number
    for raw in (duplicate, not_a_number, json.dumps([OPTIONS])):
        response = client.post(document_pdfs.DOCUMENT_PDF_PATH, data={"options": raw, "text": "x", "source_format": "text"})
        refused(response, 422, "document_invalid")
        with pytest.raises(document_pdfs._Refused):
            document_pdfs._options(raw, document_pdfs.DocumentPdfOptions)
    settings = document_pdfs._options(json.dumps({**OPTIONS, "preview_page": 2}), document_pdfs.DocumentPreviewOptions)
    assert document_pdfs._document_options(settings) == document_pdfs.DocumentOptions(**OPTIONS, title=None)


def test_text_cap_is_the_multipart_field_limit():
    assert MultiPartParser.max_part_size == document_pdfs.MAX_DOCUMENT_TEXT_BYTES


def test_other_multipart_failures_are_invalid(client):
    fields = {f"f{index}": "x" for index in range(1001)}
    response = client.post(document_pdfs.DOCUMENT_PDF_PATH, data=fields)
    refused(response, 422, "document_invalid")


def test_other_http_errors_pass_through():
    router = APIRouter(route_class=document_pdfs._DocumentRoute)

    @router.get("/missing")
    async def missing():
        raise HTTPException(status_code=404)

    app = FastAPI()
    app.include_router(router)
    assert TestClient(app).get("/missing").status_code == 404
