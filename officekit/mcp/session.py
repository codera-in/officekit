"""Agent session file: how the agent CLI and MCP server reach the running OfficeKit app.

The desktop sidecar holds the licence entitlement the app verified, so agent tools are served
by that process. On start it writes `~/.officekit/agent-session.json` (mode 0600) with its
loopback port and a per-launch agent token. That token is accepted only on the routes in the
agent registry, never on the rest of the API, and the licence gate still applies to it.
"""

import hmac
import json
import os
import secrets
import stat
from pathlib import Path

from officekit.mcp.registry import GROUPS

SESSION_PATH_ENV = "OFFICEKIT_AGENT_SESSION"
AGENT_TOKEN_ENV = "OFFICEKIT_AGENT_TOKEN"
SESSION_VERSION = 1
MIN_TOKEN_LENGTH = 32
MAX_TOKEN_LENGTH = 128
MAX_SESSION_BYTES = 4096

AGENT_ROUTES = frozenset(
    (action.method, action.path) for group in GROUPS.values() for action in group["actions"].values()
)


def session_path(environment=None) -> Path:
    env = os.environ if environment is None else environment
    return Path(env.get(SESSION_PATH_ENV) or Path.home() / ".officekit" / "agent-session.json").expanduser()


def new_agent_token() -> str:
    return secrets.token_urlsafe(32)


def _valid_token(value) -> bool:
    return (
        isinstance(value, str)
        and MIN_TOKEN_LENGTH <= len(value) <= MAX_TOKEN_LENGTH
        and value.isascii()
        and all(character.isalnum() or character in "-_" for character in value)
    )


def is_agent_route(method: str, path: str) -> bool:
    return (method, path) in AGENT_ROUTES


def is_agent_token_valid(authorization, expected) -> bool:
    """Constant-time bearer check for the agent token; no expected token means no agent access."""
    if not _valid_token(expected) or not isinstance(authorization, str):
        return False
    scheme, _, presented = authorization.partition(" ")
    return scheme == "Bearer" and hmac.compare_digest(presented.encode(), expected.encode())


def write_session(port: int, token: str, environment=None) -> Path:
    """Atomically write the session file, readable by this user only."""
    if not isinstance(port, int) or not 1 <= port <= 65535 or not _valid_token(token):
        raise ValueError("Invalid agent session.")
    path = session_path(environment)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{secrets.token_hex(8)}.tmp")
    body = json.dumps({"version": SESSION_VERSION, "port": port, "token": token, "pid": os.getpid()})
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(body)
        os.replace(temporary, path)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise
    return path


def remove_session(token: str, environment=None) -> None:
    """Remove the session file only if it is still ours (a newer app launch may own it)."""
    path = session_path(environment)
    current = load_session(environment)
    if current is not None and hmac.compare_digest(current["token"].encode(), token.encode()):
        path.unlink(missing_ok=True)


def load_session(environment=None) -> dict | None:
    """The live session, or None when the file is missing, unsafe or malformed."""
    path = session_path(environment)
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_size > MAX_SESSION_BYTES:
            return None
        if hasattr(os, "getuid") and info.st_uid != os.getuid():
            return None
        document = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(document, dict) or document.get("version") != SESSION_VERSION:
        return None
    port, token = document.get("port"), document.get("token")
    if isinstance(port, bool) or not isinstance(port, int) or not 1 <= port <= 65535 or not _valid_token(token):
        return None
    return {"port": port, "token": token}
