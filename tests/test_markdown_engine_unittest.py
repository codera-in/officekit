"""Engine tests for the Markdown parser, writers, outline and table of contents (tools batch 1, TB-9)."""

import pytest

from officekit.engines import engine_markdown as md
from officekit.engines.engine_developer import text_metrics
from officekit.engines.engine_markdown import MarkdownInputError


def dicts(text):
    return [md.block_to_dict(block) for block in md.parse_markdown(text)]


def text(value):
    return {"type": "text", "text": value}


# ---------------------------------------------------------------- blocks


def test_atx_and_setext_headings_with_anchors_and_lines():
    blocks = dicts("# Title #\n\nIntro\n\nSub *one*\n---\n\nOther\n=====\n\n## Title\n#nothashtag")
    assert blocks[0] == {"type": "heading", "level": 1, "spans": [text("Title")], "anchor": "title", "line": 1}
    assert blocks[1] == {"type": "paragraph", "spans": [text("Intro")]}
    assert blocks[2] == {"type": "heading", "level": 2, "spans": [text("Sub "), {"type": "em", "children": [text("one")]}], "anchor": "sub-one", "line": 5}
    assert blocks[3]["level"] == 1 and blocks[3]["line"] == 8
    assert blocks[4]["anchor"] == "title-1"
    assert blocks[5] == {"type": "paragraph", "spans": [text("#nothashtag")]}


def test_fenced_and_indented_code_keep_their_text():
    blocks = dicts("```python\nprint('<b>')\n  x = 1\n```\n\n~~~\nunclosed\n")
    assert blocks[0] == {"type": "code", "language": "python", "text": "print('<b>')\n  x = 1"}
    assert blocks[1] == {"type": "code", "language": "", "text": "unclosed"}
    assert dicts("    indented\n\tline\n\nafter") == [{"type": "code", "language": "", "text": "indented\nline"}, {"type": "paragraph", "spans": [text("after")]}]
    assert dicts("````\n```\n````")[0]["text"] == "```"


def test_quotes_rules_and_plain_tables_and_html():
    blocks = dicts("> quoted\n> > nested\n\n***\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<div>raw</div>\nstill raw\n\n- - -")
    assert blocks[0] == {"type": "quote", "blocks": [{"type": "paragraph", "spans": [text("quoted")]}, {"type": "quote", "blocks": [{"type": "paragraph", "spans": [text("nested")]}]}]}
    assert blocks[1] == {"type": "rule"}
    assert blocks[2] == {"type": "plain", "text": "| a | b |\n|---|---|\n| 1 | 2 |"}
    assert blocks[3] == {"type": "plain", "text": "<div>raw</div>\nstill raw"}
    assert blocks[4] == {"type": "rule"}


def test_lists_ordered_nested_and_tasks():
    blocks = dicts("- [ ] todo\n- [x] done\n  continued\n  - nested\n- plain\nlazy\n\n3. three\n4. four\n\n* other")
    bullet = blocks[0]
    assert bullet["type"] == "list" and bullet["ordered"] is False
    assert [item["checked"] for item in bullet["items"]] == [False, True, None]
    assert bullet["items"][0]["blocks"] == [{"type": "paragraph", "spans": [text("todo")]}]
    done = bullet["items"][1]["blocks"]
    assert done[0] == {"type": "paragraph", "spans": [text("done\ncontinued")]}
    assert done[1]["type"] == "list" and done[1]["items"][0]["blocks"][0]["spans"] == [text("nested")]
    assert bullet["items"][2]["blocks"][0]["spans"] == [text("plain\nlazy")]
    assert blocks[1]["ordered"] is True and blocks[1]["start"] == 3 and len(blocks[1]["items"]) == 2
    assert blocks[2]["type"] == "list"


def test_loose_list_items_and_empty_items():
    blocks = dicts("- a\n\n- b\n-\n\nafter")
    assert len(blocks[0]["items"]) == 3
    assert blocks[0]["items"][2]["blocks"] == []
    assert blocks[1] == {"type": "paragraph", "spans": [text("after")]}


def test_standalone_image_is_a_block_and_inline_image_is_a_label():
    assert dicts("![A cat](cat.png \"title\")") == [{"type": "image", "alt": "A cat", "src": "cat.png"}]
    assert dicts("See ![dog](d.png) here")[0]["spans"] == [text("See [Image: dog] here")]


# ---------------------------------------------------------------- inline


def test_inline_spans():
    spans = dicts("**bold** and *it* and _it2_ and `co de` and \\*not\\* and snake_case_name")[0]["spans"]
    assert spans == [
        {"type": "strong", "children": [text("bold")]}, text(" and "),
        {"type": "em", "children": [text("it")]}, text(" and "),
        {"type": "em", "children": [text("it2")]}, text(" and "),
        {"type": "code", "text": "co de"}, text(" and *not* and snake_case_name"),
    ]
    assert dicts("`` a ` b ``")[0]["spans"] == [{"type": "code", "text": "a ` b"}]
    assert dicts("``unclosed")[0]["spans"] == [text("``unclosed")]
    assert dicts("a * not em*")[0]["spans"] == [text("a * not em*")]
    assert dicts("line\\\nbreak")[0]["spans"] == [text("line\nbreak")]


def test_links_keep_only_safe_targets():
    spans = dicts("[site](https://x.test/a_(b)) [mail](mailto:a@x.io) [js](javascript:alert(1)) [rel](docs/a.md) [top](#intro) <https://auto.test> <me@x.io> [nolink]")[0]["spans"]
    links = [span for span in spans if span["type"] == "link"]
    assert [link["href"] for link in links] == ["https://x.test/a_(b)", "mailto:a@x.io", None, None, "#intro", "https://auto.test", "mailto:me@x.io"]
    assert links[0]["children"] == [text("site")]
    assert spans[-1] == text(" [nolink]")
    assert md.safe_href("JaVa\tScript:alert(1)") is None
    assert md.safe_href("  HTTPS://x.test ") == "HTTPS://x.test"
    assert md.safe_href("#bad anchor") is None
    assert dicts('[t](<https://x.test/a b> "title")')[0]["spans"][0]["href"] == "https://x.test/a b"
    assert dicts("[t](https://x.test 'unterminated)")[0]["spans"] == [text("[t](https://x.test 'unterminated)")]


def test_nested_emphasis_and_link_text():
    spans = dicts("**bold *and em* [l*x*](http://a.test)**")[0]["spans"]
    strong = spans[0]
    assert strong["type"] == "strong"
    assert strong["children"][1] == {"type": "em", "children": [text("and em")]}
    assert strong["children"][3]["children"] == [text("l"), {"type": "em", "children": [text("x")]}]


def test_pathological_delimiters_finish_quickly():
    text_value = " *a" * 100_000 + " [" * 50_000 + " `" * 50_000
    blocks = md.parse_markdown(text_value)
    assert len(blocks) == 1


# ---------------------------------------------------------------- limits


def test_limits_raise_the_fixed_error():
    with pytest.raises(MarkdownInputError):
        md.parse_markdown("€" * 349_526)
    with pytest.raises(MarkdownInputError):
        md.parse_markdown(">" * (md.MAX_NESTING + 1) + " deep")
    with pytest.raises(MarkdownInputError):
        md.parse_markdown("[" * 20 + "x" + "](#a)" * 20)
    with pytest.raises(MarkdownInputError):
        md.parse_markdown(5)
    assert len(md.parse_markdown(">" * md.MAX_NESTING + " ok")) == 1


def test_block_limit(monkeypatch):
    monkeypatch.setattr(md, "MAX_BLOCKS", 3)
    with pytest.raises(MarkdownInputError):
        md.parse_markdown("a\n\nb\n\nc\n\nd")
    assert len(md.parse_markdown("a\n\nb\n\nc")) == 3


# ---------------------------------------------------------------- HTML writer


def test_html_escapes_every_value_and_drops_unsafe_links():
    html = md.to_html(md.parse_markdown("# <T> & \"q\"\n\n[x](javascript:1) [y](https://a.test/?a=1&b=\"2\")\n\n```js<x>\n</code><script>\n```\n\n![a\"b](javascript:x)\n\n![c](img/c.png)"))
    assert '<h1 id="t-q">&lt;T&gt; &amp; &quot;q&quot;</h1>' in html
    assert "javascript" not in html
    assert '<a href="https://a.test/?a=1&amp;b=&quot;2&quot;">y</a>' in html
    assert "&lt;/code&gt;&lt;script&gt;" in html
    assert '<pre><code class="language-jsx">' in html
    assert "<script" not in html
    assert '<span class="image">[Image: a&quot;b]</span>' in html
    assert '<p><span class="image">[Image: c]</span></p>' not in html


def test_html_writer_covers_every_block_type():
    source = "- [x] done\n- [ ] open\n\n5. five\n\n> q\n\n---\n\n![c](https://x.test/c.png)\n\n| a |\n|---|\n\n**b** *i* `c`"
    html = md.to_html(md.parse_markdown(source))
    assert '<ul>\n<li><input type="checkbox" disabled checked> <p>done</p></li>' in html
    assert '<li><input type="checkbox" disabled> <p>open</p></li>' in html
    assert '<ol start="5">' in html
    assert "<blockquote>\n<p>q</p>\n</blockquote>" in html
    assert "<hr>" in html
    assert '<img src="https://x.test/c.png" alt="c">' in html
    assert '<pre class="plain">| a |\n|---|</pre>' in html
    assert "<strong>b</strong> <em>i</em> <code>c</code>" in html


def test_full_page_has_title_and_charset():
    page = md.to_html(md.parse_markdown("# Hello <you>\n\ntext"), full_page=True)
    assert page.startswith("<!doctype html>")
    assert "<title>Hello &lt;you&gt;</title>" in page
    assert '<meta charset="utf-8">' in page
    assert "<title>My &amp; doc</title>" in md.to_html([], full_page=True, title="My & doc")
    assert "<title>Document</title>" in md.to_html([], full_page=True)


# ---------------------------------------------------------------- HTML to Markdown


def test_html_to_markdown_drops_scripts_styles_forms_and_comments():
    html = (
        "<html><head><style>p{}</style><title>t</title></head><body><!-- c1 --><h2>Hi <em>there</em></h2>"
        "<p>One <b>bold</b> <a href='https://x.test'>link</a> <a href='javascript:x'>bad</a><br>two</p>"
        "<script>alert(1)</script><form><input name=a>secret</form>"
        "<ul><li><input type=checkbox checked> done</li><li>b<ol start='3'><li>c</li></ol></li></ul>"
        "<pre><code class='language-py'>x = 1</code></pre><blockquote><p>q</p></blockquote><hr>"
        "<img src='a.png' alt='pic'><table><tr><td>1</td><td>2</td></tr></table><div>loose <i>text</i> <code>k</code></div>"
        "<!-- c2 --></body></html>"
    )
    result = md.convert_html(html)
    assert result["removed"] == {"scripts": 1, "styles": 1, "forms": 1, "comments": 2}
    out = result["markdown"]
    assert "## Hi *there*" in out
    assert "One **bold** [link](https://x.test) bad\\\ntwo" in out
    assert "secret" not in out and "alert" not in out
    assert "- [x] done" in out
    assert "- b\n\n  3. c" in out
    assert "```py\nx = 1\n```" in out
    assert "> q" in out
    assert "---" in out
    assert "![pic](a.png)" in out
    assert "1 | 2" in out
    assert "loose *text* `k`" in out


def test_html_to_markdown_takes_a_task_state_only_from_the_items_own_checkbox():
    html = (
        "<ul><li>parent<ul><li><input type=checkbox checked> child</li></ul></li>"
        "<li><p><input type=checkbox> wrapped</p></li>"
        "<li><input type=text> note<ol><li><input type=checkbox> inner</li></ol></li></ul>"
    )
    lines = [line.strip() for line in md.convert_html(html)["markdown"].splitlines() if line.strip()]
    assert lines == ["- parent", "- [x] child", "- [ ] wrapped", "- note", "1. [ ] inner"]


def test_html_to_markdown_escapes_markdown_characters_and_handles_empty_input():
    assert md.convert_html("<p>a*b_c [d] `e` &lt;f&gt; 1\\2</p>")["markdown"] == "a\\*b\\_c \\[d\\] \\`e\\` \\<f> 1\\\\2\n"
    assert md.convert_html("") == {"markdown": "", "removed": {"scripts": 0, "styles": 0, "forms": 0, "comments": 0}}
    assert md.convert_html("   ")["markdown"] == ""
    assert md.convert_html("<!-- only -->")["removed"]["comments"] == 1


def test_markdown_round_trip_of_code_with_backticks_and_quotes():
    blocks = md.parse_markdown("> a\n>\n> b\n\n```\nx ``` y\n```\n\n`` a`b ``")
    written = md.to_markdown(blocks)
    assert "> a\n>\n> b" in written
    assert "````\nx ``` y\n````" in written
    assert md.parse_markdown(written) == blocks


def test_html_nesting_limit():
    with pytest.raises(MarkdownInputError):
        md.convert_html("<blockquote>" * (md.MAX_NESTING + 2) + "x")


# ---------------------------------------------------------------- outline, TOC, counts


def test_outline_lists_top_level_headings():
    blocks = md.parse_markdown("# A\n\n## B `c`\n\n> # quoted\n\n### D")
    assert md.outline(blocks) == [
        {"level": 1, "text": "A", "anchor": "a", "line": 1},
        {"level": 2, "text": "B c", "anchor": "b-c", "line": 3},
        {"level": 3, "text": "D", "anchor": "d", "line": 7},
    ]


def test_insert_toc_at_cursor_then_update_in_place():
    source = "# Doc\n\n## One\n\n### Sub [x]\n\n## Two"
    inserted, action = md.insert_toc(source, len("# Doc\n"), "2-3")
    assert action == "inserted"
    assert inserted == (
        "# Doc\n\n<!-- toc -->\n- [One](#one)\n  - [Sub \\[x\\]](#sub-x)\n- [Two](#two)\n<!-- /toc -->\n\n## One\n\n### Sub [x]\n\n## Two"
    )
    again, action = md.insert_toc(inserted, 0, "2-3")
    assert (again, action) == (inserted, "updated")
    narrowed, _ = md.insert_toc(inserted, 0, "2")
    assert "Sub" not in narrowed.split("<!-- /toc -->")[0]
    at_end, _ = md.insert_toc("## A", 999, "2-4")
    assert at_end == "## A\n\n<!-- toc -->\n- [A](#a)\n<!-- /toc -->\n"
    at_start, _ = md.insert_toc("## A", 0, "2")
    assert at_start.startswith("<!-- toc -->\n- [A](#a)\n<!-- /toc -->\n\n## A")
    with pytest.raises(MarkdownInputError):
        md.insert_toc("x", 0, "1-6")
    with pytest.raises(MarkdownInputError):
        md.insert_toc("x", -1, "2")


def test_render_reports_words_and_reading_time():
    result = md.render("# Title\n\nOne two three's four-five.\n\n```\ncode words here\n```", full_page=False, title=None)
    assert result["words"] == 5
    text = "Write to ada@example.com or see https://example.com/a-b today"
    assert md.render(text, full_page=False, title=None)["words"] == text_metrics(text)["words"] == 7
    assert result["reading_minutes"] == 1
    assert result["outline"][0]["anchor"] == "title"
    assert result["blocks"][0]["type"] == "heading"
    assert result["html"].startswith("<h1")
    assert md.render("", full_page=False, title=None)["reading_minutes"] == 0
    assert md.reading_minutes(md.WORDS_PER_MINUTE + 1) == 2


def test_word_count_reads_lists_quotes_tables_and_image_text():
    blocks = md.parse_markdown("- one two\n\n> three\n\n| four | five |\n|---|---|\n\n![six seven](a.png)")
    assert md.word_count(blocks) == 7


# ---------------------------------------------------------------- edge cases


def test_inline_edge_cases():
    assert dicts("a\\b")[0]["spans"] == [text("a\\b")]
    assert dicts("Hi! ![x] y")[0]["spans"] == [text("Hi! ![x] y")]
    assert dicts("[a\\]b](#x)")[0]["spans"][0] == {"type": "link", "href": "#x", "children": [text("a]b")]}
    assert dicts("[a]( #x 'title' )")[0]["spans"][0]["href"] == "#x"
    assert dicts("[a](<#x)")[0]["spans"] == [text("[a](<#x)")]
    assert dicts("[a](#x y")[0]["spans"] == [text("[a](#x y")]
    assert dicts("[a](https://x.test/\\))")[0]["spans"][0]["href"] == "https://x.test/)"
    assert dicts("![a ![b](c.png)](d.png)") == [{"type": "image", "alt": "a b", "src": "d.png"}]


def test_block_edge_cases():
    assert dicts("> a\nlazy") == [{"type": "quote", "blocks": [{"type": "paragraph", "spans": [text("a\nlazy")]}]}]
    loose = dicts("- a\n\n  more\n- b")[0]["items"][0]["blocks"]
    assert loose == [{"type": "paragraph", "spans": [text("a")]}, {"type": "paragraph", "spans": [text("more")]}]
    with pytest.raises(MarkdownInputError):
        md.parse_markdown("\ud800")


def test_list_items_count_toward_the_block_limit(monkeypatch):
    monkeypatch.setattr(md, "MAX_BLOCKS", 2)
    with pytest.raises(MarkdownInputError):
        md.parse_markdown("- a\n- b")


def test_unsafe_image_sources_become_labels():
    assert md.safe_image_src("") is False
    assert md.safe_image_src("//host.test/a.png") is False
    assert "<img" not in md.to_html(md.parse_markdown("![x](//host.test/a.png)"))


def test_html_edge_cases():
    out = md.convert_html("<p> <span>a</span><script>x</script><!-- c --><img alt='pic'></p><ul><p>skip</p><li>x</li></ul><ol start='abc'><li>y</li></ol>")["markdown"]
    assert out == "a\\[Image: pic\\]\n\n- x\n\n1. y\n"
    assert md.convert_html("<p> <b>x</b></p>")["markdown"] == "**x**\n"
    with pytest.raises(MarkdownInputError):
        md.convert_html("<ul><li>" * (md.MAX_NESTING + 1) + "x")
    with pytest.raises(MarkdownInputError):
        md.convert_html("<span>" * (md.MAX_HTML_DEPTH + 2) + "x")
    with pytest.raises(MarkdownInputError):
        md.convert_html("<div>" * (md.MAX_HTML_DEPTH + 2) + "x")


def test_html_block_limit_and_parser_failure(monkeypatch):
    monkeypatch.setattr(md, "MAX_BLOCKS", 1)
    with pytest.raises(MarkdownInputError):
        md.convert_html("<p>a</p><p>b</p>")

    def broken(*_args, **_kwargs):
        raise ValueError("broken")

    monkeypatch.setattr("lxml.etree.fromstring", broken)
    with pytest.raises(MarkdownInputError):
        md.convert_html("<p>a</p>")


def test_toc_before_a_blank_line_and_code_spans_with_runs():
    inserted, _ = md.insert_toc("## A\n\n\nrest", 4, "2")
    assert inserted == "## A\n\n<!-- toc -->\n- [A](#a)\n<!-- /toc -->\n\n\nrest"
    written = md.to_markdown([md.Paragraph((md.Code("a``b"),))])
    assert written == "```a``b```\n"
