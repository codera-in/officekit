"""Engine tests for the CSV workbench data tables (tools batch 1, step 5, TB-7)."""

import io
import json
import tracemalloc
import unittest
from unittest import mock

import pandas as pd

from officekit.engines import engine_data_tables as dt
from officekit.engines.engine_conversion_errors import ConversionInputError


CSV = (
    "id,name,city,amount,joined\n"
    "007, Ada ,London,10.50,2024-01-05\n"
    "008,Grace,,20,05/02/2024\n"
    "009,ada,london,abc,\n"
    "007, Ada ,London,10.50,2024-01-05\n"
)


def table(text=CSV, ext="csv"):
    return dt.load_table(text.encode("utf-8"), ext)


def run(steps, source=None):
    frame, counts, failures = dt.apply_steps(source or table(), [dt.step_from_mapping(step) for step in steps])
    return frame, counts, failures


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class LoadTests(unittest.TestCase):
    def test_upload_keeps_every_cell_as_text_with_leading_zeros_and_date_text(self):
        loaded = table()
        self.assertEqual(loaded.columns, ("id", "name", "city", "amount", "joined"))
        self.assertEqual(loaded.rows[0], ("007", " Ada ", "London", "10.50", "2024-01-05"))
        self.assertEqual(loaded.rows[1][4], "05/02/2024")
        self.assertEqual(loaded.row_ids, [1, 2, 3, 4])

    def test_detected_types_are_for_display_only(self):
        loaded = table("n,d,t,z\n1,2024-01-01,x,001\n2.5,2024-02-01,y,002\n")
        self.assertEqual([dt.column_type(loaded, i) for i in range(4)], ["number", "date", "text", "text"])
        self.assertEqual(loaded.rows[0], ("1", "2024-01-01", "x", "001"))

    def test_json_and_tsv_sources_become_text_tables(self):
        loaded = table(json.dumps([{"a": 1, "b": 2.5, "c": None, "d": {"k": [1]}}, {"a": 2, "b": True}]), "json")
        self.assertEqual(loaded.rows[0], ("1", "2.5", None, '{"k":[1]}'))
        self.assertEqual(loaded.rows[1][1], "true")
        tsv = table("a\tb\n01\tx\n", "tsv")
        self.assertEqual(tsv.rows, [("01", "x")])

    def test_text_sources_skip_the_nested_value_pass_and_keep_cell_text(self):
        from unittest import mock

        serialize = dt.FileConverterEngine._serialize_nested_tabular_values
        with mock.patch.object(dt.FileConverterEngine, "_serialize_nested_tabular_values", side_effect=serialize) as spy:
            loaded = table('a,b\n"[1, 2]","{""k"": 1}"\n')
            self.assertEqual(spy.call_count, 0)
            dt.export(dt.derive(loaded, []), target_format="csv")
            self.assertEqual(spy.call_count, 0)
            table(json.dumps([{"a": [1]}]), "json")
            self.assertEqual(spy.call_count, 1)
        self.assertEqual(loaded.rows, [("[1, 2]", '{"k": 1}')])

    def test_null_token_is_decoded_on_upload(self):
        loaded = dt.load_table(b"a,b\nNULL,x\n", "csv", null_token="NULL")
        self.assertEqual(loaded.rows, [(None, "x")])

    def test_invalid_or_empty_input_is_a_conversion_error(self):
        for content, ext in ((b"", "csv"), (b"\xff\xfe", "csv"), (b"[1,", "json"), (b"a", "pdf")):
            with self.assertRaises(ConversionInputError):
                dt.load_table(content, ext)

    def test_converter_limits_apply(self):
        wide = ",".join(f"c{i}" for i in range(257)) + "\n"
        with self.assertRaises(ConversionInputError):
            dt.load_table(wide.encode(), "csv")

    def test_cell_text_covers_spreadsheet_values(self):
        import datetime
        from decimal import Decimal

        self.assertEqual(dt._cell_text(float("nan")), None)
        self.assertEqual(dt._cell_text(3.0), "3")
        self.assertEqual(dt._cell_text(Decimal("1.50")), "1.50")
        self.assertEqual(dt._cell_text(datetime.datetime(2024, 1, 2)), "2024-01-02")
        self.assertEqual(dt._cell_text(datetime.datetime(2024, 1, 2, 3, 4)), "2024-01-02T03:04:00")
        self.assertEqual(dt._cell_text(datetime.date(2024, 1, 2)), "2024-01-02")
        self.assertEqual(dt._cell_text(datetime.time(3, 4)), "03:04:00")
        self.assertEqual(dt._cell_text(pd.NaT), None)

    def test_duplicate_or_blank_headers_get_unique_names(self):
        self.assertEqual(dt._unique_names(["a", "a", "", "a_2"]), ("a", "a_2", "column_3", "a_2_2"))


class StoreTests(unittest.TestCase):
    def test_store_keeps_at_most_three_tables_least_recently_used_first_out(self):
        clock = FakeClock()
        store = dt.TableStore(clock=clock)
        ids = [store.add("t", table()) for _ in range(3)]
        clock.now += 1
        store.get(ids[0])
        fourth = store.add("t", table())
        with self.assertRaises(dt.TableExpired):
            store.get(ids[1])
        self.assertEqual(store.get(ids[0]).name, "t")
        self.assertEqual(store.get(fourth).name, "t")
        self.assertEqual(len(store), dt.MAX_DATA_TABLES)

    def test_idle_tables_expire_after_thirty_minutes_but_use_keeps_them(self):
        clock = FakeClock()
        store = dt.TableStore(clock=clock)
        kept = store.add("kept", table())
        dropped = store.add("dropped", table())
        clock.now += dt.DATA_TABLE_IDLE_S - 1
        store.get(kept)
        clock.now += 2
        store.get(kept)
        with self.assertRaises(dt.TableExpired):
            store.get(dropped)

    def test_unknown_ids_expire_and_delete_is_idempotent(self):
        store = dt.TableStore(clock=FakeClock())
        with self.assertRaises(dt.TableExpired):
            store.get("missing")
        table_id = store.add("x", table())
        store.delete(table_id)
        store.delete(table_id)
        with self.assertRaises(dt.TableExpired):
            store.get(table_id)
        store.add("x", table())
        store.clear()
        self.assertEqual(len(store), 0)

    def test_derived_result_is_cached_per_steps(self):
        store = dt.TableStore(clock=FakeClock())
        table_id = store.add("x", table())
        steps = [dt.step_from_mapping({"op": "trim", "columns": "all"})]
        stored, first = store.derived(table_id, steps)
        self.assertIs(stored, store.get(table_id))
        second = store.derived(table_id, steps)[1]
        self.assertIs(first, second)
        third = store.derived(table_id, [])[1]
        self.assertIsNot(first, third)

    def test_whole_table_results_are_cached_until_the_steps_change(self):
        store = dt.TableStore(clock=FakeClock())
        table_id = store.add("x", table())
        steps = [dt.step_from_mapping({"op": "trim", "columns": "all"})]
        applied = store.derived(table_id, steps)[1]
        rules = [dt.rule_from_mapping({"column": "city", "kind": "required"})]
        self.assertIs(applied.column_stats(), applied.column_stats())
        self.assertIs(applied.blanks(), applied.blanks())
        self.assertIs(applied.duplicates(["city"]), applied.duplicates(["city"]))
        self.assertIsNot(applied.duplicates(["city"]), applied.duplicates(None))
        self.assertIs(applied.rule_failures(rules), applied.rule_failures(rules))
        first_page = dt.view(applied, sort=("id", "desc"), offset=0, limit=2)
        second_page = dt.view(applied, sort=("id", "desc"), offset=2, limit=2)
        self.assertEqual(first_page["row_numbers"] + second_page["row_numbers"], [3, 2, 1, 4])
        self.assertIsNot(store.derived(table_id, [])[1].column_stats(), applied.column_stats())

    def test_derived_caches_stay_bounded(self):
        applied = dt.derive(table(), [])
        for column in ("id", "name", "city", "amount", "joined") * 3:
            for other in ("id", "name"):
                applied.duplicates([column, other])
        self.assertLessEqual(len(applied._memo["duplicates"]), dt.DERIVED_CACHE_ENTRIES)


class StepTests(unittest.TestCase):
    def test_trim_all_and_named_columns(self):
        frame, counts, _ = run([{"op": "trim", "columns": "all"}])
        self.assertEqual(frame.rows[0][1], "Ada")
        self.assertEqual(counts, [2])
        frame, counts, _ = run([{"op": "trim", "columns": ["city"]}])
        self.assertEqual(frame.rows[0][1], " Ada ")
        self.assertEqual(counts, [0])

    def test_case_styles(self):
        for style, expected in (("upper", " ADA "), ("lower", " ada "), ("title", " Ada ")):
            frame, _, _ = run([{"op": "case", "column": "name", "style": style}])
            self.assertEqual(frame.rows[0][1], expected)

    def test_fill_blanks_with_value_previous_and_next(self):
        source = table("a,b\nx,1\n,2\n ,3\ny,4\n,5\n")
        frame, counts, _ = run([{"op": "fill_blanks", "column": "a", "with": "value", "value": "-"}], source)
        self.assertEqual([row[0] for row in frame.rows], ["x", "-", "-", "y", "-"])
        self.assertEqual(counts, [3])
        frame, _, _ = run([{"op": "fill_blanks", "column": "a", "with": "previous"}], source)
        self.assertEqual([row[0] for row in frame.rows], ["x", "x", "x", "y", "y"])
        frame, _, _ = run([{"op": "fill_blanks", "column": "a", "with": "next"}], source)
        self.assertEqual([row[0] for row in frame.rows], ["x", "y", "y", "y", ""])
        leading = table("a,b\n,1\nz,2\n")
        frame, counts, _ = run([{"op": "fill_blanks", "column": "a", "with": "previous"}], leading)
        self.assertEqual([row[0] for row in frame.rows], ["", "z"])
        self.assertEqual(counts, [0])

    def test_replace_literal_and_pattern_with_groups(self):
        frame, counts, _ = run([{"op": "replace", "column": "city", "find": "London", "replace": "LDN", "pattern": False}])
        self.assertEqual(frame.rows[0][2], "LDN")
        self.assertEqual(counts, [2])
        frame, _, _ = run([{"op": "replace", "column": "joined", "find": r"(\d+)-(\d+)-(\d+)", "replace": "$3.$2.$1", "pattern": True}])
        self.assertEqual(frame.rows[0][4], "05.01.2024")

    def test_replace_with_bad_or_slow_patterns(self):
        with self.assertRaises(dt.PatternInvalid) as caught:
            run([{"op": "replace", "column": "city", "find": "a(b", "replace": "", "pattern": True}])
        self.assertIsInstance(caught.exception.position, int)
        slow = table("a\n" + "a" * 40 + "b\n")
        with self.assertRaises(dt.PatternTimeout):
            dt.apply_steps(slow, [dt.step_from_mapping({"op": "replace", "column": "a", "find": r"(a|aa)+$", "replace": "", "pattern": True})], pattern_timeout_s=0.05)

    def test_split_variants_and_name_collision(self):
        source = table("full\nAda Lovelace King\nGrace\n")
        frame, counts, _ = run([{"op": "split", "column": "full", "at": "first_space", "into": ["first", "rest"]}], source)
        self.assertEqual(frame.columns, ("first", "rest"))
        self.assertEqual(frame.rows, [("Ada", "Lovelace King"), ("Grace", "")])
        self.assertEqual(counts, [2])
        frame, _, _ = run([{"op": "split", "column": "full", "at": "every_space", "into": ["a", "b", "c"]}], source)
        self.assertEqual(frame.rows[0], ("Ada", "Lovelace", "King"))
        frame, _, _ = run([{"op": "split", "column": "c", "at": "comma", "into": ["x", "y"]}], table('c\n"1, 2"\n'))
        self.assertEqual(frame.rows[0], ("1", "2"))
        frame, _, _ = run([{"op": "split", "column": "c", "at": "text", "text": "::", "into": ["x", "y"]}], table("c\n1::2::3\n"))
        self.assertEqual(frame.rows[0], ("1", "2::3"))
        with self.assertRaises(dt.ColumnInvalid):
            run([{"op": "split", "column": "id", "at": "comma", "into": ["name", "x"]}])

    def test_merge_skips_blanks_and_replaces_source_columns(self):
        frame, counts, _ = run([{"op": "merge", "columns": ["name", "city"], "separator": " / ", "into": "who"}])
        self.assertEqual(frame.columns, ("id", "who", "amount", "joined"))
        self.assertEqual(frame.rows[0][1], " Ada  / London")
        self.assertEqual(frame.rows[1][1], "Grace")
        self.assertEqual(counts, [4])

    def test_change_type_is_the_only_step_that_rewrites_values_and_counts_failures(self):
        frame, counts, failures = run([{"op": "change_type", "column": "amount", "to": "number"}])
        self.assertEqual([row[3] for row in frame.rows], ["10.5", "20", "abc", "10.5"])
        self.assertEqual(counts, [2])
        self.assertEqual(failures, [1])
        frame, _, failures = run([{"op": "change_type", "column": "joined", "to": "date", "date_format": "dmy"}])
        self.assertEqual([row[4] for row in frame.rows], ["2024-01-05", "2024-02-05", "", "2024-01-05"])
        self.assertEqual(failures, [0])
        frame, _, _ = run([{"op": "change_type", "column": "joined", "to": "date", "date_format": "mdy"}])
        self.assertEqual(frame.rows[1][4], "2024-05-02")
        frame, counts, failures = run([{"op": "change_type", "column": "id", "to": "text"}])
        self.assertEqual(frame.rows[0][0], "007")
        self.assertEqual((counts, failures), ([0], [0]))
        frame, _, _ = run([{"op": "change_type", "column": "id", "to": "number"}])
        self.assertEqual(frame.rows[0][0], "7")

    def test_number_parsing_accepts_grouping_and_rejects_non_finite(self):
        self.assertEqual(str(dt.as_number("1,234.50")), "1234.50")
        self.assertEqual(dt.canonical_number(dt.as_number("-0.0")), "0")
        self.assertEqual(dt.canonical_number(dt.as_number("1e3")), "1000")
        for bad in ("inf", "NaN", "1,2,3", "", None, "12abc"):
            self.assertIsNone(dt.as_number(bad), bad)

    def test_date_parsing_formats(self):
        self.assertEqual(dt.as_date("5 Jan 2024").isoformat(), "2024-01-05")
        self.assertEqual(dt.as_date("Jan 5, 2024").isoformat(), "2024-01-05")
        self.assertEqual(dt.as_date("2024/01/05").isoformat(), "2024-01-05")
        self.assertEqual(dt.as_date("2024-01-05T10:00:00").isoformat(), "2024-01-05")
        self.assertIsNone(dt.as_date("31/02/2024"))
        self.assertIsNone(dt.as_date(None))

    def test_rename_delete_and_collisions(self):
        frame, _, _ = run([{"op": "rename", "column": "name", "to": "who"}, {"op": "delete", "column": "city"}])
        self.assertEqual(frame.columns, ("id", "who", "amount", "joined"))
        with self.assertRaises(dt.ColumnInvalid):
            run([{"op": "rename", "column": "name", "to": "city"}])
        with self.assertRaises(dt.ColumnInvalid):
            run([{"op": "delete", "column": "nope"}])
        with self.assertRaises(dt.ColumnInvalid):
            run([{"op": "delete", "column": "city"}, {"op": "case", "column": "city", "style": "upper"}])

    def test_dedupe_on_every_column_or_keys_keeps_first(self):
        frame, counts, _ = run([{"op": "dedupe"}])
        self.assertEqual(frame.row_ids, [1, 2, 3])
        self.assertEqual(counts, [1])
        frame, counts, _ = run([{"op": "trim", "columns": "all"}, {"op": "case", "column": "name", "style": "lower"}, {"op": "dedupe", "keys": ["name"]}])
        self.assertEqual(frame.row_ids, [1, 2])
        self.assertEqual(counts[-1], 2)

    def test_keep_filtered_and_sort(self):
        frame, counts, _ = run([{"op": "keep_filtered", "filter": [{"column": "city", "op": "not_blank"}]}])
        self.assertEqual(frame.row_ids, [1, 3, 4])
        self.assertEqual(counts, [1])
        frame, counts, _ = run([{"op": "sort", "column": "id", "direction": "desc"}])
        self.assertEqual(frame.row_ids, [3, 2, 1, 4])
        self.assertEqual(counts, [2])

    def test_steps_are_a_pure_function_of_original_and_steps(self):
        source = table()
        snapshot = list(source.rows)
        steps = [dt.step_from_mapping(s) for s in ({"op": "trim", "columns": "all"}, {"op": "change_type", "column": "amount", "to": "number"}, {"op": "dedupe"})]
        first = dt.apply_steps(source, steps)
        second = dt.apply_steps(source, steps)
        self.assertEqual(first[0].rows, second[0].rows)
        self.assertEqual(first[1:], second[1:])
        self.assertEqual(source.rows, snapshot)
        shorter = dt.apply_steps(source, steps[:1])
        self.assertEqual(len(shorter[0].rows), 4)

    def test_invalid_step_and_condition_mappings_are_rejected(self):
        bad_steps = [
            "trim", {"op": "trim", "columns": []}, {"op": "case", "column": "a", "style": "shout"},
            {"op": "fill_blanks", "column": "a", "with": "value"}, {"op": "fill_blanks", "column": "a", "with": "magic"},
            {"op": "replace", "column": "a", "find": "", "replace": ""}, {"op": "split", "column": "a", "at": "text", "into": ["x", "y"]},
            {"op": "split", "column": "a", "at": "first_space", "into": ["x", "y", "z"]}, {"op": "merge", "columns": ["a", "b"], "into": ""},
            {"op": "change_type", "column": "a", "to": "money"}, {"op": "rename", "column": "a", "to": ""},
            {"op": "keep_filtered", "filter": []}, {"op": "sort", "column": "a", "direction": "up"}, {"op": "case", "column": "a"},
            {"op": "dedupe", "keys": [""]},
        ]
        for mapping in bad_steps:
            with self.subTest(step=mapping), self.assertRaises(dt.DataTableInputError):
                dt.step_from_mapping(mapping)
        for mapping in ({"column": "a", "op": "eq"}, {"column": "a", "op": "near", "value": "x"}, "a"):
            with self.subTest(condition=mapping), self.assertRaises(dt.DataTableInputError):
                dt.condition_from_mapping(mapping)
        with self.assertRaises(dt.DataTableInputError):
            dt.sort_rows(table(), "id", "sideways")

    def test_dollar_groups_split_of_null_and_column_rules(self):
        frame, _, _ = run([{"op": "replace", "column": "city", "find": "(Lon)(don)", "replace": "$2$$$9", "pattern": True}])
        self.assertEqual(frame.rows[0][2], "don$$9")
        nulls = dt.load_table(b"a,b\nNULL,x\n", "csv", null_token="NULL")
        frame, counts, _ = run([{"op": "split", "column": "a", "at": "comma", "into": ["p", "q"]}], nulls)
        self.assertEqual(frame.rows[0][:2], (None, None))
        self.assertEqual(counts, [0])
        with self.assertRaises(dt.ColumnInvalid):
            run([{"op": "merge", "columns": ["name", "name"], "into": "x"}])
        with self.assertRaises(dt.ColumnInvalid):
            run([{"op": "delete", "column": "a"}], table("a\n1\n"))
        with self.assertRaises(dt.DataTableInputError):
            dt.view(dt.derive(table(), []), highlight="sparkles")
        self.assertIsNone(dt.as_date("05/02/2024", "ymd"))
        with self.assertRaises(ConversionInputError):
            dt.load_table(b"[]", "json")
        with self.assertRaises(dt.DataTableInputError):
            dt.apply_steps(table(), [dt.step_from_mapping({"op": "replace", "column": "city", "find": "x" * (dt.MAX_PATTERN_CHARS + 1), "replace": "", "pattern": True})])

    def test_chart_skips_blank_values(self):
        result = dt.chart(dt.derive(table("g,v\na,1\na,\n"), []), kind="bar", group_by="g", agg="mean", column="v")
        self.assertEqual(result["series"], [{"label": "a", "value": 1.0}])

    def test_step_limits_and_unknown_ops(self):
        with self.assertRaises(dt.DataTableInputError):
            dt.apply_steps(table(), [dt.step_from_mapping({"op": "dedupe"})] * (dt.MAX_STEPS + 1))
        with self.assertRaises(dt.DataTableInputError):
            dt.step_from_mapping({"op": "explode"})


class FilterAndSortTests(unittest.TestCase):
    def matching(self, conditions, source=None):
        frame = source or table()
        return dt.filter_rows(frame, [dt.condition_from_mapping(c) for c in conditions]).row_ids

    def test_every_condition_operator(self):
        self.assertEqual(self.matching([{"column": "city", "op": "eq", "value": "london"}]), [1, 3, 4])
        self.assertEqual(self.matching([{"column": "city", "op": "ne", "value": "london"}]), [2])
        self.assertEqual(self.matching([{"column": "name", "op": "contains", "value": "AD"}]), [1, 3, 4])
        self.assertEqual(self.matching([{"column": "amount", "op": "gt", "value": "10.5"}]), [2])
        self.assertEqual(self.matching([{"column": "amount", "op": "ge", "value": "10.5"}]), [1, 2, 4])
        self.assertEqual(self.matching([{"column": "amount", "op": "lt", "value": "20"}]), [1, 4])
        self.assertEqual(self.matching([{"column": "amount", "op": "le", "value": "20"}]), [1, 2, 4])
        self.assertEqual(self.matching([{"column": "city", "op": "blank"}]), [2])
        self.assertEqual(self.matching([{"column": "joined", "op": "not_blank"}]), [1, 2, 4])
        self.assertEqual(self.matching([{"column": "joined", "op": "gt", "value": "2024-01-04"}]), [1, 2, 4])
        self.assertEqual(self.matching([{"column": "name", "op": "gt", "value": "b"}]), [2])

    def test_filter_limit_and_unknown_column(self):
        with self.assertRaises(dt.DataTableInputError):
            dt.filter_rows(table(), [dt.condition_from_mapping({"column": "id", "op": "blank"})] * (dt.MAX_FILTERS + 1))
        with self.assertRaises(dt.ColumnInvalid):
            dt.filter_rows(table(), [dt.condition_from_mapping({"column": "x", "op": "blank"})])

    def test_sort_is_typed_with_blanks_last_and_stable(self):
        source = table("n,i\n10,1\n9,2\n,3\n100,4\n")
        self.assertEqual(dt.sort_rows(source, "n", "asc").row_ids, [2, 1, 4, 3])
        self.assertEqual(dt.sort_rows(source, "n", "desc").row_ids, [4, 1, 2, 3])
        text_source = table("t\nb\nA\na\n")
        self.assertEqual(dt.sort_rows(text_source, "t", "asc").row_ids, [2, 3, 1])


class ViewTests(unittest.TestCase):
    def test_view_paginates_after_filter_and_sort_and_reports_counts(self):
        result = dt.view(dt.derive(table(), [dt.step_from_mapping({"op": "trim", "columns": "all"})]), filter=[dt.condition_from_mapping({"column": "city", "op": "not_blank"})], sort=("id", "desc"), offset=1, limit=1)
        self.assertEqual(result["total_rows"], 4)
        self.assertEqual(result["matching_rows"], 3)
        self.assertEqual(result["row_numbers"], [1])
        self.assertEqual(result["rows"], [["007", "Ada", "London", "10.50", "2024-01-05"]])
        self.assertEqual(result["offset"], 1)
        self.assertEqual(result["step_counts"], [2])
        self.assertEqual(result["step_failures"], [0])
        self.assertEqual(result["columns"][2], {"name": "city", "type": "text", "blank": 1, "distinct": 2})
        self.assertEqual(result["marks"], {"duplicates": 1, "blanks": 2, "rule_failures": None})

    def test_highlight_duplicates_shows_whole_groups_and_marks_the_rows_a_dedupe_would_remove(self):
        result = dt.view(dt.derive(table(), []), highlight="duplicates", limit=500)
        self.assertEqual(result["row_numbers"], [1, 4])
        self.assertEqual(result["duplicate_rows"], [4])
        self.assertEqual(dt.view(dt.derive(table(), []), limit=500)["duplicate_rows"], [])
        keyed = dt.view(dt.derive(table(), []), highlight="duplicates", duplicate_keys=["city"], limit=500)
        self.assertEqual(keyed["row_numbers"], [1, 4])
        self.assertEqual(keyed["marks"]["duplicates"], 1)

    def test_highlight_blanks_and_rule_failures(self):
        self.assertEqual(dt.view(dt.derive(table(), []), highlight="blanks")["row_numbers"], [2, 3])
        rules = [dt.rule_from_mapping({"column": "amount", "kind": "number_range", "min": 0, "max": 15})]
        result = dt.view(dt.derive(table(), []), highlight="rule_failures", rules=rules)
        self.assertEqual(result["row_numbers"], [2, 3])
        self.assertEqual(result["marks"]["rule_failures"], 2)

    def test_view_limit_bounds(self):
        with self.assertRaises(dt.DataTableInputError):
            dt.view(dt.derive(table(), []), limit=dt.MAX_VIEW_LIMIT + 1)
        with self.assertRaises(dt.DataTableInputError):
            dt.view(dt.derive(table(), []), offset=-1)
        with self.assertRaises(dt.DataTableInputError):
            dt.view(dt.derive(table(), []), duplicate_keys=["nope"])


class ProfileTests(unittest.TestCase):
    def test_profile_reports_typed_min_max_mean_and_top(self):
        result = dt.profile(dt.derive(table("n,t,d\n10,b,2024-02-01\n9,a,2024-01-01\n,a,\n"), []))
        number, text, date = result["columns"]
        self.assertEqual(number, {"name": "n", "type": "number", "blank": 1, "distinct": 2, "min": "9", "max": "10", "mean": "9.5", "top": "10", "top_count": 1})
        self.assertEqual(text["min"], "a")
        self.assertEqual(text["max"], "b")
        self.assertEqual(text["top"], "a")
        self.assertEqual(text["top_count"], 2)
        self.assertNotIn("mean", text)
        self.assertEqual((date["min"], date["max"]), ("2024-01-01", "2024-02-01"))

    def test_profile_of_an_empty_column(self):
        result = dt.profile(dt.derive(table("a,b\n,1\n"), []))
        self.assertEqual(result["columns"][0], {"name": "a", "type": "text", "blank": 1, "distinct": 0, "min": None, "max": None, "top": None, "top_count": 0})


def column_table(values):
    """A two-column table whose ``v`` column holds ``values`` (blank lines would be skipped)."""
    return table("i,v\n" + "\n".join(f"{index},{value}" for index, value in enumerate(values, 1)) + "\n")


class NumberParserTests(unittest.TestCase):
    """CR-1: a column is "number" only when the parser profile and chart use accepts every cell."""

    def test_out_of_range_numbers_are_text_and_profile_and_line_chart_answer(self):
        for value in ("1e200", "2.5E-150", "9" * 102):
            with self.subTest(value=value[:12]):
                source = table(f"n,v\n{value},1\n2,2\n")
                self.assertEqual(dt.column_type(source, 0), "text")
                self.assertNotIn("mean", dt.profile(dt.derive(source, []))["columns"][0])
                series = dt.chart(dt.derive(source, []), kind="line", group_by="n", agg="sum", column="v")["series"]
                self.assertEqual(sorted(point["label"] for point in series), sorted([value, "2"]))
                with self.assertRaises(dt.NotNumeric):
                    dt.chart(dt.derive(source, []), kind="bar", group_by="v", agg="sum", column="n")

    def test_the_mean_of_very_large_numbers_is_exact(self):
        column = dt.profile(dt.derive(table("n\n1e50\n3e50\n"), []))["columns"][0]
        self.assertEqual((column["type"], column["mean"]), ("number", "2" + "0" * 50))
        edge = dt.profile(dt.derive(table(f"n\n1e{dt.MAX_NUMBER_EXPONENT}\n"), []))["columns"][0]
        self.assertEqual(edge["mean"], "1" + "0" * dt.MAX_NUMBER_EXPONENT)

    def test_grouped_numbers_are_numbers_and_leading_zeros_stay_text(self):
        source = table('a,b\n"1,000","0,001"\n"2,500","0,002"\n')
        self.assertEqual([dt.column_type(source, 0), dt.column_type(source, 1)], ["number", "text"])
        self.assertEqual(dt.profile(dt.derive(source, []))["columns"][0]["mean"], "1750")


class ReplaceResultLimitTests(unittest.TestCase):
    """CR-2: the result of a replace step is bounded, and refused before it is built."""

    def replace(self, source, find, replacement, pattern=False, times=1):
        step = {"op": "replace", "column": "a", "find": find, "replace": replacement, "pattern": pattern}
        return run([step] * times, source)[0]

    def test_a_cell_may_grow_to_the_limit_and_no_further(self):
        source = table("a\nxy\n")
        room = "z" * (dt.MAX_CELL_TEXT_CHARS - 1)
        for pattern in (False, True):
            with self.subTest(pattern=pattern):
                self.assertEqual(len(self.replace(source, "x", room, pattern).rows[0][0]), dt.MAX_CELL_TEXT_CHARS)
                with self.assertRaises(dt.DataTableInputError):
                    self.replace(source, "x", room + "z", pattern)

    def test_repeated_steps_cannot_multiply_a_cell(self):
        with self.assertRaises(dt.DataTableInputError):
            self.replace(table("a\nx\n"), "x", "x" * 100, times=3)

    def test_a_longer_source_cell_may_shrink_but_not_grow(self):
        long = "b" * (dt.MAX_CELL_TEXT_CHARS + 10)
        source = table(f"a\n{long}\n")
        for pattern in (False, True):
            with self.subTest(pattern=pattern):
                self.assertEqual(len(self.replace(source, "bb", "b", pattern).rows[0][0]), len(long) // 2)
                with self.assertRaises(dt.DataTableInputError):
                    self.replace(source, "bb", "ccc", pattern)

    def test_a_reverse_pattern_is_bounded_and_deletions_still_apply(self):
        source = table("a\nxxxx\n")
        self.assertEqual(self.replace(source, "(?r)x", "", True).rows[0][0], "")
        with self.assertRaises(dt.DataTableInputError):
            self.replace(source, "(?r)x", "y" * dt.MAX_CELL_TEXT_CHARS, True)

    def test_a_huge_result_is_refused_while_it_is_built(self):
        source = table("a\n" + "a" * 60_000 + "\n")
        cases = (("a", "b" * 4096, False), ("a", "b" * 4096, True), ("(a+)", "$1" * 2000, True))
        for find, replacement, pattern in cases:
            with self.subTest(find=find, pattern=pattern):
                tracemalloc.start()
                try:
                    with self.assertRaises(dt.DataTableInputError):
                        self.replace(source, find, replacement, pattern)
                    peak = tracemalloc.get_traced_memory()[1]
                finally:
                    tracemalloc.stop()
                self.assertLess(peak, 16 * 1024 * 1024)

    def test_growth_across_the_whole_table_is_bounded(self):
        source = table("a\nx\nx\nx\n")
        with mock.patch.object(dt, "MAX_REPLACE_GROWTH_CHARS", 27):
            self.assertEqual(self.replace(source, "x", "y" * 10).rows[2][0], "y" * 10)
        with mock.patch.object(dt, "MAX_REPLACE_GROWTH_CHARS", 26):
            with self.assertRaises(dt.DataTableInputError):
                self.replace(source, "x", "y" * 10)

    def test_fill_blanks_counts_towards_the_growth_bound(self):
        source = table("a,b\nxxxxxxxxxx,1\n,2\n,3\n")
        for step in (
            {"op": "fill_blanks", "column": "a", "with": "value", "value": "y" * 10},
            {"op": "fill_blanks", "column": "a", "with": "previous"},
        ):
            with self.subTest(mode=step["with"]):
                steps = [dt.step_from_mapping(step)]
                with mock.patch.object(dt, "MAX_REPLACE_GROWTH_CHARS", 20):
                    self.assertEqual(len(dt.derive(source, steps).table.rows[2][0]), 10)
                with mock.patch.object(dt, "MAX_REPLACE_GROWTH_CHARS", 19):
                    with self.assertRaises(dt.DataTableInputError):
                        dt.derive(source, steps)


class RuleTests(unittest.TestCase):
    def check(self, rule, values):
        return dt.rule_check(dt.derive(column_table(values), []), [dt.rule_from_mapping(rule)])

    def test_each_rule_kind(self):
        cases = [
            ({"column": "v", "kind": "required"}, ["x", ""], [2]),
            ({"column": "v", "kind": "unique"}, ["a", "b", "a", ""], [1, 3]),
            ({"column": "v", "kind": "number_range", "min": 1, "max": 5}, ["1", "6", "x", ""], [2, 3]),
            ({"column": "v", "kind": "date_range", "min": "2024-01-01", "max": "2024-12-31"}, ["2024-05-01", "2023-12-31", "nope"], [2, 3]),
            ({"column": "v", "kind": "length", "min": 2, "max": 3}, ["ab", "a", "abcd"], [2, 3]),
            ({"column": "v", "kind": "one_of", "values": ["Yes", "no"]}, ["yes", "maybe"], [2]),
            ({"column": "v", "kind": "email"}, ["a@b.co", "not-mail"], [2]),
            ({"column": "v", "kind": "url"}, ["https://x.org/a", "ftp://x"], [2]),
            ({"column": "v", "kind": "phone"}, ["+44 20 7946 0958", "12345"], [2]),
            ({"column": "v", "kind": "pattern", "pattern": "[A-Z]{2}\\d+"}, ["AB12", "ab12"], [2]),
        ]
        for rule, values, failing in cases:
            with self.subTest(kind=rule["kind"]):
                result = self.check(rule, values)
                self.assertEqual(result["failing_rows"], failing)
                self.assertEqual(result["total_failing"], len(failing))
                self.assertEqual(result["rules"], [{"index": 0, "failing": len(failing)}])

    def test_failing_rows_are_capped_and_rules_are_bounded(self):
        source = column_table(["" if i % 2 else "x" for i in range(2_400)])
        result = dt.rule_check(dt.derive(source, []), [dt.rule_from_mapping({"column": "v", "kind": "required"})])
        self.assertEqual(result["total_failing"], 1_200)
        self.assertEqual(len(result["failing_rows"]), dt.MAX_FAILING_ROWS)
        with self.assertRaises(dt.DataTableInputError):
            dt.rule_check(dt.derive(table(), []), [])
        with self.assertRaises(dt.DataTableInputError):
            dt.rule_check(dt.derive(table(), []), [dt.rule_from_mapping({"column": "id", "kind": "required"})] * (dt.MAX_RULES + 1))

    def test_rule_option_validation(self):
        for bad in ({"column": "v", "kind": "pattern"}, {"column": "v", "kind": "one_of"}, {"column": "v", "kind": "number_range"}, {"column": "v", "kind": "date_range", "min": "soon"}, {"column": "v", "kind": "length", "min": 3, "max": 1}, {"column": "v", "kind": "magic"}):
            with self.subTest(rule=bad), self.assertRaises(dt.DataTableInputError):
                dt.rule_from_mapping(bad)

    def test_bad_rule_pattern_reports_position(self):
        with self.assertRaises(dt.PatternInvalid):
            self.check({"column": "v", "kind": "pattern", "pattern": "(a"}, ["a"])


class ChartTests(unittest.TestCase):
    def test_bar_chart_top_twelve_plus_other(self):
        rows = "g,v\n" + "\n".join(f"g{i:02d},{i}" for i in range(1, 16)) + "\n"
        result = dt.chart(dt.derive(table(rows), []), kind="bar", group_by="g", agg="sum", column="v")
        self.assertEqual(len(result["series"]), dt.CHART_MAX_BARS)
        self.assertEqual(result["series"][0], {"label": "g15", "value": 15.0})
        self.assertEqual(result["other"], {"groups": 3, "value": 6.0})

    def test_count_mean_blank_groups_and_no_other(self):
        source = table("g,v\na,1\na,3\n,5\n")
        self.assertEqual(dt.chart(dt.derive(source, []), kind="bar", group_by="g", agg="count")["series"], [{"label": "a", "value": 2.0}, {"label": "(blank)", "value": 1.0}])
        result = dt.chart(dt.derive(source, []), kind="bar", group_by="g", agg="mean", column="v")
        self.assertEqual(result["series"], [{"label": "(blank)", "value": 5.0}, {"label": "a", "value": 2.0}])
        self.assertIsNone(result["other"])

    def test_line_chart_orders_the_kept_groups_by_label(self):
        source = table("d,v\n2024-03-01,1\n2024-01-01,5\n2024-02-01,3\n")
        for kind in ("line", "bar"):  # days are read in order in both
            labels = [p["label"] for p in dt.chart(dt.derive(source, []), kind=kind, group_by="d", agg="sum", column="v")["series"]]
            self.assertEqual(labels, ["2024-01-01", "2024-02-01", "2024-03-01"])

    def test_chart_uses_rows_after_steps_and_filter_and_rejects_text_values(self):
        source = table()
        steps = [dt.step_from_mapping({"op": "dedupe"})]
        result = dt.chart(dt.derive(source, steps), kind="bar", group_by="city", agg="count", filter=[dt.condition_from_mapping({"column": "city", "op": "not_blank"})])
        self.assertEqual(result["series"], [{"label": "London", "value": 1.0}, {"label": "london", "value": 1.0}])
        with self.assertRaises(dt.NotNumeric):
            dt.chart(dt.derive(source, []), kind="bar", group_by="city", agg="sum", column="amount")
        with self.assertRaises(dt.DataTableInputError):
            dt.chart(dt.derive(source, []), kind="bar", group_by="city", agg="sum")


class ExportTests(unittest.TestCase):
    def test_export_applies_steps_filter_sort_and_formula_guard(self):
        source = table("id,f\n002,=SUM(A1)\n001,ok\n")
        content, mime, ext = dt.export(dt.derive(source, []), sort=("id", "asc"), target_format="csv")
        self.assertEqual(mime, "text/csv")
        self.assertEqual(ext, "csv")
        self.assertEqual(content.decode(), "id,f\n001,ok\n002,'=SUM(A1)\n")
        content, _, _ = dt.export(dt.derive(source, []), filter=[dt.condition_from_mapping({"column": "id", "op": "eq", "value": "001"})], target_format="json")
        self.assertEqual(json.loads(content), [{"id": "001", "f": "ok"}])

    def test_xlsx_and_tsv_exports_keep_the_formula_guard(self):
        source = table("id,f\n001,=SUM(A1)\n")
        content, _, _ = dt.export(dt.derive(source, []), target_format="xlsx")
        self.assertEqual(pd.read_excel(io.BytesIO(content), dtype=str)["f"].tolist(), ["'=SUM(A1)"])
        content, _, _ = dt.export(dt.derive(source, []), target_format="tsv")
        self.assertEqual(content.decode().splitlines(), ["id\tf", "001\t'=SUM(A1)"])

    def test_exported_column_names_keep_the_formula_guard(self):
        steps = [dt.step_from_mapping({"op": "rename", "column": "f", "to": "=HYPERLINK(1)"})]
        applied = dt.derive(table("id,f\n001,ok\n"), steps)
        guarded = ["id", "'=HYPERLINK(1)"]
        content, _, _ = dt.export(applied, target_format="csv")
        self.assertEqual(content.decode().splitlines()[0].split(","), guarded)
        content, _, _ = dt.export(applied, target_format="tsv")
        self.assertEqual(content.decode().splitlines()[0].split("\t"), guarded)
        content, _, _ = dt.export(applied, target_format="xlsx")
        self.assertEqual(list(pd.read_excel(io.BytesIO(content), dtype=str).columns), guarded)
        content, _, _ = dt.export(applied, target_format="json")
        self.assertEqual(json.loads(content), [{"id": "001", "=HYPERLINK(1)": "ok"}])

    def test_export_formats_and_null_token(self):
        source = dt.load_table(b"a,b\nNULL,x\n", "csv", null_token="NULL")
        content, _, _ = dt.export(dt.derive(source, []), target_format="csv", null_token="NULL")
        self.assertEqual(content.decode(), "a,b\nNULL,x\n")
        content, mime, ext = dt.export(dt.derive(table(), []), target_format="xlsx")
        self.assertEqual(ext, "xlsx")
        frame = pd.read_excel(io.BytesIO(content), dtype=str)
        self.assertEqual(frame.iloc[0, 0], "007")
        for target in ("tsv", "yaml", "html", "sql"):
            self.assertTrue(dt.export(dt.derive(table(), []), target_format=target)[0])
        with self.assertRaises(ConversionInputError):
            dt.export(dt.derive(table(), []), target_format="pdf")


if __name__ == "__main__":
    unittest.main()
