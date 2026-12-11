"""Entrypoint for the bundled OfficeKit local API sidecar."""

import atexit
import multiprocessing
import os
import sys

from officekit.engines import engine_parent_watch
from officekit.mcp import session as agent_session

if __name__ == "__main__":
    multiprocessing.freeze_support()

if sys.argv[1:2] not in (["--media-cli"], ["--media-mcp"], ["--agent-cli"], ["--agent-mcp"]):
    import uvicorn

    # Minted per launch before the app is imported (it reads the token at import); never inherited.
    os.environ[agent_session.AGENT_TOKEN_ENV] = agent_session.new_agent_token()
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


def start_parent_watch(environment=None):
    parent_pid = sidecar_parent_pid(environment)
    if parent_pid is None:
        return None
    return engine_parent_watch.start_watch_thread(parent_pid)


def start_agent_session(port, environment=None):
    """Publish this sidecar to the agent CLI / MCP; the file is removed on every exit path we control.

    Returns the cleanup callable, or None when there is no agent token or the file cannot be written
    (agents then report that the app is not reachable; the desktop app itself is unaffected).
    """
    env = os.environ if environment is None else environment
    token = env.get(agent_session.AGENT_TOKEN_ENV)
    if not token:
        return None
    try:
        agent_session.write_session(port, token, env)
    except (OSError, ValueError):
        return None

    def cleanup():
        try:
            agent_session.remove_session(token, env)
        except OSError:
            pass

    atexit.register(cleanup)
    engine_parent_watch.EXIT_HOOKS.append(cleanup)
    return cleanup


def run_on_sigterm(cleanup, signal_module=None):
    """uvicorn restores the previous SIGTERM handler after its graceful shutdown and re-raises the
    signal, which ends the process without atexit. Install a handler that cleans up first, then
    exits the default way so the exit status stays "terminated by SIGTERM"."""
    import signal as signal_default

    signals = signal_module or signal_default

    def handler(signum, _frame):
        cleanup()
        signals.signal(signum, signals.SIG_DFL)
        signals.raise_signal(signum)

    signals.signal(signals.SIGTERM, handler)
    return handler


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
        cleanup = start_agent_session(sidecar_api_port())
        if cleanup is not None:
            run_on_sigterm(cleanup)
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
