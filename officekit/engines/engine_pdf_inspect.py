"""Read-only PDF inspection report (P10): document info, XMP, page geometry and form/annotation summary."""

import datetime
import re

import pikepdf

from officekit.engines.engine_pdf_tool_common import inherited_value, open_source_pdf, page_rotation


def format_ranges(pages: list[int]) -> str:
    """Compact 1-based ranges such as ``1-3,5`` (pages arrive ascending and unique)."""
    parts = []
    for number in pages:
        if parts and parts[-1][1] == number - 1:
            parts[-1][1] = number
        else:
            parts.append([number, number])
    return ",".join(str(start) if start == end else f"{start}-{end}" for start, end in parts)


_SUBSET_PREFIX = re.compile(r"^[A-Z]{6}\+")

_DATE_PATTERN = re.compile(
    r"D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?"
    r"(?:([Zz])|([+-])(\d{2})'?(\d{2})'?)?$"
)
# PDFDocEncoding differs from Latin-1 for 0x18-0x1F and 0x80-0xA0 (PDF 32000-1 Annex D).
_PDF_DOC_ENCODING = {
    0x18: "˘", 0x19: "ˇ", 0x1A: "ˆ", 0x1B: "˙",
    0x1C: "˝", 0x1D: "˛", 0x1E: "˚", 0x1F: "˜",
    0x80: "•", 0x81: "†", 0x82: "‡", 0x83: "…",
    0x84: "—", 0x85: "–", 0x86: "ƒ", 0x87: "⁄",
    0x88: "‹", 0x89: "›", 0x8A: "−", 0x8B: "‰",
    0x8C: "„", 0x8D: "“", 0x8E: "”", 0x8F: "‘",
    0x90: "’", 0x91: "‚", 0x92: "™", 0x93: "ﬁ",
    0x94: "ﬂ", 0x95: "Ł", 0x96: "Œ", 0x97: "Š",
    0x98: "Ÿ", 0x99: "Ž", 0x9A: "ı", 0x9B: "ł",
    0x9C: "œ", 0x9D: "š", 0x9E: "ž", 0xA0: "€",
}

_XMP_PREFIXES = {
    "http://purl.org/dc/elements/1.1/": "dc",
    "http://ns.adobe.com/xap/1.0/": "xmp",
    "http://ns.adobe.com/xap/1.0/mm/": "xmpMM",
    "http://ns.adobe.com/xap/1.0/rights/": "xmpRights",
    "http://ns.adobe.com/pdf/1.3/": "pdf",
    "http://www.aiim.org/pdfa/ns/id/": "pdfaid",
    "http://ns.adobe.com/photoshop/1.0/": "photoshop",
}


class PdfInspectEngine:
    MAX_VALUE_CHARS = 2_000
    MAX_CUSTOM_FIELDS = 64
    MAX_XMP_ENTRIES = 128
    MAX_PAGE_SIZE_GROUPS = 50
    MAX_FIELD_NODES = 10_000
    MAX_FONTS = 500
    MAX_ATTACHMENTS = 200
    STANDARD_KEYS = (
        "Title", "Author", "Subject", "Keywords", "Creator",
        "Producer", "CreationDate", "ModDate", "Trapped",
    )

    @classmethod
    def inspect(cls, content: bytes) -> dict:
        with open_source_pdf(content) as pdf:
            truncated = False
            docinfo_entries, docinfo_truncated = cls._docinfo(pdf)
            truncated = truncated or docinfo_truncated
            dates = cls._dates(pdf)
            xmp, xmp_truncated = cls._xmp(pdf)
            truncated = truncated or xmp_truncated
            page_sizes, other_count = cls._page_sizes(pdf)
            forms, forms_truncated = cls._forms(pdf)
            truncated = truncated or forms_truncated
            annotations = cls._annotations(pdf)
            fonts, fonts_truncated = cls._fonts(pdf)
            attachments, attachments_truncated = cls._attachments(pdf)
            truncated = truncated or attachments_truncated  # The contract lists at most 200 attachments.
            return {
                "fonts": fonts,
                "fonts_truncated": fonts_truncated,
                "attachments": attachments,
                "javascript": cls._javascript(pdf),
                "permissions": cls._permissions(pdf),
                "pdf_version": str(pdf.pdf_version),
                "page_count": len(pdf.pages),
                "docinfo": docinfo_entries,
                "dates": dates,
                "xmp": xmp,
                "page_sizes": page_sizes,
                "other_count": other_count,
                "forms": forms,
                "annotations": annotations,
                "encrypted": bool(pdf.is_encrypted),
                "truncated": truncated,
            }

    @classmethod
    def _decode(cls, value) -> str:
        if not isinstance(value, pikepdf.String):
            return str(value)
        raw = bytes(value)
        if raw.startswith(b"\xfe\xff"):
            return raw[2:].decode("utf-16-be", errors="replace")
        if raw.startswith(b"\xef\xbb\xbf"):
            return raw[3:].decode("utf-8", errors="replace")
        return "".join(_PDF_DOC_ENCODING.get(byte, chr(byte)) for byte in raw)

    @classmethod
    def _bounded(cls, text: str) -> tuple[str, bool]:
        if len(text) > cls.MAX_VALUE_CHARS:
            return text[: cls.MAX_VALUE_CHARS], True
        return text, False

    @classmethod
    def _docinfo(cls, pdf):
        info = pdf.docinfo
        entries = []
        truncated = False
        for key in cls.STANDARD_KEYS:
            name = f"/{key}"
            present = name in info
            value, cut = (None, False)
            if present:
                value, cut = cls._bounded(cls._decode(info[name]))
            truncated = truncated or cut
            entries.append({"key": key, "label": key, "standard": True, "present": present,
                            "value": value, "truncated": cut})
        custom = [name for name in info.keys() if str(name)[1:] not in cls.STANDARD_KEYS]
        for name in custom[: cls.MAX_CUSTOM_FIELDS]:
            value, cut = cls._bounded(cls._decode(info[name]))
            truncated = truncated or cut
            entries.append({"key": str(name)[1:], "label": str(name)[1:], "standard": False,
                            "present": True, "value": value, "truncated": cut})
        # Keys past the cap are left out of the report, so the report says it is partial.
        return entries, truncated or len(custom) > cls.MAX_CUSTOM_FIELDS

    @classmethod
    def _dates(cls, pdf) -> dict:
        dates = {}
        for key in ("CreationDate", "ModDate"):
            name = f"/{key}"
            if name not in pdf.docinfo:
                dates[key] = None
                continue
            raw = cls._decode(pdf.docinfo[name])
            dates[key] = cls._iso_date(raw)[0:cls.MAX_VALUE_CHARS]
        return dates

    @classmethod
    def _iso_date(cls, raw: str) -> str:
        match = _DATE_PATTERN.fullmatch(raw.strip())
        if match is None:
            return raw
        try:
            year, month, day, hour, minute, second = (
                int(part) if part else default
                for part, default in zip(match.groups()[0:6], (0, 1, 1, 0, 0, 0))
            )
            tzinfo = None
            if match.group(7):
                tzinfo = datetime.timezone.utc
            elif match.group(8):
                offset_hours, offset_minutes = int(match.group(9)), int(match.group(10))
                if offset_hours > 23 or offset_minutes > 59:
                    return raw
                delta = datetime.timedelta(hours=offset_hours, minutes=offset_minutes)
                tzinfo = datetime.timezone(delta if match.group(8) == "+" else -delta)
            return datetime.datetime(year, month, day, hour, minute, second, tzinfo=tzinfo).isoformat()
        except ValueError:
            return raw

    @staticmethod
    def _xmp_name(name: str) -> str:
        """Show common XMP namespaces with their conventional prefix; keep unknown ones in full."""
        if not name.startswith("{") or "}" not in name:
            return name
        namespace, local = name[1:].split("}", 1)
        prefix = _XMP_PREFIXES.get(namespace)
        return f"{prefix}:{local}" if prefix else name

    @classmethod
    def _xmp(cls, pdf):
        if "/Metadata" not in pdf.Root:
            return {"present": False, "entries": []}, False
        entries = []
        truncated = False
        try:
            with pdf.open_metadata(set_pikepdf_as_editor=False, update_docinfo=False) as metadata:
                for name in metadata.keys():
                    if len(entries) >= cls.MAX_XMP_ENTRIES:
                        truncated = True
                        break
                    value = metadata[name]
                    text = ", ".join(str(item) for item in value) if isinstance(value, list) else str(value)
                    text, cut = cls._bounded(text)
                    truncated = truncated or cut
                    entries.append({"name": cls._xmp_name(str(name)), "value": text, "truncated": cut})
        except Exception:
            # A present but unparseable packet is reported as present with no readable entries.
            entries = []
        return {"present": True, "entries": entries}, truncated

    @classmethod
    def _page_sizes(cls, pdf):
        groups: dict[tuple, int] = {}
        for page in pdf.pages:
            left, bottom, right, top = (float(value) for value in page.mediabox)
            key = (round(right - left, 4), round(top - bottom, 4), page_rotation(page.obj))
            groups[key] = groups.get(key, 0) + 1
        ordered = list(groups.items())
        listed = ordered[: cls.MAX_PAGE_SIZE_GROUPS]
        other = sum(count for _, count in ordered[cls.MAX_PAGE_SIZE_GROUPS:])
        return [{"width_pt": width, "height_pt": height, "rotate": rotate, "count": count}
                for (width, height, rotate), count in listed], other

    @classmethod
    def _forms(cls, pdf) -> tuple[dict, bool]:
        acroform = pdf.Root.get("/AcroForm")
        summary = {"fields": 0, "signature_fields": 0, "signed": False, "xfa": False}
        if acroform is None:
            return summary, False
        summary["xfa"] = "/XFA" in acroform
        stack = list(acroform.get("/Fields", []))
        seen = set()
        visited = 0
        while stack:
            node = stack.pop()
            visited += 1
            if visited > cls.MAX_FIELD_NODES:
                return summary, True
            identity = node.objgen
            if identity in seen:
                continue
            seen.add(identity)
            kids = [kid for kid in node.get("/Kids", []) if "/T" in kid]
            if kids:
                stack.extend(kids)
                continue
            summary["fields"] += 1
            if inherited_value(node, "/FT") == pikepdf.Name.Sig:
                summary["signature_fields"] += 1
                if "/V" in node:
                    summary["signed"] = True
        return summary, False

    # ------------------------------------------------ tools batch 1: fonts, attachments, JavaScript, permissions

    @classmethod
    def _font_facts(cls, font) -> tuple[str, str, bool, bool]:
        name = str(font.get("/BaseFont", "")).lstrip("/") or "(unnamed)"
        name, _ = cls._bounded(name)
        subtype = str(font.get("/Subtype", "")).lstrip("/") or "Unknown"
        descriptor = font.get("/FontDescriptor")
        descendants = font.get("/DescendantFonts")
        if descriptor is None and isinstance(descendants, pikepdf.Array) and len(descendants):
            descendant = descendants[0]
            descriptor = descendant.get("/FontDescriptor") if isinstance(descendant, pikepdf.Dictionary) else None
        embedded = subtype == "Type3" or (
            isinstance(descriptor, pikepdf.Dictionary)
            and any(key in descriptor for key in ("/FontFile", "/FontFile2", "/FontFile3")))
        return name, subtype, embedded, bool(_SUBSET_PREFIX.match(name))

    @classmethod
    def _fonts(cls, pdf) -> tuple[list[dict], bool]:
        """Fonts named in each page's /Resources/Font; embedded means a FontFile stream, subset the ABCDEF+ prefix."""
        found: dict = {}
        order = []
        truncated = False
        for number, page in enumerate(pdf.pages, start=1):
            resources = inherited_value(page.obj, "/Resources")
            fonts = resources.get("/Font") if isinstance(resources, pikepdf.Dictionary) else None
            if not isinstance(fonts, pikepdf.Dictionary):
                continue
            for key in fonts.keys():
                font = fonts[key]
                if not isinstance(font, pikepdf.Dictionary):
                    continue
                identity = font.objgen if font.is_indirect else (number, str(key))
                if identity not in found:
                    if len(order) >= cls.MAX_FONTS:
                        truncated = True
                        continue
                    found[identity] = (cls._font_facts(font), [])
                    order.append(identity)
                pages = found[identity][1]
                if not pages or pages[-1] != number:
                    pages.append(number)
        result = []
        for identity in order:
            (name, subtype, embedded, subset), pages = found[identity]
            result.append({"name": name, "subtype": subtype, "embedded": embedded, "subset": subset,
                           "pages": format_ranges(pages)})
        return result, truncated

    @classmethod
    def _attachments(cls, pdf) -> tuple[list[dict], bool]:
        """Embedded file names and declared sizes. The files are never decoded or opened."""
        names = pdf.Root.get("/Names")
        tree = names.get("/EmbeddedFiles") if isinstance(names, pikepdf.Dictionary) else None
        if not isinstance(tree, pikepdf.Dictionary):
            return [], False
        entries, truncated = [], False
        stack, visited = [tree], 0
        while stack:
            node = stack.pop()
            visited += 1
            if visited > cls.MAX_FIELD_NODES:
                return entries, True
            kids = node.get("/Kids")
            if isinstance(kids, pikepdf.Array):
                stack.extend(kid for kid in reversed(list(kids)) if isinstance(kid, pikepdf.Dictionary))
            pairs = node.get("/Names")
            if not isinstance(pairs, pikepdf.Array):
                continue
            for position in range(0, len(pairs) - 1, 2):
                if len(entries) >= cls.MAX_ATTACHMENTS:
                    return entries, True
                key, spec = pairs[position], pairs[position + 1]
                label = spec.get("/UF", spec.get("/F", key)) if isinstance(spec, pikepdf.Dictionary) else key
                name, _ = cls._bounded(cls._decode(label))
                entries.append({"name": name, "size": cls._attachment_size(spec)})
        return entries, truncated

    @staticmethod
    def _attachment_size(spec):
        if not isinstance(spec, pikepdf.Dictionary):
            return None
        files = spec.get("/EF")
        stream = files.get("/UF", files.get("/F")) if isinstance(files, pikepdf.Dictionary) else None
        if not isinstance(stream, pikepdf.Stream):
            return None
        params = stream.get("/Params")
        size = params.get("/Size") if isinstance(params, pikepdf.Dictionary) else None
        if size is None:
            size = stream.get("/Length")
        try:
            value = int(size)
        except (TypeError, ValueError):
            return None
        return value if value >= 0 else None

    @staticmethod
    def _is_javascript_action(action) -> bool:
        return isinstance(action, pikepdf.Dictionary) and action.get("/S") == pikepdf.Name.JavaScript

    @classmethod
    def _javascript(cls, pdf) -> bool:
        """Document-level JavaScript: the /Names JavaScript tree, an /OpenAction script or document /AA scripts."""
        names = pdf.Root.get("/Names")
        if isinstance(names, pikepdf.Dictionary) and "/JavaScript" in names:
            return True
        if cls._is_javascript_action(pdf.Root.get("/OpenAction")):
            return True
        actions = pdf.Root.get("/AA")
        if isinstance(actions, pikepdf.Dictionary):
            return any(cls._is_javascript_action(actions[key]) for key in actions.keys())
        return False

    @staticmethod
    def _permissions(pdf):
        if not pdf.is_encrypted:
            return None
        allow = pdf.allow
        return {
            "print": bool(allow.print_lowres or allow.print_highres),
            "copy": bool(allow.extract),
            "edit": bool(allow.modify_other or allow.modify_assembly),
            "annotate": bool(allow.modify_annotation or allow.modify_form),
        }

    @classmethod
    def _annotations(cls, pdf) -> int:
        count = 0
        for page in pdf.pages:
            for annotation in page.obj.get("/Annots", []):
                if annotation.get("/Subtype") != pikepdf.Name.Widget:
                    count += 1
        return count
