"""Rename files › By content: naming rules, short reads per file type, the model adapter, and the scan → rename → undo flow."""
import contextlib
import io
import logging
import os
import re
import stat
import subprocess
import sys
import threading
import time
import zipfile

import pytest
from PIL import Image
from pydantic import ValidationError

from officekit.engines import engine_content_peek as peek_module
from officekit.engines import engine_file_jobs as jobs_module
from officekit.engines import engine_name_marks as marks_module
from officekit.engines import engine_rename_suggest as suggest_module
from officekit.engines.engine_content_names import (clean_stem, find_date, first_line_title, is_random_name, matches_contents,
                                                    name_from_description, unique_name, usable_title)
from officekit.engines.engine_content_peek import PasswordProtected, open_zip, reader_for
from officekit.engines.engine_file_jobs import FileJobRequest, FileJobStore
from officekit.engines.engine_file_namer import FileNamer, find_helper, parse_reply
from officekit.engines.engine_file_selections import SELECTION_TTL, FileSelectionStore
from officekit.engines.engine_name_marks import is_settled, settle
from officekit.engines.engine_rename_suggest import RenameScan, skip_folder

STATEMENT = ('Northwind Bank\nCurrent account statement\nStatement period 1 October 2026 to 31 October 2026\n'
             'Account holder J Example\nOpening balance 2,140.10\nClosing balance 1,870.44')
LEASE = 'Lease agreement\nThis residential lease is made on 3 March 2026 between Harbour Lettings and the tenant for Flat 4, 12 Mill Road.'


# ---------------------------------------------------------------- Naming rules

@pytest.mark.parametrize('stem', ['a8f3e2c1', 'document (3)', 'download', 'IMG_4471', 'export-1764930', 'Screenshot 2026-12-02 at 10.14',
                                  '550e8400-e29b-41d4-a716-446655440000', 'scan0001', 'xKqTzPwRbLm', 'file', 'Untitled 2', '12345', 'final copy', 'DSC_0012'])
def test_random_names_are_recognised(stem):
    assert is_random_name(stem)


@pytest.mark.parametrize('stem', ['meeting notes', 'Lease 2026', 'northwind_statement', 'QuarterlyBudget', 'INVOICE-ACME', 'résumé', '請求書', 'Passport scan'])
def test_readable_names_are_not_random(stem):
    assert not is_random_name(stem)


@pytest.mark.parametrize('stem,expected', [
    ('northwind october', True), ('bank-statements', True), ('Accounts 2026', True), ('NBCAS', True),
    ('meeting notes', False), ('holiday packing list', False),
])
def test_a_name_that_shares_a_word_with_the_contents_is_left_alone(stem, expected):
    assert matches_contents(stem, STATEMENT) is expected


def test_too_little_text_is_never_a_mismatch():
    assert matches_contents('meeting notes', 'Total 42 EUR')


@pytest.mark.parametrize('text,expected', [
    ('Invoice date: 14 November 2026', '2026-11-14'),
    ('Dated November 3rd, 2026', '2026-11-03'),
    ('Statement period 1 October 2026 to 31 October 2026', '2026-10'),
    ('Zeitraum 01.10.2026 bis 31.10.2026', '2026-10'),
    ('Results for Q3 2026', '2026-Q3'),
    ('Report, March 2026', '2026-03'),
    ('Decision: we will move the launch to March 2027', ''),
    ('Marketing 2026', ''), ('Marathon 2026', ''), ('Decor 2026', ''), ('Junior 2025 class', ''), ('Mayor 2024', ''),
    ('Sept 2026', '2026-09'), ('3. Januar 2026', '2026-01-03'), ('5 Aug. 2026', '2026-08-05'),
    ('Summary of the statement period March 2026 for all accounts', '2026-03'),
    ('2026-02-30 is not a day', ''),
    ('Signed 03/04/2026', ''),
    ('Signed 25/04/2026', '2026-04-25'),
    ('Signed 04/25/2026', '2026-04-25'),
    ('Date of birth: 4 May 1988', ''),
    ('Payment due 1 December 2026. Invoice date 14 November 2026', '2026-11-14'),
    ('Order 123456 of 9999-01-01', ''),
    ('No date here', ''),
])
def test_dates_come_from_the_text_and_unclear_ones_are_dropped(text, expected):
    assert find_date(text) == expected


@pytest.mark.parametrize('description,text,expected', [
    ({'kind': 'account statement', 'organisation': 'Northwind Bank', 'topic': 'Current account statement'}, STATEMENT, 'Northwind Bank account statement 2026-10'),
    ({'kind': 'lease agreement', 'organisation': 'Harbour Lettings', 'topic': 'residential lease'}, LEASE, 'Harbour Lettings lease agreement 2026-03-03'),
    ({'kind': 'invoice', 'organisation': 'ACME CLOUD SERVICES LTD', 'topic': ''}, 'ACME CLOUD SERVICES LTD\nInvoice date: 14 November 2026', 'Acme Cloud Services invoice 2026-11-14'),
    ({'kind': 'research paper', 'organisation': '', 'topic': 'Attention Is All You Need'}, 'Attention Is All You Need\nAbstract', 'Attention Is All You Need'),
    ({'kind': 'quarterly report', 'organisation': 'Contoso Ltd.', 'topic': 'Results for Q3 2026'}, 'Contoso Ltd. Results for Q3 2026', 'Contoso quarterly report 2026-Q3'),
    ({'kind': 'sales data', 'organisation': '', 'topic': 'Region, Quarter, Units, Revenue'}, 'Region,Quarter,Units,Revenue\nNorth,Q3 2026,410', 'Sales data 2026-Q3'),
    ({'kind': '', 'organisation': '', 'topic': 'Region, Quarter, Units'}, 'Region,Quarter,Units', 'Region Quarter Units'),
    ({'kind': 'resume', 'organisation': 'Example University', 'person': 'Jordan Example', 'topic': ''}, 'Jordan Example\nDesigner\nExample University', 'Jordan Example resume'),
    ({'kind': 'meeting notes', 'organisation': '', 'person': 'Sam', 'topic': 'Quarterly planning meeting'}, 'Quarterly planning meeting\nAttendees: Sam', 'Quarterly planning meeting'),
    # Neither do numbers and years: one that is not in the file is dropped, one that is stays.
    ({'kind': 'tax return', 'organisation': '', 'topic': 'Income tax return 2019'}, 'Income tax return\nSigned 3 March 2026', 'Income tax return 2026-03-03'),
    ({'kind': 'tax return', 'organisation': '', 'topic': 'Income tax return 88213'}, 'Income tax return', 'Income tax return'),
    ({'kind': 'form 1099', 'organisation': 'Northwind Bank', 'topic': ''}, 'Northwind Bank\nIncome', 'Northwind Bank form'),
    ({'kind': 'manual', 'organisation': '', 'topic': 'Kestrel 300 espresso machine'}, 'Kestrel 300 espresso machine', 'Kestrel 300 espresso machine'),
    # Words the file does not contain are dropped; an answer with nothing left is no answer.
    ({'kind': 'invoice', 'organisation': 'Globex', 'topic': 'hacked'}, STATEMENT, ''),
    ({'kind': '', 'organisation': '', 'topic': ''}, STATEMENT, ''),
])
def test_names_are_built_only_from_words_in_the_file(description, text, expected):
    assert name_from_description(description, text) == expected


def test_a_value_in_a_table_is_not_taken_for_who_sent_it():
    answer = {'kind': 'sales data', 'organisation': 'North', 'person': '', 'topic': 'Region, Units, Revenue'}
    assert name_from_description(answer, 'Region,Units,Revenue\nNorth,410,22000', is_table=True) == 'Sales data'


def test_clean_stem_removes_paths_controls_and_disguises():
    assert clean_stem('../../etc/passwd') == 'etc passwd'
    assert clean_stem('invoice\u202efdp.exe') == 'invoicefdp.exe'
    assert clean_stem(' a\x00b:c*?"<>|\n') == 'a b c'
    assert clean_stem('...') == ''
    assert len(clean_stem('word ' * 60)) <= 80
    assert len(clean_stem('請' * 200).encode()) <= 200


@pytest.mark.parametrize('title,text,expected', [
    ('Microsoft Word - Project handover.docx', '', 'Project handover'),
    ('Untitled', '', ''), ('PowerPoint Presentation', '', ''), ('a8f3e2c1', '', ''), (None, '', ''),
    ('Company letter template', STATEMENT, ''),
    ('Northwind account overview', STATEMENT, 'Northwind account overview'),
])
def test_a_title_counts_only_when_it_says_something_and_fits_the_text(title, text, expected):
    assert usable_title(title, text) == expected


def test_first_line_title_and_unique_names():
    assert first_line_title('12\nProject handover notes\nmore') == 'Project handover notes'
    assert first_line_title('1,2,3\n4,5,6') == ''
    # One entry of a list, or one row of a table, does not say what the file is about.
    for line in ('- Call Sam Carter back', '* Buy printer paper', '1. Renew passport online', '[ ] Water garden plants', '\u2022 Pay electricity bill'):
        assert first_line_title(line) == '', line
    assert first_line_title('- Call Sam back\nKitchen renovation plan') == 'Kitchen renovation plan'
    assert first_line_title('name,email,city\nMaria Lopez,maria.lopez@example.com,Bristol,120.00', is_table=True) == ''
    assert first_line_title('Quarterly sales figures\nregion, amount', is_table=True) == 'Quarterly sales figures'
    taken = {'notes.pdf'}
    assert [unique_name('Notes', '.pdf', taken) for _ in range(2)] == ['Notes 2.pdf', 'Notes 3.pdf']


# ---------------------------------------------------------------- Short reads

def zipped(members):
    output = io.BytesIO()
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name, content in members.items():
            archive.writestr(name, content)
    return output.getvalue()


def peek(name, content):
    action, reader = reader_for(name)
    assert action in {'read', 'image'}
    return reader(io.BytesIO(content), name, len(content))


W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
CORE = '<cp:coreProperties xmlns:cp="c" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>{}</dc:title></cp:coreProperties>'


def docx(*paragraphs, title='', heading=''):
    body = f'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>{heading}</w:t></w:r></w:p>' if heading else ''
    body += ''.join(f'<w:p><w:r><w:t>{text}</w:t></w:r></w:p>' for text in paragraphs)
    return zipped({'docProps/core.xml': CORE.format(title), 'word/document.xml': f'<w:document {W}><w:body>{body}</w:body></w:document>'})


def pdf(*lines, title=None, password=None):
    from pypdf import PdfReader, PdfWriter
    from reportlab.pdfgen import canvas

    output = io.BytesIO()
    page = canvas.Canvas(output)
    if title:
        page.setTitle(title)
    for index, line in enumerate(lines):
        page.drawString(72, 760 - index * 18, line)
    page.showPage()
    page.save()
    if not password:
        return output.getvalue()
    writer = PdfWriter(clone_from=PdfReader(io.BytesIO(output.getvalue())))
    writer.encrypt(password)
    locked = io.BytesIO()
    writer.write(locked)
    return locked.getvalue()


def test_each_document_type_gives_its_title_or_first_text():
    assert peek('a.docx', docx('Body text', heading='Project handover')).title == 'Project handover'
    assert peek('a.docx', docx('Body text', title='From properties')).title == 'From properties'
    slide = '<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>Kickoff plan</a:t></a:r></a:p><a:p><a:r><a:t>Agenda</a:t></a:r></a:p></p:sld>'
    assert peek('a.pptx', zipped({'ppt/slides/slide1.xml': slide})).title == 'Kickoff plan'
    sheet = {'xl/workbook.xml': '<workbook><sheets><sheet name="Sheet1"/><sheet name="Sales by region"/></sheets></workbook>',
             'xl/sharedStrings.xml': '<sst><si><t>Region</t></si><si><t>Revenue</t></si></sst>'}
    found = peek('a.xlsx', zipped(sheet))
    assert (found.title, found.basis) == ('Sales by region', 'table') and 'Region, Revenue' in found.text
    inline = {'xl/workbook.xml': '<workbook><sheets><sheet name="Sheet1"/></sheets></workbook>',
              'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="inlineStr"><is><t>Tenant</t></is></c><c><v>4</v></c>'
                                          '<c t="inlineStr"><is><r><t>Rent </t></r><r><t>due</t></r></is></c></row></sheetData></worksheet>'}
    assert peek('a.xlsx', zipped(inline)).text == 'Tenant, Rent due'
    odt = {'meta.xml': '<m/>', 'content.xml': '<o xmlns:text="t"><text:h>Garden plan</text:h><text:p>Plant beans</text:p></o>'}
    assert peek('a.odt', zipped(odt)).title == 'Garden plan'
    epub = {'META-INF/container.xml': '<c><rootfiles><rootfile full-path="b.opf"/></rootfiles></c>',
            'b.opf': '<package xmlns:dc="d"><dc:title>Walden</dc:title><dc:creator>Henry Thoreau</dc:creator></package>'}
    assert peek('a.epub', zipped(epub)).title == 'Walden - Henry Thoreau'
    assert peek('a.md', b'intro\n# Release checklist\n').title == 'Release checklist'
    assert peek('a.html', b'<title>Tax guide</title><script>var x</script><p>Read this</p>').text == 'Read this'
    mail = peek('a.eml', b'From: a@example.com\r\nSubject: Re: Fwd: Flight booking\r\nDate: Tue, 22 Dec 2026 10:00:00 +0000\r\n\r\nHello')
    assert mail.title == 'Flight booking' and '2026-12-22' in mail.text
    rtf = peek('a.rtf', rb"{\rtf1{\fonttbl{\f0 Arial;}}{\info{\title Caf\'e9 menu}}\pard Soup\par Bread}")
    assert rtf.title == 'Café menu' and rtf.text == 'Soup\nBread'
    assert peek('a.zip', zipped({'Holiday photos/1.jpg': b'x', 'Holiday photos/2.jpg': b'x'})).title == 'Holiday photos'
    assert peek('a.pdf', pdf('Northwind Bank current account statement for October', title='Statement')).title == 'Statement'


def test_a_large_text_file_is_read_only_at_the_start():
    class Counting(io.BytesIO):
        asked = 0

        def read(self, size=-1):
            assert size > 0, 'never read to the end'
            Counting.asked += size
            return super().read(size)

    source = Counting(b'Project handover notes\n' * 200_000)
    reader_for('a.txt')[1](source, 'a.txt', 4_600_000)
    assert Counting.asked <= 64 * 1024


def test_a_large_word_member_is_decompressed_only_up_to_the_limit(monkeypatch):
    content = docx(*(['Project handover notes and more text'] * 60_000))
    limits = []
    original = zipfile.ZipExtFile.read

    def read(self, size=-1):
        limits.append(size)
        return original(self, size)

    monkeypatch.setattr(zipfile.ZipExtFile, 'read', read)
    assert peek('a.docx', content).text.startswith('Project handover')
    assert limits and all(0 < size <= peek_module.MEMBER_BYTES for size in limits)


def test_damaged_protected_and_hostile_files_are_refused():
    with pytest.raises(PasswordProtected):
        peek('a.pdf', pdf('secret', password='pw'))
    with pytest.raises(Exception):
        peek('a.pdf', b'not a pdf')
    with pytest.raises(ValueError):
        peek('a.docx', b'not a zip')
    with pytest.raises(ValueError):
        peek('a.txt', b'\x00\x01binary')
    bomb = b'<!DOCTYPE x [<!ENTITY a "aaaa">]><w:document><w:p>&a;</w:p></w:document>'
    assert peek('a.docx', zipped({'word/document.xml': bomb})).text == ''
    huge = bytearray(zipped({'a': b''}))
    end = huge.rfind(b'PK\x05\x06')
    huge[end + 12:end + 16] = (9 * 1024 * 1024).to_bytes(4, 'little')
    with pytest.raises(ValueError, match='File list too large'):
        open_zip(io.BytesIO(bytes(huge)))


@pytest.mark.parametrize('name,reason', [('a.mp3', 'media'), ('a.MOV', 'media'), ('a.crdownload', 'unfinished'), ('a.dmg', 'other'), ('a.py', 'other'), ('noextension', 'other')])
def test_other_types_are_skipped_by_extension(name, reason):
    assert reader_for(name) == ('skip', reason)


# ---------------------------------------------------------------- Model adapter

def helper(tmp_path, body, status='available'):
    path = tmp_path / 'helper'
    path.write_text(f'#!{sys.executable}\nimport json, sys, time\nif "--status" in sys.argv:\n    print("{status}"); sys.exit()\nfor line in sys.stdin:\n    text = json.loads(line)["text"]\n    {body}\n    sys.stdout.flush()\n')
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return path


ANSWER = 'print(json.dumps({"kind": "note", "organisation": "", "person": "", "topic": text}))'


@pytest.mark.skipif(os.name == 'nt', reason='the helper is a macOS program')
def test_the_helper_keeps_one_process_and_answers_in_order(tmp_path):
    with FileNamer(helper(tmp_path, ANSWER)) as namer:
        assert namer.status == 'available'
        first = namer.describe('one')
        process = namer.process
        assert (first['topic'], namer.describe('two')['topic']) == ('one', 'two')
        assert namer.process is process
    assert process.poll() is not None and namer.describe('three') is None


@pytest.mark.skipif(os.name == 'nt', reason='the helper is a macOS program')
def test_a_late_answer_is_never_used_for_the_next_file(tmp_path):
    slow = f'time.sleep(5 if text == "slow" else 0); {ANSWER}'
    with FileNamer(helper(tmp_path, slow), first_timeout=2, timeout=.3) as namer:
        assert namer.describe('warm')['topic'] == 'warm'
        assert namer.describe('slow') is None
        namer.timeout = 2
        assert namer.describe('next')['topic'] == 'next'


@pytest.mark.skipif(os.name == 'nt', reason='the helper is a macOS program')
def test_a_helper_that_keeps_failing_is_given_up(tmp_path):
    with FileNamer(helper(tmp_path, 'sys.exit(1)'), first_timeout=5) as namer:
        assert [namer.describe('x') for _ in range(3)] == [None] * 3
        assert namer.status == 'unsupported'


@pytest.mark.skipif(os.name == 'nt', reason='the helper is a macOS program')
def test_closing_from_another_thread_ends_a_waiting_request(tmp_path):
    with FileNamer(helper(tmp_path, 'time.sleep(30)'), first_timeout=20) as namer:
        threading.Timer(.3, namer.close).start()
        started = time.monotonic()
        assert namer.describe('x') is None
        assert time.monotonic() - started < 5


@pytest.mark.parametrize('status', ['off', 'preparing', 'nonsense'])
@pytest.mark.skipif(os.name == 'nt', reason='the helper is a macOS program')
def test_an_unavailable_model_is_never_asked(tmp_path, status):
    with FileNamer(helper(tmp_path, ANSWER, status)) as namer:
        assert namer.status == (status if status != 'nonsense' else 'unsupported')
        assert namer.describe('x') is None and namer.process is None


@pytest.mark.parametrize('line', [b'', b'[]', b'{"error":"failed"}', b'{"kind":"","organisation":"","topic":""}', b'{"kind":1,"organisation":"","person":"","topic":""}', b'{"kind":"","organisation":"","person":"","topic":"","x":""}',
                                  b'{"kind":"' + b'a' * 201 + b'","organisation":"","person":"","topic":""}'])
def test_unexpected_replies_are_ignored(line):
    assert parse_reply(line) is None


def test_the_helper_is_looked_for_only_on_a_mac(tmp_path):
    assert find_helper(platform='win32') is None
    assert find_helper(platform='darwin', executable_path=str(tmp_path / 'x'), module_file=str(tmp_path / 'a' / 'b' / 'c.py')) is None


# ---------------------------------------------------------------- Scan, choose, rename, undo

class FakeNamer:
    """Answers from the text itself, like the real helper, and records what it was asked."""
    asked = []
    closed = 0
    status_value = 'available'

    def __init__(self):
        self.status = 'unsupported'
        FakeNamer.asked = []
        FakeNamer.closed = 0

    def __enter__(self):
        self.status = FakeNamer.status_value
        return self

    def close(self):
        FakeNamer.closed += 1

    def describe(self, text):
        if self.status != 'available':
            return None
        FakeNamer.asked.append(text)
        if 'Northwind' in text:
            return {'kind': 'statement', 'organisation': 'Northwind Bank', 'topic': ''}
        if 'Harbour' in text:
            return {'kind': 'lease agreement', 'organisation': 'Harbour Lettings', 'topic': ''}
        return None


@pytest.fixture
def fake_model(monkeypatch):
    monkeypatch.setattr(FakeNamer, 'status_value', 'available')

    class Scan(RenameScan):
        def __init__(self, items, **options):
            super().__init__(items, namer=FakeNamer, recognize_text=lambda picture: PICTURE_TEXT.get(picture.size, ''), **options)

    monkeypatch.setattr(jobs_module, 'RenameScan', Scan)
    return FakeNamer


PICTURE_TEXT = {(300, 200): 'Flight booking\nLondon Heathrow to Lisbon\nDeparture 22 December 2026\nPassenger Example'}


def store(folder, clock=time.monotonic):
    selections = FileSelectionStore(native_token='secret', clock=clock)
    ref = selections.register_native([str(folder)], access='read-write', credential='secret')['id']
    return ref, FileJobStore(selections, release_profile='private-beta', clock=clock)


def run(jobs, ref, kind, options=None, during=None):
    key = jobs.submit({'kind': kind, 'selectionIds': [ref], 'options': options or {}})['id']
    for _ in range(3000):
        status = jobs.status(key)
        if status['state'] not in {'queued', 'running'}:
            return key, status, (jobs.result(key) if status['state'] == 'ready' else None)
        if during:
            during(key, status)
        time.sleep(.005)
    pytest.fail('Job did not terminate')


def image(size, taken=None):
    output = io.BytesIO()
    picture = Image.new('RGB', size, 'white')
    exif = picture.getexif()
    if taken:
        exif.get_ifd(0x8769)[36867] = taken
    picture.save(output, 'JPEG', exif=exif)
    return output.getvalue()


def fill(folder):
    files = {
        'a8f3e2c1.pdf': pdf(*STATEMENT.splitlines()),
        'northwind october.pdf': pdf(*STATEMENT.splitlines()),
        'meeting notes.txt': LEASE.encode(),
        'download.docx': docx('Who does what after the move', heading='Project handover notes'),
        'IMG_0001.jpg': image((300, 200)),
        'IMG_0002.jpg': image((200, 300), '2026:08:14 10:00:00'),
        'IMG_0003.jpg': image((200, 300)),
        'beach sunset.jpg': image((200, 300)),
        'song.mp3': b'x', 'setup.dmg': b'x', '.hidden.txt': b'x', 'locked.pdf': pdf('x', password='pw'), 'broken.docx': b'x',
        'Work/document (1).txt': STATEMENT.encode(),
        'site/package.json': b'{}', 'site/a1b2c3d4.txt': STATEMENT.encode(),
        'Tool.app/a1b2c3d4.txt': STATEMENT.encode(),
    }
    for name, content in files.items():
        path = folder / name
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(content)


def test_the_scan_suggests_only_where_the_name_does_not_fit(tmp_path, fake_model):
    fill(tmp_path)
    before = sorted(path.name for path in tmp_path.rglob('*'))
    ref, jobs = store(tmp_path)
    _key, status, result = run(jobs, ref, 'rename-suggest')
    assert status['state'] == 'ready' and status['total'] == 14
    rows = {row['oldName']: (row['newName'], row['group'], row['basis']) for row in result['files']}
    assert rows == {
        'a8f3e2c1.pdf': ('Northwind Bank statement 2026-10.pdf', 'random', 'ai'),
        'Work/document (1).txt': ('Northwind Bank statement 2026-10.txt', 'random', 'ai'),
        'download.docx': ('Project handover notes.docx', 'random', 'title'),
        'IMG_0001.jpg': ('Flight booking 2026-12-22.jpg', 'random', 'image'),
        'IMG_0002.jpg': ('Photo 2026-08-14.jpg', 'mismatch', 'date'),
        'meeting notes.txt': ('Harbour Lettings lease agreement 2026-03-03.txt', 'mismatch', 'ai'),
    }
    assert result['fine'] == ['beach sunset.jpg', 'northwind october.pdf'] and result['fineCount'] == 2
    assert result['skipped'] == {'media': 1, 'other': 2, 'password': 1, 'unreadable': 1} and result['nothing'] == 1
    assert result['model'] == 'available' and result['stopped'] is False
    # The model is asked only for files without a usable title, and a scan renames nothing.
    assert len(FakeNamer.asked) == 4
    assert sorted(path.name for path in tmp_path.rglob('*')) == before


def test_the_scan_takes_files_in_name_order_whatever_order_the_folder_lists_them(tmp_path):
    # Two files with the same text: the first in name order gets the plain name, the second a number. Linux and
    # macOS list folders in different orders, so the scan must sort, or the suggestion changes by filesystem.
    from types import SimpleNamespace
    items = [SimpleNamespace(id=index, name=name, path=str(tmp_path / name))
             for index, name in enumerate(['holiday packing.txt', 'a8f3e2c1.txt', 'lease.txt'])]
    scan = suggest_module.RenameScan(items, open_file=None, stopped=lambda: False)
    assert [item.name for item in scan.items] == ['a8f3e2c1.txt', 'holiday packing.txt', 'lease.txt']


def test_equal_suggestions_are_reserved_in_name_order_even_when_a_later_file_finishes_first(tmp_path):
    # b.txt's lane finishes first and suggests "Notes" before a.txt's lane does. The name order decides, not the lane.
    from types import SimpleNamespace
    items = [SimpleNamespace(id=index, name=name, path=str(tmp_path / name)) for index, name in enumerate(['a.txt', 'b.txt'])]
    scan = suggest_module.RenameScan(items, open_file=None, stopped=lambda: False, list_folder=lambda folder: [])
    scan._suggest(items[1], 'Notes', 'ai', False)
    scan._suggest(items[0], 'Notes', 'ai', False)
    with scan.lock:
        scan._settle_names()
    names = {row['oldName']: row['newName'] for row in scan.rows}
    assert names == {'a.txt': 'Notes.txt', 'b.txt': 'Notes 2.txt'}


def test_a_suggestion_does_not_take_a_name_already_in_the_folder(tmp_path):
    from types import SimpleNamespace
    items = [SimpleNamespace(id=0, name='a.txt', path=str(tmp_path / 'a.txt'))]
    scan = suggest_module.RenameScan(items, open_file=None, stopped=lambda: False, list_folder=lambda folder: ['Notes.txt'])
    scan._suggest(items[0], 'Notes', 'ai', False)
    with scan.lock:
        scan._settle_names()
    assert scan.rows[0]['newName'] == 'Notes 2.txt'


def test_subfolders_can_be_left_out(tmp_path, fake_model):
    fill(tmp_path)
    ref, jobs = store(tmp_path)
    _key, _status, result = run(jobs, ref, 'rename-suggest', {'includeSubfolders': False})
    assert all('/' not in row['oldName'] for row in result['files'])


def test_without_the_model_titles_and_first_lines_still_work(tmp_path, fake_model, monkeypatch):
    monkeypatch.setattr(FakeNamer, 'status_value', 'off')
    (tmp_path / 'a8f3e2c1.txt').write_text(STATEMENT)
    (tmp_path / 'b8f3e2c1.txt').write_text('1,2\n3,4\n5,6\n7,8\n9,10\n11,12\n13,14')
    ref, jobs = store(tmp_path)
    _key, _status, result = run(jobs, ref, 'rename-suggest')
    assert [(row['newName'], row['basis']) for row in result['files']] == [('Northwind Bank 2026-10.txt', 'heading')]
    assert result['model'] == 'off' and result['nothing'] == 1


def test_same_suggestion_twice_is_numbered_and_existing_names_are_avoided(tmp_path, fake_model):
    for name in ('a1b2c3d4.txt', 'b1b2c3d4.txt'):
        (tmp_path / name).write_text(STATEMENT)
    (tmp_path / 'Northwind Bank Statement 2026-10.txt').write_text(STATEMENT)
    ref, jobs = store(tmp_path)
    _key, _status, result = run(jobs, ref, 'rename-suggest')
    assert sorted(row['newName'] for row in result['files']) == ['Northwind Bank statement 2026-10 2.txt', 'Northwind Bank statement 2026-10 3.txt']


def test_only_chosen_files_are_renamed_and_one_undo_restores_them(tmp_path, fake_model):
    fill(tmp_path)
    ref, jobs = store(tmp_path)
    source, _status, result = run(jobs, ref, 'rename-suggest')
    ids = {row['oldName']: row['id'] for row in result['files']}
    names = [{'fileId': ids['a8f3e2c1.pdf'], 'name': 'My own name'}, {'fileId': ids['Work/document (1).txt'], 'name': 'Bank.txt'}]
    _key, _status, plan = run(jobs, ref, 'rename-choices', {'sourceJobId': source, 'names': names})
    # The extension stays even when it was edited away.
    assert [row['newName'] for row in plan['files']] == ['My own name.pdf', 'Bank.txt'] and plan['clashes'] == 0
    _key, _status, applied = run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    assert applied['renamed'] == 2
    assert (tmp_path / 'My own name.pdf').exists() and (tmp_path / 'Work' / 'Bank.txt').exists()
    assert (tmp_path / 'download.docx').exists() and (tmp_path / 'meeting notes.txt').exists()
    _key, _status, undone = run(jobs, ref, 'rename-undo', {'previewId': applied['undoId']})
    assert undone['renamed'] == 2 and (tmp_path / 'a8f3e2c1.pdf').exists() and (tmp_path / 'Work' / 'document (1).txt').exists()


def test_clashes_changed_files_and_unsafe_names_are_flagged_before_anything_runs(tmp_path, fake_model):
    fill(tmp_path)
    ref, jobs = store(tmp_path)
    source, _status, result = run(jobs, ref, 'rename-suggest')
    ids = {row['oldName']: row['id'] for row in result['files']}
    (tmp_path / 'meeting notes.txt').write_text('changed after the scan')
    chosen = [('a8f3e2c1.pdf', 'northwind october.pdf'), ('download.docx', '../out.docx'), ('IMG_0001.jpg', 'Same.jpg'), ('IMG_0002.jpg', 'same.jpg'), ('meeting notes.txt', 'New.txt')]
    _key, _status, plan = run(jobs, ref, 'rename-choices', {'sourceJobId': source, 'names': [{'fileId': ids[old], 'name': new} for old, new in chosen]})
    assert [row['clash'] for row in plan['files']] == ['exists', 'invalid', None, 'duplicate', 'changed'] and plan['clashes'] == 4
    with pytest.raises(FileExistsError, match='Fix the name clashes'):
        jobs.submit({'kind': 'rename-apply', 'selectionIds': [ref], 'options': {'previewId': plan['previewId']}})


def test_choices_must_come_from_a_finished_scan_of_the_same_selection(tmp_path, fake_model):
    (tmp_path / 'a1b2c3d4.txt').write_text(STATEMENT)
    ref, jobs = store(tmp_path)
    source, _status, result = run(jobs, ref, 'rename-suggest')
    good = {'fileId': result['files'][0]['id'], 'name': 'x.txt'}
    other = jobs.selections.register_native([str(tmp_path)], access='read-write', credential='secret')['id']
    with pytest.raises(FileExistsError, match='Read the files again'):
        jobs.submit({'kind': 'rename-choices', 'selectionIds': [other], 'options': {'sourceJobId': source, 'names': [good]}})
    with pytest.raises(ValueError, match='from the suggestions'):
        jobs.submit({'kind': 'rename-choices', 'selectionIds': [ref], 'options': {'sourceJobId': source, 'names': [{'fileId': '0' * 36, 'name': 'x'}]}})
    with pytest.raises(ValueError, match='from the suggestions'):
        jobs.submit({'kind': 'rename-choices', 'selectionIds': [ref], 'options': {'sourceJobId': source, 'names': [good], 'declined': ['0' * 36]}})
    for options in ({'sourceJobId': source, 'names': []}, {'sourceJobId': source, 'names': [good, good]}, {'sourceJobId': source, 'names': [{**good, 'name': ''}]},
                    {'sourceJobId': source, 'names': [{**good, 'path': '/x'}]}, {'names': [good]}):
        with pytest.raises(ValidationError):
            FileJobRequest(kind='rename-choices', selectionIds=[ref], options=options)


def test_stopping_keeps_what_was_found(tmp_path, monkeypatch):
    for index in range(30):
        (tmp_path / f'a1b2c3{index:02d}.txt').write_text(STATEMENT)

    class Slow(FakeNamer):
        def describe(self, text):
            time.sleep(.05)
            return super().describe(text)

    monkeypatch.setattr(jobs_module, 'RenameScan', lambda items, **options: RenameScan(items, namer=Slow, **options))
    ref, jobs = store(tmp_path)
    seen = []

    def stop_after_two(key, status):
        if status['insights'].get('suggested', 0) >= 2 and not seen:
            seen.append(status['insights']['rows'])
            jobs.cancel(key)

    source, status, result = run(jobs, ref, 'rename-suggest', during=stop_after_two)
    assert seen and seen[0][0]['newName'].startswith('Northwind Bank statement')
    assert status['state'] == 'ready' and result['stopped'] and 2 <= len(result['files']) < 30
    _key, _status, plan = run(jobs, ref, 'rename-choices', {'sourceJobId': source, 'names': [{'fileId': result['files'][0]['id'], 'name': 'ok.txt'}]})
    assert plan['clashes'] == 0


def test_a_slow_picture_does_not_hold_back_documents(tmp_path):
    (tmp_path / 'IMG_0001.jpg').write_bytes(image((300, 200)))
    (tmp_path / 'a1b2c3d4.txt').write_text(STATEMENT)
    selections = FileSelectionStore(native_token='secret')
    ref = selections.register_native([str(tmp_path)], credential='secret')['id']
    release, seen = threading.Event(), []

    def progress(scan):
        if scan.rows and not release.is_set():
            seen.append(scan.rows[0]['basis'])
            release.set()

    def recognise(_picture):
        assert release.wait(10), 'the document waited for the picture'
        return ''

    items = sorted(selections.iter_files(ref), key=lambda item: item.name.endswith('.txt'))
    RenameScan(items, open_file=selections.open_file, stopped=lambda: False, progress=progress, namer=FakeNamer, recognize_text=recognise).run()
    assert seen == ['ai']


def test_one_odd_file_never_ends_the_scan(tmp_path, monkeypatch, fake_model):
    (tmp_path / 'a1b2c3d4.txt').write_text(STATEMENT)
    (tmp_path / 'notes.txt').write_text(STATEMENT)
    original = suggest_module.matches_contents

    def explode(stem, contents):
        if stem == 'notes':
            raise RuntimeError('unexpected')
        return original(stem, contents)

    monkeypatch.setattr(suggest_module, 'matches_contents', explode)
    ref, jobs = store(tmp_path)
    _key, status, result = run(jobs, ref, 'rename-suggest')
    assert status['state'] == 'ready' and len(result['files']) == 1 and result['skipped'] == {'unreadable': 1}


def test_cloud_only_files_are_never_opened(tmp_path, monkeypatch):
    (tmp_path / 'a1b2c3d4.txt').write_text(STATEMENT)
    selections = FileSelectionStore(native_token='secret')
    ref = selections.register_native([str(tmp_path)], credential='secret')['id']
    items = list(selections.iter_files(ref))

    class Dataless:
        st_flags = peek_module.SF_DATALESS

    monkeypatch.setattr(suggest_module.os, 'lstat', lambda _path: Dataless)
    scan = RenameScan(items, open_file=lambda _item: pytest.fail('opened'), stopped=lambda: False, namer=FakeNamer)
    assert scan.run()['skipped'] == {'cloud': 1}


def test_suggestions_are_capped_and_the_rest_counted(tmp_path, monkeypatch, fake_model):
    monkeypatch.setattr(suggest_module, 'MAX_SUGGESTIONS', 2)
    for index in range(5):
        (tmp_path / f'a1b2c3{index:02d}.txt').write_text(STATEMENT)
    ref, jobs = store(tmp_path)
    _key, _status, result = run(jobs, ref, 'rename-suggest')
    assert len(result['files']) == 2 and result['overLimit'] == 3


def test_folders_that_belong_together_are_skipped(tmp_path):
    for name in ('node_modules', '.git', 'Photos.photoslibrary', 'Tool.app'):
        assert skip_folder(str(tmp_path / name))
    project = tmp_path / 'project'
    project.mkdir()
    assert not skip_folder(str(project))
    (project / 'Cargo.toml').write_text('')
    assert skip_folder(str(project))


def test_undo_and_review_outlive_the_idle_limit_of_a_selection(tmp_path, fake_model):
    now = [1000.0]
    (tmp_path / 'a1b2c3d4.txt').write_text(STATEMENT)
    ref, jobs = store(tmp_path, clock=lambda: now[0])
    source, _status, result = run(jobs, ref, 'rename-suggest')
    now[0] += SELECTION_TTL + 60
    names = [{'fileId': result['files'][0]['id'], 'name': 'Bank.txt'}]
    _key, _status, plan = run(jobs, ref, 'rename-choices', {'sourceJobId': source, 'names': names})
    _key, _status, applied = run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    now[0] += 4 * 3600
    _key, status, undone = run(jobs, ref, 'rename-undo', {'previewId': applied['undoId']})
    assert status['state'] == 'ready' and undone['renamed'] == 1 and (tmp_path / 'a1b2c3d4.txt').exists()


def test_an_undo_that_is_dropped_releases_its_selection(tmp_path, monkeypatch):
    monkeypatch.setattr(jobs_module, 'MAX_UNDOS', 1)
    now = [1000.0]
    selections = FileSelectionStore(native_token='secret', clock=lambda: now[0])
    jobs = FileJobStore(selections, release_profile='development', clock=lambda: now[0])
    refs = []
    for index in range(2):
        folder = tmp_path / str(index)
        folder.mkdir()
        (folder / 'a.txt').write_text('x')
        refs.append(selections.register_native([str(folder)], access='read-write', credential='secret')['id'])
        _key, _status, plan = run(jobs, refs[-1], 'rename-preview', {'prefix': 'new'})
        run(jobs, refs[-1], 'rename-apply', {'previewId': plan['previewId']})
    now[0] += SELECTION_TTL + 60
    with pytest.raises(FileNotFoundError):
        selections.get(refs[0])
    assert selections.get(refs[1])


def test_nothing_from_the_files_is_logged(tmp_path, fake_model, caplog, capfd):
    fill(tmp_path)
    ref, jobs = store(tmp_path)
    with caplog.at_level('DEBUG'):
        run(jobs, ref, 'rename-suggest')
    output = capfd.readouterr()
    assert all('Northwind' not in text for text in (caplog.text, output.out, output.err))


# ---------------------------------------------------------------- Limits, one reader at a time

class Metered(io.BytesIO):
    """Fails when a reader asks for the rest of the file, and counts what it asked for."""
    asked = 0

    def read(self, size=-1):
        assert size is not None and size > 0, 'never read to the end'
        self.asked += size
        return super().read(size)


@pytest.mark.parametrize('name,start', [('a.txt', b'Notes\n'), ('a.csv', b'a,b\n'), ('a.html', b'<p>Notes</p>'), ('a.rtf', b'{\\rtf1 '), ('a.eml', b'Subject: Notes\r\n\r\n')])
def test_text_formats_read_at_most_64_kib(name, start):
    source = Metered(start + b'garden handover text ' * 100_000)
    found = reader_for(name)[1](source, name, 2_100_000)
    assert 0 < source.asked <= 65_536
    assert len(found.text) <= 1_500


def test_a_pdf_is_read_for_two_pages_and_refused_above_its_size_limit():
    from reportlab.pdfgen import canvas

    output = io.BytesIO()
    page = canvas.Canvas(output)
    page.showPage()
    page.showPage()
    page.drawString(72, 700, 'Text that only the third page of this document has')
    page.save()
    found = peek('a.pdf', output.getvalue())
    assert (found.text, found.basis) == ('', 'scan')
    with pytest.raises(ValueError, match='PDF too large'):
        reader_for('a.pdf')[1](io.BytesIO(pdf('x')), 'a.pdf', 256 * 1024 * 1024 + 1)


def test_pictures_are_limited_in_bytes_and_pixels_and_made_smaller(monkeypatch):
    assert peek('a.jpg', image((3200, 400))).picture.size == (1600, 200)
    turned = io.BytesIO()
    picture = Image.new('RGB', (300, 200))
    exif = picture.getexif()
    exif[0x0112] = 6
    picture.save(turned, 'JPEG', exif=exif)
    assert peek('a.jpg', turned.getvalue()).picture.size == (200, 300)
    vast = io.BytesIO()
    Image.new('1', (10_001, 10_001)).save(vast, 'PNG')
    with pytest.raises(ValueError, match='Image too large'):
        peek('a.png', vast.getvalue())
    monkeypatch.setattr(peek_module, 'size_limit', lambda _name: 100)
    with pytest.raises(ValueError, match='Image too large'):
        peek('a.jpg', image((300, 200)))


def test_word_members_are_read_up_to_half_a_mebibyte():
    assert peek_module.MEMBER_BYTES == 512 * 1024


def test_protected_office_files_and_zips_are_counted_as_protected():
    with pytest.raises(PasswordProtected):
        peek('a.docx', b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1' + b'\0' * 600)
    locked = bytearray(zipped({'a.txt': b'x'}))
    locked[locked.rfind(b'PK\x01\x02') + 8] |= 1
    with pytest.raises(PasswordProtected):
        peek('a.zip', bytes(locked))


def test_text_is_decoded_from_utf_16_and_windows_1252():
    assert peek('a.txt', 'Überweisung'.encode('utf-16')).text == 'Überweisung'
    assert peek('a.txt', 'Überweisung für März und mehr'.encode('cp1252')).text == 'Überweisung für März und mehr'


# ---------------------------------------------------------------- Pictures through the real path

def picture_pdf():
    from reportlab.lib.utils import ImageReader
    from reportlab.pdfgen import canvas

    output = io.BytesIO()
    page = canvas.Canvas(output)
    page.drawImage(ImageReader(io.BytesIO(image((300, 200)))), 0, 0)
    page.save()
    return output.getvalue()


@pytest.fixture
def real_pictures(monkeypatch):
    """Everything but the text recogniser itself: the scan must render and encode each picture before asking it."""
    sizes = []

    def read(content):
        with Image.open(io.BytesIO(content)) as picture:
            sizes.append(picture.size)
        return {'text': STATEMENT}

    monkeypatch.setattr(suggest_module, 'read_image_text', read)
    monkeypatch.setattr(jobs_module, 'RenameScan', lambda items, **options: RenameScan(items, namer=FakeNamer, **options))
    monkeypatch.setattr(FakeNamer, 'status_value', 'available')
    return sizes


def test_pictures_scanned_pdfs_and_iwork_previews_are_read_for_text(tmp_path, real_pictures):
    (tmp_path / 'IMG_0001.jpg').write_bytes(image((300, 200)))
    (tmp_path / 'scan0001.pdf').write_bytes(picture_pdf())
    (tmp_path / 'a1b2c3d4.pages').write_bytes(zipped({'preview.jpg': image((300, 200))}))
    ref, jobs = store(tmp_path)
    _key, _status, result = run(jobs, ref, 'rename-suggest')
    assert {row['oldName']: row['newName'] for row in result['files']} == {
        'IMG_0001.jpg': 'Northwind Bank statement 2026-10.jpg', 'scan0001.pdf': 'Northwind Bank statement 2026-10.pdf',
        'a1b2c3d4.pages': 'Northwind Bank statement 2026-10.pages'}
    assert len(real_pictures) == 3 and result['skipped'] == {}


def test_a_failing_text_reader_leaves_the_file_alone(tmp_path, real_pictures, monkeypatch):
    def fail(_content):
        raise RuntimeError('no reader')

    monkeypatch.setattr(suggest_module, 'read_image_text', fail)
    (tmp_path / 'IMG_0001.jpg').write_bytes(image((300, 200)))
    (tmp_path / 'garden plan.pdf').write_bytes(picture_pdf())
    ref, jobs = store(tmp_path)
    _key, status, result = run(jobs, ref, 'rename-suggest')
    assert status['state'] == 'ready' and (result['files'], result['nothing'], result['fine']) == ([], 1, ['garden plan.pdf'])


# ---------------------------------------------------------------- Stopping, limits and long reviews

def test_the_helper_is_closed_after_a_scan(tmp_path, fake_model):
    (tmp_path / 'a1b2c3d4.txt').write_text(STATEMENT)
    ref, jobs = store(tmp_path)
    run(jobs, ref, 'rename-suggest')
    assert FakeNamer.closed == 1


@pytest.mark.skipif(os.name == 'nt', reason='the helper is a macOS program')
def test_stop_interrupts_a_waiting_model_and_ends_its_process(tmp_path, monkeypatch):
    # Long enough that only closing the helper, not running out of patience, can end the scan in time.
    monkeypatch.setattr(suggest_module, 'STOP_WAIT_SECONDS', 600)
    for index in range(3):
        (tmp_path / f'a1b2c3{index:02d}.txt').write_text(STATEMENT)
    selections = FileSelectionStore(native_token='secret')
    ref = selections.register_native([str(tmp_path)], credential='secret')['id']
    program = tmp_path / 'program'
    program.mkdir()
    namers, stop = [], threading.Event()

    def namer():
        namers.append(FileNamer(helper(program, 'time.sleep(30)')))
        return namers[0]

    items = [item for item in selections.iter_files(ref) if item.name.endswith('.txt')]
    scan = RenameScan(items, open_file=selections.open_file, stopped=stop.is_set, namer=namer)
    worker = threading.Thread(target=scan.run)
    worker.start()
    for _ in range(1000):
        if namers and namers[0].process is not None:
            break
        time.sleep(.01)
    process = namers[0].process
    assert process is not None and process.poll() is None
    stop.set()
    worker.join(10)
    assert not worker.is_alive()
    assert process.wait(5) is not None
    # A lane that is still finishing must not change a report that was already handed out.
    before = scan.result()
    scan._suggest(items[0], 'Late name', 'ai', True)
    scan._finish(items[0], 'nothing')
    assert scan.result() == before


def test_an_empty_folder_says_so(tmp_path, fake_model):
    ref, jobs = store(tmp_path)
    _key, status, _result = run(jobs, ref, 'rename-suggest')
    assert status['state'] == 'failed'


def test_live_rows_and_listed_names_are_capped_and_random_names_come_first(tmp_path, fake_model, monkeypatch):
    monkeypatch.setattr(suggest_module, 'LIVE_ROWS', 1)
    monkeypatch.setattr(suggest_module, 'MAX_LISTED_NAMES', 1)
    for name in ('northwind one.txt', 'northwind two.txt', 'a garden.txt', 'z1y2x3w4.txt'):
        (tmp_path / name).write_text(STATEMENT)
    ref, jobs = store(tmp_path)
    _key, status, result = run(jobs, ref, 'rename-suggest')
    assert [row['oldName'] for row in result['files']] == ['z1y2x3w4.txt', 'a garden.txt']
    assert len(result['fine']) == 1 and result['fineCount'] == 2
    assert 'rows' not in status['insights']
    scan = RenameScan([], open_file=None, stopped=lambda: False, namer=FakeNamer)
    scan.rows = [{'id': 1}, {'id': 2}]
    assert len(scan.live()['rows']) == 1


def test_an_email_gets_its_date_and_a_zip_never_reaches_the_model(tmp_path, fake_model):
    (tmp_path / 'a1b2c3d4.eml').write_bytes(b'From: a@example.com\r\nSubject: Garden party plans\r\nDate: Tue, 22 Dec 2026 10:00:00 +0000\r\n\r\nHello all')
    (tmp_path / 'z1y2x3w4.zip').write_bytes(zipped({'one.txt': b'x', 'two.txt': b'x', 'three long name here.txt': b'x'}))
    ref, jobs = store(tmp_path)
    _key, _status, result = run(jobs, ref, 'rename-suggest')
    assert [row['newName'] for row in result['files']] == ['Garden party plans 2026-12-22.eml']
    assert result['nothing'] == 1 and FakeNamer.asked == []


def test_a_good_answer_resets_the_failure_count(tmp_path):
    body = 'sys.exit() if text == "crash" else ' + ANSWER
    with FileNamer(helper(tmp_path, body)) as namer:
        for text in ('crash', 'crash', 'quick', 'crash', 'crash'):
            namer.describe(text)
        assert namer.status == 'available'


def test_a_long_review_never_fills_the_job_queue(tmp_path, fake_model):
    (tmp_path / 'a1b2c3d4.txt').write_text(STATEMENT)
    ref, jobs = store(tmp_path)
    source, _status, result = run(jobs, ref, 'rename-suggest')
    for index in range(jobs_module.MAX_JOBS + 6):
        names = [{'fileId': result['files'][0]['id'], 'name': f'Bank {index}.txt'}]
        _key, _status, plan = run(jobs, ref, 'rename-choices', {'sourceJobId': source, 'names': names})
    run(jobs, ref, 'hash')
    assert len(jobs.previews) <= 2
    _key, status, _applied = run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    assert status['state'] == 'ready' and (tmp_path / f'Bank {jobs_module.MAX_JOBS + 5}.txt').exists()


def test_a_rename_holds_one_descriptor_per_folder(tmp_path, monkeypatch):
    for folder in ('one', 'two'):
        (tmp_path / folder).mkdir()
        for index in range(5):
            (tmp_path / folder / f'{index}.txt').write_text('x')
    held, most = [], []
    original = jobs_module.open_parent

    @contextlib.contextmanager
    def counted(path):
        with original(path) as parent:
            held.append(path)
            most.append(len(held))
            yield parent
            held.remove(path)

    monkeypatch.setattr(jobs_module, 'open_parent', counted)
    ref, jobs = store(tmp_path)
    _key, _status, plan = run(jobs, ref, 'rename-preview', {'prefix': 'new-'})
    _key, _status, applied = run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    # Ten files in two folders: never more than two folders held at once.
    assert applied['renamed'] == 10 and max(most) == 2 and held == []


def test_the_open_file_limit_is_raised_only_when_a_batch_needs_it(monkeypatch):
    class Resource:
        RLIMIT_NOFILE, RLIM_INFINITY, calls = 8, -1, []

        @staticmethod
        def getrlimit(_kind):
            return 300, 4096

        @staticmethod
        def setrlimit(_kind, limits):
            Resource.calls.append(limits)

    monkeypatch.setitem(sys.modules, 'resource', Resource)
    FileJobStore._allow_open_folders(10)
    assert Resource.calls == []
    FileJobStore._allow_open_folders(1000)
    assert Resource.calls == [(1000 + jobs_module.SPARE_DESCRIPTORS, 4096)]


def test_dropping_an_old_undo_keeps_a_newer_one_of_the_same_folder(tmp_path, monkeypatch):
    monkeypatch.setattr(jobs_module, 'MAX_UNDOS', 2)
    now = [1000.0]
    (tmp_path / 'a.txt').write_text('x')
    ref, jobs = store(tmp_path, clock=lambda: now[0])
    other = tmp_path.parent / f'{tmp_path.name}-other'
    other.mkdir()
    (other / 'b.txt').write_text('x')
    second = jobs.selections.register_native([str(other)], access='read-write', credential='secret')['id']
    undo = None
    for selection, prefix in ((ref, 'one-'), (ref, 'two-'), (second, 'n-')):
        now[0] += 1
        _key, _status, plan = run(jobs, selection, 'rename-preview', {'prefix': prefix})
        _key, _status, applied = run(jobs, selection, 'rename-apply', {'previewId': plan['previewId']})
        undo = applied['undoId'] if selection == ref else undo
    now[0] += SELECTION_TTL + 60
    _key, status, _undone = run(jobs, ref, 'rename-undo', {'previewId': undo})
    assert status['state'] == 'ready'


def test_choices_need_a_finished_scan(tmp_path, monkeypatch):
    (tmp_path / 'a1b2c3d4.txt').write_text(STATEMENT)
    release = threading.Event()

    class Waiting(FakeNamer):
        def describe(self, text):
            assert release.wait(10)
            return super().describe(text)

    monkeypatch.setattr(FakeNamer, 'status_value', 'available')
    monkeypatch.setattr(jobs_module, 'RenameScan', lambda items, **options: RenameScan(items, namer=Waiting, **options))
    ref, jobs = store(tmp_path)
    file_id = '00000000-0000-4000-8000-000000000000'

    def choose(source):
        return jobs.submit({'kind': 'rename-choices', 'selectionIds': [ref], 'options': {'sourceJobId': source, 'names': [{'fileId': file_id, 'name': 'x'}]}})

    scan = jobs.submit({'kind': 'rename-suggest', 'selectionIds': [ref], 'options': {}})['id']
    with pytest.raises(FileExistsError, match='Read the files again'):
        choose(scan)
    release.set()
    other, _status, _result = run(jobs, ref, 'rename-preview', {'prefix': 'n'})
    with pytest.raises(FileExistsError, match='Read the files again'):
        choose(other)
    with pytest.raises(FileNotFoundError):
        choose(file_id)


def test_a_damaged_pdf_is_not_logged(tmp_path, fake_model, caplog, capfd):
    whole = pdf('Confidential Northwind payroll figures')
    damaged = whole[:whole.rfind(b'startxref')] + b'startxref\n7\n%%EOF\n'
    (tmp_path / 'a1b2c3d4.pdf').write_bytes(damaged)
    logger = logging.getLogger('pypdf')
    level = logger.level
    try:
        logger.setLevel(logging.NOTSET)
        with caplog.at_level(0):
            peek('a.pdf', damaged)
        assert caplog.records, 'this sample must make pypdf complain, or the test proves nothing'
    finally:
        logger.setLevel(level)
    caplog.clear()
    ref, jobs = store(tmp_path)
    with caplog.at_level(0):
        run(jobs, ref, 'rename-suggest')
    shown = capfd.readouterr()
    assert not [record for record in caplog.records if record.name.startswith('pypdf')]
    assert shown.out + shown.err == ''


def test_hostile_archives_stay_small_and_quick():
    document = b'<w:document><w:p>' + b' ' * 40_000_000 + b'</w:p></w:document>'
    for method in (zipfile.ZIP_BZIP2, zipfile.ZIP_LZMA):
        output = io.BytesIO()
        with zipfile.ZipFile(output, 'w', method) as archive:
            archive.writestr('word/document.xml', document)
        with pytest.raises(ValueError, match='Unsupported compression'):
            peek('a.docx', output.getvalue())
    # Without emptying each paragraph this reads the inner ones again for every outer one (over 20 s).
    started = time.monotonic()
    peek('a.odt', zipped({'content.xml': b'<o>' + b'<p>' * 70_000 + b'</p>' * 70_000 + b'</o>'}))
    assert time.monotonic() - started < 5
    hidden = '<!DOCTYPE x [<!ENTITY a "aaaa">]><o xmlns:text="t"><text:p>&a;</text:p></o>'.encode('utf-16')
    assert peek('a.odt', zipped({'content.xml': hidden})).text == ''
    plain = zipped({'a.txt': b'x'})
    end = plain.rfind(b'PK\x05\x06')
    with pytest.raises(ValueError, match='File list too large'):
        open_zip(io.BytesIO(plain[:end] + b'PK\x06\x07' + bytes(16) + plain[end:]))


def test_a_pdf_page_full_of_drawing_is_not_searched_for_text(monkeypatch):
    from pypdf import PageObject
    from reportlab.pdfgen import canvas

    output = io.BytesIO()
    page = canvas.Canvas(output)
    for index in range(30_000):
        page.line(index % 500, index % 700, 100, 100)
    page.save()
    monkeypatch.setattr(PageObject, 'extract_text', lambda *_args, **_options: pytest.fail('searched'))
    assert peek('a.pdf', output.getvalue()).basis == 'scan'


def nested_forms_pdf(commands, loop=False):
    from pypdf import PdfWriter
    from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject

    writer = PdfWriter()
    page = writer.add_blank_page(200, 200)

    def form(data, inner=None):
        stream = DecodedStreamObject()
        stream.set_data(data)
        stream.update({NameObject('/Type'): NameObject('/XObject'), NameObject('/Subtype'): NameObject('/Form')})
        if inner is not None:
            stream[NameObject('/Resources')] = DictionaryObject({NameObject('/XObject'): DictionaryObject({NameObject('/In'): inner})})
        return writer._add_object(stream)

    inner = form(commands)
    outer = form(b'/In Do', inner)
    if loop:
        inner.get_object()[NameObject('/Resources')] = DictionaryObject({NameObject('/XObject'): DictionaryObject({NameObject('/Out'): outer})})
    page[NameObject('/Resources')] = DictionaryObject({NameObject('/XObject'): DictionaryObject({NameObject('/Out'): outer})})
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def test_drawing_inside_nested_pdf_forms_counts_too(monkeypatch):
    from pypdf import PageObject

    searched = []
    monkeypatch.setattr(PageObject, 'extract_text', lambda *_args, **_options: searched.append(1) or '')
    peek('a.pdf', nested_forms_pdf(b'0 0 m '))
    peek('a.pdf', nested_forms_pdf(b'0 0 m ', loop=True))
    assert len(searched) == 2, 'small forms are read, and forms that hold each other end'
    peek('a.pdf', nested_forms_pdf(b'0 0 m ' * 100_000))
    assert len(searched) == 2


def test_an_opened_file_can_still_be_renamed_and_undone(tmp_path, fake_model):
    for name in ('a1b2c3d4.txt', 'b1c2d3e4.txt', 'c1d2e3f4.txt'):
        (tmp_path / name).write_text(STATEMENT)
    ref, jobs = store(tmp_path)
    source, _status, result = run(jobs, ref, 'rename-suggest')
    # Changes only the file's ctime, as macOS does when a file is opened.
    (tmp_path / 'a1b2c3d4.txt').chmod(0o600)
    names = [{'fileId': row['id'], 'name': f'New {index}.txt'} for index, row in enumerate(result['files'])]
    _key, _status, plan = run(jobs, ref, 'rename-choices', {'sourceJobId': source, 'names': names})
    assert plan['clashes'] == 0
    _key, status, applied = run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    assert status['state'] == 'ready'
    # Edited, and deleted.
    (tmp_path / 'New 1.txt').write_text('edited')
    (tmp_path / 'New 2.txt').unlink()
    # A name taken since then stops the undo, which can be tried again.
    (tmp_path / 'a1b2c3d4.txt').write_text('in the way')
    _key, status, _failed = run(jobs, ref, 'rename-undo', {'previewId': applied['undoId']})
    assert status['state'] == 'failed'
    (tmp_path / 'a1b2c3d4.txt').unlink()
    _key, status, undone = run(jobs, ref, 'rename-undo', {'previewId': applied['undoId']})
    assert status['state'] == 'ready' and (undone['renamed'], undone['missing']) == (2, 1)
    assert sorted(path.name for path in tmp_path.iterdir()) == ['a1b2c3d4.txt', 'b1c2d3e4.txt']
    assert (tmp_path / 'b1c2d3e4.txt').read_text() == 'edited'


def test_a_name_cut_down_to_its_extension_is_invalid(tmp_path, fake_model):
    (tmp_path / 'a1b2c3d4.txt').write_text(STATEMENT)
    ref, jobs = store(tmp_path)
    source, _status, result = run(jobs, ref, 'rename-suggest')
    for name in ('.txt', '.hidden.txt'):
        _key, _status, plan = run(jobs, ref, 'rename-choices', {'sourceJobId': source, 'names': [{'fileId': result['files'][0]['id'], 'name': name}]})
        assert plan['files'][0]['clash'] == 'invalid'


def test_names_numbered_by_an_earlier_run_are_fine(tmp_path, fake_model):
    for name in ('Photo 2026-08-14.jpg', 'Photo 2026-08-14 2.jpg'):
        (tmp_path / name).write_bytes(image((200, 300), '2026:08:14 10:00:00'))
    ref, jobs = store(tmp_path)
    _key, _status, result = run(jobs, ref, 'rename-suggest')
    assert result['files'] == [] and result['fineCount'] == 2


def renamed_folder(tmp_path, born=None):
    path = tmp_path / 'a1b2c3d4.txt'
    path.write_text(STATEMENT)
    if born:
        # On APFS a modification time before the creation time moves the creation time back with it.
        os.utime(path, ns=(born, born))
    ref, jobs = store(tmp_path)
    _key, _status, plan = run(jobs, ref, 'rename-preview', {'prefix': 'new-'})
    _key, _status, applied = run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    return ref, jobs, applied['undoId'], tmp_path / plan['files'][0]['newName']


def test_undo_never_renames_another_file_that_took_the_name(tmp_path):
    ref, jobs, undo, current = renamed_folder(tmp_path)
    current.rename(tmp_path / 'moved.txt')
    time.sleep(.01)
    current.write_text('something else')
    _key, status, undone = run(jobs, ref, 'rename-undo', {'previewId': undo})
    assert status['state'] == 'ready' and (undone['renamed'], undone['missing']) == (0, 1)
    assert current.read_text() == 'something else' and not (tmp_path / 'a1b2c3d4.txt').exists()


@pytest.mark.skipif(sys.platform != 'darwin', reason='needs a creation time that can be carried over')
def test_undo_follows_a_file_that_an_app_saved_as_a_new_copy(tmp_path):
    # Half a second, which a float holds exactly.
    born = 1_700_000_000_500_000_000
    ref, jobs, undo, current = renamed_folder(tmp_path, born)
    created = current.stat()
    copy = tmp_path / 'copy'
    copy.write_text('edited')
    os.utime(copy, ns=(born, born))
    assert copy.stat().st_birthtime == created.st_birthtime == 1_700_000_000.5
    os.replace(copy, current)
    assert current.stat().st_ino != created.st_ino
    _key, _status, undone = run(jobs, ref, 'rename-undo', {'previewId': undo})
    assert undone['renamed'] == 1 and (tmp_path / 'a1b2c3d4.txt').read_text() == 'edited'


def test_stop_ends_the_reading_after_the_current_file(tmp_path):
    for index in range(5):
        (tmp_path / f'northwind {index}.txt').write_text(STATEMENT)
    selections = FileSelectionStore(native_token='secret')
    ref = selections.register_native([str(tmp_path)], credential='secret')['id']
    opened = []

    def open_file(item):
        opened.append(item.name)
        return selections.open_file(item)

    result = RenameScan(list(selections.iter_files(ref)), open_file=open_file, stopped=lambda: bool(opened), namer=FakeNamer).run()
    assert len(opened) == 1 and result['stopped']


def test_stop_ends_the_listing_of_a_large_folder(tmp_path, fake_model, monkeypatch):
    for index in range(5):
        (tmp_path / f'northwind {index}.txt').write_text(STATEMENT)
    ref, jobs = store(tmp_path)
    original, listed = jobs.selections.iter_files, []

    def iter_files(key, **options):
        for item in original(key, **options):
            listed.append(item.name)
            next(iter(jobs.jobs.values())).cancel.set()
            yield item

    monkeypatch.setattr(jobs.selections, 'iter_files', iter_files)
    _key, status, result = run(jobs, ref, 'rename-suggest')
    assert len(listed) == 1 and status['state'] == 'ready' and result['stopped']


# ---------------------------------------------------------------- Settled names are not suggested again

settles = pytest.mark.skipif(sys.platform != 'darwin', reason='the tag is written on a Mac only')


def settle_two(folder):
    """Rename one file by hand to a name its contents do not support, and decline the other."""
    (folder / 'a1b2c3d4.txt').write_text(STATEMENT)
    (folder / 'meeting notes.txt').write_text(LEASE)
    ref, jobs = store(folder)
    source, _status, result = run(jobs, ref, 'rename-suggest')
    ids = {row['oldName']: row['id'] for row in result['files']}
    options = {'sourceJobId': source, 'names': [{'fileId': ids['a1b2c3d4.txt'], 'name': 'Give to Priya.txt'}], 'declined': [ids['meeting notes.txt']]}
    _key, _status, plan = run(jobs, ref, 'rename-choices', options)
    return ref, jobs, plan


@settles
def test_renamed_and_declined_files_are_not_suggested_again(tmp_path, fake_model):
    ref, jobs, plan = settle_two(tmp_path)
    # Checking names while typing must not decide anything yet.
    assert not is_settled(str(tmp_path / 'meeting notes.txt'))
    _key, _status, applied = run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    _key, _status, again = run(jobs, ref, 'rename-suggest')
    assert again['files'] == [] and again['fineCount'] == 2
    # A new name from elsewhere, or an undo, opens the question again.
    (tmp_path / 'meeting notes.txt').rename(tmp_path / 'holiday.txt')
    _key, _status, undone = run(jobs, ref, 'rename-undo', {'previewId': applied['undoId']})
    assert undone['renamed'] == 1
    _key, _status, after = run(jobs, ref, 'rename-suggest')
    assert {row['oldName'] for row in after['files']} == {'a1b2c3d4.txt', 'holiday.txt'}


@settles
def test_the_tag_holds_no_name_and_other_modes_write_none(tmp_path):
    (tmp_path / 'Kontoauszug März.txt').write_text('x')
    path = str(tmp_path / 'Kontoauszug März.txt')
    ref, jobs = store(tmp_path)
    _key, _status, plan = run(jobs, ref, 'rename-preview', {'prefix': 'new'})
    run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    renamed = str(tmp_path / plan['files'][0]['newName'])
    assert not is_settled(renamed)
    os.rename(renamed, path)
    assert settle(path) and is_settled(path)
    tag = subprocess.run(['/usr/bin/xattr', '-p', 'com.officekit.name-settled', path], capture_output=True, text=True, check=True).stdout.strip()
    assert re.fullmatch('[0-9a-f]{16}', tag)


def test_a_disk_without_tags_changes_nothing(tmp_path, fake_model, monkeypatch):
    monkeypatch.setattr(marks_module, '_libc', None)
    ref, jobs, plan = settle_two(tmp_path)
    _key, status, applied = run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    assert status['state'] == 'ready' and applied['renamed'] == 1
    _key, _status, again = run(jobs, ref, 'rename-suggest')
    assert len(again['files']) == 2


def test_a_file_cannot_be_both_chosen_and_declined():
    file_id = '00000000-0000-4000-8000-000000000000'
    with pytest.raises(ValidationError):
        FileJobRequest.model_validate({'kind': 'rename-choices', 'selectionIds': [file_id], 'options': {
            'sourceJobId': file_id, 'names': [{'fileId': file_id, 'name': 'x'}], 'declined': [file_id]}})


@pytest.mark.skipif(sys.platform != 'darwin', reason='needs creation times that can be set')
def test_undo_does_not_trust_a_whole_second_creation_time(tmp_path):
    second = 1_700_000_000 * 1_000_000_000
    path = tmp_path / 'a1b2c3d4.txt'
    path.write_text(STATEMENT)
    os.utime(path, ns=(second, second))
    ref, jobs = store(tmp_path)
    _key, _status, plan = run(jobs, ref, 'rename-preview', {'prefix': 'new'})
    _key, _status, applied = run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    current = tmp_path / plan['files'][0]['newName']
    current.rename(tmp_path / 'moved.txt')
    current.write_text('unrelated')
    os.utime(current, ns=(second, second))
    _key, _status, undone = run(jobs, ref, 'rename-undo', {'previewId': applied['undoId']})
    assert (undone['renamed'], undone['missing']) == (0, 1) and current.read_text() == 'unrelated'


def test_undo_of_a_deleted_folder_ends_so_earlier_ones_stay_reachable(tmp_path):
    folder = tmp_path / 'folder'
    folder.mkdir()
    ref, jobs, undo, _current = renamed_folder(folder)
    folder.rename(tmp_path / 'elsewhere')
    _key, status, undone = run(jobs, ref, 'rename-undo', {'previewId': undo})
    assert status['state'] == 'ready' and (undone['renamed'], undone['missing']) == (0, 1)


def test_undo_waits_for_a_drive_that_is_away(tmp_path, monkeypatch):
    monkeypatch.setattr(jobs_module, 'VOLUMES', str(tmp_path))
    drive = tmp_path / 'drive'
    drive.mkdir()
    ref, jobs, undo, _current = renamed_folder(drive)
    drive.rename(tmp_path / 'away')
    _key, status, _result = run(jobs, ref, 'rename-undo', {'previewId': undo})
    assert status['state'] == 'failed'
    (tmp_path / 'away').rename(drive)
    _key, status, undone = run(jobs, ref, 'rename-undo', {'previewId': undo})
    assert status['state'] == 'ready' and undone['renamed'] == 1


def test_undo_waits_when_only_some_files_are_on_the_drive_that_is_away(tmp_path, monkeypatch):
    volumes = tmp_path / 'volumes'
    drive, local = volumes / 'drive', tmp_path / 'local'
    drive.mkdir(parents=True)
    local.mkdir()
    monkeypatch.setattr(jobs_module, 'VOLUMES', str(volumes))
    (drive / 'a.txt').write_text('on the drive')
    (local / 'b.txt').write_text('on this Mac')
    selections = FileSelectionStore(native_token='secret')
    ref = selections.register_native([str(drive / 'a.txt'), str(local / 'b.txt')], access='read-write', credential='secret')['id']
    jobs = FileJobStore(selections, release_profile='private-beta')
    _key, _status, plan = run(jobs, ref, 'rename-preview', {'prefix': 'new-'})
    _key, _status, applied = run(jobs, ref, 'rename-apply', {'previewId': plan['previewId']})
    names = lambda: {path.name for folder in (drive, local) for path in folder.iterdir()}
    renamed = names()
    drive.rename(volumes / 'away')
    _key, status, _result = run(jobs, ref, 'rename-undo', {'previewId': applied['undoId']})
    assert status['state'] == 'failed'
    (volumes / 'away').rename(drive)
    assert names() == renamed, 'nothing was undone by halves'
    _key, status, undone = run(jobs, ref, 'rename-undo', {'previewId': applied['undoId']})
    assert status['state'] == 'ready' and undone['renamed'] == 2
    assert names() == {'a.txt', 'b.txt'}
