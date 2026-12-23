"""Markdown for the Developer utilities Markdown view and documents to PDF (tools batch 1, TB-9, HLD 5.4).

One parser turns Markdown into a typed block tree. The preview, the HTML text, the outline, the table
of contents and the PDF writer all read that tree, so they never disagree. Supported: ATX and setext
headings, paragraphs, bold, italic, inline code, fenced and indented code, links and autolinks,
bulleted, numbered and task lists with nesting, quotes, rules and images (kept as labelled
placeholders, never loaded). Tables and raw HTML lines become ``plain`` blocks shown as text.

HTML input (for HTML to Markdown) is parsed by lxml with no network access; scripts, styles, forms,
frames, objects and comments are dropped and counted. Every limit failure raises
``MarkdownInputError``, whose message is fixed and never contains the input.
"""

import html as html_lib
import math
import re
from dataclasses import dataclass


MAX_MARKDOWN_BYTES = 1_048_576
MAX_BLOCKS = 50_000
MAX_NESTING = 16
# lxml's HTML tree is walked recursively; containers such as div count toward this depth.
MAX_HTML_DEPTH = 200
SAFE_LINK_SCHEMES = ("http", "https", "mailto")
SAFE_IMAGE_SCHEMES = ("http", "https")
TOC_START = "<!-- toc -->"
TOC_END = "<!-- /toc -->"
TOC_LEVELS = {"2": (2, 2), "2-3": (2, 3), "2-4": (2, 4)}
WORDS_PER_MINUTE = 200
TAB_WIDTH = 4
LIST_ITEM_MAX_DIGITS = 9


class MarkdownInputError(ValueError):
    """The Markdown or HTML is outside the supported limits. The message is fixed."""

    public_message = "Markdown input is invalid or exceeds supported limits."

    def __init__(self):
        super().__init__(self.public_message)


# ---------------------------------------------------------------- the tree (mirrors the contract unions)


@dataclass(frozen=True)
class Text:
    text: str


@dataclass(frozen=True)
class Strong:
    children: tuple


@dataclass(frozen=True)
class Em:
    children: tuple


@dataclass(frozen=True)
class Code:
    text: str


@dataclass(frozen=True)
class Link:
    href: str | None
    children: tuple


@dataclass(frozen=True)
class Heading:
    level: int
    spans: tuple
    anchor: str
    line: int


@dataclass(frozen=True)
class Paragraph:
    spans: tuple


@dataclass(frozen=True)
class ListItem:
    checked: bool | None
    blocks: tuple


@dataclass(frozen=True)
class ListBlock:
    ordered: bool
    start: int
    items: tuple


@dataclass(frozen=True)
class CodeBlock:
    language: str
    text: str


@dataclass(frozen=True)
class Quote:
    blocks: tuple


@dataclass(frozen=True)
class Rule:
    pass


@dataclass(frozen=True)
class Image:
    alt: str
    src: str


@dataclass(frozen=True)
class Plain:
    text: str


@dataclass(frozen=True)
class _BreakSpan:
    """A <br> while reading HTML; it becomes a newline once whitespace is collapsed."""


@dataclass(frozen=True)
class _ImageSpan:
    """An inline image while parsing: a standalone one becomes an Image block, any other a label."""

    alt: str
    src: str


_BREAK = "\n"

# ---------------------------------------------------------------- shared helpers

_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_ANCHOR_DROP_RE = re.compile(r"[^\w\s-]")
_ANCHOR_SPACE_RE = re.compile(r"[\s-]+")
_SCHEME_RE = re.compile(r"^([A-Za-z][A-Za-z0-9+.-]*):")
_SAFE_ANCHOR_RE = re.compile(r"^#[\w-]*$")
_HREF_NOISE_RE = re.compile(r"[\x00-\x20\x7f]")
_LANGUAGE_DROP_RE = re.compile(r"[^\w+#.-]")
_ASCII_PUNCTUATION = frozenset("!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~")


def _check_size(text) -> str:
    if not isinstance(text, str) or len(text) > MAX_MARKDOWN_BYTES:
        raise MarkdownInputError()
    try:
        size = len(text.encode("utf-8"))
    except UnicodeEncodeError as error:
        raise MarkdownInputError() from error
    if size > MAX_MARKDOWN_BYTES:
        raise MarkdownInputError()
    return text


def safe_href(href: str) -> str | None:
    """Keep a link only for http, https, mailto or an in-page #anchor; anything else is dropped."""
    value = href.strip()
    if value.startswith("#"):
        return value if _SAFE_ANCHOR_RE.match(value) else None
    scheme = _SCHEME_RE.match(_HREF_NOISE_RE.sub("", value))
    if scheme and scheme.group(1).lower() in SAFE_LINK_SCHEMES:
        return value
    return None


def safe_image_src(src: str) -> bool:
    value = _HREF_NOISE_RE.sub("", src)
    if not value or value.startswith("//"):
        return False
    scheme = _SCHEME_RE.match(value)
    return scheme is None or scheme.group(1).lower() in SAFE_IMAGE_SCHEMES


def spans_text(spans) -> str:
    """The plain text of inline spans."""
    out = []
    for span in spans:
        if isinstance(span, (Text, Code)):
            out.append(span.text)
        elif isinstance(span, _ImageSpan):
            out.append(span.alt)
        else:
            out.append(spans_text(span.children))
    return "".join(out)


def _merge_text(spans) -> tuple:
    """Join neighbouring text spans and turn inline images into labels."""
    merged = []
    for span in spans:
        if isinstance(span, _ImageSpan):
            span = Text(_image_label(span.alt))
        if isinstance(span, Text):
            if not span.text:
                continue
            if merged and isinstance(merged[-1], Text):
                merged[-1] = Text(merged[-1].text + span.text)
                continue
        merged.append(span)
    return tuple(merged)


def _image_label(alt: str) -> str:
    return f"[Image: {alt}]" if alt else "[Image]"


class _Anchors:
    """Heading anchors: the slug of the heading text, numbered when repeated."""

    def __init__(self):
        self.seen: dict[str, int] = {}

    def make(self, title: str) -> str:
        base = _ANCHOR_SPACE_RE.sub("-", _ANCHOR_DROP_RE.sub("", title.lower()).strip()).strip("-") or "section"
        count = self.seen.get(base, 0)
        self.seen[base] = count + 1
        return base if count == 0 else f"{base}-{count}"


# ---------------------------------------------------------------- inline parser


class _Inline:
    """Inline spans with failure memos, so unmatched delimiters never rescan the text."""

    _SPECIAL_RE = re.compile(r"[\\`!\[<*_]")
    _AUTOLINK_RE = re.compile(r"<(https?://[^\s<>]+|mailto:[^\s<>]+|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})>", re.IGNORECASE)
    _closer_cache: dict = {}

    def __init__(self, depth: int):
        if depth > MAX_NESTING:
            raise MarkdownInputError()
        self.depth = depth

    @classmethod
    def _closer(cls, char: str, size: int):
        key = (char, size)
        if key not in cls._closer_cache:
            run = re.escape(char * size)
            after = r"(?![A-Za-z0-9])" if char == "_" else ""
            cls._closer_cache[key] = re.compile(rf"(?<=[^\s{re.escape(char)}]){run}(?!{re.escape(char)}){after}")
        return cls._closer_cache[key]

    @staticmethod
    def _brackets(text: str) -> dict[int, int]:
        pairs: dict[int, int] = {}
        stack: list[int] = []
        index = 0
        while index < len(text):
            character = text[index]
            if character == "\\":
                index += 2
                continue
            if character == "[":
                stack.append(index)
            elif character == "]" and stack:
                pairs[stack.pop()] = index
            index += 1
        return pairs

    @staticmethod
    def _destination(text: str, start: int):
        """Parse ``(dest "title")`` at ``start``; return (dest, end) or None."""
        index = start + 1
        length = len(text)
        while index < length and text[index] in " \t\n":
            index += 1
        if index < length and text[index] == "<":
            close = text.find(">", index + 1)
            if close == -1 or "\n" in text[index + 1:close]:
                return None
            destination = text[index + 1:close]
            index = close + 1
        else:
            depth = 0
            begin = index
            while index < length:
                character = text[index]
                if character == "\\" and index + 1 < length:
                    index += 2
                    continue
                if character in " \t\n":
                    break
                if character == "(":
                    depth += 1
                elif character == ")":
                    if depth == 0:
                        break
                    depth -= 1
                index += 1
            destination = text[begin:index]
        while index < length and text[index] in " \t\n":
            index += 1
        if index < length and text[index] in "\"'(":
            closing = ")" if text[index] == "(" else text[index]
            close = text.find(closing, index + 1)
            if close == -1:
                return None
            index = close + 1
            while index < length and text[index] in " \t\n":
                index += 1
        if index >= length or text[index] != ")":
            return None
        return re.sub(r"\\([!-/:-@\[-`{-~])", r"\1", destination), index + 1

    def parse(self, text: str) -> tuple:
        out: list = []
        buffer: list[str] = []
        brackets = None
        failed_code: dict[int, int] = {}
        failed_emphasis: dict[tuple, int] = {}
        index = 0
        length = len(text)

        def flush():
            if buffer:
                out.append(Text("".join(buffer)))
                buffer.clear()

        while index < length:
            found = self._SPECIAL_RE.search(text, index)
            if found is None:
                buffer.append(text[index:])
                break
            if found.start() > index:
                buffer.append(text[index:found.start()])
                index = found.start()
            character = text[index]
            if character == "\\":
                following = text[index + 1:index + 2]
                if following in _ASCII_PUNCTUATION and following:
                    buffer.append(following)
                    index += 2
                elif following == "\n":
                    buffer.append(_BREAK)
                    index += 2
                else:
                    buffer.append("\\")
                    index += 1
                continue
            if character == "`":
                run_end = index
                while run_end < length and text[run_end] == "`":
                    run_end += 1
                size = run_end - index
                if failed_code.get(size, length + 1) > index:
                    closer = re.compile(rf"(?<!`){'`' * size}(?!`)").search(text, run_end)
                    if closer:
                        content = text[run_end:closer.start()].replace("\n", " ")
                        if len(content) >= 2 and content[0] == " " and content[-1] == " " and content.strip(" "):
                            content = content[1:-1]
                        flush()
                        out.append(Code(content))
                        index = closer.end()
                        continue
                    failed_code[size] = index
                buffer.append("`" * size)
                index = run_end
                continue
            if character == "!" and text[index + 1:index + 2] == "[":
                if brackets is None:
                    brackets = self._brackets(text)
                close = brackets.get(index + 1)
                if close is not None and text[close + 1:close + 2] == "(":
                    parsed = self._destination(text, close + 1)
                    if parsed:
                        flush()
                        out.append(_ImageSpan(spans_text(_Inline(self.depth + 1).parse(text[index + 2:close])), parsed[0].strip()))
                        index = parsed[1]
                        continue
                buffer.append("!")
                index += 1
                continue
            if character == "[":
                if brackets is None:
                    brackets = self._brackets(text)
                close = brackets.get(index)
                if close is not None and text[close + 1:close + 2] == "(":
                    parsed = self._destination(text, close + 1)
                    if parsed:
                        flush()
                        children = _merge_text(_Inline(self.depth + 1).parse(text[index + 1:close]))
                        out.append(Link(safe_href(parsed[0]), children))
                        index = parsed[1]
                        continue
                buffer.append("[")
                index += 1
                continue
            if character == "<":
                auto = self._AUTOLINK_RE.match(text, index)
                if auto:
                    target = auto.group(1)
                    href = target if _SCHEME_RE.match(target) else f"mailto:{target}"
                    flush()
                    out.append(Link(safe_href(href), (Text(target),)))
                    index = auto.end()
                    continue
                buffer.append("<")
                index += 1
                continue
            # * or _ delimiter run
            run_end = index
            while run_end < length and text[run_end] == character:
                run_end += 1
            size = run_end - index
            following = text[run_end:run_end + 1]
            previous = text[index - 1:index] if index else ""
            opener = following != "" and not following.isspace()
            if character == "_" and previous.isalnum():
                opener = False
            if opener:
                for width in ((2, 1) if size >= 2 else (1,)):
                    key = (character, width)
                    if failed_emphasis.get(key, length + 1) <= index:
                        continue
                    closer = self._closer(character, width).search(text, index + width)
                    if closer is None:
                        failed_emphasis[key] = index
                        continue
                    content = text[index + width:closer.start()]
                    flush()
                    children = _merge_text(_Inline(self.depth + 1).parse(content))
                    out.append(Strong(children) if width == 2 else Em(children))
                    index = closer.end()
                    break
                else:
                    buffer.append(character * size)
                    index = run_end
                continue
            buffer.append(character * size)
            index = run_end
        flush()
        return tuple(out)


def parse_inline(text: str, depth: int = 0) -> tuple:
    return _merge_text(_Inline(depth).parse(text))


# ---------------------------------------------------------------- block parser

_FENCE_RE = re.compile(r"^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$")
_ATX_RE = re.compile(r"^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$")
_RULE_RE = re.compile(r"^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$")
_SETEXT_RE = re.compile(r"^ {0,3}(=+|-+)[ \t]*$")
_QUOTE_RE = re.compile(r"^ {0,3}> ?(.*)$")
_BULLET_RE = re.compile(r"^( {0,3})([-+*])(?:([ \t]+)(.*)|[ \t]*)$")
_ORDERED_RE = re.compile(r"^( {0,3})(\d{1,%d})([.)])(?:([ \t]+)(.*)|[ \t]*)$" % LIST_ITEM_MAX_DIGITS)
_TABLE_DELIMITER_RE = re.compile(r"^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$")
_HTML_LINE_RE = re.compile(r"^ {0,3}<(?:/?[A-Za-z][A-Za-z0-9-]*(?:[\s/>]|$)|!--)")
_TASK_RE = re.compile(r"^\[([ xX])\](?:[ \t]+(.*)|$)")
_STANDALONE_IMAGE_RE = re.compile(r"^!\[")


def _expand_indent(line: str) -> str:
    stripped = line.lstrip(" \t")
    prefix = line[:len(line) - len(stripped)]
    return prefix.expandtabs(TAB_WIDTH) + stripped


def _indent(line: str) -> int:
    return len(line) - len(line.lstrip(" "))


def _is_blank(line: str) -> bool:
    return not line.strip()


def _list_match(line: str):
    """(ordered, marker key, start, content indent, rest) for a list item line, else None."""
    bullet = _BULLET_RE.match(line)
    if bullet:
        spaces = bullet.group(3) or " "
        width = len(bullet.group(1)) + 1 + (len(spaces) if len(spaces) <= 4 else 1)
        return False, bullet.group(2), 1, width, bullet.group(4) or ""
    ordered = _ORDERED_RE.match(line)
    if ordered:
        spaces = ordered.group(4) or " "
        width = len(ordered.group(1)) + len(ordered.group(2)) + 1 + (len(spaces) if len(spaces) <= 4 else 1)
        return True, ordered.group(3), int(ordered.group(2)), width, ordered.group(5) or ""
    return None


class _Blocks:
    def __init__(self):
        self.count = 0
        self.anchors = _Anchors()

    def _add(self, blocks: list, block) -> None:
        self.count += 1
        if self.count > MAX_BLOCKS:
            raise MarkdownInputError()
        blocks.append(block)

    def _starts_block(self, line: str) -> bool:
        if _FENCE_RE.match(line) or _ATX_RE.match(line) or _RULE_RE.match(line) or _QUOTE_RE.match(line) or _HTML_LINE_RE.match(line):
            return True
        item = _list_match(line)
        return bool(item and item[4].strip() and (not item[0] or item[2] == 1))

    def _heading(self, level: int, text: str, line: int, depth: int) -> Heading:
        spans = parse_inline(text.strip(), depth)
        return Heading(level, spans, self.anchors.make(spans_text(spans)), line)

    def parse(self, lines: list[tuple[int, str]], depth: int) -> tuple:
        if depth > MAX_NESTING:
            raise MarkdownInputError()
        blocks: list = []
        index = 0
        total = len(lines)
        while index < total:
            number, line = lines[index]
            if _is_blank(line):
                index += 1
                continue
            fence = _FENCE_RE.match(line)
            if fence:
                index = self._fenced(lines, index, fence, blocks)
                continue
            heading = _ATX_RE.match(line)
            if heading:
                self._add(blocks, self._heading(len(heading.group(1)), heading.group(2) or "", number, depth))
                index += 1
                continue
            if _RULE_RE.match(line):
                self._add(blocks, Rule())
                index += 1
                continue
            if _QUOTE_RE.match(line):
                index = self._quote(lines, index, depth, blocks)
                continue
            item = _list_match(line)
            if item:
                index = self._list(lines, index, depth, blocks)
                continue
            if _indent(line) >= TAB_WIDTH:
                index = self._indented_code(lines, index, blocks)
                continue
            if "|" in line and index + 1 < total and _TABLE_DELIMITER_RE.match(lines[index + 1][1]):
                index = self._raw(lines, index, blocks, lambda text: "|" in text)
                continue
            if _HTML_LINE_RE.match(line):
                index = self._raw(lines, index, blocks, lambda text: True)
                continue
            index = self._paragraph(lines, index, depth, blocks)
        return tuple(blocks)

    def _fenced(self, lines, index, fence, blocks) -> int:
        indent, marker, language = len(fence.group(1)), fence.group(2), fence.group(3)
        closing = re.compile(rf"^ {{0,3}}{re.escape(marker[0])}{{{len(marker)},}}[ \t]*$")
        body = []
        index += 1
        while index < len(lines):
            line = lines[index][1]
            if closing.match(line):
                index += 1
                break
            body.append(line[min(indent, _indent(line)):])
            index += 1
        else:
            while body and _is_blank(body[-1]):
                body.pop()
        self._add(blocks, CodeBlock(_LANGUAGE_DROP_RE.sub("", html_lib.unescape(language)), "\n".join(body)))
        return index

    def _indented_code(self, lines, index, blocks) -> int:
        body = []
        while index < len(lines) and (_is_blank(lines[index][1]) or _indent(lines[index][1]) >= TAB_WIDTH):
            body.append(lines[index][1][TAB_WIDTH:])
            index += 1
        while body and _is_blank(body[-1]):
            body.pop()
        self._add(blocks, CodeBlock("", "\n".join(body)))
        return index

    def _raw(self, lines, index, blocks, keep) -> int:
        body = []
        while index < len(lines) and not _is_blank(lines[index][1]) and keep(lines[index][1]):
            body.append(lines[index][1])
            index += 1
        self._add(blocks, Plain("\n".join(body)))
        return index

    def _quote(self, lines, index, depth, blocks) -> int:
        inner = []
        while index < len(lines):
            number, line = lines[index]
            quoted = _QUOTE_RE.match(line)
            if quoted:
                inner.append((number, _expand_indent(quoted.group(1))))
            elif inner and not _is_blank(line) and not _is_blank(inner[-1][1]) and not self._starts_block(line):
                inner.append((number, line))
            else:
                break
            index += 1
        self._add(blocks, Quote(self.parse(inner, depth + 1)))
        return index

    def _list(self, lines, index, depth, blocks) -> int:
        ordered, marker, start, _, _ = _list_match(lines[index][1])
        items = []
        total = len(lines)
        while True:
            # The first line opens the list; later ones were checked against it below.
            _, _, _, width, rest = _list_match(lines[index][1])
            content = [(lines[index][0], rest)]
            index += 1
            while index < total:
                line = lines[index][1]
                if _is_blank(line):
                    ahead = index
                    while ahead < total and _is_blank(lines[ahead][1]):
                        ahead += 1
                    if ahead < total and _indent(lines[ahead][1]) >= width:
                        content.extend((lines[position][0], "") for position in range(index, ahead))
                        index = ahead
                        continue
                    break
                if _indent(line) >= width:
                    content.append((lines[index][0], line[width:]))
                elif _list_match(line) or _is_blank(content[-1][1]) or self._starts_block(line):
                    break
                else:
                    content.append((lines[index][0], line.lstrip(" ")))
                index += 1
            checked = None
            task = _TASK_RE.match(content[0][1])
            if task:
                checked = task.group(1) != " "
                content[0] = (content[0][0], task.group(2) or "")
            self.count += 1
            if self.count > MAX_BLOCKS:
                raise MarkdownInputError()
            items.append(ListItem(checked, self.parse(content, depth + 1)))
            ahead = index
            while ahead < total and _is_blank(lines[ahead][1]):
                ahead += 1
            following = _list_match(lines[ahead][1]) if ahead < total else None
            if not following or following[0] != ordered or (ordered and following[1] != marker):
                break
            index = ahead
        self._add(blocks, ListBlock(ordered, start, tuple(items)))
        return index

    def _paragraph(self, lines, index, depth, blocks) -> int:
        first_number = lines[index][0]
        body = [lines[index][1].strip()]
        index += 1
        while index < len(lines):
            line = lines[index][1]
            if _is_blank(line):
                break
            setext = _SETEXT_RE.match(line)
            if setext:
                level = 1 if setext.group(1)[0] == "=" else 2
                self._add(blocks, self._heading(level, "\n".join(body), first_number, depth))
                return index + 1
            if self._starts_block(line):
                break
            body.append(line.strip())
            index += 1
        text = "\n".join(body)
        spans = _Inline(depth).parse(text)
        if len(spans) == 1 and isinstance(spans[0], _ImageSpan) and _STANDALONE_IMAGE_RE.match(text):
            self._add(blocks, Image(spans[0].alt, spans[0].src))
        else:
            self._add(blocks, Paragraph(_merge_text(spans)))
        return index


def parse_markdown(text: str) -> list:
    """Parse Markdown into a list of blocks, within the size, block and nesting limits."""
    _check_size(text)
    lines = [(number, _expand_indent(line)) for number, line in enumerate(re.split(r"\r\n|\r|\n", _CONTROL_RE.sub("", text)), start=1)]
    return list(_Blocks().parse(lines, 0))


# ---------------------------------------------------------------- HTML input

_DROPPED_TAGS = frozenset({"script", "style", "form", "iframe", "object", "embed", "noscript", "template", "head", "title", "meta", "link", "base", "svg", "math", "button", "select", "textarea", "input"})
_COUNTED_TAGS = {"script": "scripts", "style": "styles", "form": "forms"}
_HEADING_TAGS = {"h1": 1, "h2": 2, "h3": 3, "h4": 4, "h5": 5, "h6": 6}
_STRONG_TAGS = frozenset({"strong", "b"})
_EM_TAGS = frozenset({"em", "i", "cite", "dfn"})
_CODE_TAGS = frozenset({"code", "kbd", "samp", "tt", "var"})
_BLOCK_TAGS = frozenset({
    "html", "body", "div", "section", "article", "main", "header", "footer", "nav", "aside", "figure", "figcaption",
    "details", "summary", "dl", "dt", "dd", "address", "center", "fieldset", "legend", "li", "hgroup", "picture",
})
_WHITESPACE_RE = re.compile(r"[ \t\r\n\f\v]+")
_BREAK_SPACES_RE = re.compile(r" ?\n ?")
_XML_DECLARATION_RE = re.compile(r"^\s*<\?xml[^>]*>", re.IGNORECASE)


def _tag(element) -> str:
    return element.tag.lower() if isinstance(element.tag, str) else ""


def _normalize_spans(spans) -> tuple:
    """Collapse HTML whitespace in text spans, keep <br> as a newline and trim the ends."""
    merged: list = []
    for span in spans:
        if isinstance(span, _BreakSpan):
            span = Text(_BREAK)
        elif isinstance(span, Text):
            span = Text(_WHITESPACE_RE.sub(" ", span.text))
        if isinstance(span, Text) and merged and isinstance(merged[-1], Text):
            merged[-1] = Text(merged[-1].text + span.text)
        else:
            merged.append(span)
    if merged and isinstance(merged[0], Text):
        merged[0] = Text(merged[0].text.lstrip(" "))
    if merged and isinstance(merged[-1], Text):
        merged[-1] = Text(merged[-1].text.rstrip(" "))
    return _merge_text(Text(_BREAK_SPACES_RE.sub(_BREAK, span.text)) if isinstance(span, Text) else span for span in merged)


class _HtmlReader:
    def __init__(self):
        self.anchors = _Anchors()
        self.count = 0

    def _add(self, blocks, block):
        self.count += 1
        if self.count > MAX_BLOCKS:
            raise MarkdownInputError()
        blocks.append(block)

    def spans(self, element, level: int) -> list:
        if level > MAX_HTML_DEPTH:
            raise MarkdownInputError()
        out = []
        if element.text:
            out.append(Text(element.text))
        for child in element:
            out.extend(self._span(child, level + 1))
            if child.tail:
                out.append(Text(child.tail))
        return out

    def _span(self, element, level: int) -> list:
        tag = _tag(element)
        if not tag or tag in _DROPPED_TAGS:
            return []
        if tag == "br":
            return [_BreakSpan()]
        if tag == "img":
            return [Text(_image_label(element.get("alt", "").strip()))]
        if tag in _STRONG_TAGS:
            return [Strong(_normalize_inner(self.spans(element, level)))]
        if tag in _EM_TAGS:
            return [Em(_normalize_inner(self.spans(element, level)))]
        if tag in _CODE_TAGS:
            return [Code(_WHITESPACE_RE.sub(" ", element.text_content()))]
        if tag == "a":
            return [Link(safe_href(element.get("href", "")), _normalize_inner(self.spans(element, level)))]
        return self.spans(element, level)

    def blocks(self, element, depth: int, level: int = 0) -> tuple:
        if depth > MAX_NESTING or level > MAX_HTML_DEPTH:
            raise MarkdownInputError()
        blocks: list = []
        pending: list = []

        def flush():
            spans = _normalize_spans(pending)
            pending.clear()
            if spans_text(spans).strip():
                self._add(blocks, Paragraph(spans))

        if element.text:
            pending.append(Text(element.text))
        for child in element:
            tag = _tag(child)
            if tag and tag not in _DROPPED_TAGS:
                if tag in _HEADING_TAGS:
                    flush()
                    spans = _normalize_spans(self.spans(child, level + 1))
                    self._add(blocks, Heading(_HEADING_TAGS[tag], spans, self.anchors.make(spans_text(spans)), 0))
                elif tag == "p":
                    flush()
                    spans = _normalize_spans(self.spans(child, level + 1))
                    if spans:
                        self._add(blocks, Paragraph(spans))
                elif tag in ("ul", "ol"):
                    flush()
                    self._add(blocks, self._list(child, depth + 1, level + 1))
                elif tag == "pre":
                    flush()
                    code = child.find(".//code")
                    language = ""
                    if code is not None:
                        found = re.search(r"(?:^|\s)language-([\w+#.-]+)", code.get("class", ""))
                        language = found.group(1) if found else ""
                    self._add(blocks, CodeBlock(language, child.text_content().rstrip("\n")))
                elif tag == "blockquote":
                    flush()
                    self._add(blocks, Quote(self.blocks(child, depth + 1, level + 1)))
                elif tag == "hr":
                    flush()
                    self._add(blocks, Rule())
                elif tag == "img":
                    flush()
                    self._add(blocks, Image(child.get("alt", "").strip(), child.get("src", "").strip()))
                elif tag == "table":
                    flush()
                    rows = [" | ".join(_WHITESPACE_RE.sub(" ", cell.text_content()).strip() for cell in row if _tag(cell) in ("td", "th")) for row in child.iter("tr")]
                    self._add(blocks, Plain("\n".join(row for row in rows if row)))
                elif tag in _BLOCK_TAGS:
                    flush()
                    blocks.extend(self.blocks(child, depth, level + 1))
                else:
                    pending.extend(self._span(child, level + 1))
            if child.tail:
                pending.append(Text(child.tail))
        flush()
        return tuple(blocks)

    def _list(self, element, depth: int, level: int) -> ListBlock:
        if depth > MAX_NESTING:
            raise MarkdownInputError()
        items = []
        for child in element:
            if _tag(child) != "li":
                continue
            box = _own_checkbox(child)
            checked = None if box is None else box.get("checked") is not None
            items.append(ListItem(checked, self.blocks(child, depth, level + 1)))
        try:
            start = int(element.get("start", "1"))
        except ValueError:
            start = 1
        return ListBlock(_tag(element) == "ol", max(0, min(start, 10**LIST_ITEM_MAX_DIGITS - 1)), tuple(items))


def _own_checkbox(item):
    """The list item's first checkbox that does not belong to a list nested inside it."""
    for box in item.iter("input"):
        parent = box.getparent()
        while parent is not item and _tag(parent) not in ("ul", "ol", "li"):
            parent = parent.getparent()
        if parent is item and box.get("type", "").lower() == "checkbox":
            return box
    return None


def _normalize_inner(spans) -> tuple:
    return _normalize_spans(spans)


def parse_html(source: str) -> tuple[list, dict]:
    """Blocks from HTML, plus how many scripts, styles, forms and comments were removed."""
    _check_size(source)
    removed = {"scripts": 0, "styles": 0, "forms": 0, "comments": 0}
    cleaned = _XML_DECLARATION_RE.sub("", _CONTROL_RE.sub("", source))
    if not cleaned.strip():
        return [], removed
    from lxml import etree, html as lxml_html

    parser = lxml_html.HTMLParser(remove_comments=False, remove_pis=True, no_network=True, recover=True)
    try:
        root = etree.fromstring(f"<html><body>{cleaned}</body></html>", parser)
    except (ValueError, etree.LxmlError) as error:
        raise MarkdownInputError() from error
    for element in root.iter():
        if element.tag is etree.Comment:
            removed["comments"] += 1
        else:
            key = _COUNTED_TAGS.get(_tag(element))
            if key:
                removed[key] += 1
    body = root.find("body")
    return list(_HtmlReader().blocks(body if body is not None else root, 0)), removed


# ---------------------------------------------------------------- writers


def _escape(value: str) -> str:
    return html_lib.escape(value, quote=True)


def _html_spans(spans) -> str:
    out = []
    for span in spans:
        if isinstance(span, Text):
            out.append(_escape(span.text))
        elif isinstance(span, Code):
            out.append(f"<code>{_escape(span.text)}</code>")
        elif isinstance(span, Strong):
            out.append(f"<strong>{_html_spans(span.children)}</strong>")
        elif isinstance(span, Em):
            out.append(f"<em>{_html_spans(span.children)}</em>")
        elif span.href:
            out.append(f'<a href="{_escape(span.href)}">{_html_spans(span.children)}</a>')
        else:
            out.append(_html_spans(span.children))
    return "".join(out)


def _html_block(block) -> str:
    if isinstance(block, Heading):
        return f'<h{block.level} id="{_escape(block.anchor)}">{_html_spans(block.spans)}</h{block.level}>'
    if isinstance(block, Paragraph):
        return f"<p>{_html_spans(block.spans)}</p>"
    if isinstance(block, ListBlock):
        tag = "ol" if block.ordered else "ul"
        opening = f'<ol start="{block.start}">' if block.ordered and block.start != 1 else f"<{tag}>"
        items = []
        for item in block.items:
            box = "" if item.checked is None else ('<input type="checkbox" disabled checked> ' if item.checked else '<input type="checkbox" disabled> ')
            items.append(f"<li>{box}{''.join(_html_block(child) for child in item.blocks)}</li>")
        return "\n".join([opening, *items, f"</{tag}>"])
    if isinstance(block, CodeBlock):
        language = f' class="language-{_escape(block.language)}"' if block.language else ""
        return f"<pre><code{language}>{_escape(block.text)}</code></pre>"
    if isinstance(block, Quote):
        return "\n".join(["<blockquote>", *(_html_block(child) for child in block.blocks), "</blockquote>"])
    if isinstance(block, Rule):
        return "<hr>"
    if isinstance(block, Image):
        if safe_image_src(block.src):
            return f'<p><img src="{_escape(block.src)}" alt="{_escape(block.alt)}"></p>'
        return f'<p><span class="image">{_escape(_image_label(block.alt))}</span></p>'
    return f'<pre class="plain">{_escape(block.text)}</pre>'


_PAGE_STYLE = (
    "body{font-family:-apple-system,BlinkMacSystemFont,\"Helvetica Neue\",Arial,sans-serif;line-height:1.55;"
    "max-width:46rem;margin:2rem auto;padding:0 1rem;color:#1d2433}"
    "pre{background:#f4f6f8;padding:.75rem;overflow:auto}code{font-family:ui-monospace,Menlo,monospace}"
    "blockquote{border-left:3px solid #cfd6de;margin-left:0;padding-left:1rem;color:#4a5566}"
    ".image{color:#5b6270;font-style:italic}"
)


def to_html(blocks, *, full_page: bool = False, title: str | None = None) -> str:
    """Escaped HTML for the blocks; a whole page with a title when ``full_page``."""
    body = "\n".join(_html_block(block) for block in blocks)
    if not full_page:
        return body
    if title is None:
        title = next((spans_text(block.spans) for block in blocks if isinstance(block, Heading)), "") or "Document"
    return (
        '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'
        '<meta name="viewport" content="width=device-width, initial-scale=1">\n'
        f"<title>{_escape(title)}</title>\n<style>{_PAGE_STYLE}</style>\n</head>\n<body>\n{body}\n</body>\n</html>\n"
    )


_MARKDOWN_ESCAPE_RE = re.compile(r"([\\*_`\[\]<])")


def _md_spans(spans) -> str:
    out = []
    for span in spans:
        if isinstance(span, Text):
            out.append(_MARKDOWN_ESCAPE_RE.sub(r"\\\1", span.text).replace("\n", "\\\n"))
        elif isinstance(span, Code):
            fence = "`" * (max((len(run) for run in re.findall(r"`+", span.text)), default=0) + 1)
            pad = " " if span.text[:1] in ("`", " ") or span.text[-1:] in ("`", " ") else ""
            out.append(f"{fence}{pad}{span.text}{pad}{fence}")
        elif isinstance(span, Strong):
            out.append(f"**{_md_spans(span.children)}**")
        elif isinstance(span, Em):
            out.append(f"*{_md_spans(span.children)}*")
        elif span.href:
            out.append(f"[{_md_spans(span.children)}]({span.href})")
        else:
            out.append(_md_spans(span.children))
    return "".join(out)


def _indent_lines(text: str, prefix: str) -> str:
    return "\n".join(f"{prefix}{line}" if line else "" for line in text.split("\n"))


def _md_block(block) -> str:
    if isinstance(block, Heading):
        return f"{'#' * block.level} {_md_spans(block.spans)}"
    if isinstance(block, Paragraph):
        return _md_spans(block.spans)
    if isinstance(block, ListBlock):
        lines = []
        for offset, item in enumerate(block.items):
            marker = f"{block.start + offset}. " if block.ordered else "- "
            box = "" if item.checked is None else ("[x] " if item.checked else "[ ] ")
            inner = "\n\n".join(_md_block(child) for child in item.blocks)
            first, _, rest = inner.partition("\n")
            text = f"{marker}{box}{first}".rstrip()
            if rest:
                text += "\n" + _indent_lines(rest, " " * len(marker))
            lines.append(text)
        return "\n".join(lines)
    if isinstance(block, CodeBlock):
        longest = max((len(run) for run in re.findall(r"`{3,}", block.text)), default=0)
        fence = "`" * max(3, longest + 1)
        return f"{fence}{block.language}\n{block.text}\n{fence}"
    if isinstance(block, Quote):
        inner = "\n\n".join(_md_block(child) for child in block.blocks)
        return "\n".join(f"> {line}" if line else ">" for line in inner.split("\n"))
    if isinstance(block, Rule):
        return "---"
    if isinstance(block, Image):
        alt = _MARKDOWN_ESCAPE_RE.sub(r"\\\1", block.alt)
        return f"![{alt}]({block.src})"
    return block.text


def to_markdown(blocks) -> str:
    """Markdown text for the blocks (used for HTML to Markdown)."""
    if not blocks:
        return ""
    return "\n\n".join(_md_block(block) for block in blocks) + "\n"


# ---------------------------------------------------------------- outline, TOC, counts, dicts


def outline(blocks) -> list[dict]:
    return [
        {"level": block.level, "text": spans_text(block.spans), "anchor": block.anchor, "line": block.line}
        for block in blocks if isinstance(block, Heading)
    ]


_TOC_BLOCK_RE = re.compile(re.escape(TOC_START) + r".*?" + re.escape(TOC_END), re.DOTALL)
_TOC_LABEL_RE = re.compile(r"([\\\[\]])")


def insert_toc(markdown: str, cursor: int, levels: str) -> tuple[str, str]:
    """Insert a table of contents at ``cursor``, or replace the one between the TOC markers."""
    if levels not in TOC_LEVELS or not isinstance(cursor, int) or cursor < 0:
        raise MarkdownInputError()
    low, high = TOC_LEVELS[levels]
    entries = [entry for entry in outline(parse_markdown(markdown)) if low <= entry["level"] <= high]
    lines = [TOC_START]
    for entry in entries:
        label = _TOC_LABEL_RE.sub(r"\\\1", entry["text"])
        lines.append(f"{'  ' * (entry['level'] - low)}- [{label}](#{entry['anchor']})")
    lines.append(TOC_END)
    block = "\n".join(lines)
    existing = _TOC_BLOCK_RE.search(markdown)
    if existing:
        return markdown[:existing.start()] + block + markdown[existing.end():], "updated"
    position = min(cursor, len(markdown))
    before, after = markdown[:position], markdown[position:]
    prefix = "" if before == "" or before.endswith("\n\n") else ("\n" if before.endswith("\n") else "\n\n")
    if after == "":
        suffix = "\n"
    elif after.startswith("\n\n"):
        suffix = ""
    elif after.startswith("\n"):
        suffix = "\n"
    else:
        suffix = "\n\n"
    return f"{before}{prefix}{block}{suffix}{after}", "inserted"


def _prose(blocks, out: list) -> list:
    for block in blocks:
        if isinstance(block, (Heading, Paragraph)):
            out.append(spans_text(block.spans))
        elif isinstance(block, ListBlock):
            for item in block.items:
                _prose(item.blocks, out)
        elif isinstance(block, Quote):
            _prose(block.blocks, out)
        elif isinstance(block, Plain):
            out.append(block.text)
        elif isinstance(block, Image):
            out.append(block.alt)
    return out


def word_count(blocks) -> int:
    """Words in the prose of the document (code is not read aloud, so it is not counted), counted as Count and tidy text does."""
    return sum(any(map(str.isalnum, token)) for text in _prose(blocks, []) for token in text.split())


def reading_minutes(words: int) -> int:
    return math.ceil(words / WORDS_PER_MINUTE) if words > 0 else 0


def span_to_dict(span) -> dict:
    if isinstance(span, Text):
        return {"type": "text", "text": span.text}
    if isinstance(span, Code):
        return {"type": "code", "text": span.text}
    if isinstance(span, Strong):
        return {"type": "strong", "children": [span_to_dict(child) for child in span.children]}
    if isinstance(span, Em):
        return {"type": "em", "children": [span_to_dict(child) for child in span.children]}
    return {"type": "link", "href": span.href, "children": [span_to_dict(child) for child in span.children]}


def block_to_dict(block) -> dict:
    if isinstance(block, Heading):
        return {"type": "heading", "level": block.level, "spans": [span_to_dict(span) for span in block.spans], "anchor": block.anchor, "line": block.line}
    if isinstance(block, Paragraph):
        return {"type": "paragraph", "spans": [span_to_dict(span) for span in block.spans]}
    if isinstance(block, ListBlock):
        return {
            "type": "list", "ordered": block.ordered, "start": block.start,
            "items": [{"checked": item.checked, "blocks": [block_to_dict(child) for child in item.blocks]} for item in block.items],
        }
    if isinstance(block, CodeBlock):
        return {"type": "code", "language": block.language, "text": block.text}
    if isinstance(block, Quote):
        return {"type": "quote", "blocks": [block_to_dict(child) for child in block.blocks]}
    if isinstance(block, Rule):
        return {"type": "rule"}
    if isinstance(block, Image):
        return {"type": "image", "alt": block.alt, "src": block.src}
    return {"type": "plain", "text": block.text}


def render(markdown: str, *, full_page: bool, title: str | None) -> dict:
    """Everything the Markdown view shows for one draft."""
    blocks = parse_markdown(markdown)
    words = word_count(blocks)
    return {
        "blocks": [block_to_dict(block) for block in blocks],
        "outline": outline(blocks),
        "html": to_html(blocks, full_page=full_page, title=title),
        "words": words,
        "reading_minutes": reading_minutes(words),
    }


def convert_html(source: str) -> dict:
    """HTML to Markdown, with the count of what was removed."""
    blocks, removed = parse_html(source)
    return {"markdown": to_markdown(blocks), "removed": removed}
