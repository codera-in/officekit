"""Read-only passes behind the File inspector and Find files tools (UI item 19).

Both compose engines that already exist (selection walk, file type signatures, empty-folder and link scans) so the
merged tools read each file once and report in one result. Nothing here writes, renames or removes, and results carry
selection-relative names only.
"""

import hashlib
import os
import time
import stat
from datetime import datetime

from pydantic import Field

from .engine_file_inspect import BUNDLE_SUFFIXES, NANOSECONDS, SubfolderOptions, _is_hidden, _stat_selected, empty_folders, symlink_links
from .engine_file_type import FileTypeDetector

CHUNK_BYTES = 1024 * 1024
MAX_LIST_ROWS = 2000
AGE_DAYS = (30, 90, 180, 365, 730)
SECONDS_PER_DAY = 86_400
MAX_EPOCH = 253_402_300_799


class FindFilesOptions(SubfolderOptions):
    include_subfolders: bool = Field(default=True, alias='includeSubfolders')
    modified_from: int | None = Field(default=None, ge=0, le=MAX_EPOCH, alias='modifiedFrom')
    modified_to: int | None = Field(default=None, ge=0, le=MAX_EPOCH, alias='modifiedTo')


def _suggested_extension(detected_type, mime_type):
    """The usual extension for a detected type, so a mismatch can offer "Rename to .jpg"."""
    for extension, signature in FileTypeDetector.MIME_BY_EXTENSION.items():
        if signature == (detected_type, mime_type) and extension not in {'.jpeg', '.tiff', '.m4b', '.m4p', '.m4v', '.docx', '.xlsx', '.pptx'}:
            return extension
    return None


def inspect_files(items, stats, *, check, open_file, dates):
    """Type, size, dates, permissions and three checksums per file, from one read of each file."""
    rows, total_bytes, missing_birth = [], 0, False
    for item in items:
        check()
        value = _stat_selected(item)
        sha256, sha512, md5 = hashlib.sha256(), hashlib.sha512(), hashlib.md5(usedforsecurity=False)
        header = b''
        with open_file(item) as source:
            while chunk := source.read(CHUNK_BYTES):
                check()
                if len(header) < FileTypeDetector.MAX_HEADER_BYTES:
                    header += chunk[:FileTypeDetector.MAX_HEADER_BYTES - len(header)]
                sha256.update(chunk)
                sha512.update(chunk)
                md5.update(chunk)
        detected = FileTypeDetector.detect(item.name, header, item.signature[2])
        row_dates = dates(item)
        missing_birth = missing_birth or row_dates['created_at'] is None
        basename = os.path.basename(item.path)
        mismatch = detected['extension_matches'] is False
        rows.append({
            'id': item.id,
            'name': item.name,
            'size_bytes': item.signature[2],
            **row_dates,
            'mode': stat.filemode(value.st_mode)[1:],
            'readable': os.access(item.path, os.R_OK),
            'writable': os.access(item.path, os.W_OK),
            'hidden': _is_hidden(basename, value),
            'hard_links': value.st_nlink,
            'extension': detected['extension'],
            'detected_type': detected['detected_type'],
            'mime_type': detected['mime_type'],
            'extension_matches': detected['extension_matches'],
            'suggested_extension': _suggested_extension(detected['detected_type'], detected['mime_type']) if mismatch else None,
            'sha256': sha256.hexdigest(),
            'sha512': sha512.hexdigest(),
            'md5': md5.hexdigest(),
        })
        total_bytes += item.signature[2]
    return {
        'files': rows,
        'skipped_links': stats.get('skipped_links', 0),
        'denied_folders': stats.get('denied_folders', 0),
        'total_files': len(rows),
        'total_bytes': total_bytes,
        'platform_limits': ['Created dates are unavailable where the platform does not report birth time.'] if missing_birth else [],
        'complete': stats.get('denied_folders', 0) == 0,
    }


def _in_bundle(name):
    return any(part.lower().endswith(BUNDLE_SUFFIXES) for part in name.split('/')[:-1])


def find_files(items, stats, roots, *, selection_id, options, check, open_file, dates):
    """One pass over a folder: old, empty, broken-link, wrong-extension and date-range candidates, each with a count.

    Review only. Lists are capped at MAX_LIST_ROWS rows each; counts are exact.
    """
    now = time.time()
    old, empty, wrong, ranged = [], [], [], []
    counts = {'old': {str(days): 0 for days in AGE_DAYS}, 'empty_files': 0, 'wrong_extension': 0, 'modified_between': 0}
    low = None if options['modified_from'] is None else options['modified_from'] * NANOSECONDS
    high = None if options['modified_to'] is None else (options['modified_to'] + 1) * NANOSECONDS
    scanned = 0
    reveal = {}
    for item in items:
        check()
        if _in_bundle(item.name):
            continue
        scanned += 1
        size = item.signature[2]
        row = {'id': item.id, 'name': item.name, 'size_bytes': size, 'modified_at': dates(item)['modified_at']}
        reveal[item.id] = item
        value = _stat_selected(item)
        opened_ns = value.st_atime_ns
        row['opened_at'] = _iso(opened_ns)
        age_days = (now - opened_ns / NANOSECONDS) / SECONDS_PER_DAY
        for days in AGE_DAYS:
            if age_days >= days:
                counts['old'][str(days)] += 1
        if age_days >= AGE_DAYS[0]:
            old.append((opened_ns, row))
        if size == 0:
            counts['empty_files'] += 1
            empty.append(row)
        if low is not None or high is not None:
            moment = item.signature[3]
            if (low is None or moment >= low) and (high is None or moment < high):
                counts['modified_between'] += 1
                ranged.append(row)
        if size:
            with open_file(item) as source:
                header = source.read(FileTypeDetector.MAX_HEADER_BYTES)
            if FileTypeDetector.detect(item.name, header, size)['extension_matches'] is False:
                counts['wrong_extension'] += 1
                wrong.append(row)
    old.sort(key=lambda pair: pair[0])
    folders = []
    folder_report, folder_items = empty_folders(roots, selection_id=selection_id, check=check)
    for folder, folder_item in zip(folder_report['folders'], folder_items):
        if folder['state'] == 'empty':
            folders.append({'id': folder['id'], 'name': folder['name']})
            reveal[folder_item.id] = folder_item
    link_report = symlink_links(roots, check=check, include_subfolders=options['include_subfolders'])
    links = [{'name': link['relative_path'], 'points_to': link['points_to']} for link in link_report['links']
             if link['state'] in {'broken', 'circular', 'too-many-hops'}]
    counts['empty_folders'] = len(folders)
    counts['broken_links'] = len(links)
    counts['old_total_listed'] = min(len(old), MAX_LIST_ROWS)
    return {
        'scanned': scanned,
        'counts': counts,
        'old_files': [row for _ns, row in old[:MAX_LIST_ROWS]],
        'empty_files': empty[:MAX_LIST_ROWS],
        'empty_folders': folders[:MAX_LIST_ROWS],
        'broken_links': links[:MAX_LIST_ROWS],
        'wrong_extension': wrong[:MAX_LIST_ROWS],
        'modified_between': ranged[:MAX_LIST_ROWS],
        'lists_capped': any(len(rows) > MAX_LIST_ROWS for rows in (old, empty, folders, links, wrong, ranged)),
        'skipped_links': stats.get('skipped_links', 0),
        'denied_folders': stats.get('denied_folders', 0) + folder_report['denied_folders'],
        'complete': stats.get('denied_folders', 0) == 0 and folder_report['complete'] and link_report['complete'],
    }, reveal


def _iso(nanoseconds):
    try:
        return datetime.fromtimestamp(nanoseconds / NANOSECONDS).astimezone().isoformat(timespec='seconds')
    except (OverflowError, OSError, ValueError):
        return None


def date_taken_name(item, open_file, pattern):
    """A file name (without extension) from the photo's capture time, else its modified time."""
    moment = None
    try:
        from PIL import Image
        with open_file(item) as source, Image.open(source) as image:
            exif = image.getexif()
            raw = exif.get_ifd(0x8769).get(36867) or exif.get(306)
            if raw:
                moment = datetime.strptime(str(raw)[:19], '%Y:%m:%d %H:%M:%S')
    except Exception:
        moment = None
    if moment is None:
        moment = datetime.fromtimestamp(item.signature[3] / NANOSECONDS)
    return moment.strftime('%Y-%m-%d' if pattern == 'date' else '%Y-%m-%d_%H-%M-%S')
