"""Entrypoint for the bundled OfficeKit local API sidecar."""

import multiprocessing
import os
import sys
import threading
import time

if __name__ == "__main__":
    multiprocessing.freeze_support()

if sys.argv[1:2] not in (["--media-cli"], ["--media-mcp"], ["--agent-cli"], ["--agent-mcp"]):
    import uvicorn

    from app import app
    from officekit.engines.engine_api_security import load_sidecar_api_token

def sidecar_api_port(environment=None):
    value = (os.environ if environment is None else environment).get("OFFICEKIT_API_PORT", "8000")
    if not isinstance(value, str) or not value.isascii() or not value.isdecimal():
        raise ValueError("OFFICEKIT_API_PORT must be a decimal TCP port")
    port = int(value)
    if port < 1 or port > 65535:
        raise ValueError("OFFICEKIT_API_PORT must be between 1 and 65535")
    return port


PARENT_WATCH_INTERVAL_SECONDS = 2.0


def sidecar_parent_pid(environment=None):
    """The desktop app's PID when it launched this sidecar, or None when run on its own."""
    value = (os.environ if environment is None else environment).get("OFFICEKIT_PARENT_PID")
    if value is None:
        return None
    if not isinstance(value, str) or not value.isascii() or not value.isdecimal():
        raise ValueError("OFFICEKIT_PARENT_PID must be a decimal process id")
    pid = int(value)
    if pid < 2 or pid > 2**31 - 1:
        raise ValueError("OFFICEKIT_PARENT_PID must be a valid process id")
    return pid


def watch_parent(parent_pid, getppid=os.getppid, sleep=time.sleep, exit_now=os._exit):
    """Exit once the app that started this sidecar is gone (re-parented to launchd).

    A crash, force quit or update skips the app's clean shutdown, which left one backend per
    lost session running for days. Comparing getppid() is immune to PID reuse.
    """
    while getppid() == parent_pid:
        sleep(PARENT_WATCH_INTERVAL_SECONDS)
    exit_now(0)


def start_parent_watch(environment=None):
    parent_pid = sidecar_parent_pid(environment)
    if parent_pid is None:
        return None
    if os.getppid() != parent_pid:
        os._exit(0)
    watcher = threading.Thread(target=watch_parent, args=(parent_pid,), name="officekit-parent-watch", daemon=True)
    watcher.start()
    return watcher


def main(argv=None):
    arguments = list(sys.argv[1:] if argv is None else argv)
    if arguments[:1] == ["--media-cli"]:
        from officekit.media_cli import run

        return run(arguments[1:])
    if arguments[:1] == ["--media-mcp"]:
        from officekit.media_mcp import main as run_mcp

        run_mcp()
        return 0
    if arguments[:1] == ["--agent-cli"]:
        from officekit.mcp.cli import run as run_agent_cli

        return run_agent_cli(arguments[1:], os.environ)
    if arguments[:1] == ["--agent-mcp"]:
        from officekit.mcp.server import serve

        serve(os.environ)
        return 0
    return None


if __name__ == "__main__":
    exit_code = main()
    if exit_code is None:
        load_sidecar_api_token(os.environ)
        start_parent_watch()
        uvicorn.run(
            app,
            host="127.0.0.1",
            port=sidecar_api_port(),
            reload=False,
            log_level="warning",
            access_log=False,
        )
    else:
        raise SystemExit(exit_code)
