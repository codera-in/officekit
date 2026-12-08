"""User patterns shared by the text tools and the data tables.

One place compiles a user pattern (a failure keeps only the position, never the pattern), runs it
under a deadline with the ``regex`` module's ``timeout`` (one ``PATTERN_TIMEOUT_S`` budget is spent
across every call made through a ``PatternBudget``), and expands ``$`` references in a replacement.
"""

from __future__ import annotations

import time
from typing import Callable

import regex

MAX_PATTERN_CHARS = 4_096
PATTERN_TIMEOUT_S = 1.0
PHONE_MIN_DIGITS = 7
PHONE_MAX_DIGITS = 15

# Public messages, the same in every router that runs a user pattern.
PATTERN_INVALID_MESSAGE = "The pattern is not valid."
PATTERN_TIMEOUT_MESSAGE = "The pattern took too long. Simplify it and try again."
_DIGITS = "0123456789"  # ASCII only: str.isdigit() also accepts digits int() refuses, such as "²"


class PatternInvalid(ValueError):
    """The pattern does not compile. Only the position is kept (0 when unknown), never the pattern."""

    code = "pattern_invalid"

    def __init__(self, position=None):
        self.position = position if isinstance(position, int) and not isinstance(position, bool) and position >= 0 else 0
        super().__init__(PATTERN_INVALID_MESSAGE)


class PatternTimeout(TimeoutError):
    """The pattern ran past its time budget."""

    code = "pattern_timeout"

    def __init__(self, *_args):
        super().__init__(PATTERN_TIMEOUT_MESSAGE)


def compile_pattern(pattern: str, flags: int = 0):
    """Compile a user pattern; any compiler failure becomes ``PatternInvalid(position)``."""
    try:
        return regex.compile(pattern, flags)
    except regex.error as error:
        raise PatternInvalid(getattr(error, "pos", None)) from None
    except (ValueError, OverflowError, RecursionError):
        raise PatternInvalid(None) from None


class PatternBudget:
    """Spends one time budget across every match or substitution made through it.

    The deadline starts at the first call, so compiling and setup are not charged.
    """

    def __init__(self, timeout_s: float = PATTERN_TIMEOUT_S, clock: Callable[[], float] = time.monotonic):
        self.timeout_s = timeout_s
        self.clock = clock
        self.deadline: float | None = None

    def remaining(self) -> float:
        now = self.clock()
        if self.deadline is None:
            self.deadline = now + self.timeout_s
        left = self.deadline - now
        if left <= 0:
            raise PatternTimeout()
        return left

    def call(self, method, *args):
        """Run ``method(*args, timeout=...)`` within what is left of the budget."""
        try:
            return method(*args, timeout=self.remaining())
        except TimeoutError:
            raise PatternTimeout() from None

    def find_all(self, compiled, text: str) -> list:
        try:
            return list(compiled.finditer(text, timeout=self.remaining()))
        except TimeoutError:
            raise PatternTimeout() from None

    def sub(self, compiled, template: str, text: str) -> str:
        """Replace every match, expanding ``$`` references in ``template``."""
        return self.call(compiled.sub, lambda match: expand(template, match), text)


def expand(template: str, match) -> str:
    """Expand ``$1``..``$99``, ``${name}`` and ``$$`` in ``template``.

    ``$12`` means group 12 only when the pattern has 12 groups; otherwise it is group 1 then "2".
    A reference to a missing group (``$0``, ``$5`` with fewer groups, an unknown name) stays as typed.
    """
    out = []
    index = 0
    length = len(template)
    group_count = len(match.groups())
    names = match.re.groupindex
    while index < length:
        character = template[index]
        if character != "$" or index + 1 >= length:
            out.append(character)
            index += 1
            continue
        following = template[index + 1]
        if following == "$":
            out.append("$")
            index += 2
            continue
        if following in _DIGITS:
            end = index + 2
            if end < length and template[end] in _DIGITS and int(template[index + 1:end + 1]) <= group_count:
                end += 1
            number = int(template[index + 1:end])
            if 0 < number <= group_count:
                out.append(match.group(number) or "")
            else:
                out.append(template[index:end])
            index = end
            continue
        if following == "{":
            close = template.find("}", index + 2)
            name = template[index + 2:close] if close != -1 else ""
            if name in names:
                out.append(match.group(name) or "")
                index = close + 1
                continue
        out.append(character)
        index += 1
    return "".join(out)
