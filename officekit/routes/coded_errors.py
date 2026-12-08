"""Coded error responses: a fixed message, a stable ``code`` and nothing from the request.

``coded_error`` builds one response. ``coded_route`` builds an ``APIRoute`` class that turns
request validation failures and the listed exceptions into coded responses, so a router states
its error map once instead of a hand-written ``try``/``except`` per route class.
"""

from __future__ import annotations

from typing import Callable, Mapping, Union

from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from fastapi.routing import APIRoute

# An error map value: a fixed (status, detail, code), the route's own invalid-request response
# (``INVALID``), or a function of the exception returning a response (``None`` re-raises it).
ErrorAnswer = Union[tuple[int, str, str], object, Callable[[Exception], Response | None]]

INVALID = object()


def coded_error(status: int, detail: str, code: str | None, **extra) -> JSONResponse:
    """``{"detail": detail, "code": code, **extra}``; ``code=None`` leaves the key out."""
    content = {"detail": detail} if code is None else {"detail": detail, "code": code}
    return JSONResponse(status_code=status, content={**content, **extra})


def coded_route(
    errors: Mapping[type[Exception], ErrorAnswer],
    *,
    invalid: Mapping[str, str | None] | None = None,
    invalid_by_path: Mapping[str, Mapping[str, str | None]] | None = None,
) -> type[APIRoute]:
    """An ``APIRoute`` class answering validation failures and ``errors`` with coded responses.

    ``invalid`` is the 422 ``{"detail", "code"}`` for every route; ``invalid_by_path`` gives one per
    route path instead, and a route whose path is missing from it is left unwrapped. The first
    ``errors`` key the exception is an instance of decides the answer, so list subclasses first.
    """

    class CodedRoute(APIRoute):
        def get_route_handler(self):
            handler = super().get_route_handler()
            spec = invalid if invalid_by_path is None else invalid_by_path.get(self.path)
            if spec is None:
                return handler

            def invalid_response() -> JSONResponse:
                return coded_error(422, spec["detail"], spec.get("code"))

            async def coded_handler(request):
                try:
                    return await handler(request)
                except RequestValidationError:
                    return invalid_response()
                except tuple(errors) as error:
                    answer = next(value for kind, value in errors.items() if isinstance(error, kind))
                    if answer is INVALID:
                        return invalid_response()
                    if isinstance(answer, tuple):
                        return coded_error(*answer)
                    response = answer(error)
                    if response is None:
                        raise
                    return response

            return coded_handler

    return CodedRoute
