"""Tests for the shared user-pattern module (text tools and data tables)."""

import pytest
import regex

from officekit.engines import engine_data_tables as dt
from officekit.engines import engine_patterns as patterns
from officekit.engines import engine_text_tools as tt
from officekit.engines.engine_patterns import PatternBudget, PatternInvalid, PatternTimeout, compile_pattern, expand


def expanded(pattern, template, text):
    return expand(template, regex.match(pattern, text))


def test_expander_references_groups_names_and_dollar():
    assert expanded(r"(a)(b)", "$2$1", "ab") == "ba"
    assert expanded(r"(?P<first>a)", "${first}!", "a") == "a!"
    assert expanded(r"(a)", "$$1 costs $", "a") == "$1 costs $"


def test_expander_keeps_missing_references_as_typed():
    assert expanded(r"(a)", "$0 $5 ${nope} ${", "a") == "$0 $5 ${nope} ${"
    # Only ASCII digits count, so "$²" is text rather than a failed group number.
    assert expanded(r"(a)", "$²", "a") == "$²"


def test_two_digit_reference_falls_back_to_group_one_then_digit():
    # "$12" names group 12 only when the pattern has 12 groups; otherwise it is group 1 then "2".
    assert expanded(r"(a)", "$12", "a") == "a2"
    twelve = "".join(f"({letter})" for letter in "abcdefghijkl")
    assert expanded(twelve, "$12", "abcdefghijkl") == "l"


def test_text_tools_and_data_tables_expand_the_same_way():
    template = "${word}-$12-$$-$0"
    text_result = tt.replace("cat", r"(?P<word>c)a", template, pattern=True, match_case=True, whole_words=False)["result"]
    source = dt.load_table(b"v\ncat\n", "csv")
    step = dt.step_from_mapping({"op": "replace", "column": "v", "find": r"(?P<word>c)a", "replace": template, "pattern": True})
    frame, _, _ = dt.apply_steps(source, [step])
    assert text_result == frame.rows[0][0] == "c-c2-$-$0t"


def test_compile_keeps_only_a_position():
    with pytest.raises(PatternInvalid) as caught:
        compile_pattern("a(b")
    assert caught.value.position == 3
    assert "a(b" not in str(caught.value)
    assert PatternInvalid(None).position == 0
    assert PatternInvalid(True).position == 0


def test_budget_is_shared_across_calls_and_times_out():
    clock = iter([0.0, 0.5, 2.0]).__next__
    budget = PatternBudget(1.0, clock=clock)
    compiled = compile_pattern("a")
    assert budget.find_all(compiled, "aa")[0].span() == (0, 1)
    assert budget.sub(compiled, "b", "a") == "b"
    with pytest.raises(PatternTimeout):
        budget.find_all(compiled, "a")


def test_both_tools_share_limits_and_messages():
    assert tt.MAX_PATTERN_CHARS == dt.MAX_PATTERN_CHARS == patterns.MAX_PATTERN_CHARS
    assert tt.PHONE_MIN_DIGITS == dt.PHONE_MIN_DIGITS == patterns.PHONE_MIN_DIGITS
    assert tt.PatternInvalid is dt.PatternInvalid is PatternInvalid
    assert str(PatternTimeout()) == patterns.PATTERN_TIMEOUT_MESSAGE


def test_the_remaining_budget_reaches_every_matcher_call():
    # Without it a catastrophic pattern never returns, so the slow-pattern tests would hang, not fail.
    seen = []

    class Matcher:
        flags = 0

        def finditer(self, text, timeout=None):
            seen.append(timeout)
            return []

        def sub(self, replacement, text, timeout=None):
            seen.append(timeout)
            return text

    budget = PatternBudget(1.0, clock=lambda: 0.0)
    budget.find_all(Matcher(), "a")
    budget.sub(Matcher(), "b", "a")
    assert seen == [1.0, 1.0]


def test_a_reverse_pattern_is_measured_from_the_end_it_scans_from():
    # Scanned right to left, the first match settles only the tail, so later deletions still count.
    compiled = compile_pattern("(?r)(x)|y")
    assert PatternBudget().sub(compiled, "$1$1", "yyyyx", limit=5) == "xx"
    with pytest.raises(patterns.OutputTooLong):
        PatternBudget().sub(compiled, "$1$1", "xxx", limit=5)
