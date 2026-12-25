"""Local PII discovery and irreversible redaction for common shareable files."""

from __future__ import annotations

import csv
import functools
import hashlib
import io
import math
import os
import re
import zipfile
from datetime import date
from pathlib import PurePosixPath
from typing import Any
from xml.etree import ElementTree

from officekit.engines.engine_work import PDF_LOCK


def _one_at_a_time(function):
    """PDFium is not thread safe: the review draws pages while the page itself asks for its pictures. Reading text off
    a drawn page happens outside, so the pictures do not wait for it."""
    @functools.wraps(function)
    def run(*args, **kwargs):
        with PDF_LOCK:
            return function(*args, **kwargs)
    return run


class PiiRedactionError(ValueError):
    """A file or redaction request cannot be processed safely."""

    public_message = "This file could not be scanned safely. Check its format and try another copy."

    def __init__(self, public_message: str | None = None):
        super().__init__(public_message or self.public_message)
        self.public_message = public_message or type(self).public_message


class PiiOcrUnavailable(PiiRedactionError):
    public_message = "Local text recognition is unavailable. Install the OfficeKit speech and OCR resources, then try again."


class PiiTooManyMatches(PiiRedactionError):
    public_message = "This file contains too many possible matches to review in one pass."


class PiiRedactionEngine:
    MAX_INPUT_BYTES = 64 * 1024 * 1024
    MAX_TEXT_BYTES = 8 * 1024 * 1024
    MAX_MATCHES = 2_000
    MAX_ARCHIVE_ENTRIES = 10_000
    MAX_ARCHIVE_UNCOMPRESSED_BYTES = 256 * 1024 * 1024
    MAX_PDF_PAGES = 100
    MAX_PDF_TOTAL_PIXELS = 120_000_000
    MAX_IMAGE_PIXELS = 40_000_000
    MAX_OUTPUT_BYTES = 128 * 1024 * 1024
    # What the review page shows of a long document, and how many places a person can mark by hand.
    MAX_SHOWN_CHARACTERS = 400_000
    MAX_SHOWN_BLOCKS = 8_000
    MAX_OWN_PLACES = 500
    # How much of a workbook the review page draws as a table.
    MAX_SHOWN_SHEETS, MAX_SHOWN_ROWS, MAX_SHOWN_COLUMNS = 12, 200, 40
    # What a label or the Mac's name reader gave away once is hidden wherever else the file says it.
    _CARRIED = frozenset({"person", "address", "dob", "passport", "tax_id", "username"})
    _FULL_NAME = re.compile(r"[^\W\d_][\w.'’-]*(?:[ \u00a0][^\W\d_][\w.'’-]*){1,3}")
    # A template's own date boxes are not on any slide.
    _TEMPLATE_PART = re.compile(r"ppt/(?:slideMasters|slideLayouts|notesMasters|handoutMasters)/")
    _PLAIN_TEXT = frozenset({".txt", ".md", ".csv"})
    _PICTURES = frozenset({".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp", ".gif"})
    SUPPORTED = frozenset({".txt", ".md", ".csv", ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp", ".gif", ".docx", ".xlsx", ".pptx"})
    _context_detector = None
    _context_detector_path = None
    _english_entity_detector = None

    _PATTERNS = (
        ("email", "Email address", "high", re.compile(r"(?<![\w.+-])[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+", re.I)),
        ("ssn", "Social Security number", "high", re.compile(r"(?<!\d)(?!000|666|9\d\d)\d{3}[- ]?(?!00)\d{2}[- ]?(?!0000)\d{4}(?!\d)")),
        ("card", "Payment card number", "high", re.compile(r"(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)")),
        ("iban", "IBAN", "high", re.compile(r"(?<![A-Z0-9])[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}(?![A-Z0-9])", re.I)),
        ("phone", "Phone number", "high", re.compile(r"(?<!\w)\+?\d[\d(). -]{7,}\d(?!\w)")),
        ("passport", "Passport number", "high", re.compile(r"(?i)\bpassport(?:\s*(?:no\.?|number|#))?\s*[:#-]?\s*([A-Z0-9][A-Z0-9 -]{4,15})")),
        ("tax_id", "Tax identifier", "high", re.compile(r"(?i)\b(?:tax\s*id|ein|national\s*id|identity\s*(?:no\.?|number))\s*[:#-]?\s*([A-Z0-9][A-Z0-9 -]{4,19})")),
        ("person", "Person name", "possible", re.compile(r"(?i)\b(?:name|contact|employee|patient|customer|recipient)\s*[:#-]\s*([A-Z][\w'’-]*(?:[ -][A-Z][\w'’-]*){0,3})")),
        ("address", "Street address", "possible", re.compile(r"(?i)\b(?:home\s+address|mailing\s+address|street\s+address|address)\s*[:#-]\s*([^\r\n]{5,120})")),
        ("dob", "Date of birth", "possible", re.compile(r"(?i)\b(?:date\s+of\s+birth|birth\s+date|dob)\s*[:#-]?\s*((?:\d{1,4}[/-]){1,2}\d{1,4}|[A-Z][a-z]+\s+\d{1,2},?\s+\d{4})")),
        ("date", "Date · possible birth date", "possible", re.compile(r"(?i)(?<!\w)(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{1,2}-\d{1,2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{4})?)(?!\w)")),
    )

    @classmethod
    def scan(cls, filename: str, content: bytes, ocr_observations=None) -> dict[str, Any]:
        extension = cls._validate_input(filename, content)
        page_count, skipped = None, []
        if extension in {".txt", ".md", ".csv"}:
            text = cls._decode_text(content)
            matches = cls._find_in_all([(text, "Text", "text")], cls._csv_values(extension, text), skipped)[0]
        elif extension in {".png", ".jpg", ".jpeg", ".webp", ".tif", ".tiff", ".bmp", ".gif"}:
            image, observations = cls._open_image(content, ocr_observations)
            matches = cls._matches_in_ocr(observations, "Image", skipped)
        elif extension == ".pdf":
            matches, page_count = cls._scan_pdf(content, ocr_observations, skipped=skipped)
        else:
            matches = cls._scan_office_archive(content, extension, collect_only=True, skipped=skipped)
        # column_values_skipped: the file had too many finds with its column values and repeats, so they were left out.
        return {"filename": cls._display_name(filename), "format": extension[1:].upper(), "matches": cls._public_matches(matches),
                "page_count": page_count, "column_values_skipped": bool(skipped)}

    @classmethod
    def review(cls, filename: str, content: bytes, ocr_observations=None) -> dict[str, Any]:
        """The scan for the app's own review page: where every find sits and what it turns into.

        A PDF or picture gives ``pages`` and a ``box`` (shares of the page, from its top left corner) per find; any other
        file gives its text as ``blocks`` and a character range per find. This holds the document's text, so agents get
        ``scan`` instead.
        """
        extension = cls._validate_input(filename, content)
        pages = blocks = None
        more, skipped = False, []
        if extension in cls._PICTURES:
            image, observations = cls._open_image(content, ocr_observations)
            matches = cls._matches_in_ocr(observations, "Image", skipped)
            pages = [{"width": image.width, "height": image.height}]
        elif extension == ".pdf":
            sizes: list[tuple[float, float]] = []
            matches, _ = cls._scan_pdf(content, ocr_observations, sizes, skipped)
            pages = [{"width": float(width), "height": float(height)} for width, height in sizes]
        elif extension in cls._PLAIN_TEXT:
            text = cls._decode_text(content)
            matches = cls._find_in_all([(text, "Text", "text")], cls._csv_values(extension, text), skipped)[0]
            blocks = [{"id": "text", "where": "Text", "text": text}]
        else:
            blocks = []
            matches = cls._scan_office_archive(content, extension, collect_only=True, blocks=blocks, skipped=skipped)
            blocks, more = cls._shown_blocks(blocks, {match["_group"] for match in matches})
        sheets = cls._sheets(content) if extension == ".xlsx" else None
        found = []
        for match, public in zip(matches, cls._public_matches(matches)):
            public["hidden"] = cls._mask_value(match["value"], match["type"])
            public["suggested"] = match["confidence"] == "high" or match["type"] in {"person", "address", "dob"} and match["label"] != "Part of a name"
            if pages is None:
                public.update(block=match["_group"], start=match["_start"], end=match["_end"])
            else:
                page = match.get("_page", 0)
                box, size = match["_box"], pages[page]
                share = [box["x0"] / size["width"], box["y0"] / size["height"], box["x1"] / size["width"], box["y1"] / size["height"]]
                public.update(page=page + 1, box=[round(min(1.0, max(0.0, value)), 5) for value in share])
            found.append(public)
        return {"filename": cls._display_name(filename), "format": extension[1:].upper(), "matches": found, "pages": pages,
                "blocks": blocks, "sheets": sheets, "more": more, "column_values_skipped": bool(skipped)}

    @classmethod
    def _shown_blocks(cls, blocks: list[dict], used: set[str]) -> tuple[list[dict], bool]:
        """A long document is shown from its start; a part with a find in it is always shown."""
        shown, size = [], 0
        for block in blocks:
            size += len(block["text"])
            if block["id"] in used or (size <= cls.MAX_SHOWN_CHARACTERS and len(shown) < cls.MAX_SHOWN_BLOCKS and block["where"] != "File info"):
                shown.append(block)
        return shown, size > cls.MAX_SHOWN_CHARACTERS or len(shown) >= cls.MAX_SHOWN_BLOCKS

    @classmethod
    def _sheets(cls, content: bytes) -> list[dict] | None:
        """The start of each sheet as rows of cells: a cell names the block that holds its words, or says a date.
        None for an odd workbook: it is reviewed as a plain list of its texts."""
        # A cell need not say where it is (`r` is optional), and openpyxl's own error for that is no ValueError.
        from openpyxl.utils.exceptions import CellCoordinatesException

        try:
            return cls._read_sheets(content)
        except (ValueError, IndexError, KeyError, OverflowError, ElementTree.ParseError, zipfile.BadZipFile, CellCoordinatesException):
            return None

    @classmethod
    def _read_sheets(cls, content: bytes) -> list[dict]:
        from openpyxl.styles.numbers import BUILTIN_FORMATS, is_date_format
        from openpyxl.utils.cell import coordinate_from_string, column_index_from_string
        from openpyxl.utils.datetime import from_excel

        local = lambda element: element.tag.rsplit("}", 1)[-1]
        says = lambda element: any(local(child) in {"t", "v"} and child.text for child in element.iter())
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            names = set(archive.namelist())
            read = lambda part: ElementTree.fromstring(archive.read(part)) if part in names else ElementTree.Element("none")
            targets = {row.get("Id"): row.get("Target", "") for row in read("xl/_rels/workbook.xml.rels")}
            shared, count = [], 0
            for element in read("xl/sharedStrings.xml"):
                count += says(element)
                shared.append(f"xl/sharedStrings.xml:{count}" if says(element) else None)
            styles = read("xl/styles.xml")
            formats = {row.get("numFmtId"): row.get("formatCode", "") for row in styles.iter() if local(row) == "numFmt"}
            looks = [row.get("numFmtId", "0") for group in styles if local(group) == "cellXfs" for row in group]
            dated = {str(index) for index, look in enumerate(looks) if is_date_format(formats.get(look) or BUILTIN_FORMATS.get(int(look), ""))}
            sheets = []
            for sheet in [row for row in read("xl/workbook.xml").iter() if local(row) == "sheet"][:cls.MAX_SHOWN_SHEETS]:
                target = next((targets.get(value, "") for key, value in sheet.attrib.items() if key.endswith("}id")), "")
                part = target.lstrip("/") if target.startswith("/") else f"xl/{target}"
                rows, count = {}, 0
                for cell in (element for element in read(part).iter() if local(element) == "c"):
                    if not says(cell):
                        continue
                    count += 1
                    column, row = coordinate_from_string(cell.get("r", ""))
                    column = column_index_from_string(column)
                    if row not in rows and len(rows) >= cls.MAX_SHOWN_ROWS or column > cls.MAX_SHOWN_COLUMNS:
                        continue
                    value = next((child.text for child in cell if local(child) == "v"), "") or ""
                    shown = {"block": f"{part}:{count}"}
                    if cell.get("t") == "s":
                        block = shared[int(value)]
                        shown = {"block": block} if block else None
                    elif cell.get("s") in dated and cell.get("t", "n") == "n":
                        shown = {"text": str(from_excel(float(value))).removesuffix(" 00:00:00")}
                    if shown:
                        cells = rows.setdefault(row, [])
                        cells.extend([None] * (column - len(cells)))
                        cells[column - 1] = shown
                sheets.append({"name": sheet.get("name", ""), "rows": [{"row": row, "cells": cells} for row, cells in sorted(rows.items())]})
            return sheets

    @classmethod
    def _own_places(cls, extra, by_page: bool) -> dict[Any, list]:
        """Places a person marked by hand: page boxes (shares of the page) or character ranges of a block."""
        wrong = PiiRedactionError("A place you marked is not in this file. Scan it again and mark it once more.")
        if extra is None:
            return {}
        if not isinstance(extra, list) or len(extra) > cls.MAX_OWN_PLACES:
            raise wrong
        places: dict[Any, list] = {}
        number = lambda value: isinstance(value, (int, float)) and not isinstance(value, bool)
        whole = lambda value: isinstance(value, int) and not isinstance(value, bool)
        for item in extra:
            if not isinstance(item, dict):
                raise wrong
            if by_page:
                page, box = item.get("page"), item.get("box")
                if set(item) != {"page", "box"} or not whole(page) or page < 1 or not isinstance(box, list) or len(box) != 4 or not all(map(number, box)):
                    raise wrong
                x0, y0, x1, y1 = box
                if not (0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1):
                    raise wrong
                places.setdefault(page - 1, []).append(box)
            else:
                block, start, end = item.get("block"), item.get("start"), item.get("end")
                if set(item) != {"block", "start", "end"} or not isinstance(block, str) or not whole(start) or not whole(end) or not 0 <= start < end:
                    raise wrong
                places.setdefault(block, []).append((start, end))
        return places

    @staticmethod
    def _own_hits(text: str, ranges: list[tuple[int, int]]) -> list[dict[str, Any]]:
        if any(end > len(text) for _, end in ranges):
            raise PiiRedactionError("A place you marked is not in this file. Scan it again and mark it once more.")
        return [{"_start": start, "_end": end, "value": text[start:end], "type": "own"} for start, end in ranges]

    @classmethod
    def redact(cls, filename: str, content: bytes, selected_ids: list[str], ocr_observations=None, mode: str = "mask", extra=None) -> tuple[bytes, str, str]:
        extension = cls._validate_input(filename, content)
        if not isinstance(mode, str) or mode not in {"mask", "redact"}:
            raise PiiRedactionError("Choose either partial masking or full redaction.")
        if not isinstance(selected_ids, list) or len(selected_ids) > cls.MAX_MATCHES or any(
            not isinstance(item, str) or not re.fullmatch(r"[a-f0-9]{24}", item) for item in selected_ids
        ) or len(set(selected_ids)) != len(selected_ids):
            raise PiiRedactionError("Select at least one detected item before creating the redacted copy.")

        chosen = set(selected_ids)
        own = cls._own_places(extra, extension == ".pdf" or extension in cls._PICTURES)

        def unchanged(matches):
            if not chosen <= {match["id"] for match in matches}:
                raise PiiRedactionError("The file changed after scanning. Scan it again before redacting.")
            return matches

        if extension in cls._PLAIN_TEXT:
            text = cls._decode_text(content)
            if not set(own) <= {"text"}:
                raise PiiRedactionError("A place you marked is not in this file. Scan it again and mark it once more.")
            hits = [match for match in unchanged(cls._find_in_all([(text, "Text", "text")], cls._csv_values(extension, text))[0]) if match["id"] in chosen]
            output = cls._replace_matches(text, hits + cls._own_hits(text, own.get("text", [])), mode).encode("utf-8")
            target_extension, media_type = extension, "text/plain; charset=utf-8"
        elif extension in cls._PICTURES:
            image, observations = cls._open_image(content, ocr_observations)
            matches = unchanged(cls._matches_in_ocr(observations, "Image"))
            if not set(own) <= {0}:
                raise PiiRedactionError("A place you marked is not in this file. Scan it again and mark it once more.")
            output = cls._redact_image(image, [match for match in matches if match["id"] in chosen], own.get(0, []), mode)
            target_extension, media_type = ".png", "image/png"
        elif extension == ".pdf":
            matches, page_count = cls._scan_pdf(content, ocr_observations)
            unchanged(matches)
            if any(page >= page_count for page in own):
                raise PiiRedactionError("A place you marked is not in this file. Scan it again and mark it once more.")
            output = cls._redact_pdf(content, [match for match in matches if match["id"] in chosen], own, mode)
            target_extension, media_type = ".pdf", "application/pdf"
        else:
            unchanged(cls._scan_office_archive(content, extension, collect_only=True))
            output = cls._scan_office_archive(content, extension, selected_ids=selected_ids, mode=mode, own=own)
            media_type = {
                ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            }[extension]
            target_extension = extension

        if not output or len(output) > cls.MAX_OUTPUT_BYTES:
            raise PiiRedactionError("The redacted copy exceeds OfficeKit’s safe output limit. Try a smaller file.")
        suffix = "masked" if mode == "mask" else "redacted"
        output_name = f"{PurePosixPath(cls._display_name(filename)).stem}-{suffix}{target_extension}"
        return output, output_name, media_type

    @classmethod
    def _validate_input(cls, filename: str, content: bytes) -> str:
        if not isinstance(filename, str) or not filename or len(filename) > 255 or any(ord(ch) < 32 for ch in filename):
            raise PiiRedactionError("Choose a file with a valid filename.")
        extension = PurePosixPath(filename).suffix.lower()
        if extension not in cls.SUPPORTED:
            raise PiiRedactionError("Choose a TXT, CSV, Markdown, PDF, image, DOCX, XLSX or PPTX file.")
        if not isinstance(content, bytes) or not content or len(content) > cls.MAX_INPUT_BYTES:
            raise PiiRedactionError("The selected file is empty or exceeds the 64 MB limit.")
        return extension

    @staticmethod
    def _display_name(filename: str) -> str:
        return PurePosixPath(filename.replace("\\", "/")).name

    @classmethod
    def _decode_text(cls, content: bytes) -> str:
        if len(content) > cls.MAX_TEXT_BYTES:
            raise PiiRedactionError("Text files must be 8 MB or smaller.")
        try:
            return content.decode("utf-8-sig", errors="strict")
        except UnicodeDecodeError as error:
            raise PiiRedactionError("This text file is not valid UTF-8. Save a UTF-8 copy and scan it again.") from error

    @staticmethod
    def _luhn(value: str) -> bool:
        digits = [int(ch) for ch in value if ch.isdigit()]
        if not 13 <= len(digits) <= 19:
            return False
        total = 0
        parity = len(digits) % 2
        for index, digit in enumerate(digits):
            if index % 2 == parity:
                digit *= 2
                if digit > 9:
                    digit -= 9
            total += digit
        return total % 10 == 0

    @staticmethod
    def _valid_iban(value: str) -> bool:
        compact = re.sub(r"\s", "", value).upper()
        if not 15 <= len(compact) <= 34 or not re.fullmatch(r"[A-Z]{2}\d{2}[A-Z0-9]+", compact):
            return False
        rearranged = compact[4:] + compact[:4]
        remainder = 0
        for character in rearranged:
            digits = str(ord(character) - 55) if character.isalpha() else character
            for digit in digits:
                remainder = (remainder * 10 + int(digit)) % 97
        return remainder == 1

    @classmethod
    def _find_in_all(cls, parts: list[tuple[str, str, str]], table: list[tuple[str, str]] | tuple = (), skipped: list | None = None) -> list[list[dict[str, Any]]]:
        """The finds of each part (text, location, group), knowing what the other parts gave away.

        When what the parts gave away (column values, repeats of a found value) takes the file over the limit, the
        finds are those of the patterns alone and ``skipped`` gets a mark. The file alone decides this, so a scan, a
        review and a copy of the same file agree on its finds. Owner decision, 2026-12-25."""
        found = [cls._find_matches(*part) for part in parts]
        known = cls._known_values([part[0] for part in parts], [match for matches in found for match in matches], table)
        try:
            carried = [cls._find_matches(*part, known=known) if any(item["value"] in part[0] for item in known) else matches
                       for part, matches in zip(parts, found)]
            if sum(map(len, carried)) > cls.MAX_MATCHES:
                raise PiiTooManyMatches()
        except PiiTooManyMatches:
            if skipped is not None:
                skipped.append(True)
            return found
        return carried

    @classmethod
    def _known_values(cls, texts: list[str], matches: list[dict[str, Any]], table: list[tuple[str, str]] | tuple = ()) -> list[dict[str, Any]]:
        """People, addresses and labelled details of one file, to look for in all of it."""
        known: dict[str, dict[str, Any]] = {}
        for match in matches:
            if match["type"] in cls._CARRIED and len(match["value"]) >= 5:
                known.setdefault(match["value"], {key: match[key] for key in ("value", "type", "label", "confidence")})
        labels = {"person": "Person name", "address": "Street address", "dob": "Date of birth"}
        for kind, value in table:
            known.setdefault(value, {"value": value, "type": kind, "label": labels[kind], "confidence": "possible"})
        for kind, value in cls._read_names("\n".join(texts)):
            if kind == "person":
                # One capitalised word is as often a town or a product as a person.
                if cls._FULL_NAME.fullmatch(value) and all(word[0].isupper() for word in value.split()) and not value.isupper():
                    known.setdefault(value, {"value": value, "type": "person", "label": labels["person"], "confidence": "possible"})
            else:
                for line in value.splitlines():
                    line = line.strip(" ,")
                    if len(line) >= 8 and re.search(r"\d", line) and re.search(r"[^\W\d_]{3}", line):
                        known.setdefault(line, {"value": line, "type": "address", "label": labels["address"], "confidence": "possible"})
        for item in [item for item in known.values() if item["type"] == "person"]:
            # "Ask Jordan" further on is still about Jordan Ellis, but could be anyone: offered, not assumed.
            for word in item["value"].split():
                if len(word) >= 4 and word.isalpha() and word[0].isupper():
                    known.setdefault(word, {"value": word, "type": "person", "label": "Part of a name", "confidence": "possible"})
        return list(known.values())[:cls.MAX_MATCHES]

    @classmethod
    def _table_values(cls, rows: list[list[str]]) -> list[tuple[str, str]]:
        """People, addresses and birthdays a table keeps in a column of their own."""
        heads = [head.strip().lower().replace("_", " ") for head in rows[0]] if rows else []
        about_people = any(re.search(r"\b(?:e-?mail|phone|mobile|address|birth|dob|surname|(?:first|last|full) name)\b", head) for head in heads)
        kinds = []
        for head in heads:
            person = re.fullmatch(r"(?:(?:full|first|last|customer|contact|client|employee|patient|guest|student) name|surname|customer|contact|patient|employee)", head)
            kinds.append("person" if person or about_people and head == "name" else "address" if re.fullmatch(r"(?:(?:home|street|postal|mailing|billing) )?address(?: line)?(?: 1)?", head)
                         else "dob" if re.fullmatch(r"dob|date of birth|birth ?date|birthday", head) else None)
        found = {}
        for row in rows[1:]:
            for kind, cell in zip(kinds, row):
                value = cell.strip()
                if kind and 2 <= len(value) <= 160 and (kind != "person" or re.fullmatch(r"[^\W\d_][\w .,'’-]+", value)):
                    found.setdefault((kind, value))
        return list(found)[:cls.MAX_MATCHES]

    @classmethod
    def _csv_values(cls, extension: str, text: str) -> list[tuple[str, str]]:
        if extension != ".csv":
            return []
        try:
            return cls._table_values(list(csv.reader(io.StringIO(text), delimiter=max(",;\t", key=text.split("\n", 1)[0].count))))
        except csv.Error:
            return []

    @staticmethod
    def _read_names(text: str) -> list[tuple[str, str]]:
        """What the Mac itself reads as a person or a street address; nothing where it can't."""
        from officekit.engines.engine_macos_ocr import read_names
        from officekit.engines.engine_ocr import ImageTextRecognitionError, ImageTextRecognitionUnavailable

        try:
            return read_names(text)
        except (ImageTextRecognitionError, ImageTextRecognitionUnavailable):
            return []

    @classmethod
    def _find_matches(cls, text: str, location: str, group_key: str, offset_base: int = 0, known: list[dict[str, Any]] | tuple = ()) -> list[dict[str, Any]]:
        if not isinstance(text, str) or len(text.encode("utf-8", errors="replace")) > cls.MAX_TEXT_BYTES:
            raise PiiRedactionError("The selected document contains too much text to scan safely.")
        matches = []
        seen = set()
        for kind, label, confidence, pattern in cls._PATTERNS:
            for match in pattern.finditer(text):
                start, end = match.span(1) if match.lastindex and kind in {"passport", "tax_id", "person", "address", "dob"} else match.span()
                value = text[start:end].strip()
                while kind == "iban" and " " in value and not cls._valid_iban(value):
                    value = value.rsplit(" ", 1)[0]  # the words after the number are not part of it
                    end = start + len(value)
                if not value or len(value) > 160:
                    continue
                compact_digits = "".join(ch for ch in value if ch.isdigit())
                if kind == "card" and not cls._luhn(value):
                    continue
                if kind == "iban" and not cls._valid_iban(value):
                    continue
                if kind == "phone" and not 9 <= len(compact_digits) <= 15:
                    continue
                if kind == "ssn" and (len(compact_digits) != 9 or value[:3] in {"000", "666"}):
                    continue
                if kind == "date" and cls._too_recent_for_a_birth(value):
                    continue
                key = (start, end)
                if key in seen:
                    continue
                seen.add(key)
                absolute_start, absolute_end = offset_base + start, offset_base + end
                identifier = hashlib.sha256(f"{group_key}\0{kind}\0{absolute_start}\0{absolute_end}\0{value}".encode("utf-8")).hexdigest()[:24]
                matches.append({
                    "id": identifier,
                    "type": kind,
                    "label": label,
                    "confidence": confidence,
                    "value": value,
                    "location": location,
                    "_start": start,
                    "_end": end,
                    "_group": group_key,
                })
                if len(matches) > cls.MAX_MATCHES:
                    raise PiiTooManyMatches()
        matches.sort(key=lambda item: (item["_start"], item["_end"], item["type"]))
        from officekit.engines.pii_span_resolver import resolve_spans

        spans = []
        for match in matches:
            spans.append({
                **match, "_source": "baseline",
                "_validation": "checksum" if match["type"] in {"card", "iban"} else "format",
                "_score": 1.0,
            })
        for item in known:
            value, start = item["value"], -1
            while (start := text.find(value, start + 1)) >= 0:
                end = start + len(value)
                if (start and text[start - 1].isalnum()) or (end < len(text) and text[end].isalnum()):
                    continue
                spans.append({
                    **item, "location": location, "_start": start, "_end": end, "_group": group_key,
                    "_source": "structural", "_validation": "context" if item["label"] == "Part of a name" else "format", "_score": 1.0,
                })
        try:
            english_findings = cls._get_english_entity_detector().detect(text)
        except ValueError as error:
            raise PiiRedactionError("The English entity detector returned invalid results. Check the file and try again.") from error
        for finding in english_findings:
            spans.append({
                **finding,
                "location": location,
                "_group": group_key,
                "_source": finding.get("_source", "heuristic"),
                "_validation": "context",
                "_score": finding["_score"],
            })

        detector = cls._get_context_detector()
        if detector is not None:
            try:
                contextual_findings = detector.detect(text)
            except RuntimeError as error:
                raise PiiRedactionError("The optional local PII context model failed during detection. Check the local model and retry.") from error
            except ValueError as error:
                raise PiiRedactionError("The optional local PII context model returned invalid results. Check the model and try again.") from error
            for finding in contextual_findings:
                if finding["type"] not in {"email", "ssn", "card", "iban", "phone", "passport", "tax_id", "person", "organization", "address", "dob", "date", "username", "ip_address"}:
                    continue
                spans.append({
                    **finding,
                    "location": location,
                    "_group": group_key,
                    "_source": "neural",
                    "_validation": "none",
                    "_score": finding["_score"],
                })
        matches = resolve_spans(text, spans, group_key)
        if len(matches) > cls.MAX_MATCHES:
            raise PiiTooManyMatches()
        for match in matches:
            if match["_source"] in {"neural", "heuristic"}:
                match["label"] = f"{match['label']} · Context match"
                match["confidence"] = "possible"
        matches.sort(key=lambda item: (item["_start"], item["_end"], item["type"]))
        return matches

    @staticmethod
    def _too_recent_for_a_birth(value: str) -> bool:
        """A date from this year or later is when something is printed or due, not a birthday."""
        year = re.search(r"\d{4}", value)
        return bool(year) and int(year.group()) >= date.today().year

    @classmethod
    def _get_english_entity_detector(cls):
        if cls._english_entity_detector is not None:
            return cls._english_entity_detector
        from officekit.engines.pii_english_entities import PiiEnglishEntityDetector

        cls._english_entity_detector = PiiEnglishEntityDetector()
        return cls._english_entity_detector

    @classmethod
    def _get_context_detector(cls):
        model_path = os.environ.get("OFFICEKIT_PII_CONTEXT_MODEL")
        if not model_path:
            return None
        if cls._context_detector is not None and cls._context_detector_path == model_path:
            return cls._context_detector
        from officekit.engines.pii_context_detector import PiiContextDetector, PiiContextModelUnavailable

        try:
            raw_threads = os.environ.get("OFFICEKIT_PII_CONTEXT_THREADS", "1")
            if not raw_threads.isascii() or not raw_threads.isdecimal() or not 1 <= int(raw_threads) <= 4:
                raise PiiContextModelUnavailable("The local PII model thread setting is invalid.")
            cls._context_detector = PiiContextDetector.from_local_path(model_path, threads=int(raw_threads))
        except PiiContextModelUnavailable as error:
            cls._context_detector = None
            cls._context_detector_path = None
            raise PiiRedactionError("The optional local PII context model is unavailable. Check its local model path.") from error
        cls._context_detector_path = model_path
        return cls._context_detector

    @staticmethod
    def _public_matches(matches: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [{key: value for key, value in match.items() if not key.startswith("_")} for match in matches]

    @staticmethod
    def _replace_spans(text: str, spans: list[tuple[int, int]]) -> str:
        merged = []
        for start, end in sorted(spans):
            if not merged or start > merged[-1][1]:
                merged.append([start, end])
            else:
                merged[-1][1] = max(merged[-1][1], end)
        for start, end in reversed(merged):
            text = text[:start] + "[REDACTED]" + text[end:]
        return text

    @classmethod
    def _mask_value(cls, value: str, kind: str) -> str:
        if kind == "email" and "@" in value:
            local, domain = value.rsplit("@", 1)
            return (local[:1] + "•" * max(3, len(local) - 1)) + "@" + domain
        if kind == "person":
            return re.sub(r"[A-Za-z][A-Za-z'’-]*", lambda match: match.group(0)[:1] + "•" * max(2, len(match.group(0)) - 1), value)
        if kind in {"phone", "card", "ssn", "iban", "passport", "tax_id"}:
            chars = list(value)
            indices = [index for index, char in enumerate(chars) if char.isalnum()]
            for index in indices[:-4]:
                chars[index] = "•"
            return "".join(chars)
        if kind in {"dob", "date"}:
            return re.sub(r"\d", "•", value[:-4]) + value[-4:] if len(value) > 4 else "•" * len(value)
        return re.sub(r"\S", "•", value[1:]) if len(value) < 2 else value[:1] + re.sub(r"\S", "•", value[1:])

    @classmethod
    def _replace_matches(cls, text: str, matches: list[dict[str, Any]], mode: str) -> str:
        # Overlapping classifications are conservatively replaced as one fully redacted span.
        spans = []
        for hit in sorted(matches, key=lambda item: (item["_start"], item["_end"])):
            if spans and hit["_start"] < spans[-1][1]:
                spans[-1][1] = max(spans[-1][1], hit["_end"])
                spans[-1][2] = "[REDACTED]"
            else:
                # A place marked by hand is nothing the scan knows, so no part of it is a safe hint to keep.
                replacement = "[REDACTED]" if mode == "redact" or hit["type"] == "own" else cls._mask_value(hit["value"], hit["type"])
                spans.append([hit["_start"], hit["_end"], replacement])
        for start, end, replacement in reversed(spans):
            text = text[:start] + replacement + text[end:]
        return text

    @classmethod
    def _open_image(cls, content: bytes, ocr_observations=None):
        try:
            from PIL import Image, ImageOps, UnidentifiedImageError

            with Image.open(io.BytesIO(content)) as source:
                if getattr(source, "n_frames", 1) != 1 or source.width <= 0 or source.height <= 0 or source.width * source.height > cls.MAX_IMAGE_PIXELS:
                    raise PiiRedactionError("Animated or oversized images are not supported. Export a single frame and scan it again.")
                image = ImageOps.exif_transpose(source).convert("RGB")
                image.load()
            if ocr_observations is None:
                ocr_observations = cls._run_ocr(image)
            if not isinstance(ocr_observations, list):
                raise PiiOcrUnavailable()
            return image, ocr_observations
        except PiiRedactionError:
            raise
        except Exception as error:
            if type(error).__name__ == "UnidentifiedImageError":
                raise PiiRedactionError("OfficeKit could not open this image.") from error
            raise PiiRedactionError() from error

    @staticmethod
    def _run_ocr(image):
        try:
            from officekit.engines.engine_rapidocr import recognize_observations
            return recognize_observations(image)
        except Exception as error:
            if isinstance(error, PiiRedactionError):
                raise
            raise PiiOcrUnavailable() from error

    @classmethod
    def _matches_in_ocr(cls, observations: list[dict], location: str, skipped: list | None = None) -> list[dict]:
        return cls._matches_on_lines(cls._group_ocr_lines(observations), location, skipped)

    @staticmethod
    def _group_ocr_lines(observations: list[dict]) -> list[list[dict]]:
        """Group word observations (pixel ``x``, ``width``, ``center_y``, ``height``) into left-to-right lines."""
        ordered = sorted(observations, key=lambda item: (item["center_y"], item["x"]))
        lines = []
        for observation in ordered:
            if lines and abs(lines[-1]["center_y"] - observation["center_y"]) <= max(5, lines[-1]["height"] * 0.45):
                lines[-1]["items"].append(observation)
                lines[-1]["center_y"] = sum(item["center_y"] for item in lines[-1]["items"]) / len(lines[-1]["items"])
            else:
                lines.append({"center_y": observation["center_y"], "height": observation["height"], "items": [observation]})
        return [sorted(line["items"], key=lambda item: item["x"]) for line in lines]

    @classmethod
    def _matches_on_lines(cls, lines: list[list[dict]], location: str, skipped: list | None = None) -> list[dict]:
        """Run the PII rules on each line of words and box every match from the words it covers."""
        parts = [(" ".join(item["text"] for item in items), f"{location} · line {index}", f"{location}:{index}") for index, items in enumerate(lines, 1)]
        return cls._boxed(lines, cls._find_in_all(parts, skipped=skipped))

    @classmethod
    def _boxed(cls, lines: list[list[dict]], found: list[list[dict]]) -> list[dict]:
        matches = []
        for items, hits in zip(lines, found):
            for match in hits:
                start, end = match["_start"], match["_end"]
                offset = 0
                boxes = []
                for item in items:
                    item_start, item_end = offset, offset + len(item["text"])
                    if item_start < end and item_end > start:
                        boxes.append(item)
                    offset = item_end + 1
                if boxes:
                    match["_box"] = {
                        "x0": min(item["x"] for item in boxes),
                        "y0": min(item["center_y"] - item["height"] / 2 for item in boxes),
                        "x1": max(item["x"] + item["width"] for item in boxes),
                        "y1": max(item["center_y"] + item["height"] / 2 for item in boxes),
                    }
                    matches.append(match)
                    if len(matches) > cls.MAX_MATCHES:
                        raise PiiTooManyMatches()
        return matches

    @staticmethod
    @_one_at_a_time
    def _as_people_see_it(content: bytes) -> bytes:
        """The same PDF with each sheet cut to its crop box. Word positions are measured on the whole sheet and pages are
        drawn cropped, so without this a cropped page would be blacked out in the wrong place."""
        import pypdfium2 as pdfium

        document = pdfium.PdfDocument(content)
        try:
            changed = False
            for index in range(len(document)):
                page = document[index]
                sheet, crop = page.get_mediabox(), page.get_cropbox()
                seen = (max(sheet[0], crop[0]), max(sheet[1], crop[1]), min(sheet[2], crop[2]), min(sheet[3], crop[3]))
                if seen != tuple(sheet) and seen[0] < seen[2] and seen[1] < seen[3]:
                    page.set_mediabox(*seen)
                    page.set_cropbox(*seen)
                    changed = True
                page.close()
            if not changed:
                return content
            output = io.BytesIO()
            document.save(output)
            return output.getvalue()
        finally:
            document.close()

    @classmethod
    def _scan_pdf(cls, content: bytes, ocr_observations=None, sizes: list | None = None, skipped: list | None = None):
        try:
            import pdfplumber
        except ImportError as error:
            raise PiiRedactionError("PDF scanning is unavailable in this installation.") from error
        try:
            content = cls._as_people_see_it(content)
            with pdfplumber.open(io.BytesIO(content)) as pdf:
                if not 1 <= len(pdf.pages) <= cls.MAX_PDF_PAGES:
                    raise PiiRedactionError("PDF files must contain between 1 and 100 pages.")
                parts, lines, on_page = [], [], []
                total_ocr_pixels = 0
                for page_index, page in enumerate(pdf.pages, 1):
                    if sizes is not None:
                        sizes.append((page.width, page.height))
                    # A sheet need not start at zero.
                    left, top = page.bbox[0], page.bbox[1]
                    words = page.extract_words(use_text_flow=True, keep_blank_chars=False) or []
                    if words:
                        rows = []
                        for word in sorted(words, key=lambda row: (row["top"], row["x0"])):
                            if rows and abs(rows[-1]["top"] - word["top"]) <= 3:
                                rows[-1]["words"].append(word)
                            else:
                                rows.append({"top": word["top"], "words": [word]})
                        page_lines = [[{
                            "text": word["text"], "x": word["x0"] - left, "width": word["x1"] - word["x0"],
                            "center_y": (word["top"] + word["bottom"]) / 2 - top, "height": word["bottom"] - word["top"],
                        } for word in sorted(row["words"], key=lambda row: row["x0"])] for row in rows]
                        group = f"pdf:{page_index}"
                    else:
                        pixel_count = round(page.width * 2) * round(page.height * 2)
                        total_ocr_pixels += pixel_count
                        if pixel_count <= 0 or pixel_count > 20_000_000 or total_ocr_pixels > cls.MAX_PDF_TOTAL_PIXELS:
                            raise PiiRedactionError("The PDF exceeds the safe OCR rendering limit.")
                        image, observations = cls._render_pdf_page(content, page_index - 1, 144)
                        page_ocr = ocr_observations.get(page_index, []) if isinstance(ocr_observations, dict) else None
                        if page_ocr is None:
                            page_ocr = cls._run_ocr(image)
                        page_lines = [[{**item, **{key: item[key] * 72 / 144 for key in ("x", "width", "center_y", "height")}} for item in line]
                                      for line in cls._group_ocr_lines(page_ocr)]
                        group = f"Page {page_index}"
                    for index, items in enumerate(page_lines, 1):
                        parts.append((" ".join(item["text"] for item in items), f"Page {page_index} · line {index}", f"{group}:{index}"))
                        lines.append(items)
                        on_page.append(page_index - 1)
                found = cls._find_in_all(parts, skipped=skipped)
                for page_index, hits in zip(on_page, found):
                    for match in hits:
                        match["_page"] = page_index
                matches = cls._boxed(lines, found)
                if len(matches) > cls.MAX_MATCHES:
                    raise PiiTooManyMatches()
                return matches, len(pdf.pages)
        except PiiRedactionError:
            raise
        except Exception as error:
            raise PiiRedactionError("OfficeKit could not read this PDF. It may be password-protected or damaged.") from error

    @classmethod
    @_one_at_a_time
    def _render_pdf_page(cls, content: bytes, page_index: int, dpi: int):
        document = None
        try:
            import pypdfium2 as pdfium
            document = pdfium.PdfDocument(content)
            page = document[page_index]
            width_points, height_points = page.get_size()
            width, height = round(width_points * dpi / 72), round(height_points * dpi / 72)
            if width <= 0 or height <= 0 or width * height > 20_000_000:
                raise PiiRedactionError("A PDF page is too large to scan safely.")
            bitmap = page.render(scale=dpi / 72, fill_color=(255, 255, 255, 255), rev_byteorder=True, maybe_alpha=False, draw_annots=True)
            image = bitmap.to_pil().convert("RGB")
            if image.size != (width, height):
                raise PiiRedactionError()
            return image, {"width_points": width_points, "height_points": height_points}
        except PiiRedactionError:
            raise
        except Exception as error:
            raise PiiRedactionError("OfficeKit could not render a PDF page.") from error
        finally:
            if document is not None:
                document.close()

    @classmethod
    def _cover(cls, image, rect, hint: str) -> None:
        """Black out one place; a mask writes its hint on the black, as large as the words were."""
        from PIL import ImageDraw

        x0, y0 = max(0, int(rect[0])), max(0, int(rect[1]))
        x1, y1 = min(image.width, math.ceil(rect[2])), min(image.height, math.ceil(rect[3]))
        if x1 <= x0 or y1 <= y0:
            return
        ImageDraw.Draw(image).rectangle((x0, y0, x1 - 1, y1 - 1), fill="black")
        if hint:
            from officekit.engines.engine_pii_image_mask import _draw_hint
            _draw_hint(image, (x0, y0, x1, y1), hint)

    @classmethod
    def _redact_image(cls, image, matches: list[dict], own: list, mode: str) -> bytes:
        for match in matches:
            box = match.get("_box")
            if not box:
                raise PiiRedactionError("A selected image match has no safe mask position. Scan the image again.")
            cls._cover(image, (box["x0"] - 2, box["y0"] - 2, box["x1"] + 2, box["y1"] + 2), cls._mask_value(match["value"], match["type"]) if mode == "mask" else "")
        for x0, y0, x1, y1 in own:
            cls._cover(image, (x0 * image.width, y0 * image.height, x1 * image.width, y1 * image.height), "")
        output = io.BytesIO()
        image.save(output, format="PNG", optimize=False)
        return output.getvalue()

    @classmethod
    @_one_at_a_time
    def _redact_pdf(cls, content: bytes, selected: list[dict], own: dict[int, list], mode: str) -> bytes:
        try:
            import pypdfium2 as pdfium
            from reportlab.pdfgen import canvas
            from reportlab.lib.utils import ImageReader
            import pdfplumber
            content = cls._as_people_see_it(content)
            document = pdfium.PdfDocument(content)
            output = io.BytesIO()
            pdf = canvas.Canvas(output, pageCompression=1)
            total_pixels = 0
            with pdfplumber.open(io.BytesIO(content)) as source_pdf:
                for page_index, page in enumerate(document):
                    source_page = source_pdf.pages[page_index]
                    width_points, height_points = source_page.width, source_page.height
                    width, height = round(width_points * 144 / 72), round(height_points * 144 / 72)
                    total_pixels += width * height
                    if width <= 0 or height <= 0 or total_pixels > cls.MAX_PDF_TOTAL_PIXELS:
                        raise PiiRedactionError("The PDF is too large to redact safely. Try a smaller document.")
                    bitmap = page.render(scale=2, fill_color=(255, 255, 255, 255), rev_byteorder=True, maybe_alpha=False, draw_annots=True)
                    image = bitmap.to_pil().convert("RGB")
                    for match in (item for item in selected if item["_page"] == page_index):
                        box = match["_box"]
                        cls._cover(image, (box["x0"] * 2 - 3, box["y0"] * 2 - 3, box["x1"] * 2 + 3, box["y1"] * 2 + 3), cls._mask_value(match["value"], match["type"]) if mode == "mask" else "")
                    for x0, y0, x1, y1 in own.get(page_index, []):
                        cls._cover(image, (x0 * image.width, y0 * image.height, x1 * image.width, y1 * image.height), "")
                    pdf.setPageSize((width_points, height_points))
                    pdf.drawImage(ImageReader(image), 0, 0, width=width_points, height=height_points, preserveAspectRatio=False, mask="auto")
                    pdf.showPage()
                    if output.tell() > cls.MAX_OUTPUT_BYTES:
                        raise PiiRedactionError("The redacted PDF exceeds OfficeKit’s safe output limit.")
            pdf.save()
            return output.getvalue()
        except PiiRedactionError:
            raise
        except Exception as error:
            raise PiiRedactionError("OfficeKit could not create a flattened redacted PDF.") from error

    @classmethod
    def _scan_office_archive(cls, content: bytes, extension: str, collect_only: bool = False, selected_ids: list[str] | None = None, mode: str = "redact", blocks: list | None = None, own: dict[str, list] | None = None, known: list | None = None, texts: list | None = None, skipped: list | None = None):
        if known is None:
            texts, shown = [], []
            first = cls._scan_office_archive(content, extension, collect_only=True, known=[], texts=texts, blocks=shown)
            words = {block["id"]: block["text"] for block in shown}
            table = [pair for sheet in cls._sheets(content) or [] for pair in cls._table_values([
                [words.get(cell.get("block"), "") if cell else "" for cell in row["cells"]] for row in sheet["rows"]
            ])] if extension == ".xlsx" else []
            known, texts = cls._known_values(texts, first, table), None
            shown_carried: list = []
            try:
                found = cls._scan_office_archive(content, extension, collect_only=True, known=known, blocks=shown_carried)
            except PiiTooManyMatches:
                # As in _find_in_all: over the limit with what the file gave away, so the patterns' finds alone.
                known, found, shown_carried = [], first, shown
                if skipped is not None:
                    skipped.append(True)
            if collect_only:
                if blocks is not None:
                    blocks.extend(shown_carried)
                return found
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as archive:
                entries = archive.infolist()
                if not 1 <= len(entries) <= cls.MAX_ARCHIVE_ENTRIES or sum(item.file_size for item in entries) > cls.MAX_ARCHIVE_UNCOMPRESSED_BYTES:
                    raise PiiRedactionError("This Office document exceeds the safe archive limits.")
                required_prefix = {".docx": "word/", ".xlsx": "xl/", ".pptx": "ppt/"}[extension]
                if not any(item.filename.startswith(required_prefix) for item in entries):
                    raise PiiRedactionError("The selected file does not match its Office document format.")
                results, rewritten = [], []
                unplaced = set(own or {})

                def find(text, location, group_key, part):
                    if texts is not None:
                        texts.append(text)
                    hits = cls._find_matches(text, location, group_key, known=known)
                    return [hit for hit in hits if hit["type"] != "date"] if cls._TEMPLATE_PART.match(part) else hits

                def hide(text, hits, group_key):
                    chosen = [hit for hit in hits if selected_ids and hit["id"] in selected_ids]
                    chosen += cls._own_hits(text, (own or {}).get(group_key, []))
                    unplaced.discard(group_key)
                    return cls._replace_matches(text, chosen, mode) if chosen else None

                for info in entries:
                    if info.is_dir():
                        rewritten.append((info, b""))
                        continue
                    data = archive.read(info)
                    if not info.filename.lower().endswith(".xml") or not (
                        info.filename.startswith(required_prefix) or info.filename.startswith("docProps/") or info.filename.startswith("customXml/")
                    ):
                        rewritten.append((info, data))
                        continue
                    try:
                        root = ElementTree.fromstring(data)
                    except ElementTree.ParseError as error:
                        raise PiiRedactionError("An Office document XML part is damaged.") from error
                    groups, covered = cls._office_text_groups(root, extension)
                    for group_index, (nodes, location, readable) in enumerate(groups, 1):
                        strings = [node.text or "" for node in nodes]
                        text = "".join(strings)
                        group_key = f"{info.filename}:{group_index}"
                        hits = find(text, location, group_key, info.filename)
                        if collect_only:
                            results.extend(hits)
                            if blocks is not None and (hits or readable and text.strip() and not cls._TEMPLATE_PART.match(info.filename)):
                                blocks.append({"id": group_key, "where": cls._office_place(info.filename), "text": text})
                            continue
                        replaced = hide(text, hits, group_key)
                        if replaced is not None:
                            cls._distribute_text(nodes, replaced)
                    # Scan any standalone leaf text, including document metadata and drawing descriptions.
                    for node_index, node in enumerate(root.iter(), 1):
                        if node in covered or not node.text or len(node) > 0:
                            continue
                        group_key = f"{info.filename}:leaf:{node_index}"
                        hits = find(node.text, f"{info.filename}", group_key, info.filename)
                        if collect_only:
                            results.extend(hits)
                            if blocks is not None and hits:
                                blocks.append({"id": group_key, "where": cls._office_place(info.filename), "text": node.text})
                        else:
                            replaced = hide(node.text, hits, group_key)
                            if replaced is not None:
                                node.text = replaced
                    rewritten.append((info, ElementTree.tostring(root, encoding="utf-8", xml_declaration=True)))
                if collect_only:
                    if len(results) > cls.MAX_MATCHES:
                        raise PiiTooManyMatches()
                    return results
                if unplaced:
                    raise PiiRedactionError("A place you marked is not in this file. Scan it again and mark it once more.")
                output = io.BytesIO()
                with zipfile.ZipFile(output, "w", zipfile.ZIP_DEFLATED) as target:
                    for info, data in rewritten:
                        clean = zipfile.ZipInfo(info.filename, info.date_time)
                        clean.compress_type = zipfile.ZIP_DEFLATED
                        clean.external_attr = info.external_attr
                        target.writestr(clean, data)
                return output.getvalue()
        except PiiRedactionError:
            raise
        except (zipfile.BadZipFile, OSError, KeyError, ValueError) as error:
            raise PiiRedactionError("OfficeKit could not read this Office document.") from error

    @staticmethod
    def _office_place(part: str) -> str:
        """Where a part of an Office file is, in a person's words."""
        name = part.rsplit("/", 1)[-1]
        slide = re.fullmatch(r"ppt/slides/slide(\d+)\.xml", part)
        if slide:
            return f"Slide {slide.group(1)}"
        if part.startswith(("docProps/", "customXml/")):
            return "File info"
        for start, label in (("header", "Header"), ("footer", "Footer"), ("comments", "Comments"), ("footnotes", "Footnotes"), ("endnotes", "Endnotes"), ("notesSlide", "Speaker notes")):
            if name.startswith(start):
                return label
        return "Cells" if part.startswith("xl/") else "Text"

    @staticmethod
    def _office_text_groups(root, extension: str):
        local = lambda element: element.tag.rsplit("}", 1)[-1]
        group_names = {".docx": {"p"}, ".xlsx": {"si", "is", "c"}, ".pptx": {"p"}}[extension]
        groups, covered = [], set()
        for element in root.iter():
            if local(element) not in group_names:
                continue
            nodes = [child for child in element.iter() if child not in covered and local(child) in {"t", "v"} and child.text]
            if not nodes:
                continue
            # A cell that points at the shared strings holds their number, not words of its own.
            groups.append((nodes, f"{local(element)}", not (local(element) == "c" and element.get("t") == "s")))
            covered.update(nodes)
        return groups, covered

    @staticmethod
    def _distribute_text(nodes, replacement: str) -> None:
        if not nodes:
            return
        nodes[0].text = replacement
        for node in nodes[1:]:
            node.text = ""


def mask_hint(value: str, kind: str) -> str:
    """The partial hint the PII tool's Mask shows for a value (for example ``j•••@acme.com``)."""
    return PiiRedactionEngine._mask_value(value, kind)


def group_ocr_lines(observations: list[dict]) -> list[list[dict]]:
    """Group OCR word observations into left-to-right lines, as the image scan does."""
    return PiiRedactionEngine._group_ocr_lines(observations)


def matches_on_lines(lines: list[list[dict]], location: str = "Image") -> list[dict]:
    """OfficeKit's PII rules and English cues on lines of boxed words; each match carries ``_box``."""
    return PiiRedactionEngine._matches_on_lines(lines, location)
