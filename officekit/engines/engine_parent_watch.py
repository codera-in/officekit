"""Exit a helper process once the process that started it is gone.

Used by the sidecar (watching the desktop app) and by its PDF worker (watching the sidecar).
A crash, force quit or update skips every clean shutdown, which left helpers running for days.
"""

import os
import sys
import threading
import time

PARENT_WATCH_INTERVAL_SECONDS = 2.0


# Run before the watch's os._exit, which skips atexit (e.g. removing the agent session file).
EXIT_HOOKS = []


def watch_parent(parent_pid, getppid=os.getppid, sleep=time.sleep, exit_now=os._exit):
    """Block until this process is re-parented, then exit. Comparing getppid() is immune to PID reuse."""
    while getppid() == parent_pid:
        sleep(PARENT_WATCH_INTERVAL_SECONDS)
    for hook in list(EXIT_HOOKS):
        try:
            hook()
        except Exception:  # an exit hook must never keep an orphaned sidecar alive
            pass
    exit_now(0)


def start_watch_thread(parent_pid):
    watcher = threading.Thread(target=watch_parent, args=(parent_pid,), name="officekit-parent-watch", daemon=True)
    watcher.start()
    return watcher


def pool_worker_options(platform=sys.platform):
    """Extra ProcessPoolExecutor arguments so a worker does not outlive the process that owns the pool.

    macOS only: workers are spawned directly there, so the owner is their parent. Elsewhere a
    forkserver or a PyInstaller --onefile bootloader sits in between and the worker would exit at once.
    """
    if platform != "darwin":
        return {}
    return {"initializer": start_watch_thread, "initargs": (os.getpid(),)}
