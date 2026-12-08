"""Developer utilities text tools: transformations, line operations, find and replace, extraction.

Tools batch 1 (TB-8, HLD 5.5). Everything runs on this Mac and nothing is stored. Errors never
carry the caller's text or pattern: ``TextToolInputError`` has one fixed message, and a bad
pattern reports only the position the pattern compiler stopped at.

User patterns and the built-in extraction patterns run through the ``regex`` module with a
time limit (``PATTERN_TIMEOUT_S``), so a catastrophic pattern ends in ``PatternTimeout``.
"""

import random
import unicodedata

import regex
from lxml import etree, html as lxml_html

MAX_TEXT_BYTES = 1_048_576
MAX_LINES = 200_000
PATTERN_TIMEOUT_S = 1.0
MAX_SPANS = 10_000
MAX_ITEMS = 100_000
MAX_PATTERN_CHARS = 4_096
PHONE_MIN_DIGITS = 7
PHONE_MAX_DIGITS = 15

TRANSFORMS = ("slug", "strip_html", "straight_quotes", "smart_quotes", "single_spaces")
SORTS = ("none", "asc", "desc", "natural", "length")
THENS = ("keep", "reverse", "shuffle")
EXTRACT_KINDS = ("emails", "links", "phones", "numbers", "tags", "pattern")

# Built-in extraction patterns: fixed, bounded expressions (also run under the time limit).
EMAIL_RE = regex.compile(r"(?<![\w.%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63})*\.[A-Za-z]{2,24}(?![\w])")
LINK_RE = regex.compile(r"(?<![\w])(?:https?://|mailto:|www\.)[^\s<>\"'`]+", regex.IGNORECASE)
PHONE_RE = regex.compile(r"(?<![\w+])\+?\(?\d[\d ().-]{5,40}\d(?!\w)")
NUMBER_RE = regex.compile(r"(?<![\w.,])[-+]?\d+(?:[.,]\d+)*(?![\w])")
TAG_RE = regex.compile(r"(?<![\w#@])[#@]\w+")
_LINK_TRAILING = ".,;:!?)]}'\""
_BARE_LINK_PREFIXES = frozenset({"www", "mailto", "http", "https"})

_BLOCK_GAP_TAGS = frozenset({
    "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "blockquote", "pre",
    "section", "article", "header", "footer", "main", "aside", "nav", "figure", "form", "dl", "hr",
})
_LINE_TAGS = frozenset({"li", "tr", "dt", "dd", "br", "caption"})
_SKIPPED_TAGS = frozenset({"script", "style", "template", "noscript", "head", "title", "iframe", "object"})
_CONTROL_RE = regex.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_BLANK_RUN_RE = regex.compile(r"\n{3,}")
_TRAILING_SPACE_RE = regex.compile(r"[ \t]+\n")
_HORIZONTAL_RUN_RE = regex.compile(r"[ \t  -   　]+")
_SLUG_SEPARATORS_RE = regex.compile(r"[^a-z0-9]+")
_NATURAL_PART_RE = regex.compile(r"(\d+)")
_LINE_BREAK_RE = regex.compile(r"\r\n|\r|\n")

_STRAIGHT = str.maketrans({"‘": "'", "’": "'", "‚": "'", "‛": "'", "“": '"', "”": '"', "„": '"', "‟": '"'})
_OPENING_CONTEXT = frozenset(" \t\n\r([{<-–—/ ")


class TextToolInputError(ValueError):
    """The text or options are outside the supported limits. The message is fixed."""

    public_message = "Text input is invalid or exceeds supported limits."

    def __init__(self):
        super().__init__(self.public_message)


class PatternInvalid(ValueError):
    """The pattern does not compile. Only the position is kept, never the pattern."""

    def __init__(self, position):
        self.position = position if isinstance(position, int) and position >= 0 else 0
        super().__init__("The pattern is not valid.")


class PatternTimeout(TimeoutError):
    """The pattern ran past ``PATTERN_TIMEOUT_S``."""

    def __init__(self):
        super().__init__("The pattern took too long.")


# ---------------------------------------------------------------- shared checks


def _check_text(text) -> str:
    if not isinstance(text, str) or len(text) > MAX_TEXT_BYTES:
        raise TextToolInputError()
    try:
        size = len(text.encode("utf-8"))
    except UnicodeEncodeError as error:
        raise TextToolInputError() from error
    if size > MAX_TEXT_BYTES:
        raise TextToolInputError()
    return text


def _check_choice(value, allowed) -> str:
    if value not in allowed:
        raise TextToolInputError()
    return value


def _check_pattern_text(value, *, allow_empty=False) -> str:
    if not isinstance(value, str) or len(value) > MAX_PATTERN_CHARS or (not value and not allow_empty):
        raise TextToolInputError()
    return value


def _compile(pattern: str, flags: int = 0):
    try:
        return regex.compile(pattern, flags)
    except regex.error as error:
        raise PatternInvalid(error.pos) from None


def _find_all(compiled, text: str) -> list:
    try:
        return list(compiled.finditer(text, timeout=PATTERN_TIMEOUT_S))
    except TimeoutError:
        raise PatternTimeout() from None


def _spans(pairs) -> tuple[list[dict], bool]:
    spans = [{"start": start, "end": end} for start, end in pairs[:MAX_SPANS]]
    return spans, len(pairs) > MAX_SPANS


# ---------------------------------------------------------------- transformations


def _slug(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text)
    ascii_text = "".join(character for character in folded if not unicodedata.combining(character))
    ascii_text = ascii_text.encode("ascii", "ignore").decode("ascii").lower()
    return _SLUG_SEPARATORS_RE.sub("-", ascii_text).strip("-")


def _strip_html(text: str) -> str:
    cleaned = _CONTROL_RE.sub("", text)
    if not cleaned.strip():
        return cleaned.strip()
    parser = lxml_html.HTMLParser(remove_comments=True, remove_pis=True, no_network=True, recover=True)
    root = lxml_html.fragment_fromstring(cleaned, create_parent="div", parser=parser)
    parts: list[str] = []
    skipping = 0
    for event, element in etree.iterwalk(root, events=("start", "end")):
        tag = element.tag if isinstance(element.tag, str) else ""
        tag = tag.lower()
        if event == "start":
            if tag in _SKIPPED_TAGS:
                skipping += 1
            elif not skipping:
                if tag in _BLOCK_GAP_TAGS:
                    parts.append("\n\n")
                elif tag in _LINE_TAGS:
                    parts.append("\n")
                if element.text:
                    parts.append(element.text)
            continue
        if tag in _SKIPPED_TAGS:
            skipping -= 1
        elif not skipping and tag in _BLOCK_GAP_TAGS:
            parts.append("\n\n")
        if element is not root and element.tail and not skipping:
            parts.append(element.tail)
    joined = _TRAILING_SPACE_RE.sub("\n", "".join(parts))
    return _BLANK_RUN_RE.sub("\n\n", joined).strip()


def _smart_quotes(text: str) -> str:
    out = []
    previous = ""
    for character in text:
        if character in "\"'":
            opening = previous == "" or previous in _OPENING_CONTEXT
            if character == '"':
                out.append("“" if opening else "”")
            else:
                out.append("‘" if opening else "’")
        else:
            out.append(character)
        previous = character
    return "".join(out)


def transform(text: str, kind: str) -> str:
    """Return ``text`` changed by one of ``TRANSFORMS``."""
    _check_text(text)
    _check_choice(kind, TRANSFORMS)
    if kind == "slug":
        return _slug(text)
    if kind == "strip_html":
        return _strip_html(text)
    if kind == "straight_quotes":
        return text.translate(_STRAIGHT)
    if kind == "smart_quotes":
        return _smart_quotes(text.translate(_STRAIGHT))
    return _HORIZONTAL_RUN_RE.sub(" ", text)


# ---------------------------------------------------------------- line operations


def _split_lines(text: str) -> list[str]:
    if text == "":
        return []
    lines = _LINE_BREAK_RE.split(text)
    if lines[-1] == "":
        lines.pop()
    return lines


def _natural_key(line: str, fold) -> tuple:
    parts = []
    for index, part in enumerate(_NATURAL_PART_RE.split(fold(line))):
        if not part:
            continue
        parts.append((0, int(part), "") if index % 2 else (1, 0, part))
    return tuple(parts)


def _sorted_lines(lines: list[str], sort: str, ignore_case: bool) -> list[str]:
    fold = str.casefold if ignore_case else (lambda value: value)
    if sort == "none":
        return lines
    if sort == "natural":
        return sorted(lines, key=lambda line: (_natural_key(line, fold), line))
    if sort == "length":
        return sorted(lines, key=lambda line: (len(line), fold(line), line))
    ordered = sorted(lines, key=lambda line: (fold(line), line))
    return ordered[::-1] if sort == "desc" else ordered


def line_operations(text: str, *, trim: bool, remove_empty: bool, dedupe: bool, ignore_case: bool,
                    sort: str, then: str, seed: int | None = None) -> dict:
    """Apply trim, remove empty, remove duplicates, sort, then reverse or shuffle, in that order."""
    _check_text(text)
    _check_choice(sort, SORTS)
    _check_choice(then, THENS)
    lines = _split_lines(text)
    if len(lines) > MAX_LINES:
        raise TextToolInputError()
    lines_in = len(lines)
    if trim:
        lines = [line.strip() for line in lines]
    removed_empty = 0
    if remove_empty:
        kept = [line for line in lines if line.strip()]
        removed_empty = len(lines) - len(kept)
        lines = kept
    removed_duplicates = 0
    if dedupe:
        seen = set()
        kept = []
        for line in lines:
            key = line.casefold() if ignore_case else line
            if key in seen:
                continue
            seen.add(key)
            kept.append(line)
        removed_duplicates = len(lines) - len(kept)
        lines = kept
    lines = _sorted_lines(lines, sort, ignore_case)
    if then == "reverse":
        lines = lines[::-1]
    elif then == "shuffle":
        lines = list(lines)
        random.Random(seed).shuffle(lines)
    return {
        "result": "\n".join(lines),
        "lines_in": lines_in,
        "lines_out": len(lines),
        "removed_empty": removed_empty,
        "removed_duplicates": removed_duplicates,
    }


# ---------------------------------------------------------------- find and replace


def _expand(template: str, match) -> str:
    """Expand ``$1``, ``${name}`` and ``$$``; a reference to a missing group stays as typed."""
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
        if following.isdigit():
            end = index + 2
            if end < length and template[end].isdigit() and int(template[index + 1:end + 1]) <= group_count:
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


def _line_count(text: str, positions) -> int:
    lines = set()
    for position in positions:
        lines.add(text.count("\n", 0, position))
    return len(lines)


def replace(text: str, find: str, replacement: str, *, pattern: bool, match_case: bool, whole_words: bool) -> dict:
    """Replace every match; ``$1`` and ``${name}`` refer to groups when ``pattern`` is on."""
    _check_text(text)
    _check_pattern_text(find)
    _check_pattern_text(replacement, allow_empty=True)
    source = find if pattern else regex.escape(find)
    if whole_words:
        source = rf"(?<!\w)(?:{source})(?!\w)"
    compiled = _compile(source, 0 if match_case else regex.IGNORECASE)
    matches = _find_all(compiled, text)
    out = []
    cursor = 0
    for match in matches:
        out.append(text[cursor:match.start()])
        out.append(_expand(replacement, match) if pattern else replacement)
        cursor = match.end()
    out.append(text[cursor:])
    spans, truncated = _spans([match.span() for match in matches])
    return {
        "result": "".join(out),
        "matches": len(matches),
        "lines_with_matches": _line_count(text, (match.start() for match in matches)),
        "spans": spans,
        "spans_truncated": truncated,
    }


# ---------------------------------------------------------------- extraction


def _built_in_items(kind: str, text: str) -> list[tuple[str, int, int]]:
    compiled = {"emails": EMAIL_RE, "links": LINK_RE, "phones": PHONE_RE, "numbers": NUMBER_RE, "tags": TAG_RE}[kind]
    items = []
    for match in _find_all(compiled, text):
        value, start, end = match.group(0), match.start(), match.end()
        if kind == "links":
            trimmed = value.rstrip(_LINK_TRAILING)
            end -= len(value) - len(trimmed)
            value = trimmed
            if value.lower().rstrip(":/.") in _BARE_LINK_PREFIXES:
                continue
        if kind == "phones":
            digits = sum(character.isdigit() for character in value)
            if not PHONE_MIN_DIGITS <= digits <= PHONE_MAX_DIGITS:
                continue
        items.append((value, start, end))
    return items


def extract(text: str, kind: str, *, pattern: str | None, unique: bool, sort: bool) -> dict:
    """List every email, link, phone number, number, tag or pattern match in ``text``."""
    _check_text(text)
    _check_choice(kind, EXTRACT_KINDS)
    if kind == "pattern":
        compiled = _compile(_check_pattern_text(pattern))
        found = [(match.group(0), match.start(), match.end()) for match in _find_all(compiled, text)]
    else:
        if pattern is not None:
            raise TextToolInputError()
        found = _built_in_items(kind, text)
    values = [value for value, _, _ in found]
    distinct = list(dict.fromkeys(values))
    items = distinct if unique else values
    if sort:
        items = sorted(items, key=lambda value: (value.casefold(), value))
    spans, truncated = _spans([(start, end) for _, start, end in found])
    return {
        "items": items[:MAX_ITEMS],
        "total": len(values),
        "unique_count": len(distinct),
        "spans": spans,
        "spans_truncated": truncated,
    }
