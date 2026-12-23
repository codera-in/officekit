"""Whether this API process may stop now, and how it stops.

The desktop app starts the API when a tool needs it and asks it to stop when it is idle. Each store that keeps work in
memory reports it through ``holds()``: an iterable of ``(kind, seconds left)``, one per piece of work, where None means
it does not end by itself.
"""

import signal
import time
from typing import Literal

from pydantic import BaseModel, ConfigDict, StrictBool
from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse

HOLDS_PATH = '/api/runtime-holds'
SHUTDOWNS_PATH = '/api/runtime-shutdowns'
# Asking about the process is not using it.
_UNCOUNTED = frozenset({HOLDS_PATH, SHUTDOWNS_PATH, '/api/health'})
_NOT_ACTIVITY = frozenset({'/api/license/entitlement'})

HoldKind = Literal['request', 'file-job', 'media-job', 'pdf-job', 'scan', 'cleanup', 'pdf-document', 'data-table', 'file-selection',
                   'output-grant', 'restore-grant', 'rename-undo', 'staged-media', 'invoice-library', 'workspace']


class RuntimeHold(BaseModel):
    kind: HoldKind
    count: int
    expiresInSeconds: float | None


class RuntimeHolds(BaseModel):
    holds: list[RuntimeHold]
    idleSeconds: float


class RuntimeShutdownRequest(BaseModel):
    model_config = ConfigDict(extra='forbid')
    reason: Literal['idle', 'quit', 'update']
    force: StrictBool


class RuntimeShutdown(BaseModel):
    state: Literal['stopping']


class RuntimeState:
    """Requests in flight and the decision to stop. Used on the event loop only, so it needs no lock."""

    def __init__(self, sources=(), clock=time.monotonic):
        self.sources = list(sources)
        self.clock = clock
        self.in_flight = 0
        self.arrivals = 0
        self.last_activity = clock()
        self.stopping = False
        # The server ends as it does on Ctrl+C: answers in progress are sent, then the process cleans up and exits.
        self.stop = lambda: signal.raise_signal(signal.SIGINT)

    def _collect(self):
        found = {}
        for source in self.sources:
            for kind, seconds in source():
                count, longest = found.get(kind, (0, 0.0))
                found[kind] = (count + 1, None if seconds is None or longest is None else max(longest, seconds))
        return [RuntimeHold(kind=kind, count=count, expiresInSeconds=seconds) for kind, (count, seconds) in found.items()]

    async def holds(self):
        # The stores have locks of their own, so they are asked off the event loop.
        holds = await run_in_threadpool(self._collect)
        if self.in_flight:
            holds.append(RuntimeHold(kind='request', count=self.in_flight, expiresInSeconds=None))
        return holds

    def idle_seconds(self):
        return 0.0 if self.in_flight else max(0.0, self.clock() - self.last_activity)

    async def try_stop(self, force):
        """The holds that prevent it, or an empty list when the process is now stopping."""
        if not force and not self.stopping:
            arrivals = self.arrivals
            holds = await self.holds()
            # New work only comes from a request. One that came and went while the stores were asked may have left some.
            if not holds and self.arrivals != arrivals:
                holds = [RuntimeHold(kind='request', count=self.arrivals - arrivals, expiresInSeconds=None)]
            if holds:
                return holds
        if not self.stopping:
            self.stopping = True
            self.stop()
        return []


class RuntimeMiddleware:
    """Counts requests until their last byte is sent, and refuses new ones once the process is stopping."""

    def __init__(self, app, state):
        self.app = app
        self.state = state

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http' or scope['path'] in _UNCOUNTED:
            return await self.app(scope, receive, send)
        state = self.state
        if state.stopping:
            refusal = {'error': {'code': 'backend_stopping', 'message': 'OfficeKit is restarting this tool. Try again.'}}
            return await JSONResponse(refusal, status_code=503)(scope, receive, send)
        state.in_flight += 1
        state.arrivals += 1
        try:
            await self.app(scope, receive, send)
        finally:
            state.in_flight -= 1
            if scope['path'] not in _NOT_ACTIVITY:
                state.last_activity = state.clock()
