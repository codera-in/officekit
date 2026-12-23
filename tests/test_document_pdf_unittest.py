"""Engine tests for documents to PDF (tools batch 1, TB-9)."""

import io

import pikepdf
import pypdfium2
import pytest
from PIL import Image

from officekit.engines import engine_document_pdf as doc
from officekit.engines.engine_document_pdf import DocumentOptions, DocumentPdfError

SAMPLE = (
    "# Report\n\nIntro with **bold**, *em*, `code` and a [link](https://x.test) and [anchor](#report).\n\n"
    "## Part one\n\n- [x] done\n- open\n  1. nested\n\n> quoted\n\n---\n\n```py\nprint('hi')\n```\n\n"
    "![diagram](d.png)\n\n| a | b |\n|---|---|\n\n## Part two\n\nEnd."
)


def options(**changes):
    base = {"page": "a4", "margin_mm": 20, "font_size": 11, "page_numbers": False, "toc": False, "title": None}
    base.update(changes)
    return DocumentOptions(**base)


def pdf_text(content):
    pdf = pypdfium2.PdfDocument(content)
    try:
        return ["".join(pdf[index].get_textpage().get_text_range()) for index in range(len(pdf))]
    finally:
        pdf.close()


def font_names(content):
    names = set()
    with pikepdf.open(io.BytesIO(content)) as pdf:
        for page in pdf.pages:
            fonts = page.obj.get("/Resources", {}).get("/Font", {})
            for key in fonts.keys():
                names.add(str(fonts[key].get("/BaseFont")))
    return names


def test_markdown_document_has_text_pages_and_sizes():
    blocks = doc.source_blocks(SAMPLE, "markdown")
    content, pages = doc.render_document_pdf(blocks, options())
    assert content.startswith(b"%PDF") and pages == 1
    text = pdf_text(content)[0]
    for word in ("Report", "bold", "Part one", "[x]", "done", "nested", "quoted", "print('hi')", "[Image: diagram]", "End."):
        assert word in text
    with pikepdf.open(io.BytesIO(content)) as pdf:
        width, height = (float(value) for value in pdf.pages[0].mediabox[2:])
        assert (round(width), round(height)) == (595, 842)
        assert str(pdf.docinfo["/Title"]) == "Report"
    letter, _ = doc.render_document_pdf(blocks, options(page="letter", title="Mine"))
    with pikepdf.open(io.BytesIO(letter)) as pdf:
        assert round(float(pdf.pages[0].mediabox[2])) == 612
        assert str(pdf.docinfo["/Title"]) == "Mine"


def test_fonts_courier_for_latin_code_and_noto_otherwise():
    latin, _ = doc.render_document_pdf(doc.source_blocks("Text **bold** *em*\n\n```\ncafé\n```", "markdown"), options())
    names = font_names(latin)
    assert "/Courier" in names and "/Helvetica-Bold" in names and "/Helvetica-Oblique" in names
    assert any("Noto" in name or "OfficeKit" in name for name in names)
    greek, _ = doc.render_document_pdf(doc.source_blocks("```\nαβγ\n```\n\n**Ωmega**", "markdown"), options())
    assert "/Courier" not in font_names(greek) and "/Helvetica-Bold" not in font_names(greek)
    assert "αβγ" in pdf_text(greek)[0]


def test_page_numbers_and_table_of_contents():
    long = "# Title\n\n" + "\n\n".join(f"## Section {index}\n\n" + "words " * 200 for index in range(8))
    blocks = doc.source_blocks(long, "markdown")
    plain, pages = doc.render_document_pdf(blocks, options())
    numbered, numbered_pages = doc.render_document_pdf(blocks, options(page_numbers=True))
    assert pages == numbered_pages > 1
    assert "2" in pdf_text(numbered)[1].splitlines()
    assert "2" not in pdf_text(plain)[1].splitlines()
    with_toc, toc_pages = doc.render_document_pdf(blocks, options(toc=True, page_numbers=True))
    first = pdf_text(with_toc)[0]
    assert "Contents" in first and "Section 0" in first and "Section 7" in first
    assert toc_pages >= pages


def test_text_and_html_sources():
    text_blocks = doc.source_blocks("Line one\nLine <two>\n\nSecond paragraph", "text")
    content, _ = doc.render_document_pdf(text_blocks, options())
    assert "Line <two>" in pdf_text(content)[0]
    html_blocks = doc.source_blocks("<h1>Hi</h1><script>bad()</script><p>there</p>", "html")
    content, _ = doc.render_document_pdf(html_blocks, options())
    text = pdf_text(content)[0]
    assert "Hi" in text and "there" in text and "bad" not in text


def table_text(source, source_format="markdown", **changes):
    content, pages = doc.render_document_pdf(doc.source_blocks(source, source_format), options(**changes))
    return "\n".join(pdf_text(content)), pages, content


def test_markdown_tables_are_drawn_as_tables():
    text, _, content = table_text("| Item | Price |\n|:--|--:|\n| Cards, 500 | **48.00** |\n| A \\| B | |\n| short |")
    assert all(word in text for word in ("Item", "Price", "Cards, 500", "48.00", "A | B", "short"))
    assert "--" not in text and "**" not in text and "| Item" not in text
    assert "/Helvetica-Bold" in font_names(content)
    # Inside a list or a quote too, and a long one goes on over the page with its heading again.
    assert "|--" not in table_text("- one\n\n  | a | b |\n  |---|---|\n  | c | d |")[0]
    long, pages, _ = table_text("| Name | No |\n|---|---|\n" + "\n".join(f"| row {n} | {n} |" for n in range(120)))
    assert pages > 1 and long.count("Name") == pages and "row 119" in long
    # A cell taller than a page is split, not refused.
    assert table_text("| a | b |\n|---|---|\n| " + "word " * 3000 + "| x |")[1] > 1


def test_what_is_not_a_table_stays_as_typed():
    source = "| a | b |\n|---|---|\n| c | d |"
    assert "|---|---|" in table_text(source, "text")[0]
    assert "|---|" in table_text("| a | b | c |\n|---|---|\n| d |")[0]
    wide = "|" + " a |" * 40 + "\n|" + "---|" * 40
    assert "---|" in table_text(wide)[0]


def test_refusals_have_codes():
    with pytest.raises(DocumentPdfError) as error:
        doc.render_document_pdf(doc.source_blocks("漢字", "markdown"), options())
    assert error.value.code == "unsupported_script"
    with pytest.raises(DocumentPdfError) as error:
        doc.render_document_pdf(doc.source_blocks("   \n", "text"), options())
    assert error.value.code == "document_invalid"
    with pytest.raises(DocumentPdfError) as error:
        doc.source_blocks("x", "rtf")
    assert error.value.code == "document_invalid"
    with pytest.raises(DocumentPdfError) as error:
        doc.source_blocks("€" * 400_000, "markdown")
    assert error.value.code == "document_invalid"
    assert error.value.message == doc.MESSAGES["document_invalid"]


def test_page_limit(monkeypatch):
    monkeypatch.setattr(doc, "MAX_DOCUMENT_PAGES", 1)
    blocks = doc.source_blocks("\n\n".join("paragraph " * 80 for _ in range(30)), "markdown")
    with pytest.raises(DocumentPdfError) as error:
        doc.render_document_pdf(blocks, options())
    assert error.value.code == "too_many_pages"


def test_long_code_lines_wrap_inside_the_page():
    content, _ = doc.render_document_pdf(doc.source_blocks("```\n" + "x" * 400 + "\n```", "markdown"), options())
    assert pdf_text(content)[0].count("x") == 400


def test_preview_is_the_render_of_the_same_page():
    blocks = doc.source_blocks("# A\n\n" + "\n\n".join("text " * 300 for _ in range(6)), "markdown")
    settings = options(page_numbers=True)
    content, pages = doc.render_document_pdf(blocks, settings)
    png, preview_pages = doc.render_preview(blocks, settings, 2)
    assert preview_pages == pages
    image = Image.open(io.BytesIO(png))
    assert max(image.size) == doc.PREVIEW_LONG_EDGE
    assert png == doc.page_png(content, 2)
    last, _ = doc.render_preview(blocks, settings, 999)
    assert last == doc.page_png(content, pages)
    letter, _ = doc.render_preview(blocks, options(page="letter"), 1)
    assert max(Image.open(io.BytesIO(letter)).size) == doc.PREVIEW_LONG_EDGE


def test_list_item_without_a_paragraph_keeps_its_marker():
    content, _ = doc.render_document_pdf(doc.source_blocks("1. ```\n   code\n   ```\n2.", "markdown"), options())
    text = pdf_text(content)[0]
    assert "1." in text and "2." in text and "code" in text
