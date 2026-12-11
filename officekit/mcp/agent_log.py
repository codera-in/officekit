"""One line per agent tool call, so a failed call can be diagnosed after the fact.

Lines carry the tool, the action, the outcome, the HTTP status and the API's error code or the
local error's class. Never file paths, file names, parameters, results or error messages, which
can hold the user's data. Writing the log never fails a call.
"""

import os
import re
import sys
import time
from pathlib import Path

LOG_PATH_ENV = "OFFICEKIT_AGENT_LOG"
MAX_LOG_BYTES = 1024 * 1024
_NAME = re.compile(r"[a-z0-9-]{1,64}")


def log_path(environment, platform=None, home=None) -> Path:
    configured = environment.get(LOG_PATH_ENV) or os.environ.get(LOG_PATH_ENV)
    if configured:
        return Path(configured).expanduser()
    home_dir = Path(home or Path.home())
    if (platform or sys.platform) == "darwin":
        return home_dir / "Library" / "Logs" / "OfficeKit" / "agent.log"
    return home_dir / ".officekit" / "logs" / "agent.log"


def record(environment, group: str, action, outcome: str) -> None:
    try:
        path = log_path(environment)
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        try:
            if path.stat().st_size >= MAX_LOG_BYTES:
                os.replace(path, path.with_name(path.name + ".1"))
        except FileNotFoundError:
            pass
        stamp = time.strftime("%Y-%m-%dT%H:%M:%S%z")
        safe_action = action if isinstance(action, str) and _NAME.fullmatch(action) else "?"
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(descriptor, "a", encoding="utf-8") as handle:
            handle.write(f"{stamp} {group} {safe_action} {outcome}\n")
    except (OSError, ValueError):
        pass
