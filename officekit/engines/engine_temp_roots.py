"""Private temp folders of the API process, and the sweep of those left behind by a killed one.

The desktop app ends the API with a kill, so ``atexit`` cleanup does not run. Each folder name carries the
process id that made it; at the next start a folder whose process is gone is removed.
"""

import os
import re
import shutil
import stat
import tempfile
import threading

import psutil

WORKSPACES = "officekit-workspaces"
MEDIA = "officekit-media"
MEDIA_STAGING = "officekit-media-staging"
_OWNED_NAME = re.compile(rf"(?:{WORKSPACES}|{MEDIA_STAGING}|{MEDIA})-pid([1-9][0-9]{{0,9}})-[a-z0-9_]+")


def owned_prefix(kind: str) -> str:
    """The ``tempfile`` prefix for a folder that belongs to this process."""
    return f"{kind}-pid{os.getpid()}-"


def sweep_abandoned(directory: str | None = None, pid_exists=psutil.pid_exists) -> int:
    """Remove this user's folders whose process has ended. Returns how many went; never raises."""
    directory = directory or tempfile.gettempdir()
    try:
        names = os.listdir(directory)
    except OSError:
        return 0
    removed = 0
    for name in names:
        match = _OWNED_NAME.fullmatch(name)
        if not match:
            continue
        path = os.path.join(directory, name)
        try:
            info = os.lstat(path)
            # A link or another user's folder is never followed or removed.
            if not stat.S_ISDIR(info.st_mode) or (hasattr(os, "getuid") and info.st_uid != os.getuid()):
                continue
            if pid_exists(int(match.group(1))):
                continue
            shutil.rmtree(path)
            removed += 1
        except (OSError, OverflowError):
            continue
    return removed


def start_sweep_thread() -> threading.Thread:
    """Sweep in the background so a large leftover never delays the API."""
    thread = threading.Thread(target=sweep_abandoned, name="officekit-temp-sweep", daemon=True)
    thread.start()
    return thread
