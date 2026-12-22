"""Agent session file: how the agent CLI and MCP server reach the running OfficeKit app.

The desktop app serves agent tools with the licence it verified. At launch it writes
`~/.officekit/agent-session.json` (mode 0600, `src-tauri/src/agent_session.rs`) with its loopback
port, its pid and a per-launch agent token. A sidecar that runs without the app writes the file itself. That token is accepted only on the routes
in the agent registry, never on the rest of the API, and the licence gate still applies to it.
A file whose process is gone (a crash, SIGKILL) is ignored, so removal on exit is tidying only.
"""

import json
import os
import secrets
import stat
from pathlib import Path

from officekit.engines.engine_api_security import (
    MAX_API_TOKEN_LENGTH,
    MIN_API_TOKEN_LENGTH,
    is_api_authorization_valid,
)
from officekit.mcp.registry import GROUPS

SESSION_PATH_ENV = "OFFICEKIT_AGENT_SESSION"
AGENT_TOKEN_ENV = "OFFICEKIT_AGENT_TOKEN"
SESSION_VERSION = 1
MAX_SESSION_BYTES = 4096
IS_POSIX = os.name == "posix"

AGENT_ROUTES = frozenset(
    (action.method, action.path) for group in GROUPS.values() for action in group["actions"].values()
)


def session_path(environment=None) -> Path:
    """The given environment's override, else the process's, else `~/.officekit/agent-session.json`."""
    env = os.environ if environment is None else environment
    configured = env.get(SESSION_PATH_ENV) or os.environ.get(SESSION_PATH_ENV)
    return Path(configured or Path.home() / ".officekit" / "agent-session.json").expanduser()


def new_agent_token() -> str:
    return secrets.token_urlsafe(32)


def is_agent_token(value) -> bool:
    return (
        isinstance(value, str)
        and MIN_API_TOKEN_LENGTH <= len(value) <= MAX_API_TOKEN_LENGTH
        and value.isascii()
        and all(character.isalnum() or character in "-_" for character in value)
    )


def _valid_port(value) -> bool:
    return type(value) is int and 1 <= value <= 65535


def _process_alive(pid) -> bool:
    """POSIX signal-0 probe; only called from load_session, which returns early off POSIX
    (on Windows os.kill would terminate the process)."""
    if type(pid) is not int or pid < 1:
        return False
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True  # exists, owned by someone else; the token check still guards it
    return True


def is_agent_route(method: str, path: str) -> bool:
    return (method, path) in AGENT_ROUTES


def is_agent_token_valid(authorization, expected) -> bool:
    """Bearer check for the agent token. Unlike the API token, no expected token means no access."""
    return is_agent_token(expected) and is_api_authorization_valid(authorization, expected)


def write_session(port: int, token: str, environment=None) -> Path:
    """Atomically write the session file, readable by this user only."""
    if not _valid_port(port) or not is_agent_token(token):
        raise ValueError("Invalid agent session.")
    path = session_path(environment)
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{secrets.token_hex(8)}.tmp")
    body = json.dumps({"version": SESSION_VERSION, "port": port, "token": token, "pid": os.getpid()})
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            handle.write(body)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise
    return path


def remove_session(token: str, environment=None) -> None:
    """Remove the session file only if it is still ours (a newer app launch may own it)."""
    current = load_session(environment)
    if current is not None and secrets.compare_digest(current["token"], token):
        session_path(environment).unlink(missing_ok=True)


def load_session(environment=None) -> dict | None:
    """The live session, or None when the file is missing, unsafe, malformed or its process is gone.

    POSIX only: the owner and mode checks and the pid probe need it, and the agent helper ships on
    macOS only. On Windows agents keep the in-process path (a source checkout's behaviour).
    """
    if not IS_POSIX:
        return None
    try:
        # One descriptor for the checks and the read, so the file cannot be swapped in between.
        descriptor = os.open(session_path(environment), os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)  # a planted FIFO must not hang
    except OSError:
        return None
    try:
        with os.fdopen(descriptor, "rb") as handle:
            info = os.fstat(handle.fileno())
            if (
                not stat.S_ISREG(info.st_mode)
                or info.st_mode & 0o077
                or info.st_size > MAX_SESSION_BYTES
                or info.st_uid != os.getuid()
            ):
                return None
            document = json.loads(handle.read(MAX_SESSION_BYTES + 1).decode("utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(document, dict) or document.get("version") != SESSION_VERSION:
        return None
    port, token = document.get("port"), document.get("token")
    if not _valid_port(port) or not is_agent_token(token) or not _process_alive(document.get("pid")):
        return None
    return {"port": port, "token": token}
