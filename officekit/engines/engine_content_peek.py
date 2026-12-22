"""Short looks inside files for Rename files › By content.

Each reader takes an open binary stream and reads only the start of the file (or, for ZIP-based formats, the start of
one or two members). Nothing is extracted to disk, no file is read whole except images within their size limit, and
nothing here logs contents. Files are untrusted: sizes are capped before anything is decompressed or parsed.
"""

import io
import logging
import os
import re
import struct
import zipfile
from dataclasses import dataclass
from datetime import datetime
from email import message_from_bytes, policy
from html.parser import HTMLParser
from xml.etree.ElementTree import ParseError, XMLPullParser

from .engine_image_batch import is_supported as is_image, readable_bytes, size_limit

TEXT_LIMIT = 1500
HEAD_BYTES = 64 * 1024
MEMBER_BYTES = 512 * 1024
MAX_PDF_BYTES = 256 * 1024 * 1024
MAX_PDF_PAGES_READ = 2
# Drawing commands on one page. Text pages stay far below this; a map or a plan would take seconds and has little text.
MAX_PDF_PAGE_COMMANDS = 512 * 1024
MAX_PDF_PAGE_FORMS = 500
MIN_TEXT = 40
MAX_DIRECTORY_BYTES = 8 * 1024 * 1024
MAX_IMAGE_EDGE = 1600
MAX_IMAGE_PIXELS = 100_000_000
# The dataless flag marks a file whose contents are only in iCloud; reading it would download it.
SF_DATALESS = 0x40000000

MEDIA_EXTENSIONS = frozenset('.3gp .aac .aif .aiff .avi .flac .flv .m4a .m4b .m4p .m4v .mid .mkv .mov .mp3 .mp4 .mpeg .mpg .ogg .opus .wav .webm .wma .wmv'.split())
UNFINISHED_EXTENSIONS = frozenset('.crdownload .download .opdownload .part .partial .tmp'.split())
OPEN_DOCUMENT = frozenset('.odt .odp .ods'.split())
IWORK = frozenset('.pages .numbers .key'.split())
TEXT_EXTENSIONS = frozenset('.txt .text .md .markdown .csv .tsv'.split())

# pypdf reports damaged files through logging, sometimes with parts of the document.
logging.getLogger('pypdf').setLevel(logging.CRITICAL)


class PasswordProtected(ValueError):
    """The file opens only with a password."""


@dataclass
class Peek:
    text: str = ''
    title: str = ''
    basis: str = 'text'
    # A picture to run text recognition on (PIL image), with the photo's capture day when known.
    picture: object = None
    taken: str = ''


def _clip(parts):
    """Join paragraphs until there is enough text to name the file."""
    kept, size = [], 0
    for part in parts:
        part = ' '.join(str(part).split())
        if not part:
            continue
        kept.append(part)
        size += len(part) + 1
        if size >= TEXT_LIMIT:
            break
    return '\n'.join(kept)[:TEXT_LIMIT]


# ---------------------------------------------------------------- PDF
def _page_text(page):
    contents = page.get_contents()
    size = len(contents.get_data()) if contents is not None else 0
    if size > MAX_PDF_PAGE_COMMANDS:
        return ''
    # Forms can hold further forms, and extract_text reads them all.
    seen, pending = {}, [page]
    while pending:
        for form in _entry(_entry(pending.pop(), '/Resources'), '/XObject').values():
            form = form.get_object()
            if id(form) in seen or form.get('/Subtype') != '/Form':
                continue
            seen[id(form)] = form
            size += len(form.get_data())
            if size > MAX_PDF_PAGE_COMMANDS or len(seen) > MAX_PDF_PAGE_FORMS:
                return ''
            pending.append(form)
    return page.extract_text() or ''


def _entry(owner, name):
    value = owner.get(name)
    return value.get_object() if value is not None else {}


def _pdf(source, _name, size):
    from pypdf import PdfReader

    if size > MAX_PDF_BYTES:
        raise ValueError('PDF too large')
    reader = PdfReader(source)
    if reader.is_encrypted and not reader.decrypt(''):
        raise PasswordProtected()
    title = ''
    try:
        title = str((reader.metadata.title if reader.metadata else '') or '')
    except Exception:
        title = ''
    text = ''
    for index in range(min(MAX_PDF_PAGES_READ, len(reader.pages))):
        text += '\n' + _page_text(reader.pages[index])
        if len(text) >= TEXT_LIMIT:
            break
    text = _clip(text.splitlines())
    if len(text) >= MIN_TEXT:
        return Peek(text, title)
    return Peek(text, title, 'scan')


def render_first_page(source):
    """The first page of a scanned PDF as a picture for text recognition."""
    import pypdfium2 as pdfium

    from .engine_media_preview import _PDFIUM_LOCK

    # PDFium is not safe to use from two threads.
    with _PDFIUM_LOCK:
        document = pdfium.PdfDocument(source)
        try:
            page = document[0]
            width, height = page.get_size()
            if width <= 0 or height <= 0:
                raise ValueError('Empty page')
            return page.render(scale=min(4, MAX_IMAGE_EDGE / max(width, height))).to_pil().convert('RGB')
        finally:
            document.close()


# ---------------------------------------------------------------- ZIP-based documents
def open_zip(source):
    """A ZipFile, refused before parsing when its file list is unreasonably large."""
    source.seek(0, os.SEEK_END)
    size = source.tell()
    tail = min(size, 65_557)
    source.seek(size - tail)
    data = source.read(tail)
    position = data.rfind(b'PK\x05\x06')
    if position < 0 or len(data) < position + 22:
        raise ValueError('Not a ZIP file')
    directory_size = struct.unpack('<I', data[position + 12:position + 16])[0]
    # A ZIP64 record would override the size checked here.
    if directory_size > MAX_DIRECTORY_BYTES or data[max(0, position - 20):position].startswith(b'PK\x06\x07'):
        raise ValueError('File list too large')
    source.seek(0)
    return zipfile.ZipFile(source)


def _member(archive, name, limit=MEMBER_BYTES):
    try:
        info = archive.getinfo(name)
    except KeyError:
        return b''
    if info.flag_bits & 1:
        raise PasswordProtected()
    # zipfile bounds its output only for these two; bzip2 or LZMA could expand a tiny file to gigabytes in one step.
    if info.compress_type not in {zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED}:
        raise ValueError('Unsupported compression')
    with archive.open(info) as stream:
        return stream.read(limit)


def _elements(data):
    """End events of a possibly cut-off XML document. Documents that declare entities are refused."""
    if b'<!DOCTYPE' in data or b'<!ENTITY' in data or b'\x00' in data:  # NUL: UTF-16, which would hide a declaration
        return
    parser = XMLPullParser(['end'])
    for start in range(0, len(data), 16 * 1024):
        try:
            parser.feed(data[start:start + 16 * 1024])
        except ParseError:
            return
        for _event, element in parser.read_events():
            yield element.tag.rsplit('}', 1)[-1], element


def _blocks(data, names):
    """Paragraph elements in order. Each is emptied after use, so nested ones are never read twice."""
    for name, element in _elements(data):
        if name in names:
            yield name, element
            element.clear()


def _first(data, tag):
    return next((''.join(element.itertext()) for name, element in _elements(data) if name == tag and ''.join(element.itertext()).strip()), '')


def _attribute(element, name):
    return next((value for key, value in element.attrib.items() if key.rsplit('}', 1)[-1] == name), '')


def _docx(archive):
    title, heading, paragraphs, size = _first(_member(archive, 'docProps/core.xml', HEAD_BYTES), 'title'), '', [], 0
    for _name, element in _blocks(_member(archive, 'word/document.xml'), {'p'}):
        text = ''.join(node.text or '' for node in element.iter() if node.tag.endswith('}t'))
        style = next((_attribute(node, 'val') for node in element.iter() if node.tag.endswith('}pStyle')), '')
        if not heading and text.strip() and style.lower() in {'title', 'heading1'}:
            heading = text
        paragraphs.append(text)
        size += len(text)
        if size >= TEXT_LIMIT:
            break
    return Peek(_clip(paragraphs), heading or title)


def _pptx(archive):
    title, lines = _first(_member(archive, 'docProps/core.xml', HEAD_BYTES), 'title'), []
    for number in (1, 2):
        lines.extend(''.join(node.text or '' for node in element.iter() if node.tag.endswith('}t'))
                     for _name, element in _blocks(_member(archive, f'ppt/slides/slide{number}.xml'), {'p'}))
    text = _clip(lines)
    return Peek(text, title or text.split('\n', 1)[0])


def _xlsx(archive):
    title = _first(_member(archive, 'docProps/core.xml', HEAD_BYTES), 'title')
    sheets = [_attribute(element, 'name') for name, element in _elements(_member(archive, 'xl/workbook.xml', HEAD_BYTES)) if name == 'sheet']
    cells = []
    # The first shared strings are the first text cells written, usually the headings.
    for name, element in _elements(_member(archive, 'xl/sharedStrings.xml', HEAD_BYTES)):
        if name == 'si':
            cells.append(''.join(element.itertext()))
            if len(cells) >= 40:
                break
    if not cells:
        # Some programs write the text into the cells instead.
        first = next((name for name in archive.namelist() if re.fullmatch(r'xl/worksheets/[^/]+\.xml', name)), '')
        for _name, element in _blocks(_member(archive, first) if first else b'', {'is'}):
            cells.append(''.join(element.itertext()))
            if len(cells) >= 40:
                break
    named = [sheet for sheet in sheets if not re.fullmatch(r'(?:sheet|tabelle|feuil|hoja|foglio)\s*\d*', sheet, re.I)]
    return Peek(_clip([*named, ', '.join(cells)]), title or (named[0] if named else ''), 'table')


def _open_document(archive):
    title, lines, heading, size = _first(_member(archive, 'meta.xml', HEAD_BYTES), 'title'), [], '', 0
    for name, element in _blocks(_member(archive, 'content.xml'), {'h', 'p'}):
        text = ''.join(element.itertext())
        if name == 'h' and not heading:
            heading = text
        lines.append(text)
        size += len(text)
        if size >= TEXT_LIMIT:
            break
    return Peek(_clip(lines), title or heading)


def _epub(archive):
    root = next((_attribute(element, 'full-path') for name, element in _elements(_member(archive, 'META-INF/container.xml', HEAD_BYTES)) if name == 'rootfile'), '')
    package = _member(archive, root, HEAD_BYTES) if root else b''
    title, author = _first(package, 'title'), _first(package, 'creator')
    return Peek('', f'{title} - {author}' if title and author else title)


IWORK_PREVIEWS = ('preview.jpg', 'QuickLook/Thumbnail.jpg')


def _iwork(archive):
    """Pages, Numbers and Keynote keep their text in a private format, so their preview picture is read instead."""
    if not any(name in archive.NameToInfo for name in IWORK_PREVIEWS):
        raise ValueError('No preview')
    return Peek(basis='scan')


def _iwork_preview(source):
    from PIL import Image

    with open_zip(source) as archive:
        data = next(filter(None, (_member(archive, name, size_limit('preview.jpg')) for name in IWORK_PREVIEWS)), b'')
    return _shrink(Image.open(io.BytesIO(data)))


def first_page_picture(source, name):
    """The picture to recognise text in, made only when its turn comes: hundreds of them waiting would fill the memory."""
    return _iwork_preview(source) if os.path.splitext(name)[1].lower() in IWORK else render_first_page(source)


def _archive(archive):
    """Name a ZIP after its only top folder or only file; the entries are listed, never extracted."""
    names = [info.filename for info in archive.infolist() if not info.filename.startswith(('__MACOSX/', '.'))]
    tops = {name.split('/', 1)[0] for name in names}
    title = ''
    if len(tops) == 1:
        top = tops.pop()
        title = top if any('/' in name for name in names) else os.path.splitext(top)[0]
    return Peek(_clip(name.replace('/', ' ') for name in names[:60]), re.sub(r'[_]+', ' ', title), 'archive')


ZIP_READERS = {'.docx': _docx, '.pptx': _pptx, '.xlsx': _xlsx, '.xlsm': _xlsx, '.epub': _epub, '.zip': _archive,
               **{extension: _open_document for extension in OPEN_DOCUMENT}, **{extension: _iwork for extension in IWORK}}


# Word, Excel and PowerPoint wrap a password-protected file in this older container instead of a ZIP.
OLE_SIGNATURE = b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1'


def _zip_based(source, name, _size):
    if source.read(8) == OLE_SIGNATURE:
        raise PasswordProtected()
    with open_zip(source) as archive:
        if any(info.flag_bits & 1 for info in archive.infolist()[:20]):
            raise PasswordProtected()
        return ZIP_READERS[os.path.splitext(name)[1].lower()](archive)


# ---------------------------------------------------------------- Text
def _decode(data):
    if data.startswith((b'\xff\xfe', b'\xfe\xff')):
        return data.decode('utf-16', 'ignore')
    if b'\x00' in data:
        raise ValueError('Not text')
    try:
        return data.decode('utf-8-sig')
    except UnicodeDecodeError as error:
        # A character cut in half at the end of the sample is still UTF-8.
        return data.decode('utf-8-sig', 'ignore') if error.start >= len(data) - 4 else data.decode('cp1252', 'replace')


def _text(source, name, _size):
    text = _decode(source.read(8 * 1024))
    extension = os.path.splitext(name)[1].lower()
    heading = re.search(r'^#\s+(.+)$', text, re.M) if extension in {'.md', '.markdown'} else None
    return Peek(_clip(text.splitlines()), heading[1] if heading else '', 'table' if extension in {'.csv', '.tsv'} else 'text')


def _rtf(source, _name, _size):
    raw = source.read(HEAD_BYTES).decode('latin-1')
    if not raw.startswith('{\\rtf'):
        raise ValueError('Not RTF')

    def plain(value):
        value = re.sub(r"\\'([0-9a-fA-F]{2})", lambda match: bytes([int(match[1], 16)]).decode('cp1252', 'ignore'), value)
        value = re.sub(r'\\u(-?\d+)\s?\??', lambda match: chr(int(match[1]) % 65536), value)
        value = re.sub(r'\\(?:par|line|row)\b\s?', '\n', value)
        return re.sub(r'\\[a-zA-Z]+-?\d*\s?|\\\*|[{}]', '', value)

    title = re.search(r'\{\\title\s([^{}]*)\}', raw)
    body = re.sub(r'\{\\(?:fonttbl|colortbl|stylesheet|info|\*)(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}', '', raw)
    return Peek(_clip(plain(body).splitlines()), plain(title[1]) if title else '')


class _PageText(HTMLParser):
    HIDDEN = frozenset({'script', 'style', 'noscript', 'template', 'svg', 'nav'})

    def __init__(self):
        super().__init__()
        self.title, self.lines, self.stack = '', [], []

    def handle_starttag(self, tag, attrs):
        if tag == 'title' or tag in self.HIDDEN:
            self.stack.append(tag)

    def handle_endtag(self, tag):
        if tag in self.stack:
            del self.stack[self.stack.index(tag):]

    def handle_data(self, data):
        if self.stack and self.stack[-1] == 'title':
            self.title += data
        elif not self.stack:
            self.lines.append(data)


def _html(source, _name, _size):
    page = _PageText()
    page.feed(_decode(source.read(HEAD_BYTES)))
    return Peek(_clip(page.lines), page.title)


def _email(source, _name, _size):
    message = message_from_bytes(source.read(HEAD_BYTES), policy=policy.default)
    subject = re.sub(r'^(?:(?:re|fwd?|aw|wg)\s*:\s*)+', '', str(message.get('subject') or ''), flags=re.I)
    if not subject and not message.get('from'):
        raise ValueError('Not an email')
    sent = ''
    try:
        sent = message['date'].datetime.strftime('%Y-%m-%d')
    except Exception:
        sent = ''
    body = message.get_body(preferencelist=('plain',)) if message.is_multipart() or message.get_content_type() == 'text/plain' else None
    try:
        text = body.get_content() if body else ''
    except Exception:
        text = ''
    return Peek(_clip([subject, f'Date: {sent}' if sent else '', *text.splitlines()]), subject, 'email')


# ---------------------------------------------------------------- Images
def _shrink(image):
    from PIL import ImageOps

    width, height = image.size
    if width <= 0 or height <= 0 or width * height > MAX_IMAGE_PIXELS:
        raise ValueError('Image too large')
    image.draft('RGB', (MAX_IMAGE_EDGE, MAX_IMAGE_EDGE))
    image = ImageOps.exif_transpose(image)
    image.thumbnail((MAX_IMAGE_EDGE, MAX_IMAGE_EDGE))
    return image.convert('RGB')


def _image(source, name, _size):
    from PIL import Image

    limit = size_limit(name)
    content = source.read(limit + 1)
    if len(content) > limit:
        raise ValueError('Image too large')
    with Image.open(io.BytesIO(readable_bytes(name, content))) as image:
        taken = ''
        try:
            taken = datetime.strptime(str(image.getexif().get_ifd(0x8769).get(36867))[:10], '%Y:%m:%d').strftime('%Y-%m-%d')
        except Exception:
            taken = ''
        return Peek(basis='image', picture=_shrink(image), taken=taken)


READERS = {'.pdf': _pdf, '.rtf': _rtf, '.html': _html, '.htm': _html, '.eml': _email,
           **{extension: _text for extension in TEXT_EXTENSIONS}, **{extension: _zip_based for extension in ZIP_READERS}}


def reader_for(name):
    """('read', reader), ('image', reader) or ('skip', reason) from the extension alone."""
    extension = os.path.splitext(name)[1].lower()
    if extension in UNFINISHED_EXTENSIONS:
        return 'skip', 'unfinished'
    if extension in MEDIA_EXTENSIONS:
        return 'skip', 'media'
    if extension in READERS:
        return 'read', READERS[extension]
    if is_image(name):
        return 'image', _image
    return 'skip', 'other'
