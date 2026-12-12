"""Editing existing PDF text keeps its look: font family, weight, style, size and colour.

Regression for the reported "selected a style, changed some text" failures: replaced text
came out regular 12 pt black, any longer text was rejected as not fitting, and common
punctuation (’ “ ” — €) was rejected as unencodable.
"""
import io

import pytest
from pydantic import ValidationError
from reportlab.pdfgen.canvas import Canvas
import pypdfium2 as pdfium
import pypdfium2.raw as raw

from officekit.engines.engine_pdf_editor import (
    MAX_RENDER_PIXELS, PdfEditorError, apply_operations, list_objects, render_page, replacement_font,
)
from officekit.engines.pdf_editor_models import Operation

A4 = (595.28, 841.89)


def styled_pdf():
    out = io.BytesIO()
    canvas = Canvas(out, pagesize=A4)
    canvas.setFont('Helvetica-Bold', 22)
    canvas.drawString(60, 780, 'Quarterly Report')
    canvas.setFont('Helvetica', 9)
    canvas.drawString(60, 740, 'Small print line here')
    canvas.setFillColorRGB(.8, .1, .1)
    canvas.setFont('Times-Roman', 12)
    canvas.drawString(60, 700, 'Red warning text')
    canvas.setFillColorRGB(0, 0, 0)
    canvas.setFont('Courier-Oblique', 11)
    canvas.drawString(60, 660, 'Code sample')
    canvas.setFont('Helvetica', 12)
    canvas.drawString(60, 620, 'Plain body text')
    canvas.drawString(480, 580, 'Near the edge')
    # Many PDFs set the size to 1 and scale with the text matrix instead.
    text = canvas.beginText()
    text.setTextTransform(18, 0, 0, 18, 60, 540)
    text.setFont('Helvetica', 1)
    text.textOut('Matrix scaled')
    canvas.drawText(text)
    # Condensed: horizontal-only scale; the glyphs stay 12 pt tall.
    condensed = canvas.beginText()
    condensed.setTextTransform(.5, 0, 0, 1, 60, 500)
    condensed.setFont('Helvetica', 12)
    condensed.textOut('Condensed text')
    canvas.drawText(condensed)
    canvas.save()
    return out.getvalue()


def objects_by_text(data):
    return {item['text']: item for item in list_objects(data, 1)['objects'] if item['kind'] == 'text'}


def replace(data, original, text, **overrides):
    """Send what the editor sends: the matched font, size and colour unless the user changed them."""
    item = objects_by_text(data)[original]
    operation = {'kind': 'replace_text', 'page': 1, 'object_id': item['id'], 'rect': item['rect'], 'text': text,
                 'font': item['font'], 'font_size': item['font_size'], 'color': item['color']}
    operation.update(overrides)
    return apply_operations(data, [operation])


def written(data, text):
    """Font, size and colour of the text object holding `text` in the output PDF."""
    import ctypes
    document = pdfium.PdfDocument(data)
    page = document[0]
    textpage = page.get_textpage()
    try:
        for obj in page.get_objects(max_depth=0):
            if obj.type != raw.FPDF_PAGEOBJ_TEXT:
                continue
            size = raw.FPDFTextObj_GetText(obj, textpage, None, 0)
            buffer = (ctypes.c_ushort * (size // 2 + 1))()
            raw.FPDFTextObj_GetText(obj, textpage, buffer, size)
            if bytes(buffer)[:max(0, size - 2)].decode('utf-16-le') != text:
                continue
            name = ctypes.create_string_buffer(128)
            raw.FPDFFont_GetBaseFontName(raw.FPDFTextObj_GetFont(obj), name, 128)
            font_size = ctypes.c_float()
            raw.FPDFTextObj_GetFontSize(obj, font_size)
            r, g, b, a = (ctypes.c_uint() for _ in range(4))
            raw.FPDFPageObj_GetFillColor(obj, r, g, b, a)
            return name.value.decode(), round(font_size.value, 2), f'#{r.value:02x}{g.value:02x}{b.value:02x}'
        raise AssertionError(f'{text!r} was not written')
    finally:
        textpage.close()
        page.close()
        document.close()


def test_objects_report_the_original_font_size_and_colour():
    found = objects_by_text(styled_pdf())
    expected = {
        'Quarterly Report': ('Helvetica-Bold', 22, '#000000'),
        'Small print line here': ('Helvetica', 9, '#000000'),
        'Red warning text': ('Times-Roman', 12, '#cc1a1a'),
        'Code sample': ('Courier-Oblique', 11, '#000000'),
        'Plain body text': ('Helvetica', 12, '#000000'),
        'Matrix scaled': ('Helvetica', 18, '#000000'),
    }
    for text, (font, size, color) in expected.items():
        item = found[text]
        assert (item['font'], item['font_size'], item['color']) == (font, size, color), text
        assert item['source_font']


@pytest.mark.parametrize('name,flags,weight,italic_angle,expected', [
    ('ABCDEF+Arial-BoldMT', 0, 700, 0, 'Helvetica-Bold'),
    ('Arial-BoldItalicMT', 0, 700, -12, 'Helvetica-BoldOblique'),
    ('Calibri', 0, 400, 0, 'Helvetica'),
    ('TimesNewRomanPS-ItalicMT', 2, 400, -15, 'Times-Italic'),
    ('Georgia-Bold', 2, 700, 0, 'Times-Bold'),
    ('Garamond', 2, 400, 0, 'Times-Roman'),
    ('Consolas', 1, 400, 0, 'Courier'),
    ('CourierNewPS-BoldMT', 1, 700, 0, 'Courier-Bold'),
    ('Menlo-BoldItalic', 0, 400, 0, 'Courier-BoldOblique'),
    ('Roboto-SemiBold', 0, -1, 0, 'Helvetica-Bold'),
    ('', 0, -1, 0, 'Helvetica'),
])
def test_replacement_font_matches_family_weight_and_style(name, flags, weight, italic_angle, expected):
    assert replacement_font(name, flags, weight, italic_angle) == expected


def test_replacing_text_keeps_bold_size_and_colour():
    data = styled_pdf()
    assert written(replace(data, 'Quarterly Report', 'Quarterly Report 2026'), 'Quarterly Report 2026') == \
        ('Helvetica-Bold', 22, '#000000')
    assert written(replace(data, 'Red warning text', 'Red warning text'), 'Red warning text') == \
        ('Times-Roman', 12, '#cc1a1a')
    assert written(replace(data, 'Code sample', 'Code example'), 'Code example') == ('Courier-Oblique', 11, '#000000')
    # The user can still pick another font explicitly.
    assert written(replace(data, 'Plain body text', 'Plain body text', font='Times-BoldItalic'), 'Plain body text')[0] == \
        'Times-BoldItalic'


def test_longer_replacement_text_extends_to_the_right():
    data = styled_pdf()
    for original, text in (('Small print line here', 'Small print line changed'),
                           ('Red warning text', 'Red warning text!'),
                           ('Quarterly Report', 'Quarterly Report for the whole year')):
        item = objects_by_text(data)[original]
        output = replace(data, original, text)
        moved = objects_by_text(output)[text]
        assert moved['rect'][0] == pytest.approx(item['rect'][0], abs=.5)  # same left edge
        assert moved['rect'][2] > item['rect'][2]


def test_replacement_text_that_runs_off_the_page_is_rejected():
    with pytest.raises(PdfEditorError, match='runs past the page edge'):
        replace(styled_pdf(), 'Near the edge', 'Near the edge of the page and well beyond it')


@pytest.mark.parametrize('text', ['It’s ready', '“Quoted” — done', 'Costs €5 – £4',
                                  'Café naïve • bullet', 'Ellipsis…'])
def test_common_punctuation_is_written_and_reads_back(text):
    output = replace(styled_pdf(), 'Plain body text', text)
    assert text in objects_by_text(output)


def test_punctuation_is_drawn_not_just_extractable():
    from PIL import Image, ImageChops
    from officekit.engines.engine_pdf_editor import render_page

    def ink(text):
        page = Image.open(io.BytesIO(render_page(replace(styled_pdf(), 'Plain body text', text), 1, scale=3)))
        band = page.convert('L').crop((150, int((841.89 - 650) * 3), 900, int((841.89 - 600) * 3)))
        return band, sum(band.histogram()[:200])  # thin glyphs are anti-aliased grey

    plain, plain_ink = ink('Its ready')
    quoted, quoted_ink = ink('It’s ready')
    assert quoted_ink > plain_ink
    assert ImageChops.difference(plain, quoted).getbbox()
    assert ink('€€€')[1] > 40  # three euro signs, not blanks or .notdef boxes of nothing


@pytest.mark.parametrize('text', ['Привет', '中文', 'Arrow →', 'bad \x81 byte'])
def test_text_the_built_in_fonts_cannot_encode_is_rejected(text):
    with pytest.raises(PdfEditorError, match='cannot encode'):
        replace(styled_pdf(), 'Plain body text', text)


def test_operation_accepts_the_twelve_built_in_fonts_only():
    for font in ('Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique',
                 'Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic',
                 'Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'):
        assert Operation(kind='add_text', page=1, font=font).font == font
    with pytest.raises(ValidationError):
        Operation(kind='add_text', page=1, font='Arial')


def test_new_text_boxes_still_require_the_text_to_fit():
    with pytest.raises(PdfEditorError, match='does not fit'):
        apply_operations(styled_pdf(), [{'kind': 'add_text', 'page': 1, 'rect': [60, 100, 90, 130],
                                         'text': 'Far too long for this box', 'font': 'Helvetica'}])


def test_condensed_text_keeps_its_glyph_height():
    assert objects_by_text(styled_pdf())['Condensed text']['font_size'] == 12


def test_ocr_renders_large_pages_at_full_size_or_refuses():
    # Previews fit the pixel budget; OCR maps image pixels to page points, so it must never be downscaled.
    out = io.BytesIO()
    canvas = Canvas(out, pagesize=(4000, 4000))
    canvas.drawString(60, 60, 'Large')
    canvas.save()
    data = out.getvalue()
    assert 4000 * 4000 > MAX_RENDER_PIXELS
    with pytest.raises(PdfEditorError) as error:
        render_page(data, 1, scale=1, fit=False)
    assert error.value.status_code == 413
    assert render_page(data, 1, scale=1)  # the preview still fits
