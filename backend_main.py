"""Entrypoint for the bundled OfficeKit local API sidecar."""

import atexit
import multiprocessing
import os
import sys

from officekit.engines import engine_parent_watch, engine_rename_journal, engine_temp_roots
from officekit.mcp import agent_log
from officekit.mcp import session as agent_session

if __name__ == "__main__":
    multiprocessing.freeze_support()


def runs_behind_gateway(environment=None):
    """True when the desktop app answers on the public port itself and passes requests on to this process."""
    return (os.environ if environment is None else environment).get("OFFICEKIT_GATEWAY") == "1"


def agent_token(environment=None):
    """The app's token for agents, which stays the same when this process is started again. Without the app one is
    minted per launch, and a token from the parent is ignored."""
    given = (os.environ if environment is None else environment).get(agent_session.AGENT_TOKEN_ENV)
    if not runs_behind_gateway(environment):
        return agent_session.new_agent_token()
    if not agent_session.is_agent_token(given):
        raise RuntimeError("The OfficeKit sidecar requires a valid agent token from the desktop app")
    return given


if sys.argv[1:2] not in (["--media-cli"], ["--media-mcp"], ["--agent-cli"], ["--agent-mcp"]):
    import uvicorn

    # The app reads it at import; it is then removed from the environment so the sidecar's child
    # processes do not inherit it.
    AGENT_TOKEN = os.environ[agent_session.AGENT_TOKEN_ENV] = agent_token()
    from app import app, close_stores, rename_journal
    from officekit.engines.engine_api_security import load_sidecar_api_token

    os.environ.pop(agent_session.AGENT_TOKEN_ENV, None)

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


def start_temp_sweep():
    """Remove temp folders left by an API process that was killed."""
    return engine_temp_roots.start_sweep_thread()


def start_rename_recovery(folder):
    """Roll back a batch rename that was cut off by a crash or a kill."""
    return engine_rename_journal.start_recovery_thread(folder)


def start_agent_session(port, token, environment=None):
    """Publish this sidecar to the agent CLI / MCP. Returns True when the session file was written.

    Readers ignore the file once this process is gone (SIGTERM, parent-watch exit, a crash), so
    removing it at a normal exit is tidying only. A failed write leaves agents reporting that the
    app is not reachable; the desktop app itself is unaffected.
    """
    try:
        agent_session.write_session(port, token, environment)
    except (OSError, ValueError) as error:
        # Agents will say the app cannot be reached; the log says why (class only, no path).
        agent_log.record(os.environ if environment is None else environment,
                         "sidecar", "session", f"error kind={type(error).__name__}")
        return False
    atexit.register(_remove_agent_session, token, environment)
    return True


def _remove_agent_session(token, environment=None):
    try:
        agent_session.remove_session(token, environment)
    except OSError:
        pass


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
        start_temp_sweep()
        start_rename_recovery(rename_journal.folder)
        if not runs_behind_gateway():
            start_agent_session(sidecar_api_port(), AGENT_TOKEN)
        uvicorn.run(
            app,
            host="127.0.0.1",
            port=sidecar_api_port(),
            reload=False,
            log_level="warning",
            access_log=False,
            # At quit an answer that takes longer than this is cut off.
            timeout_graceful_shutdown=2,
        )
        close_stores()
    else:
        raise SystemExit(exit_code)
