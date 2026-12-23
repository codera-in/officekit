"""Exit a helper process once the process that started it is gone.

Used by the sidecar (watching the desktop app) and by its PDF worker (watching the sidecar).
A crash, force quit or update skips every clean shutdown, which left helpers running for days.
"""

import multiprocessing
import os
import threading
import time

import psutil

PARENT_WATCH_INTERVAL_SECONDS = 2.0


def _find(pid):
    try:
        return psutil.Process(pid)
    except psutil.Error:
        return None


def _is_running(process):
    """False too for a process that ended and whose own parent has not noticed yet."""
    try:
        return process is not None and process.is_running() and process.status() != psutil.STATUS_ZOMBIE
    except psutil.Error:
        return False


def watch_parent(app_pid, getppid=os.getppid, find=_find, sleep=time.sleep, exit_now=os._exit, keeps_dead_parent=os.name == "nt"):
    """Block until the app or this process's own parent is gone, then exit.

    On macOS they are the same process. A PyInstaller --onefile build has its bootloader in between, and either may
    be killed without the other. psutil compares start times, so a reused process id does not count as the app.
    Windows goes on naming a parent that has ended, so there the parent is looked at as well.
    """
    parent = getppid()
    pids = {app_pid, parent} if keeps_dead_parent else {app_pid} - {parent}
    watched = [find(pid) for pid in pids]
    while getppid() == parent and all(_is_running(process) for process in watched):
        sleep(PARENT_WATCH_INTERVAL_SECONDS)
    exit_now(0)


def _start(target, *arguments):
    watcher = threading.Thread(target=target, args=arguments, name="officekit-parent-watch", daemon=True)
    watcher.start()
    return watcher


def start_watch_thread(app_pid):
    return _start(watch_parent, app_pid)


def _watch_pool_owner(exit_now=os._exit):
    # Holds on every platform and start method: the owner keeps one end of a pipe that closes when it is gone.
    multiprocessing.parent_process().join()
    exit_now(0)


def _start_pool_watch():
    _start(_watch_pool_owner)


def pool_worker_options():
    """Extra ProcessPoolExecutor arguments so a worker does not outlive the process that owns the pool."""
    return {"initializer": _start_pool_watch}
