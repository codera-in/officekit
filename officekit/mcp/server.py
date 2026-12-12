"""Stdio MCP server exposing OfficeKit's shipped tools to local AI agents.

While the desktop app runs, requests go to its sidecar on loopback with the per-launch agent
token from the session file (see `officekit.mcp.session`): that process holds the licence the
app verified. Without a session (a source checkout), the FastAPI app is served in-process;
there the licence gate has no entitlement unless OFFICEKIT_DEV_UNLOCK=1. The app is imported
lazily so `initialize` and `tools/list` stay instant.
"""

import asyncio
import base64
import importlib
import json
import os
import re
import sys
from email.message import Message

from officekit.mcp import agent_log
from officekit.mcp.paths import PathPolicy, PathPolicyError
from officekit.mcp.registry import GROUPS, assert_no_sensitive_actions
from officekit.mcp.session import load_session
from officekit.mcp.settings import effective_environment

REQUEST_TIMEOUT_SECONDS = 600
APP_NOT_RUNNING = "Could not reach the OfficeKit app. Open OfficeKit and try again."
TIMED_OUT = f"OfficeKit did not finish within {REQUEST_TIMEOUT_SECONDS // 60} minutes. Try a smaller input."
LICENCE_HINT = "Open OfficeKit and make sure it is activated, then try again."

SERVER_INFO = {"name": "officekit", "version": "1.0.0"}
SUPPORTED_PROTOCOLS = ("2025-06-18", "2025-03-26", "2024-11-05")
MAX_INLINE_CHARS = 20_000
TOOLS_ENV = "OFFICEKIT_MCP_TOOLS"
PREFIX = "officekit_"

_FILE_PROPERTIES = {
    "file": {"type": "string", "description": "Absolute path of the input file."},
    "files": {"type": "array", "items": {"type": "string"}, "description": "Absolute input paths, in order."},
}


def enabled_groups(environment) -> list[str]:
    configured = environment.get(TOOLS_ENV, "")
    if configured.strip() == "none":
        return []
    names = [name.strip() for name in configured.split(",") if name.strip()]
    unknown = [name for name in names if name not in GROUPS]
    if unknown:
        raise ValueError(f"Unknown OfficeKit tool group: {', '.join(unknown)}")
    return names or list(GROUPS)


def tool_definitions(groups) -> list[dict]:
    tools = [{
        "name": f"{PREFIX}help",
        "description": "Parameters for one action; omit action to list a group's actions.",
        "inputSchema": {
            "type": "object",
            "properties": {"group": {"type": "string", "enum": list(groups)}, "action": {"type": "string"}},
            "required": ["group"],
        },
    }]
    for name in groups:
        group = GROUPS[name]
        file_based = any(action.files for action in group["actions"].values())
        properties = {
            "action": {"type": "string", "enum": list(group["actions"])},
            "params": {"type": "object", "description": "Action parameters; see officekit_help."},
        }
        if file_based:
            properties.update(_FILE_PROPERTIES)
        tools.append({
            "name": f"{PREFIX}{name}",
            "description": group["description"],
            "inputSchema": {"type": "object", "properties": properties, "required": ["action"]},
        })
    return tools


def _load_app():
    """Import the FastAPI app for in-process use. There is no socket here, so no API token is needed."""
    os.environ.setdefault("OFFICEKIT_DEV_NOAUTH", "1")
    from app import app

    return app


class OfficeKitMcpServer:
    def __init__(self, environment, policy: PathPolicy | None = None, client=None):
        assert_no_sensitive_actions()
        self.environment = environment
        self.groups = enabled_groups(environment)
        self.policy = policy or PathPolicy(environment)
        self._client = client
        self._fixed_client = client is not None
        self._target = None  # (port, token) of the running app the client talks to; None = in-process

    async def _http(self):
        """The client for this call. The session is re-read on every call, so a long MCP session
        follows the app being opened, quit or relaunched (same port, new token) without a restart."""
        if self._fixed_client:
            return self._client
        import httpx

        live = load_session(self.environment)
        target = (live["port"], live["token"]) if live is not None else None
        if self._client is None or target != self._target:
            await self._drop_client()
            if target is not None:
                options = {"base_url": f"http://127.0.0.1:{target[0]}", "trust_env": False,
                           "headers": {"Authorization": f"Bearer {target[1]}"}}
            else:
                options = {"base_url": "http://127.0.0.1", "transport": httpx.ASGITransport(app=_load_app())}
            self._client, self._target = httpx.AsyncClient(timeout=REQUEST_TIMEOUT_SECONDS, **options), target
        return self._client

    async def _drop_client(self):
        if self._fixed_client:
            return  # an injected client is the caller's to keep and close
        stale, self._client = self._client, None
        if stale is not None:
            await stale.aclose()

    # JSON-RPC -----------------------------------------------------------
    async def handle(self, message: dict) -> dict | None:
        method, request_id = message.get("method"), message.get("id")
        if request_id is None:
            return None  # notifications (initialized, cancelled) need no reply
        try:
            result = await self._dispatch(method, message.get("params") or {})
        except KeyError:
            return {"jsonrpc": "2.0", "id": request_id, "error": {"code": -32601, "message": f"Unknown method: {method}"}}
        return {"jsonrpc": "2.0", "id": request_id, "result": result}

    async def _dispatch(self, method, params):
        if method == "initialize":
            requested = params.get("protocolVersion")
            version = requested if requested in SUPPORTED_PROTOCOLS else SUPPORTED_PROTOCOLS[0]
            return {"protocolVersion": version, "capabilities": {"tools": {}}, "serverInfo": SERVER_INFO}
        if method == "ping":
            return {}
        if method == "tools/list":
            return {"tools": tool_definitions(self.groups)}
        if method == "tools/call":
            return await self.call_tool(params.get("name", ""), params.get("arguments") or {})
        raise KeyError(method)

    # Tools --------------------------------------------------------------
    async def call_tool(self, name: str, arguments: dict) -> dict:
        if name == f"{PREFIX}help":
            try:
                return _text(await self._help(arguments))
            except (ValueError, TypeError) as error:
                return _error(str(error))
        group = name.removeprefix(PREFIX)
        if not name.startswith(PREFIX) or group not in self.groups:
            return _error(f"Unknown tool: {name}")
        action = arguments.get("action") if isinstance(arguments, dict) else None
        try:
            result, outcome = await self._run(group, arguments)
        # OSError: reading an input file (permission denied, vanished mid-read).
        except (PathPolicyError, ValueError, TypeError, OSError) as error:
            result, outcome = _error(str(error)), f"error kind={type(error).__name__}"
        agent_log.record(self.environment, group, action, outcome)
        return result

    async def _help(self, arguments) -> str:
        group = arguments.get("group")
        if arguments.get("action") in (None, "") and group in self.groups:
            # The action list, so a skill (which has no tool schema) can discover every action.
            entry = GROUPS[group]
            return "\n".join([entry["description"], *(f"{name}: {action.summary}"
                                                       for name, action in entry["actions"].items())])
        action = self._action(group, arguments.get("action"))
        if action.kind == "none":
            return "No parameters."
        spec = _load_app().openapi()
        operation = spec["paths"][action.path][action.method.lower()]
        if action.kind == "query":
            return json.dumps({p["name"]: _summarize(p["schema"]) for p in operation.get("parameters", [])})
        if action.kind == "form":
            return json.dumps(_form_help(action, operation, spec))
        schema = operation["requestBody"]["content"]["application/json"]["schema"]
        return json.dumps(_properties(schema, spec))

    def _action(self, group, action_name):
        if group not in self.groups:
            raise ValueError(f"Unknown group: {group}")
        action = GROUPS[group]["actions"].get(action_name)
        if action is None:
            raise ValueError(f"Unknown action '{action_name}'. Choose from: {', '.join(GROUPS[group]['actions'])}")
        return action

    async def _run(self, group: str, arguments: dict) -> tuple[dict, str]:
        import httpx

        action = self._action(group, arguments.get("action"))
        params = arguments.get("params") or {}
        if not isinstance(params, dict):
            raise ValueError("params must be an object")
        client = await self._http()
        try:
            if action.kind == "form":
                files = [(field, (name, payload, "application/octet-stream"))
                         for field, name, payload in self._read_inputs(action, arguments)]
                data = {key: _form_value(value) for key, value in params.items()}
                response = await client.request(action.method, action.path, files=files, data=data)
            elif action.kind == "json":
                response = await client.request(action.method, action.path, json=params)
            elif action.kind == "query":
                response = await client.request(action.method, action.path, params=params)
            else:
                response = await client.request(action.method, action.path)
        except httpx.TimeoutException as error:
            return _error(TIMED_OUT), f"error kind={type(error).__name__}"
        except httpx.TransportError as error:
            # The app quit or is still starting. Rebuild the client on the next call.
            await self._drop_client()
            return _error(APP_NOT_RUNNING), f"error kind={type(error).__name__}"
        if response.status_code >= 400:
            body = _json_body(response)
            code = _error_code(body)
            outcome = f"error http={response.status_code}" + (f" code={code}" if code else "")
            return _error(f"HTTP {response.status_code}: {_error_message(body, code, response)}"), outcome
        return self._render(response, action), "ok"

    def _read_inputs(self, action, arguments):
        """(form field, file name, bytes) for each input, read under the folder policy."""
        if action.files == "file":
            fields, values = ["file"], [arguments.get("file")]
        elif action.files == "files":
            values = arguments.get("files")
            if not isinstance(values, list) or not values:
                raise ValueError("files must be a non-empty list of paths")
            fields = ["files"] * len(values)
        else:
            fields, values = self._fill_slots(action, arguments)
        loaded = [self.policy.read_file(value) for value in values]
        return [(field, name, content) for field, (name, content) in zip(fields, loaded)]

    @staticmethod
    def _fill_slots(action, arguments):
        """Named one-file slots (e.g. old, new) take the agent's files in order."""
        given = arguments.get("files")
        if given is None:
            given = [arguments["file"]] if arguments.get("file") is not None else []
        if not isinstance(given, list):
            raise ValueError("files must be a list of paths")
        slots = action.file_slots
        needed = [slot for slot in slots if not slot.endswith("?")]
        order = ", ".join(slot.rstrip("?") + (" (optional)" if slot.endswith("?") else "") for slot in slots)
        if not len(needed) <= len(given) <= len(slots):
            raise ValueError(f"{action.path.rsplit('/', 1)[-1]} takes files in this order: {order}")
        return [slot.rstrip("?") for slot in slots[:len(given)]], given

    # Responses ----------------------------------------------------------
    def _render(self, response, action) -> dict:
        media_type = _media_type(response)
        if media_type == "application/json":
            body = response.json()
            if action.mask_matches:
                body = _mask_matches(body)
            if not action.keep_encoded:
                body = self._save_encoded(body)
            text = json.dumps(body, separators=(",", ":"), ensure_ascii=False)
            return self._inline_or_file(text, ".json", "result")
        if media_type.startswith("text/"):
            suffix = ".md" if media_type == "text/markdown" else ".csv" if media_type == "text/csv" else ".txt"
            return self._inline_or_file(response.text, suffix, "result")
        saved = self.policy.write_file(_attachment_name(response), response.content, "result.bin")
        return _text(json.dumps({"saved": str(saved), "bytes": len(response.content)}))

    def _save_encoded(self, value, key="result"):
        """Images and files a JSON result carries as base64 or data URIs (a QR code, a diff image) are
        written to the output folder and replaced by their path, so they never fill the agent's context."""
        if isinstance(value, dict):
            return {name: self._save_encoded(item, name) for name, item in value.items()}
        if isinstance(value, list):
            return [self._save_encoded(item, key) for item in value]
        decoded = _decode_encoded(value) if isinstance(value, str) else None
        if decoded is None:
            return value
        content, extension = decoded
        saved = self.policy.write_file(f"{re.sub(r'[^A-Za-z0-9_-]+', '_', str(key))[:40] or 'result'}{extension}",
                                       content, f"result{extension}")
        return {"saved": str(saved), "bytes": len(content)}

    def _inline_or_file(self, text: str, suffix: str, fallback: str) -> dict:
        if len(text) <= MAX_INLINE_CHARS:
            return _text(text)
        saved = self.policy.write_file(fallback + suffix, text.encode("utf-8"), fallback + suffix)
        return _text(json.dumps({"saved": str(saved), "chars": len(text), "preview": text[:500]}))


def _text(value: str) -> dict:
    return {"content": [{"type": "text", "text": value}]}


def _error(value: str) -> dict:
    return {"content": [{"type": "text", "text": value}], "isError": True}


def _media_type(response) -> str:
    return response.headers.get("content-type", "").split(";")[0].strip()


def _json_body(response):
    if _media_type(response) != "application/json":
        return None
    try:
        return response.json()
    except ValueError:
        return None


def _error_code(body) -> str | None:
    """The `error.code` of the API's error envelope (licence gate, native grant), if any."""
    error = body.get("error") if isinstance(body, dict) else None
    code = error.get("code") if isinstance(error, dict) else None
    return code if isinstance(code, str) and re.fullmatch(r"[a-z0-9_]{1,64}", code) else None


def _error_message(body, code, response) -> str:
    """Readable reason for a failed call. The API answers either FastAPI's `{"detail": ...}` or
    the `{"error": {"code", "message"}}` envelope; both are read so the reason is never lost."""
    message = None
    if isinstance(body, dict):
        detail, error = body.get("detail"), body.get("error")
        if isinstance(detail, str) and detail:
            message = detail
        elif isinstance(detail, list) and detail:
            message = "; ".join(
                str(item.get("msg", item)) if isinstance(item, dict) else str(item) for item in detail
            )
        elif isinstance(error, dict) and isinstance(error.get("message"), str):
            message = error["message"]
    elif body is None and response.text.strip():
        message = response.text.strip()[:500]
    if not message:
        message = response.reason_phrase or "Request failed."
    if code in ("license_required", "feature_not_licensed"):
        message = f"{message} {LICENCE_HINT}"
    return message


def _mask_hint(value) -> str:
    text = value if isinstance(value, str) else ""
    visible = min(4, len(text) // 4)
    return "•" * (len(text) - visible) + (text[-visible:] if visible else "")


def _mask_matches(body):
    """Agents see what was found and where, never the raw personal data itself."""
    if isinstance(body, dict) and isinstance(body.get("matches"), list):
        body = {**body, "matches": [
            {key: _mask_hint(item[key]) if key == "value" else item[key] for key in item}
            if isinstance(item, dict) else item
            for item in body["matches"]
        ]}
    return body


# Encoded payloads worth a file: long enough that inlining them would waste the agent's context.
MIN_ENCODED_CHARS = 512
_DATA_URI = re.compile(r"data:([a-z0-9.+-]+/[a-z0-9.+-]+)(?:;[a-z0-9=.+-]+)*;base64,([A-Za-z0-9+/=\s]+)", re.I)
_BASE64 = re.compile(r"[A-Za-z0-9+/\s]+={0,2}")
_MAGIC = ((b"\x89PNG\r\n\x1a\n", ".png"), (b"\xff\xd8\xff", ".jpg"), (b"GIF8", ".gif"), (b"%PDF-", ".pdf"),
          (b"PK\x03\x04", ".zip"), (b"<svg", ".svg"), (b"<?xml", ".svg"))
_MEDIA_EXTENSIONS = {"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp",
                     "image/svg+xml": ".svg", "application/pdf": ".pdf", "application/zip": ".zip"}


def _decode_encoded(text: str):
    """(bytes, extension) when `text` is a long data URI, or long base64 of a known file type."""
    if len(text) < MIN_ENCODED_CHARS:
        return None
    match = _DATA_URI.fullmatch(text.strip())
    if match:
        try:
            content = base64.b64decode(match.group(2), validate=False)
        except ValueError:
            return None
        return content, _MEDIA_EXTENSIONS.get(match.group(1).lower(), ".bin")
    if text.lstrip().startswith("<svg") and text.rstrip().endswith("</svg>"):
        return text.encode("utf-8"), ".svg"
    if not _BASE64.fullmatch(text):
        return None
    try:
        content = base64.b64decode(text, validate=False)
    except ValueError:
        return None
    extension = next((ext for magic, ext in _MAGIC if content.startswith(magic)), None)
    return (content, extension) if extension else None


def _form_help(action, operation, spec) -> dict:
    """Files, form fields and the fields of each JSON-object option, from the route's own schema."""
    schema = operation["requestBody"]["content"]["multipart/form-data"]["schema"]
    if "$ref" in schema:
        schema = spec["components"]["schemas"][schema["$ref"].rsplit("/", 1)[-1]]
    required = set(schema.get("required", []))
    slots = action.file_slots
    files = ("one input file" if action.files == "file" else "several input files, in order" if action.files == "files"
             else "files in this order: " + ", ".join(
                 slot.rstrip("?") + (" (optional)" if slot.endswith("?") else "") for slot in slots))
    options = dict(action.options)
    params = {}
    for name, prop in schema.get("properties", {}).items():
        if name in {slot.rstrip("?") for slot in slots}:
            continue
        described = {**_summarize(prop), **({"required": True} if name in required else {})}
        if name in options:
            model, field = option_model(options[name])
            model_schema = model.model_json_schema()
            defs = {"components": {"schemas": model_schema.get("$defs", {})}}
            if field:  # the form value is that field's value itself, e.g. a bare list of operations
                inner = _properties({"properties": {field: model_schema["properties"][field]}}, defs)[field]
                described = {**inner, "type": f"{inner.get('type', 'value')} (JSON)",
                             **({"required": True} if name in required else {})}
            else:
                described = {"type": "object (JSON)", **({"required": True} if name in required else {}),
                             "fields": _properties(model_schema, defs)}
        params[name] = described
    return {"files": files, "params": params, **({"hint": action.hint} if action.hint else {})}


def option_model(path: str):
    """(model, field or None) for an Action option path "module:Class" or "module:Class.field"."""
    module, _, attribute = path.partition(":")
    name, _, field = attribute.partition(".")
    return getattr(importlib.import_module(module), name), field or None


def _form_value(value) -> str:
    return value if isinstance(value, str) else json.dumps(value)


def _attachment_name(response) -> str:
    message = Message()
    message["content-disposition"] = response.headers.get("content-disposition", "")
    return message.get_filename() or re.sub(r"\W+", "_", response.headers.get("content-type", "result"))


def _summarize(schema: dict) -> dict:
    keys = ("type", "const", "enum", "minimum", "maximum", "minLength", "maxLength", "pattern", "default", "description")
    options = schema.get("anyOf")
    if options and "type" not in schema:
        schema = next((o for o in options if o.get("type") != "null"), schema)
    return {key: schema[key] for key in keys if key in schema}


def _properties(schema: dict, spec: dict, depth: int = 0) -> dict:
    """Field summaries of an object schema; nested objects (e.g. a header band) show their fields too."""
    def resolve(value):
        return spec["components"]["schemas"][value["$ref"].rsplit("/", 1)[-1]] if "$ref" in value else value

    schema = resolve(schema)
    required = set(schema.get("required", []))
    fields = {}
    for name, prop in schema.get("properties", {}).items():
        options = prop.get("anyOf", [prop])
        target = next((resolve(option) for option in options if "$ref" in option), None)
        items = prop.get("items", {})
        if target is None:
            target = resolve(items) if "$ref" in items else None
        described = _summarize(prop)
        # A list of a discriminated union (rotate | flip | …): show every variant, or agents cannot build one.
        variants = [resolve(choice) for choice in items.get("oneOf", items.get("anyOf", [])) if "$ref" in choice]
        if len(variants) > 1 and depth < 2:
            described["one_of"] = [_properties(variant, spec, depth + 1) for variant in variants]
        if target is not None:
            described = {**{k: v for k, v in _summarize(target).items() if k != "description"}, **described}
            if target.get("properties") and depth < 2:
                described["fields"] = _properties(target, spec, depth + 1)
        fields[name] = {**described, **({"required": True} if name in required else {})}
    return fields


def serve(environment, stdin=None, stdout=None) -> None:
    stdin, stdout = stdin or sys.stdin, stdout or sys.stdout
    server = OfficeKitMcpServer(effective_environment(environment))
    loop = asyncio.new_event_loop()
    for line in stdin:
        if not line.strip():
            continue
        try:
            message = json.loads(line)
            reply = loop.run_until_complete(server.handle(message)) if isinstance(message, dict) else None
        except json.JSONDecodeError:
            reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
        if reply is not None:
            stdout.write(json.dumps(reply, separators=(",", ":")) + "\n")
            stdout.flush()
