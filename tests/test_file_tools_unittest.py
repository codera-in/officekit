"""File inspector, Find files, Rename (modes, clashes, undo), Compare folders and Split sizes (UI item 19)."""
import hashlib
import os
import time

import pytest
from pydantic import ValidationError

from officekit.engines.engine_file_jobs import FileJobRequest, FileJobStore, ReleaseScopeError
from officekit.engines.engine_file_selections import FileSelectionStore


def await_job(jobs, key):
    for _ in range(400):
        value = jobs.status(key)
        if value['state'] not in {'queued', 'running'}:
            return value
        time.sleep(.005)
    pytest.fail('Job did not terminate')


def make(tmp_path, paths, access='read', profile='development'):
    selections = FileSelectionStore(native_token='secret')
    ref = selections.register_native([str(path) for path in paths], access=access, credential='secret')['id']
    return selections, ref, FileJobStore(selections, release_profile=profile)


def run(jobs, ref, kind, options=None):
    job = jobs.submit({'kind': kind, 'selectionIds': [ref] if isinstance(ref, str) else ref, 'options': options or {}})
    status = await_job(jobs, job['id'])
    return status, (jobs.result(job['id']) if status['state'] == 'ready' else None)


# File inspector

def test_inspector_reports_real_type_checksums_and_extension_mismatch(tmp_path):
    jpeg = tmp_path / 'invoice-scan.pdf'
    payload = b'\xff\xd8\xff\xe0' + b'JFIF' + b'x' * 64
    jpeg.write_bytes(payload)
    text = tmp_path / 'notes.txt'
    text.write_bytes(b'hello')
    _, ref, jobs = make(tmp_path, [jpeg, text])
    status, result = run(jobs, ref, 'file-inspect')
    assert status['state'] == 'ready'
    rows = {row['name'].split('/')[-1]: row for row in result['files']}  # several chosen files are prefixed with their root number
    scan = rows['invoice-scan.pdf']
    assert scan['detected_type'] == 'JPEG' and scan['extension_matches'] is False and scan['suggested_extension'] == '.jpg'
    assert scan['sha256'] == hashlib.sha256(payload).hexdigest()
    assert scan['sha512'] == hashlib.sha512(payload).hexdigest()
    assert scan['md5'] == hashlib.md5(payload).hexdigest()
    assert scan['size_bytes'] == len(payload) and scan['mode'] and scan['modified_at']
    assert rows['notes.txt']['extension_matches'] is True and rows['notes.txt']['suggested_extension'] is None
    assert rows['notes.txt']['sha256'] == hashlib.sha256(b'hello').hexdigest()
    assert sorted(path.name for path in tmp_path.iterdir()) == ['invoice-scan.pdf', 'notes.txt']
    jobs.close()


def test_inspector_handles_empty_file_and_is_in_the_private_beta(tmp_path):
    empty = tmp_path / 'empty.bin'
    empty.write_bytes(b'')
    _, ref, jobs = make(tmp_path, [empty], profile='private-beta')
    status, result = run(jobs, ref, 'file-inspect')
    assert status['state'] == 'ready'
    assert result['files'][0]['detected_type'] == 'Empty file'
    assert result['files'][0]['sha256'] == hashlib.sha256(b'').hexdigest()
    jobs.close()


def test_inspector_rejects_unknown_options(tmp_path):
    with pytest.raises(ValidationError):
        FileJobRequest(kind='file-inspect', selectionIds=['00000000-0000-0000-0000-000000000000'], options={'path': '/etc/passwd'})


# Find files

def build_tree(root):
    (root / 'old').mkdir()
    (root / 'empty-dir').mkdir()
    (root / 'empty.txt').write_bytes(b'')
    (root / 'old' / 'stale.txt').write_bytes(b'stale')
    long_ago = time.time() - 800 * 86_400
    os.utime(root / 'old' / 'stale.txt', (long_ago, long_ago))
    (root / 'fresh.txt').write_bytes(b'fresh')
    (root / 'disguised.pdf').write_bytes(b'\x89PNG\r\n\x1a\n' + b'0' * 32)
    (root / 'dangling').symlink_to(root / 'missing-target')
    (root / 'Thing.app').mkdir()
    (root / 'Thing.app' / 'inside.txt').write_bytes(b'')


def test_find_files_counts_every_chip_in_one_pass(tmp_path):
    build_tree(tmp_path)
    _, ref, jobs = make(tmp_path, [tmp_path])
    status, result = run(jobs, ref, 'find-files')
    assert status['state'] == 'ready', status
    counts = result['counts']
    assert counts['empty_files'] == 1 and [row['name'] for row in result['empty_files']] == ['empty.txt']
    assert counts['empty_folders'] >= 1 and any(row['name'].endswith('empty-dir') for row in result['empty_folders'])
    assert counts['broken_links'] == 1 and result['broken_links'][0]['name'] == 'dangling'
    assert counts['wrong_extension'] == 1 and result['wrong_extension'][0]['name'] == 'disguised.pdf'
    assert counts['old']['365'] == 1 and counts['old']['730'] == 1 and counts['old']['30'] == 1
    assert [row['name'] for row in result['old_files']] == ['old/stale.txt']
    assert result['scanned'] == 4  # links are not files, and the file inside Thing.app is a package, so both are skipped
    assert counts['modified_between'] == 0 and result['modified_between'] == []
    assert sorted(path.name for path in tmp_path.iterdir()) == ['Thing.app', 'dangling', 'disguised.pdf', 'empty-dir', 'empty.txt', 'fresh.txt', 'old']
    jobs.close()


def test_find_files_modified_between_and_bounds(tmp_path):
    build_tree(tmp_path)
    _, ref, jobs = make(tmp_path, [tmp_path])
    stale = int(time.time() - 800 * 86_400)
    status, result = run(jobs, ref, 'find-files', {'modifiedFrom': stale - 86_400, 'modifiedTo': stale + 86_400})
    assert status['state'] == 'ready'
    assert result['counts']['modified_between'] == 1 and result['modified_between'][0]['name'] == 'old/stale.txt'
    with pytest.raises(ValidationError):
        FileJobRequest(kind='find-files', selectionIds=['00000000-0000-0000-0000-000000000000'], options={'modifiedFrom': -1})
    jobs.close()


def test_find_files_needs_a_folder_and_stays_development_only(tmp_path):
    single = tmp_path / 'one.txt'
    single.write_bytes(b'x')
    _, ref, jobs = make(tmp_path, [single])
    status, _ = run(jobs, ref, 'find-files')
    assert status['state'] == 'failed' and 'folder' in status['error']
    _, ref, beta = make(tmp_path, [tmp_path], profile='private-beta')
    with pytest.raises(ReleaseScopeError):
        beta.submit({'kind': 'find-files', 'selectionIds': [ref], 'options': {}})
    jobs.close()
    beta.close()


def test_find_files_empty_folder_reports_zero_everywhere(tmp_path):
    _, ref, jobs = make(tmp_path, [tmp_path])
    status, result = run(jobs, ref, 'find-files')
    assert status['state'] == 'ready'
    assert result['scanned'] == 0 and result['counts']['empty_files'] == 0 and result['counts']['wrong_extension'] == 0
    jobs.close()


# Rename

def preview(jobs, ref, options):
    status, result = run(jobs, ref, 'rename-preview', options)
    assert status['state'] == 'ready', status
    return result


def test_rename_number_mode_template_clashes_and_undo(tmp_path):
    for name in ('b.txt', 'a.txt', 'c.jpg'):
        (tmp_path / name).write_bytes(name.encode())
    (tmp_path / 'Trip-002.txt').write_bytes(b'taken')
    _, ref, jobs = make(tmp_path, [tmp_path / 'b.txt', tmp_path / 'a.txt', tmp_path / 'c.jpg'], access='read-write')
    result = preview(jobs, ref, {'pattern_type': 'sequence', 'prefix': 'Trip-', 'digits': 3})
    assert result['clashes'] == 1
    assert [row['clash'] for row in result['files']].count('exists') == 1
    with pytest.raises(FileExistsError):
        jobs.submit({'kind': 'rename-apply', 'selectionIds': [ref], 'options': {'previewId': result['previewId']}})
    clear = preview(jobs, ref, {'pattern_type': 'sequence', 'prefix': 'Goa-', 'digits': 3})
    assert clear['clashes'] == 0
    status, applied = run(jobs, ref, 'rename-apply', {'previewId': clear['previewId']})
    assert status['state'] == 'ready' and applied['renamed'] == 3 and applied['undoId']
    assert sorted(path.name for path in tmp_path.iterdir()) == ['Goa-001.txt', 'Goa-002.txt', 'Goa-003.jpg', 'Trip-002.txt']
    # A rename-apply cannot use an undo record, and an undo needs its own id.
    with pytest.raises(FileExistsError):
        jobs.submit({'kind': 'rename-apply', 'selectionIds': [ref], 'options': {'previewId': applied['undoId']}})
    status, undone = run(jobs, ref, 'rename-undo', {'previewId': applied['undoId']})
    assert status['state'] == 'ready' and undone['renamed'] == 3 and undone['undoId'] is None
    assert sorted(path.name for path in tmp_path.iterdir()) == ['Trip-002.txt', 'a.txt', 'b.txt', 'c.jpg']
    assert (tmp_path / 'a.txt').read_bytes() == b'a.txt'
    with pytest.raises(FileExistsError):
        jobs.submit({'kind': 'rename-undo', 'selectionIds': [ref], 'options': {'previewId': applied['undoId']}})
    jobs.close()


def test_rename_duplicate_targets_are_flagged_not_applied(tmp_path):
    for name in ('a.txt', 'a.TXT-copy', 'b.txt'):
        (tmp_path / name).write_bytes(b'x')
    _, ref, jobs = make(tmp_path, [tmp_path], access='read-write')
    result = preview(jobs, ref, {'pattern_type': 'replace', 'find_text': 'b', 'replace_text': 'a'})
    clashes = [row for row in result['files'] if row['clash']]
    assert [row['clash'] for row in clashes] == ['duplicate'] or [row['clash'] for row in clashes] == ['exists']
    assert sorted(path.name for path in tmp_path.iterdir()) == ['a.TXT-copy', 'a.txt', 'b.txt']
    jobs.close()


def test_rename_unsafe_name_is_a_clash(tmp_path):
    (tmp_path / 'a.txt').write_bytes(b'x')
    _, ref, jobs = make(tmp_path, [tmp_path], access='read-write')
    result = preview(jobs, ref, {'pattern_type': 'replace', 'find_text': 'a', 'replace_text': 'x/y'})
    assert result['files'][0]['clash'] == 'invalid' and result['clashes'] == 1
    jobs.close()


@pytest.mark.parametrize('mode, options, expected', [
    ('affix', {'pattern_type': 'affix', 'prefix': 'old-', 'suffix': '-v2'}, 'old-Holiday Photo-v2.txt'),
    ('replace', {'pattern_type': 'replace', 'find_text': 'Holiday', 'replace_text': 'Trip'}, 'Trip Photo.txt'),
    ('lower', {'pattern_type': 'casing', 'casing': 'lower'}, 'holiday photo.txt'),
    ('upper', {'pattern_type': 'casing', 'casing': 'upper'}, 'HOLIDAY PHOTO.txt'),
    ('kebab', {'pattern_type': 'casing', 'casing': 'kebab'}, 'holiday-photo.txt'),
    ('extension', {'pattern_type': 'extension', 'new_extension': '.md'}, 'Holiday Photo.md'),
])
def test_rename_modes_keep_the_extension(tmp_path, mode, options, expected):
    (tmp_path / 'Holiday Photo.txt').write_bytes(b'x')
    _, ref, jobs = make(tmp_path, [tmp_path], access='read-write')
    result = preview(jobs, ref, options)
    assert result['files'][0]['newName'] == expected and result['clashes'] == 0
    jobs.close()


def test_rename_use_date_taken_falls_back_to_modified_time(tmp_path):
    photo = tmp_path / 'IMG_1.heic'
    photo.write_bytes(b'not an image')
    stamp = time.mktime((2026, 12, 3, 18, 2, 5, 0, 0, -1))
    os.utime(photo, (stamp, stamp))
    _, ref, jobs = make(tmp_path, [tmp_path], access='read-write')
    assert preview(jobs, ref, {'pattern_type': 'date', 'date_pattern': 'datetime'})['files'][0]['newName'] == '2026-12-03_18-02-05.heic'
    assert preview(jobs, ref, {'pattern_type': 'date', 'date_pattern': 'date', 'prefix': 'Goa '})['files'][0]['newName'] == 'Goa 2026-12-03.heic'
    jobs.close()


def test_rename_date_taken_reads_exif_capture_time(tmp_path):
    from PIL import Image
    image = Image.new('RGB', (4, 4), 'red')
    exif = Image.Exif()
    exif[0x8769] = {36867: '2025:01:02 03:04:05'}
    photo = tmp_path / 'p.jpg'
    image.save(photo, exif=exif)
    _, ref, jobs = make(tmp_path, [tmp_path], access='read-write')
    assert preview(jobs, ref, {'pattern_type': 'date'})['files'][0]['newName'] == '2025-01-02_03-04-05.jpg'
    jobs.close()


def test_rename_rejects_bad_options(tmp_path):
    ref = '00000000-0000-0000-0000-000000000000'
    for options in ({'pattern_type': 'regex'}, {'new_extension': 'md'}, {'new_extension': '.a/b'}, {'casing': 'shout'}, {'digits': 0}):
        with pytest.raises(ValidationError):
            FileJobRequest(kind='rename-preview', selectionIds=[ref], options=options)


# Compare folders

def test_compare_folders_rows_carry_sizes_and_counts(tmp_path):
    left, right = tmp_path / 'left', tmp_path / 'right'
    left.mkdir()
    right.mkdir()
    (left / 'same.txt').write_bytes(b'same')
    (right / 'same.txt').write_bytes(b'same')
    (left / 'diff.txt').write_bytes(b'one')
    (right / 'diff.txt').write_bytes(b'three')
    (left / 'only-left.txt').write_bytes(b'l')
    (right / 'only-right.txt').write_bytes(b'rr')
    selections = FileSelectionStore(native_token='secret')
    a = selections.register_native([str(left)], credential='secret')['id']
    b = selections.register_native([str(right)], credential='secret')['id']
    jobs = FileJobStore(selections, release_profile='development')
    job = jobs.submit({'kind': 'compare-folders', 'selectionIds': [a, b], 'options': {}})
    assert await_job(jobs, job['id'])['state'] == 'ready'
    result = jobs.result(job['id'])
    rows = {row['name']: row for row in result['files']}
    assert result['counts'] == {'different': 1, 'only-left': 1, 'only-right': 1, 'equal': 1}
    assert rows['diff.txt']['left']['size_bytes'] == 3 and rows['diff.txt']['right']['size_bytes'] == 5
    assert rows['only-left.txt']['right'] is None and rows['only-right.txt']['left'] is None
    jobs.close()


# Split sizes

def test_split_accepts_fat32_part_size_and_rejects_larger():
    ref = '00000000-0000-0000-0000-000000000000'
    grant = '00000000-0000-0000-0000-000000000001'
    FileJobRequest(kind='split', selectionIds=[ref], options={'chunkSize': 4 * 1024 ** 3 - 1}, outputGrantId=grant)
    for size in (4 * 1024 ** 3, 1023):
        with pytest.raises(ValidationError):
            FileJobRequest(kind='split', selectionIds=[ref], options={'chunkSize': size}, outputGrantId=grant)
