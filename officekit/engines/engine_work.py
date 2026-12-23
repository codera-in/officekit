"""Progress and Cancel for one request the app is waiting on.

The page sends ``X-OfficeKit-Work: <uuid>`` with a request, then reads how far it got and can ask it to stop
(``officekit/routes/running_work.py``). Engines only call ``track``, ``phase`` and ``saving``: they report real
counts and stop at the next page or file. Without the header (agents, tests) all three do nothing but pass through.
Nothing about the file is kept here: only a fixed label, counts and the caller's own id.
"""

import json
import re
import threading
from contextvars import ContextVar

from starlette.concurrency import run_in_threadpool

WORK_HEADER = "X-OfficeKit-Work"
CANCELLED_MESSAGE = "Stopped. Nothing was saved."
MAX_WORKS = 64
_ID = re.compile(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")
_LOCK_POLL_SECONDS = 0.1
_YIELD_SECONDS = 0.001


class WorkCancelled(BaseException):
    """The person pressed Cancel. A BaseException so an engine's ``except Exception`` cannot turn it into an error."""


class Work:
    def __init__(self, key: str):
        self.id, self.stop = key, threading.Event()
        self.counting = False
        self.at = ("", None, None, None)  # One tuple, so a status read never mixes two steps.

    def status(self) -> dict:
        step, done, total, unit = self.at
        return {"id": self.id, "state": "stopping" if self.stop.is_set() else "running",
                "step": step, "done": done, "total": total, "unit": unit}


_works: dict[str, Work] = {}
_works_lock = threading.Lock()
_current: ContextVar[Work | None] = ContextVar("officekit_work", default=None)


def status(key: str) -> dict:
    with _works_lock:
        return _works[key].status()


def cancel(key: str) -> dict:
    with _works_lock:
        _works[key].stop.set()
        return _works[key].status()


def check() -> None:
    """Stop here when Cancel was pressed; otherwise let a waiting PDF request (a page picture) take its turn."""
    work = _current.get()
    if work is not None and work.stop.is_set():
        raise WorkCancelled()
    PDF_LOCK.give_way()


def _set(step, done=None, total=None, unit=None) -> None:
    work = _current.get()
    if work is not None and not work.counting:
        work.at = (step, done, total, unit)
    check()


def phase(step: str) -> None:
    """One call that cannot be counted: say what it is doing, without a number."""
    _set(step)


def track(items, step: str, unit: str = "page"):
    """Yield ``items``, reporting how many are done, and stop between two of them on Cancel.

    While several files are counted, the pages and saves inside each file only listen for Cancel: one count at a time.
    """
    work, total = _current.get(), len(items)
    outer = work is not None and total > 1 and not work.counting
    try:
        for done, item in enumerate(items):
            if outer:
                work.counting = False
            _set(step, done, total, unit)
            if outer:
                work.counting = True
            yield item
    finally:
        if outer:
            work.counting = False
    _set(step, total, total, unit)


def saving(step: str = "Writing the new PDF"):
    """A ``Pdf.save`` progress callback: qpdf's own percentage."""
    return lambda percent: _set(step, percent, 100, "percent")


class _PdfLock:
    """PDFium is not thread safe, so PDF work takes turns. A long job gives way between pages."""

    def __init__(self):
        self._lock, self._count, self._waiting, self._depth = threading.RLock(), threading.Lock(), 0, threading.local()

    def __enter__(self):
        depth = getattr(self._depth, "value", 0)
        if depth == 0 and not self._lock.acquire(blocking=False):
            with self._count:
                self._waiting += 1
            try:
                while not self._lock.acquire(timeout=_LOCK_POLL_SECONDS):
                    work = _current.get()
                    if work is not None and work.stop.is_set():
                        raise WorkCancelled()
            finally:
                with self._count:
                    self._waiting -= 1
        self._depth.value = depth + 1

    def __exit__(self, *_):
        self._depth.value -= 1
        if self._depth.value == 0:
            self._lock.release()

    def give_way(self) -> None:
        if self._waiting and getattr(self._depth, "value", 0):
            self._lock.release()
            try:
                threading.Event().wait(_YIELD_SECONDS)
            finally:
                self._lock.acquire()


PDF_LOCK = _PdfLock()


def _locked(function, args, kwargs):
    with PDF_LOCK:
        check()
        return function(*args, **kwargs)


async def run_pdf(function, *args, **kwargs):
    """Run a PDF engine off the event loop, one at a time, so progress and Cancel are answered meanwhile."""
    return await run_in_threadpool(_locked, function, args, kwargs)


class WorkMiddleware:
    """Registers a request that carries the header, and answers 409 ``cancelled`` instead of a result it stopped."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        key = dict(scope.get("headers") or ()).get(WORK_HEADER.lower().encode(), b"").decode("latin-1")
        work = Work(key) if scope["type"] == "http" and _ID.fullmatch(key) else None
        with _works_lock:
            # A repeated id, or too many at once: run without progress rather than refuse the work.
            if work is not None and (key in _works or len(_works) >= MAX_WORKS):
                work = None
            if work is not None:
                _works[key] = work
        # Always set, even to None: a kept-alive connection can hand this request the last one's context, Cancel and all.
        token = _current.set(work)
        if work is None:
            try:
                return await self.app(scope, receive, send)
            finally:
                _current.reset(token)
        answered = False

        async def guarded(message):
            nonlocal answered
            if message["type"] == "http.response.start" and work.stop.is_set() and message["status"] < 400:
                raise WorkCancelled()
            answered = True
            await send(message)

        try:
            await self.app(scope, receive, guarded)
        except WorkCancelled:
            if not answered:
                await _send_cancelled(send)
        finally:
            _current.reset(token)
            with _works_lock:
                _works.pop(key, None)


async def _send_cancelled(send) -> None:
    body = json.dumps({"detail": {"code": "cancelled", "message": CANCELLED_MESSAGE}}).encode()
    await send({"type": "http.response.start", "status": 409, "headers": [
        (b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
    await send({"type": "http.response.body", "body": body})
