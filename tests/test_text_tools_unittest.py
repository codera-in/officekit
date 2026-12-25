"""Engine tests for the Developer utilities text tools (tools batch 1, TB-8)."""

import tracemalloc

import pytest

from officekit.engines import engine_text_tools as tt
from officekit.engines.engine_text_tools import PatternInvalid, PatternTimeout, TextToolInputError


# ---------------------------------------------------------------- transformations


def test_slug_folds_accents_and_collapses_separators():
    assert tt.transform("  Héllo, Wörld!  Ça va?  ", "slug") == "hello-world-ca-va"
    assert tt.transform("Ｆｕｌｌ　Ｗｉｄｔｈ ﬁle", "slug") == "full-width-file"
    assert tt.transform("--a__b--", "slug") == "a-b"
    assert tt.transform("日本語", "slug") == ""
    assert tt.transform("", "slug") == ""


def test_strip_html_decodes_entities_and_turns_blocks_into_lines():
    html = "<h1>Title &amp; more</h1><p>One<br>two</p><script>alert(1)</script><style>p{}</style><ul><li>a</li><li>b</li></ul>"
    assert tt.transform(html, "strip_html") == "Title & more\n\nOne\ntwo\n\na\nb"
    assert tt.transform("plain &lt;text&gt; &eacute;", "strip_html") == "plain <text> é"
    assert tt.transform("<!-- note -->kept", "strip_html") == "kept"
    assert tt.transform("", "strip_html") == ""
    assert tt.transform("a\x00b", "strip_html") == "ab"


def test_quote_conversions_use_fixed_mappings():
    assert tt.transform("“Hi” ‘there’ „x‟ ‚y‛", "straight_quotes") == "\"Hi\" 'there' \"x\" 'y'"
    assert tt.transform("\"Hi\" she said, 'it's fine' (\"ok\")", "smart_quotes") == "“Hi” she said, ‘it’s fine’ (“ok”)"
    assert tt.transform("rock 'n' roll", "smart_quotes") == "rock ‘n’ roll"


def test_single_spaces_collapses_horizontal_runs_only():
    assert tt.transform("a  \t b  c\n\nd   e", "single_spaces") == "a b c\n\nd e"


def test_unknown_transform_and_oversized_text_are_rejected():
    with pytest.raises(TextToolInputError):
        tt.transform("x", "shout")
    with pytest.raises(TextToolInputError):
        tt.transform("€" * 349_526, "slug")
    with pytest.raises(TextToolInputError):
        tt.transform(5, "slug")


# ---------------------------------------------------------------- line operations


def ops(text, **overrides):
    options = {"trim": False, "remove_empty": False, "dedupe": False, "ignore_case": False, "sort": "none", "then": "keep", "seed": None}
    options.update(overrides)
    return tt.line_operations(text, **options)


def test_line_operations_apply_in_the_fixed_order():
    result = ops("  b \n\nA\na\n b\n", trim=True, remove_empty=True, dedupe=True, ignore_case=True, sort="asc")
    assert result == {"result": "A\nb", "lines_in": 5, "lines_out": 2, "trimmed": 2, "removed_empty": 1, "removed_duplicates": 2}
    assert ops("a\nb", trim=True)["trimmed"] == 0


def test_line_operations_keep_case_sensitive_duplicates_by_default():
    assert ops("a\nA\na", dedupe=True)["result"] == "a\nA"


def test_sort_orders():
    assert ops("b\nC\na", sort="asc")["result"] == "C\na\nb"
    assert ops("b\nC\na", sort="asc", ignore_case=True)["result"] == "a\nb\nC"
    assert ops("b\nC\na", sort="desc", ignore_case=True)["result"] == "C\nb\na"
    assert ops("file10\nfile2\nfile1\nfile", sort="natural")["result"] == "file\nfile1\nfile2\nfile10"
    assert ops("ccc\na\nbb\nb", sort="length")["result"] == "a\nb\nbb\nccc"


def test_then_reverse_and_seeded_shuffle_are_deterministic():
    assert ops("1\n2\n3", then="reverse")["result"] == "3\n2\n1"
    first = ops("\n".join(str(n) for n in range(50)), then="shuffle", seed=7)["result"]
    again = ops("\n".join(str(n) for n in range(50)), then="shuffle", seed=7)["result"]
    assert first == again
    assert sorted(first.split("\n"), key=int) == [str(n) for n in range(50)]
    assert first != "\n".join(str(n) for n in range(50))
    assert sorted(ops("a\nb\nc", then="shuffle")["result"].split("\n")) == ["a", "b", "c"]


def test_line_endings_and_empty_input():
    assert ops("b\r\na\rc", sort="asc")["result"] == "a\nb\nc"
    assert ops("") == {"result": "", "lines_in": 0, "lines_out": 0, "trimmed": 0, "removed_empty": 0, "removed_duplicates": 0}
    assert ops("only")["lines_in"] == 1


def test_line_limits_and_bad_options():
    with pytest.raises(TextToolInputError):
        ops("\n" * tt.MAX_LINES + "x")
    assert ops("\n" * tt.MAX_LINES)["lines_in"] == tt.MAX_LINES
    with pytest.raises(TextToolInputError):
        ops("a", sort="sideways")
    with pytest.raises(TextToolInputError):
        ops("a", then="spin")


# ---------------------------------------------------------------- replacements


def rep(text, find, replace="", **overrides):
    options = {"pattern": False, "match_case": False, "whole_words": False}
    options.update(overrides)
    return tt.replace(text, find, replace, **options)


def test_literal_replace_is_case_insensitive_by_default_and_treats_regex_chars_literally():
    result = rep("Cat cat a.c CAT", "cat", "dog")
    assert result["result"] == "dog dog a.c dog"
    assert result["matches"] == 3
    assert result["spans"] == [{"start": 0, "end": 3}, {"start": 4, "end": 7}, {"start": 12, "end": 15}]
    assert rep("a.c abc", "a.c", "X")["result"] == "X abc"
    assert rep("$1 cost", "$1", "$2")["result"] == "$2 cost"


def test_match_case_and_whole_words():
    assert rep("Cat cat", "cat", "x", match_case=True)["result"] == "Cat x"
    assert rep("cat concat cat.", "cat", "x", whole_words=True)["result"] == "x concat x."


def test_pattern_groups_and_dollar_escapes():
    result = rep("2026-12-08\n2025-01-02", r"(\d{4})-(\d{2})-(\d{2})", "$3/$2/$1", pattern=True)
    assert result["result"] == "08/12/2026\n02/01/2025"
    assert result["lines_with_matches"] == 2
    assert rep("ab", r"(?P<x>a)", "${x}$$-$9", pattern=True)["result"] == "a$-$9b"
    assert rep("ab", "a", "$", pattern=True)["result"] == "$b"


def test_lines_with_matches_counts_each_line_once():
    assert rep("a a\nb\na\n\naaa", "a", "x")["lines_with_matches"] == 3
    assert rep("\n\na", "a", "x")["lines_with_matches"] == 1
    assert tt._line_count("x\ny\nz", [0, 2, 2, 4]) == 3
    assert tt._line_count("anything", []) == 0


def test_spans_are_code_points_and_are_capped():
    assert rep("é😀x", "x", "y")["spans"] == [{"start": 2, "end": 3}]
    many = rep("a" * (tt.MAX_SPANS + 5), "a", "b")
    assert many["matches"] == tt.MAX_SPANS + 5
    assert len(many["spans"]) == tt.MAX_SPANS
    assert many["spans_truncated"] is True
    assert rep("abc", "z", "y") == {"result": "abc", "matches": 0, "lines_with_matches": 0, "spans": [], "spans_truncated": False}


def test_invalid_pattern_reports_only_a_position():
    with pytest.raises(PatternInvalid) as caught:
        rep("text", "ab(c", "", pattern=True)
    assert isinstance(caught.value.position, int)
    assert "ab(c" not in str(caught.value)


def test_catastrophic_pattern_times_out(monkeypatch):
    monkeypatch.setattr(tt, "PATTERN_TIMEOUT_S", 0.05)
    with pytest.raises(PatternTimeout):
        rep("a" * 60 + "!", r"(a|aa)+$", "", pattern=True)


def test_replace_limits():
    with pytest.raises(TextToolInputError):
        rep("x", "", "y")
    with pytest.raises(TextToolInputError):
        rep("x", "a" * (tt.MAX_PATTERN_CHARS + 1), "y")
    with pytest.raises(TextToolInputError):
        rep("x", "a", "y" * (tt.MAX_PATTERN_CHARS + 1))


def test_text_limit_boundaries_in_characters_and_utf8_bytes():
    assert tt.transform("a" * tt.MAX_TEXT_BYTES, "straight_quotes") == "a" * tt.MAX_TEXT_BYTES
    with pytest.raises(TextToolInputError):
        tt.transform("a" * (tt.MAX_TEXT_BYTES + 1), "straight_quotes")
    # Under the character bound, over the byte bound.
    with pytest.raises(TextToolInputError):
        tt.transform("é" * (tt.MAX_TEXT_BYTES // 2 + 1), "straight_quotes")


@pytest.mark.parametrize("pattern", [False, True])
def test_replace_result_may_reach_the_limit_and_no_further(pattern):
    block = "b" * 1024
    full = "a" * (tt.MAX_RESULT_BYTES // 1024)
    assert len(rep(full, "a", block, pattern=pattern)["result"]) == tt.MAX_RESULT_BYTES
    for text in (full + "x", "x" + full):
        with pytest.raises(TextToolInputError):
            rep(text, "a", block, pattern=pattern)


def test_replace_result_limit_counts_utf8_bytes():
    with pytest.raises(TextToolInputError):
        rep("a" * (tt.MAX_RESULT_BYTES // 2 + 1), "a", "é")


@pytest.mark.parametrize("find, replacement, pattern", [
    ("a", "b" * 4096, False),
    ("x*", "b" * 4096, True),
    ("(a+)", "$1" * 2000, True),
])
def test_a_huge_replace_result_is_refused_while_it_is_built(find, replacement, pattern):
    text = "a" * 60_000
    tracemalloc.start()
    try:
        with pytest.raises(TextToolInputError):
            rep(text, find, replacement, pattern=pattern)
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    assert peak < 48 * 1024 * 1024


# ---------------------------------------------------------------- extractions


def ext(text, kind, **overrides):
    options = {"pattern": None, "unique": True, "sort": False}
    options.update(overrides)
    return tt.extract(text, kind, **options)


def test_extract_emails_dedupes_case_insensitively_by_value():
    result = ext("Mail a@x.io, b@y.org and a@x.io; not@valid", "emails")
    assert result["items"] == ["a@x.io", "b@y.org"]
    assert result["total"] == 3
    assert result["unique_count"] == 2
    assert result["spans"][0] == {"start": 5, "end": 11}


def test_extract_links_trims_trailing_punctuation():
    result = ext("See https://example.org/a?b=1. Or (http://x.test/path), www.site.test! mailto:me@x.io", "links")
    assert result["items"] == ["https://example.org/a?b=1", "http://x.test/path", "www.site.test", "mailto:me@x.io"]


def test_extract_phones_by_digit_count():
    result = ext("Call +1 (555) 123-4567 or 0201234567, not 12-34 or 1234567890123456", "phones")
    assert result["items"] == ["+1 (555) 123-4567", "0201234567"]


def test_extract_numbers_tags_and_sort_without_unique():
    assert ext("1,234.5 and -7 and 1,234.5", "numbers", unique=False)["items"] == ["1,234.5", "-7", "1,234.5"]
    tags = ext("#launch with @ana and @Bob; mail x@y.io #launch", "tags", sort=True)
    assert tags["items"] == ["#launch", "@ana", "@Bob"]


def test_extract_custom_pattern():
    assert ext("id=4 id=9 id=4", "pattern", pattern=r"id=\d")["items"] == ["id=4", "id=9"]
    with pytest.raises(TextToolInputError):
        ext("x", "pattern")
    with pytest.raises(TextToolInputError):
        ext("x", "emails", pattern="a")
    with pytest.raises(PatternInvalid):
        ext("x", "pattern", pattern="[")


def test_extract_caps_items_and_spans(monkeypatch):
    monkeypatch.setattr(tt, "MAX_ITEMS", 3)
    result = ext("1 2 3 4 5", "numbers")
    assert result["items"] == ["1", "2", "3"]
    assert result["total"] == 5
    assert result["unique_count"] == 5
    assert result["spans_truncated"] is False


def test_extract_timeout_and_unknown_kind(monkeypatch):
    monkeypatch.setattr(tt, "PATTERN_TIMEOUT_S", 0.05)
    with pytest.raises(PatternTimeout):
        ext("a" * 60 + "!", "pattern", pattern=r"(a|aa)+$")
    with pytest.raises(TextToolInputError):
        ext("x", "colours")


def test_lone_surrogates_are_rejected():
    with pytest.raises(TextToolInputError):
        tt.transform("\ud800", "slug")


def test_two_digit_groups_and_unknown_named_groups():
    pattern = "".join(f"({letter})" for letter in "abcdefghijk")
    assert rep("abcdefghijk", pattern, "$11$10-$1", pattern=True)["result"] == "kj-a"
    assert rep("ab", "(a)", "${nope}$1", pattern=True)["result"] == "${nope}ab"


def test_bare_link_prefixes_are_not_links():
    assert ext("write to mailto:. now", "links")["items"] == []


def test_pattern_error_position_defaults_to_zero_when_unknown():
    error = PatternInvalid(None)
    assert error.position == 0


def test_a_right_to_left_pattern_replaces_in_reading_order():
    out = tt.replace("a1\nb2\nc3", r"(?r)[0-9]", "#", pattern=True, match_case=True, whole_words=False)
    assert out["result"] == "a#\nb#\nc#"
    assert out["spans"] == [{"start": 1, "end": 2}, {"start": 4, "end": 5}, {"start": 7, "end": 8}]
    assert out["lines_with_matches"] == 3
