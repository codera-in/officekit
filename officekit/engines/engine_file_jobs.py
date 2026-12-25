"""Bounded background operations over native-authorized original files."""

import dataclasses
import hashlib
from datetime import datetime, timezone
import contextlib
import json
import os
import shutil
import stat
import sys
import tempfile
import threading
import time
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import PurePosixPath
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .engine_file_ops import FileOpsEngine
from .engine_file_selections import MAX_ENTRIES, SelectedFile, checked_path, exclusive_rename, identity, open_parent, remove_owned_file
from .engine_file_inspect import DEVELOPMENT_ONLY_KINDS, INSPECT_KINDS, FileAgeOptions, SubfolderOptions, compare_files, empty_files, empty_folders, file_age, file_info, symlink_links
from .engine_file_tools import FindFilesOptions, date_taken_name, find_files, inspect_files
from .engine_file_type import FileTypeDetector
from .engine_name_marks import settle
from .engine_rename_journal import TEMPORARY_PREFIX, sync_folder
from .engine_rename_suggest import MAX_SUGGESTIONS, RenameScan, skip_folder
from .engine_similar_images import SimilarImageEngine
from . import engine_archive_manager
from . import engine_image_batch as image_batch

CHUNK_BYTES = 1024 * 1024
MAX_OUTPUT_BYTES = 32 * 1024 ** 3
MAX_REPORT_BYTES = 32 * 1024 ** 2
MAX_RETAINED_REPORT_BYTES = 128 * 1024 ** 2
MAX_JOBS = 64
MAX_PENDING = 10
PREVIEW_TTL = 300
# A rename can be undone for the rest of the session; only the newest few are kept.
UNDO_TTL = 8 * 3600
MAX_UNDOS = 20
# How long a rename waits at the start of the process while an earlier one that was cut off is put right.
RECOVERY_WAIT_SECONDS = 30
# Files the rest of the app may have open while a rename holds its folders.
SPARE_DESCRIPTORS = 256
RENAME_CHECK_KINDS = frozenset({'rename-preview', 'rename-choices'})
# Going through suggested names takes a while, so that scan and its selection are held longer than other jobs.
REVIEW_TTL = 2 * 3600
JOB_TTL = 1800
# Find files merges only development-only scans, so it stays development-only too.
DEV_ONLY_KINDS = DEVELOPMENT_ONLY_KINDS | {'find-files'}
# Part sizes stop one byte short of 4 GB so a part can sit on a FAT32 drive.
MAX_PART_BYTES = 4 * 1024 ** 3 - 1


class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid', strict=True, populate_by_name=True)


class SelectionRequest(StrictModel):
    paths: list[str] = Field(min_length=1, max_length=10_000)
    access: Literal['read', 'read-write'] = 'read'


class OutputGrantRequest(StrictModel):
    path: str
    kind: Literal['file', 'directory']
    job_kind: str = Field(alias='jobKind')
    overwrite: bool = False


class HashOptions(StrictModel):
    algorithm: Literal['sha256', 'sha512'] = 'sha256'


class EmptyOptions(StrictModel):
    pass


class DuplicateOptions(StrictModel):
    include_subfolders: bool = Field(default=True, alias='includeSubfolders')
    match_kind: Literal['files', 'folders'] = Field(default='files', alias='matchKind')


class StorageOptions(StrictModel):
    top_n: int = Field(default=10, ge=1, le=200, alias='topN')


class SimilarOptions(StrictModel):
    threshold: int = Field(default=8, ge=0, le=64)


class RenameOptions(StrictModel):
    pattern_type: Literal['sequence', 'affix', 'casing', 'replace', 'date', 'extension'] = 'sequence'
    prefix: str = Field(default='', max_length=100)
    suffix: str = Field(default='', max_length=100)
    start_num: int = Field(default=1, ge=0, le=1_000_000)
    digits: int = Field(default=3, ge=1, le=12)
    casing: Literal['kebab', 'snake', 'camel', 'title', 'lower', 'upper'] = 'kebab'
    find_text: str = Field(default='', max_length=100)
    replace_text: str = Field(default='', max_length=100)
    date_pattern: Literal['date', 'datetime'] = 'datetime'
    new_extension: str = Field(default='', max_length=16, pattern=r'^(\.[A-Za-z0-9]{1,15})?$')


class ApplyOptions(StrictModel):
    preview_id: str = Field(alias='previewId', pattern=r'^[a-f0-9-]{36}$')


class RenameSuggestOptions(StrictModel):
    include_subfolders: bool = Field(default=True, alias='includeSubfolders')


VOLUMES = '/Volumes'


class ChosenName(StrictModel):
    file_id: str = Field(alias='fileId', pattern=r'^[a-f0-9-]{36}$')
    name: str = Field(min_length=1, max_length=255)


def drive_is_away(path):
    """True when the external drive a path is on is not connected. A deleted folder on a connected drive is not that."""
    drive = os.path.splitdrive(path)[0]
    if drive:
        return not os.path.isdir(drive + os.sep)
    inside = os.path.relpath(path, VOLUMES).split(os.sep)
    return inside[0] != os.pardir and not os.path.isdir(os.path.join(VOLUMES, inside[0]))


class RenameChoicesOptions(StrictModel):
    source_job_id: str = Field(alias='sourceJobId', pattern=r'^[a-f0-9-]{36}$')
    names: list[ChosenName] = Field(min_length=1, max_length=MAX_SUGGESTIONS)
    # Suggestions left unticked. When these names are applied, they are not suggested again.
    declined: list[Annotated[str, Field(pattern=r'^[a-f0-9-]{36}$')]] = Field(default_factory=list, max_length=MAX_SUGGESTIONS)

    @model_validator(mode='after')
    def unique_files(self):
        if len({choice.file_id for choice in self.names} | set(self.declined)) != len(self.names) + len(self.declined):
            raise ValueError('Choose each file once')
        return self


class DuplicateTrashOptions(StrictModel):
    source_job_id: str = Field(alias='sourceJobId', pattern=r'^[a-f0-9-]{36}$')
    file_ids: list[str] = Field(alias='fileIds', min_length=1, max_length=10_000)

    @model_validator(mode='after')
    def unique_files(self):
        if len(set(self.file_ids)) != len(self.file_ids):
            raise ValueError('Choose each copy once')
        for key in [self.source_job_id, *self.file_ids]:
            if str(uuid.UUID(key)) != key:
                raise ValueError('Invalid identifier')
        return self


class SplitOptions(StrictModel):
    chunk_size: int = Field(default=52_428_800, ge=1024, le=MAX_PART_BYTES, alias='chunkSize')


class ArchiveCreateOptions(StrictModel):
    format: Literal['zip'] = 'zip'


class ArchiveExtractOptions(StrictModel):
    all: bool = True
    entry_ids: list[str] = Field(default_factory=list, alias='entryIds', max_length=500)

    @model_validator(mode='after')
    def validate_entries(self):
        if self.all == bool(self.entry_ids):
            raise ValueError('Choose all entries or up to 500 selected entries')
        if len(set(self.entry_ids)) != len(self.entry_ids):
            raise ValueError('Archive entries must be unique')
        for key in self.entry_ids:
            if str(uuid.UUID(key)) != key:
                raise ValueError('Invalid archive entry identifier')
        return self


OPTION_MODELS = {'hash': HashOptions, 'file-type': EmptyOptions, 'storage': StorageOptions, 'duplicates': EmptyOptions, 'compare-folders': EmptyOptions, 'similar-images': SimilarOptions, 'rename-preview': RenameOptions, 'rename-apply': ApplyOptions, 'split': SplitOptions, 'join': EmptyOptions, 'archive-create': ArchiveCreateOptions, 'archive-extract': ArchiveExtractOptions}
OPTION_MODELS['duplicate-trash'] = DuplicateTrashOptions
OPTION_MODELS['duplicates'] = DuplicateOptions
OPTION_MODELS.update({'rename-suggest': RenameSuggestOptions, 'rename-choices': RenameChoicesOptions})
OPTION_MODELS.update({'file-info': SubfolderOptions, 'file-age': FileAgeOptions, 'empty-files': SubfolderOptions, 'compare-files': EmptyOptions, 'empty-folders': EmptyOptions, 'symlinks': SubfolderOptions})
OPTION_MODELS.update({'file-inspect': SubfolderOptions, 'find-files': FindFilesOptions, 'rename-undo': ApplyOptions})
# Resize, convert & compress (UI item 20): a preview of one photo, a size estimate and the batch itself.
OPTION_MODELS.update({'photo-details': image_batch.PhotoDetailsOptions, 'image-preview': image_batch.ImagePreviewOptions, 'image-estimate': image_batch.ImageStepsOptions, 'image-batch': image_batch.ImageStepsOptions})
MUTATING_KINDS = {'rename-apply', 'rename-undo', 'duplicate-trash'}
OUTPUT_KINDS = {'split', 'join', 'archive-create', 'archive-extract'}
# The image batch writes a new folder. With no grant it goes next to the originals; with one it goes where the person chose.
OPTIONAL_OUTPUT_KINDS = {'image-batch'}
OUTPUT_INSIDE_SELECTION = 'The output file is inside the selected folder. Choose another place to save it.'
TWO_SELECTION_KINDS = frozenset({'compare-folders', 'compare-files'})


def _is_within(path, root):
    """True when path is root or lies below it (both real, absolute paths; different drives are never within)."""
    try:
        return os.path.commonpath([path, root]) == root
    except ValueError:
        return False


class ReleaseScopeError(PermissionError):
    """A development-only operation was requested under the private-beta profile."""


class FileJobRequest(StrictModel):
    kind: Literal['hash', 'file-type', 'storage', 'duplicates', 'duplicate-trash', 'compare-folders', 'similar-images', 'rename-preview', 'rename-apply', 'split', 'join', 'archive-create', 'archive-extract', 'file-info', 'compare-files', 'file-age', 'empty-files', 'empty-folders', 'symlinks', 'file-inspect', 'find-files', 'rename-undo', 'rename-suggest', 'rename-choices', 'image-preview', 'image-estimate', 'image-batch', 'photo-details']
    selection_ids: list[str] = Field(alias='selectionIds', min_length=1, max_length=2)
    options: dict = Field(default_factory=dict)
    output_grant_id: str | None = Field(default=None, alias='outputGrantId')

    @model_validator(mode='after')
    def validate_options(self):
        for key in self.selection_ids:
            if str(uuid.UUID(key)) != key:
                raise ValueError('Invalid selection identifier')
        if len(set(self.selection_ids)) != len(self.selection_ids):
            raise ValueError('Selections must be unique')
        if len(self.selection_ids) != (2 if self.kind in TWO_SELECTION_KINDS else 1):
            raise ValueError('Invalid number of selections for operation')
        self.options = OPTION_MODELS[self.kind].model_validate(self.options).model_dump()
        if self.kind not in OPTIONAL_OUTPUT_KINDS and (self.kind in OUTPUT_KINDS) != (self.output_grant_id is not None):
            raise ValueError('This operation requires its own output grant')
        return self


class Cancelled(Exception):
    pass


@dataclass
class Job:
    request: FileJobRequest
    state: str = 'queued'
    progress: int = 0
    total: int | None = None
    phase: str = 'Queued'
    insights: dict = field(default_factory=dict)
    result: dict | None = None
    error: str | None = None
    cancel: threading.Event = field(default_factory=threading.Event)
    expires: float = 0
    mutation: bool = False
    result_bytes: int = 0
    duplicate_groups: list = field(default_factory=list)
    reveal_items: dict = field(default_factory=dict)
    rename_items: dict = field(default_factory=dict)


class FileJobStore:
    def __init__(self, selections, clock=time.monotonic, trash=None, *, release_profile, journal=None):
        # Required: the private-beta exclusion must not depend on a caller remembering an argument (ARCH-3).
        self.selections = selections
        self.clock = clock
        self.trash = trash
        self.release_profile = release_profile
        # Where a rename is written down. Without it an undo lives in memory only.
        self.journal = journal
        self.jobs = {}
        self.previews = {}
        self.lock = threading.RLock()
        self.executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix='officekit-files')

    def _drop_old_checks(self, request):
        """Names are checked again after every edit, so only the newest finished check is kept (its result may still be
        on its way to the page). Otherwise a long review fills the queue and blocks every file tool."""
        finished = [key for key, job in self.jobs.items()
                    if job.request.kind == request.kind and job.request.selection_ids == request.selection_ids and job.state not in {'queued', 'running'}]
        for key in finished[:-1]:
            result = self.jobs.pop(key).result
            if isinstance(result, dict):
                self.previews.pop(result.get('previewId'), None)

    def submit(self, request):
        if not isinstance(request, FileJobRequest):
            request = FileJobRequest.model_validate(request)
        if request.kind in DEV_ONLY_KINDS and self.release_profile == 'private-beta':
            raise ReleaseScopeError('This operation is not available in the OfficeKit private beta.')
        with self.lock:
            self.jobs = {key: job for key, job in self.jobs.items() if job.state in {'queued', 'running'} or job.expires > self.clock()}
            self.previews = {key: preview for key, preview in self.previews.items() if preview['expires'] > self.clock()}
            if request.kind in RENAME_CHECK_KINDS:
                self._drop_old_checks(request)
            if request.kind == 'rename-undo':
                self._restore_undo(request.options['preview_id'], request.selection_ids[0])
            if sum(job.state in {'queued', 'running'} for job in self.jobs.values()) >= MAX_PENDING:
                raise RuntimeError('File job queue is full')
            for existing in self.jobs.values():
                if existing.state in {'queued', 'running'} and MUTATING_KINDS.intersection({existing.request.kind, request.kind}):
                    old_roots = [root[0] for key in existing.request.selection_ids for root in self.selections.get(key).roots]
                    new_roots = [root[0] for key in request.selection_ids for root in self.selections.get(key).roots]
                    if any(first == second or first.startswith(second + os.sep) or second.startswith(first + os.sep) for first in old_roots for second in new_roots):
                        raise FileExistsError('Selection is busy; wait for its current operation')
            for key in request.selection_ids:
                self.selections.get(key, write=request.kind in MUTATING_KINDS)
            if request.kind == 'duplicate-trash':
                source = self._get(request.options['source_job_id'])
                if source.state != 'ready' or source.request.kind != 'duplicates' or source.request.selection_ids != request.selection_ids or not source.duplicate_groups:
                    raise FileExistsError('Run duplicate search again before moving copies')
                selected = set(request.options['file_ids'])
                known = {item.id for group in source.duplicate_groups for item in group}
                if not selected <= known or any(all(item.id in selected for item in group) for group in source.duplicate_groups):
                    raise ValueError('Keep at least one file in every duplicate group')
            if request.kind == 'rename-choices':
                source = self._get(request.options['source_job_id'])
                if source.state != 'ready' or source.request.kind != 'rename-suggest' or source.request.selection_ids != request.selection_ids:
                    raise FileExistsError('Read the files again before renaming')
                if any(file_id not in source.rename_items for file_id in [*(choice['file_id'] for choice in request.options['names']), *request.options['declined']]):
                    raise ValueError('Choose files from the suggestions')
            if request.kind in {'rename-apply', 'rename-undo'}:
                preview = self.previews.get(request.options['preview_id'])
                if not preview or preview['selection'] != request.selection_ids[0] or bool(preview.get('undo')) != (request.kind == 'rename-undo'):
                    raise FileExistsError('Rename preview is stale' if request.kind == 'rename-apply' else 'This rename can no longer be undone')
                if preview.get('clashes'):
                    raise FileExistsError('Fix the name clashes before renaming')
            grant = self.selections.consume_output(request.output_grant_id, request.kind) if request.output_grant_id else None
            for key in request.selection_ids:
                self.selections.pin(key)
            # Finished work never blocks new work: the oldest result goes first (jobs are kept in the order they came).
            while len(self.jobs) >= MAX_JOBS:
                self.jobs.pop(next(name for name, old in self.jobs.items() if old.state not in {'queued', 'running'}))
            key = str(uuid.uuid4())
            job = Job(request)
            if request.kind == 'duplicate-trash':
                job.duplicate_groups = source.duplicate_groups
            elif request.kind == 'rename-choices':
                job.rename_items = source.rename_items
            self.jobs[key] = job
            self.executor.submit(self._run, job, grant)
            return {'id': key, 'state': 'queued'}

    def _restore_undo(self, key, selection_id):
        """An undo outlives the process that did the rename."""
        saved = self.journal.undo(key) if self.journal and key not in self.previews else None
        if saved and saved[0] == selection_id:
            _, selection, mapping, seconds = saved
            self.selections.restore(selection_id, selection, seconds)
            self.previews[key] = {'selection': selection_id, 'mapping': mapping, 'clashes': 0, 'undo': True, 'saved': True, 'expires': self.clock() + seconds}

    def holds(self):
        """A finished job holds too: the page reads its result in parts, and later jobs and Show in Finder use it."""
        with self.lock:
            now = self.clock()
            held = []
            for job in self.jobs.values():
                if job.state in {'queued', 'running'}:
                    held.append(('file-job', None))
                elif job.result is not None and job.expires > now:
                    held.append(('file-job', job.expires - now))
            for preview in self.previews.values():
                if preview['expires'] > now and not preview.get('saved'):
                    held.append(('rename-undo' if preview.get('undo') else 'file-job', preview['expires'] - now))
            return held

    def status(self, key):
        with self.lock:
            job = self._get(key)
            return {'id': key, 'state': job.state, 'kind': job.request.kind, 'progress': job.progress,
                    'total': job.total, 'phase': job.phase, 'insights': dict(job.insights),
                    'error': job.error, 'resultRef': key if job.result is not None else None}

    def _get(self, key):
        job = self.jobs.get(key)
        if not job or (job.state not in {'queued', 'running'} and job.expires <= self.clock()):
            raise FileNotFoundError('File job is unavailable')
        return job

    def cancel(self, key):
        with self.lock:
            job = self._get(key)
            if job.state not in {'queued', 'running'} or job.mutation:
                raise FileExistsError('Job cannot be cancelled at this stage')
            job.cancel.set()
            return {'id': key, 'state': job.state, 'cancellationRequested': True}

    @staticmethod
    def _duplicate_insights(groups):
        return {'duplicateGroups': len(groups),
                'extraCopies': sum(len(group) - 1 for group in groups),
                'potentialRecoveryBytes': sum((len(group) - 1) * group[0].signature[2] for group in groups),
                'inspectionOnly': False}

    def revoke_selection(self, key):
        with self.lock:
            related = [job for job in self.jobs.values() if key in job.request.selection_ids and job.state in {'queued', 'running'}]
            if any(job.mutation for job in related):
                raise FileExistsError('Selection has an active mutation; wait for completion')
            self.selections.revoke(key)
            for job in related:
                job.cancel.set()

    def result(self, key, offset=0, limit=200):
        with self.lock:
            job = self._get(key)
            if job.state != 'ready' and not (job.state == 'failed' and job.result is not None):
                raise FileExistsError('Result is not ready')
            if type(offset) is not int or offset < 0 or type(limit) is not int or not 1 <= limit <= 200:
                raise ValueError('Invalid result pagination')
            result = dict(job.result)
            for field_name, values in result.items():
                if isinstance(values, list):
                    result[field_name] = values[offset:offset + limit]
            return {**result, 'offset': offset, 'hasMore': any(isinstance(value, list) and len(value) > offset + limit for value in job.result.values())}

    def export(self, key):
        with self.lock:
            job = self._get(key)
            if job.state != 'ready' and not (job.state == 'failed' and job.result is not None):
                raise FileExistsError('Result is not ready')
            return json.dumps(job.result, ensure_ascii=False).encode('utf-8')

    def _check(self, job):
        if job.cancel.is_set():
            raise Cancelled()
        for key in job.request.selection_ids:
            self.selections.get(key)

    def _begin_mutation(self, job):
        with self.lock:
            self._check(job)
            job.mutation = True

    def _retain_result(self, job, result):
        encoded_size = len(json.dumps(result, ensure_ascii=False).encode('utf-8'))
        if encoded_size > min(MAX_REPORT_BYTES, MAX_RETAINED_REPORT_BYTES):
            raise ValueError('Result exceeds report retention limit')
        with self.lock:
            self.jobs = {key: value for key, value in self.jobs.items() if value is job or value.state in {'queued', 'running'} or value.expires > self.clock()}
            retained = sum(value.result_bytes for value in self.jobs.values() if value is not job)
            for key, previous in sorted(self.jobs.items(), key=lambda pair: pair[1].expires):
                if retained + encoded_size <= MAX_RETAINED_REPORT_BYTES:
                    break
                if previous is not job and previous.state not in {'queued', 'running'}:
                    retained -= previous.result_bytes
                    del self.jobs[key]
            job.result = result
            job.result_bytes = encoded_size

    def _run(self, job, grant):
        try:
            job.state = 'running'
            job.phase = 'Preparing operation'
            self._check(job)
            result = self._compute(job, grant)
            self._retain_result(job, result)
            # First, or the finished job counts as out of date for a moment.
            job.expires = self.clock() + JOB_TTL
            job.state = 'ready'
            job.phase = 'Complete'
            if job.request.kind == 'duplicates' and job.request.options.get('match_kind') != 'folders':
                job.insights = self._duplicate_insights(job.duplicate_groups)
            elif job.request.kind == 'duplicate-trash':
                moved = [item for item in result.get('items', []) if item.get('state') == 'trashed']
                selected = {item.id: item for group in job.duplicate_groups for item in group}
                moved_bytes = sum(selected[item['id']].signature[2] for item in moved if item['id'] in selected)
                job.insights = {'copiesMovedToTrash': len(moved), 'movedBytes': moved_bytes}
                job.phase = 'Moved to Trash'
        except Cancelled:
            job.state = 'cancelled'
            job.phase = 'Cancelled'
        except PermissionError:
            job.duplicate_groups = []
            job.error = 'Permission denied. OfficeKit needs access to this folder. Grant access in macOS System Settings.'
            job.state = 'failed'
            job.phase = 'Permission required'
        except ValueError as exc:
            job.duplicate_groups = []
            job.error = str(exc)
            job.state = 'failed'
            job.phase = 'Could not complete'
        except FileExistsError as exc:
            job.duplicate_groups = []
            job.error = str(exc) or 'A file or folder already exists with that name.'
            job.state = 'failed'
            job.phase = 'Could not complete'
        except FileNotFoundError as exc:
            job.duplicate_groups = []
            job.error = str(exc) or 'Selected file or folder was moved or is no longer available.'
            job.state = 'failed'
            job.phase = 'Could not complete'
        except (zipfile.BadZipFile, zipfile.LargeZipFile) as exc:
            job.duplicate_groups = []
            job.error = f'Archive error: {exc}'
            job.state = 'failed'
            job.phase = 'Could not complete'
        except OSError as exc:
            job.duplicate_groups = []
            if 'permission' in str(exc).lower() or getattr(exc, 'errno', None) in (1, 13):
                job.error = 'Permission denied. OfficeKit needs access to this folder. Grant access in macOS System Settings.'
                job.phase = 'Permission required'
            else:
                job.error = f'Filesystem error: {exc.strerror or exc}'
                job.phase = 'Could not complete'
            job.state = 'failed'
        except Exception as exc:
            job.duplicate_groups = []
            job.error = str(exc) if str(exc) else 'Operation failed. Check permissions, unchanged inputs, selection limits and destination availability.'
            job.state = 'failed'
            job.phase = 'Could not complete'
        finally:
            if job.request.kind == 'duplicate-trash':
                job.duplicate_groups = []
            job.expires = self.clock() + (REVIEW_TTL if job.request.kind == 'rename-suggest' else JOB_TTL)
            for key in job.request.selection_ids:
                self.selections.unpin(key)

    # ------------------------------------------------------------------ Resize, convert & compress (UI item 20)
    def _image_items(self, job):
        """The supported images of the selection, in a stable order, and how many other files were left out."""
        items, other = [], 0
        for item in self._files(job):
            if image_batch.is_supported(item.name):
                items.append(item)
            else:
                other += 1
        if not items:
            raise ValueError('No supported images found in the selection.')
        if len(items) > image_batch.MAX_ITEMS:
            raise ValueError(f'Too many images ({len(items)}). Choose at most {image_batch.MAX_ITEMS}.')
        items.sort(key=lambda item: item.name.casefold())
        return items, other

    def _image_bytes(self, item):
        """Read one image fully within its size limit. The selection checks the file did not change while it was read."""
        limit = image_batch.size_limit(item.name)
        with self.selections.open_file(item) as source:
            content = source.read(limit + 1)
        if len(content) > limit:
            raise ValueError('This image is larger than the supported limit.')
        return content

    def _image_preview(self, job):
        options = job.request.options
        key = job.request.selection_ids[0]
        item = self.selections.find_file(key, options['file_id'])
        if not image_batch.is_supported(item.name):
            raise ValueError('Choose an image to preview.')
        job.phase = 'Rendering the preview'
        try:
            result = image_batch.preview(item.name, self._image_bytes(item), image_batch.plan_steps(options['steps']))
        except Exception as error:
            raise ValueError(image_batch.public_error(error)) from None
        return {**result, 'complete': True}

    def _image_estimate(self, job):
        items, _other = self._image_items(job)
        plan = image_batch.plan_steps(job.request.options['steps'])
        total = sum(item.signature[2] for item in items)
        samples = []
        job.phase = 'Measuring a few photos'
        for index in image_batch.sample_indexes(len(items)):
            self._check(job)
            item = items[index]
            try:
                content = self._image_bytes(item)
                samples.append((len(content), len(image_batch.render(item.name, content, plan).content)))
            except Exception:
                continue
        if not samples:
            raise ValueError('No photo could be read to estimate the size.')
        report = {'photo_count': len(items), 'total_bytes': total, 'estimated_bytes': image_batch.estimate_total(samples, total),
                  'sampled': len(samples), 'complete': True}
        if [step['type'] for step in job.request.options['steps']] == ['strip']:
            held, unread = self._count_with_details(job, items)
            # A photo that could not be read may hold details, so "none" is never said about it.
            if held or not unread:
                report['with_details'] = held
        return report

    def _count_with_details(self, job, items):
        """How many photos carry details to remove, so a copy that would change nothing is never offered."""
        job.phase = 'Looking for location and camera details'
        held = unread = 0
        for item in items:
            self._check(job)
            try:
                held += bool(image_batch.hidden_details(image_batch.readable_bytes(item.name, self._image_bytes(item))))
            except Exception:
                unread += 1
        return held, unread

    def _image_target(self, job, grant, plan):
        """(parent folder, new folder name). A grant is where the person chose; otherwise next to the originals."""
        if grant is not None:
            if grant.kind != 'directory' or grant.destination_identity is not None:
                raise ValueError('Output destination kind mismatch')
            self._refuse_output_inside_selected_folder(job, grant)
            return os.path.dirname(grant.path), os.path.basename(grant.path)
        path, _root_id, directory = self.selections.get(job.request.selection_ids[0]).roots[0]
        if directory:
            parent, base = os.path.dirname(path), os.path.basename(path)
        else:
            parent = os.path.dirname(path)
            base = os.path.basename(parent)
        base = base or 'Images'
        stem = f"{base} ({'smaller' if plan.shrinks else 'edited'})"
        for number in range(1, 1000):
            name = stem if number == 1 else f'{stem} {number}'
            if not os.path.lexists(os.path.join(parent, name)):
                return parent, name
        raise FileExistsError('A folder for the new copies already exists. Choose another place.')

    @staticmethod
    def _image_output_name(source_name, extension, used):
        stem = os.path.splitext(os.path.basename(source_name))[0]
        stem = ''.join(character for character in stem if character.isalnum() or character in ' ._-').strip(' .')[:100] or 'image'
        candidate, number = f'{stem}.{extension}', 2
        while candidate.casefold() in used:
            candidate = f'{stem} ({number}).{extension}'
            number += 1
        used.add(candidate.casefold())
        return candidate

    def _image_batch(self, job, grant):
        steps = job.request.options['steps']
        if not steps:
            raise ValueError('Add at least one step.')
        plan = image_batch.plan_steps(steps)
        items, other = self._image_items(job)
        parent, name = self._image_target(job, grant, plan)
        job.total, job.progress, job.phase = len(items), 0, 'Saving copies'
        if os.path.sep in name or name in {'', '.', '..'} or '\x00' in name:
            raise ValueError('Choose a valid output folder name')
        written, skipped, used = [], [], set()
        total_in = total_out = 0
        windows = os.name == 'nt'
        with open_parent(os.path.join(parent, name)) as parent_fd:
            if grant is not None and parent_fd is not None:
                parent_stat = os.fstat(parent_fd)
                if (parent_stat.st_dev, parent_stat.st_ino) != grant.parent_identity:
                    raise FileExistsError('Output parent changed')
            temporary = '.officekit-output-' + str(uuid.uuid4())
            stage_fd = None
            if windows or parent_fd is None:
                stage_path = tempfile.mkdtemp(prefix='.officekit-output-', dir=parent)
            else:
                os.mkdir(temporary, 0o755, dir_fd=parent_fd)
                stage_fd = os.open(temporary, os.O_RDONLY | os.O_DIRECTORY | getattr(os, 'O_NOFOLLOW', 0), dir_fd=parent_fd)
            published = False
            try:
                budget_total = 0
                for item in items:
                    self._check(job)
                    job.progress += 1
                    try:
                        content = self._image_bytes(item)
                        rendition = image_batch.render(item.name, content, plan)
                    except Cancelled:
                        raise
                    except Exception as error:
                        skipped.append({'name': os.path.basename(item.name), 'reason': image_batch.public_error(error)})
                        continue
                    budget_total += len(rendition.content)
                    if budget_total > MAX_OUTPUT_BYTES:
                        raise ValueError('Output exceeds 32 GB limit')
                    out_name = self._image_output_name(item.name, rendition.extension, used)
                    if stage_fd is not None:
                        descriptor = os.open(out_name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0), 0o644, dir_fd=stage_fd)
                        with os.fdopen(descriptor, 'wb') as output:
                            output.write(rendition.content)
                            output.flush()
                            os.fsync(output.fileno())
                    else:
                        with open(os.path.join(stage_path, out_name), 'xb') as output:
                            output.write(rendition.content)
                    total_in += len(content)
                    total_out += len(rendition.content)
                    written.append({'name': out_name, 'source': os.path.basename(item.name), 'in_bytes': len(content), 'out_bytes': len(rendition.content),
                                    'width': rendition.width, 'height': rendition.height,
                                    **({'removed': self._removed_details(item.name, content, rendition.content)} if plan.strip_metadata else {})})
                if not written:
                    raise ValueError('None of the selected images could be processed.')
                self._check(job)
                if grant is not None:
                    self.selections.validate_output(grant)
                self._begin_mutation(job)
                if stage_fd is not None:
                    exclusive_rename(temporary, name, parent_fd)
                else:
                    os.rename(stage_path, os.path.join(parent, name))
                published = True
            finally:
                if not published:
                    if stage_fd is not None:
                        for entry in os.listdir(stage_fd):
                            with contextlib.suppress(OSError):
                                os.unlink(entry, dir_fd=stage_fd)
                        with contextlib.suppress(OSError):
                            os.rmdir(temporary, dir_fd=parent_fd)
                    else:
                        shutil.rmtree(stage_path, ignore_errors=True)
                if stage_fd is not None:
                    os.close(stage_fd)
        path = os.path.join(parent, name)
        folder = SelectedFile(job.request.selection_ids[0], parent, path, name, identity(os.lstat(path)))
        job.reveal_items[folder.id] = folder
        return {'saved': True, 'displayName': name, 'folder_id': folder.id, 'count': len(written), 'size_bytes': total_out, 'total_in_bytes': total_in,
                'files': written, 'skipped': skipped, 'left_out': other, 'complete': not skipped}

    @staticmethod
    def _removed_details(name, content, saved):
        """The kinds of hidden detail that were in the original and are not in the copy."""
        try:
            left = {row['kind'] for row in image_batch.hidden_details(saved)}
            found = image_batch.hidden_details(image_batch.readable_bytes(name, content))
        except Exception:
            return []
        return [row['kind'] for row in found if row['kind'] not in left]

    def _files(self, job, key=None):
        for item in self.selections.iter_files(key or job.request.selection_ids[0],
                                               include_subfolders=job.request.options.get('include_subfolders', True)):
            self._check(job)
            if job.request.kind == 'duplicates' and job.phase == 'Counting selected files':
                job.progress += 1
            yield item

    def _inspect_files(self, job, key, stats, include_subfolders):
        for item in self.selections.iter_files(key, include_subfolders=include_subfolders, stats=stats):
            self._check(job)
            job.progress += 1
            job.reveal_items[item.id] = item
            yield item

    def _single_file(self, key):
        selection = self.selections.get(key)
        if len(selection.roots) != 1 or selection.roots[0][2]:
            raise ValueError('Choose two single files to compare')
        items = list(self.selections.iter_files(key))
        if len(items) != 1:
            raise ValueError('Choose two single files to compare')
        return items[0]

    def _inspect(self, job):
        kind, options = job.request.kind, job.request.options

        def check():
            self._check(job)

        if kind == 'compare-files':
            first = self._single_file(job.request.selection_ids[0])
            second = self._single_file(job.request.selection_ids[1])
            return compare_files(first, second, check=check, open_file=self.selections.open_file)
        if kind == 'empty-folders':
            key = job.request.selection_ids[0]
            result, items = empty_folders(self.selections.get(key).roots, selection_id=key, check=check)
            job.reveal_items = {item.id: item for item in items}
            return result
        if kind == 'symlinks':
            roots = self.selections.get(job.request.selection_ids[0]).roots
            return symlink_links(roots, check=check, include_subfolders=options['include_subfolders'])
        stats = {}
        items = self._inspect_files(job, job.request.selection_ids[0], stats, options['include_subfolders'])
        if kind == 'file-info':
            return file_info(items, stats, check=check, dates=self._file_dates)
        if kind == 'file-age':
            return file_age(items, stats, options=options, check=check, dates=self._file_dates)
        return empty_files(items, stats, check=check, dates=self._file_dates)

    def reveal_path(self, key, item_id):
        with self.lock:
            job = self._get(key)
            self._check(job)
            if job.state != 'ready' or item_id not in job.reveal_items:
                raise FileNotFoundError('Scanned item is unavailable')
            item = job.reveal_items[item_id]
            selection = self.selections.get(item.selection_id)
            for root, root_id, _ in selection.roots:
                if identity(os.lstat(checked_path(root)))[:2] != root_id:
                    raise FileExistsError('Selected root changed')
            checked_path(item.path)
            if identity(os.lstat(item.path)) != item.signature:
                raise FileExistsError('Scanned item changed')
            return item.path

    def _duplicate_folders(self, job):
        job.phase = 'Scanning folder contents'
        selection_id = job.request.selection_ids[0]
        selection = self.selections.get(selection_id)
        trees, order, pending = {}, [], []
        for index, (root, root_identity, directory) in enumerate(selection.roots):
            if not directory or identity(os.lstat(checked_path(root)))[:2] != root_identity:
                raise ValueError('Choose unchanged folders for folder matching')
            pending.append((root, root, index))
        count = files_scanned = skipped = links = 0
        scanned_files = []
        while pending:
            self._check(job)
            path, root, index = pending.pop()
            if path in trees:
                continue
            signature = identity(os.lstat(checked_path(path)))
            relative = os.path.relpath(path, root).replace(os.sep, '/')
            name = f'{index + 1}/{relative}' if len(selection.roots) > 1 else relative
            item = SelectedFile(selection_id, root, path, name, signature)
            node = {'item': item, 'parts': [], 'children': [], 'size': 0, 'files': 0, 'valid': True}
            trees[path] = node
            order.append(path)
            try:
                with os.scandir(path) as iterator:
                    for entry in iterator:
                        self._check(job)
                        count += 1
                        if count > MAX_ENTRIES:
                            raise ValueError('Selection exceeds scan entry limit')
                        value = entry.stat(follow_symlinks=False)
                        if stat.S_ISDIR(value.st_mode):
                            node['children'].append((entry.name, entry.path))
                            pending.append((entry.path, root, index))
                        elif stat.S_ISREG(value.st_mode):
                            file = SelectedFile(selection_id, root, entry.path, name + '/' + entry.name, identity(value))
                            node['parts'].append(('file', entry.name, self._digest(file, job)))
                            scanned_files.append(file)
                            node['size'] += value.st_size
                            node['files'] += 1
                            files_scanned += 1
                            job.progress += 1
                        else:
                            # A skipped link/special entry prevents an exact-folder claim
                            # for this folder and its ancestors, rather than being ignored.
                            node['valid'] = False
                            skipped += 1
                            links += int(stat.S_ISLNK(value.st_mode))
            except PermissionError:
                if path == root:
                    raise
                node['valid'] = False
                skipped += 1
        for file in scanned_files:
            self._check(job)
            with self.selections.open_file(file):
                pass
        matches = {}
        for path in sorted(order, key=lambda value: value.count(os.sep), reverse=True):
            self._check(job)
            node = trees[path]
            if identity(os.lstat(checked_path(path))) != node['item'].signature:
                raise FileExistsError('Folder changed during scan')
            for name, child_path in node['children']:
                child = trees[child_path]
                node['valid'] = node['valid'] and child['valid']
                node['parts'].append(('directory', name, child['digest']))
                node['size'] += child['size']
                node['files'] += child['files']
            node['digest'] = hashlib.sha256(json.dumps(sorted(node['parts']), ensure_ascii=True).encode()).hexdigest()
            if node['valid']:
                matches.setdefault(node['digest'], []).append(node)
        groups = []
        for digest, nodes in matches.items():
            if len(nodes) < 2:
                continue
            entries = []
            for node in sorted(nodes, key=lambda value: value['item'].name):
                item = node['item']
                job.reveal_items[item.id] = item
                entries.append({'id': item.id, 'name': item.name, 'display_name': os.path.basename(item.path),
                                'full_path': item.path, 'file_count': node['files'], **self._file_dates(item)})
            groups.append({'hash': digest, 'size_bytes': nodes[0]['size'], 'files': [entry['name'] for entry in entries], 'entries': entries})
        job.insights = {'duplicateGroups': len(groups),
                        'extraCopies': sum(max(0, len(group['entries']) - 1) for group in groups),
                        'potentialRecoveryBytes': 0,
                        'matchedFolderBytes': sum((len(nodes) - 1) * nodes[0]['size'] for nodes in matches.values() if len(nodes) > 1),
                        'inspectionOnly': True}
        job.total = files_scanned
        return {'groups': groups, 'match_kind': 'folders', 'include_subfolders': True,
                'files_scanned': files_scanned, 'folders_scanned': len(trees), 'skipped_links': links, 'skipped_entries': skipped,
                'complete': skipped == 0, 'trash_supported': False}

    @staticmethod
    def _file_dates(item):
        def iso(nanoseconds):
            if nanoseconds is None:
                return None
            try:
                return datetime.fromtimestamp(nanoseconds / 1_000_000_000, timezone.utc).isoformat(timespec='seconds').replace('+00:00', 'Z')
            except (OverflowError, OSError, ValueError):
                return None

        return {'created_at': iso(item.signature[5] if len(item.signature) > 5 else None),
                'modified_at': iso(item.signature[3])}

    def _digest(self, item, job, algorithm='sha256'):
        digest = hashlib.new(algorithm)
        with self.selections.open_file(item) as source:
            while chunk := source.read(CHUNK_BYTES):
                self._check(job)
                digest.update(chunk)
        return digest.hexdigest()

    def _compute(self, job, grant):
        kind, options = job.request.kind, job.request.options
        if kind == 'hash':
            rows = []
            total = 0
            for item in self._files(job):
                rows.append({'id': item.id, 'name': item.name, 'size_bytes': item.signature[2], 'digest': self._digest(item, job, options['algorithm'])})
                total += item.signature[2]
                job.progress += 1
            return {'algorithm': options['algorithm'], 'files': rows, 'total_files': len(rows), 'total_bytes': total, 'complete': True}
        if kind == 'file-type':
            rows = []
            for item in self._files(job):
                with self.selections.open_file(item) as source:
                    rows.append(FileTypeDetector.detect(item.name, source.read(FileTypeDetector.MAX_HEADER_BYTES), item.signature[2]))
            return {'files': rows, 'total_files': len(rows), 'complete': True}
        if kind == 'storage':
            largest = []
            total = count = 0
            for item in self._files(job):
                total += item.signature[2]
                count += 1
                largest.append({'name': item.name, 'size_bytes': item.signature[2], **self._file_dates(item)})
                largest.sort(key=lambda row: (-row['size_bytes'], row['name']))
                del largest[options['top_n']:]
            return {'total_files': count, 'total_size_bytes': total, 'largest_files': largest, 'complete': True}
        if kind == 'duplicates':
            if options['match_kind'] == 'folders':
                return self._duplicate_folders(job)
            job.phase = 'Counting selected files'
            items = list(self._files(job))
            job.total = len(items)
            job.progress = 0
            job.phase = 'Comparing file contents'
            sizes = {}
            for item in items:
                sizes.setdefault(item.signature[2], []).append(item)
            candidate_items = [item for same_size in sizes.values() if len(same_size) > 1 for item in same_size]
            job.progress = len(items) - len(candidate_items)
            digests = {}
            for size, items in sizes.items():
                if len(items) > 1:
                    for item in items:
                        digest = self._digest(item, job)
                        matches = digests.setdefault((size, digest), [])
                        matches.append(item)
                        job.progress += 1
                        groups_so_far = [group for group in digests.values() if len(group) > 1]
                        job.insights = {'duplicateGroups': len(groups_so_far),
                                        'extraCopies': sum(len(group) - 1 for group in groups_so_far),
                                        'potentialRecoveryBytes': sum((len(group) - 1) * group[0].signature[2] for group in groups_so_far)}
            keeper_order = lambda item: (len(os.path.basename(item.path)), item.name.casefold(), item.name)
            job.duplicate_groups = [tuple(sorted(items, key=keeper_order)) for items in digests.values() if len(items) > 1]
            job.reveal_items = {item.id: item for group in job.duplicate_groups for item in group}
            groups = [{'hash': digest, 'size_bytes': size, 'files': sorted(item.name for item in items),
                       'entries': [{'id': item.id, 'name': item.name, 'full_path': item.path, **self._file_dates(item)} for item in sorted(items, key=keeper_order)]}
                      for (size, digest), items in digests.items() if len(items) > 1]
            return {'groups': groups, 'files_scanned': sum(len(items) for items in sizes.values()), 'complete': True,
                    'include_subfolders': options['include_subfolders'], 'match_kind': 'files',
                    'trash_supported': sys.platform == 'darwin' or self.trash is not None}
        if kind == 'duplicate-trash':
            selected = set(options['file_ids'])
            plans = []
            for group in job.duplicate_groups:
                copies = [item for item in group if item.id in selected]
                if not copies:
                    continue
                keeper = next(item for item in group if item.id not in selected)
                digest = self._digest(keeper, job)
                for item in copies:
                    if self._digest(item, job) != digest:
                        raise FileExistsError('Duplicate content changed; scan again')
                    plans.append((keeper, item))
            mover = self.trash
            if mover is None:
                if sys.platform != 'darwin':
                    raise ValueError('Moving duplicate copies to Trash requires macOS')
                from .engine_storage_cleaner import storage_cleaner
                mover = storage_cleaner._trash
            self._begin_mutation(job)
            outcomes = []
            for keeper, item in plans:
                try:
                    # Recheck the retained file and candidate immediately before
                    # the identity-checked, reversible Trash move.
                    if self._digest(keeper, job) != self._digest(item, job):
                        raise FileExistsError('Duplicate content changed')
                    # A mover returns False when the move happened but its restore record could not be kept.
                    recorded = mover(item.path, item.signature)
                    outcomes.append({'id': item.id, 'name': item.name, 'state': 'trashed', 'restorable': recorded is not False})
                except Exception:
                    # Preserve earlier move outcomes even when a native service
                    # times out or becomes unavailable partway through a batch.
                    outcomes.append({'id': item.id, 'name': item.name, 'state': 'failed', 'message': 'File changed, is in use, or could not be moved. Rescan before retrying.'})
                job.progress += 1
            # A cleanup consumes its selection: individual file roots may now
            # be in Trash, and a subsequent search needs fresh picker authority.
            self.selections.revoke(job.request.selection_ids[0])
            return {'items': outcomes, 'moved_count': sum(item['state'] == 'trashed' for item in outcomes),
                    'complete': all(item['state'] == 'trashed' for item in outcomes)}
        if kind == 'compare-folders':
            sides = []
            for key in job.request.selection_ids:
                side = {}
                for item in self._files(job, key):
                    side[item.name] = (item.signature[2], self._digest(item, job), self._file_dates(item)['modified_at'])
                sides.append(side)
            left, right = sides

            def describe(side, name):
                return None if name not in side else {'size_bytes': side[name][0], 'modified_at': side[name][2]}

            rows = [{'name': name, 'status': 'only-left' if name not in right else 'only-right' if name not in left else 'equal' if left[name][:2] == right[name][:2] else 'different',
                     'left': describe(left, name), 'right': describe(right, name)} for name in sorted(left.keys() | right.keys())]
            return {'files': rows, 'complete': True, 'counts': {status: sum(row['status'] == status for row in rows) for status in ('different', 'only-left', 'only-right', 'equal')}}
        if kind == 'similar-images':
            supported_exts = SimilarImageEngine.SUPPORTED_EXTENSIONS | SimilarImageEngine.MACOS_HEIC_EXTENSIONS
            all_files = list(self._files(job))
            items = [item for item in all_files if os.path.splitext(item.name)[1].lower() in supported_exts]
            if not items and all_files and len(all_files) <= SimilarImageEngine.MAX_FILES:
                items = all_files
            if len(items) > SimilarImageEngine.MAX_FILES:
                raise ValueError(f'Too many selected images ({len(items)}). Maximum is {SimilarImageEngine.MAX_FILES}.')
            if not items:
                raise ValueError('No supported images found in the selected folder.')
            from PIL import Image, ImageOps
            hashes, errors = [], []
            capture_times = {}
            pixels = 0
            job.phase = 'Reading images'
            job.total = len(items)
            job.progress = 0
            for item in items:
                self._check(job)
                job.progress += 1
                # File modified time stands in when a picture carries no EXIF capture time.
                capture_times[item.name] = item.signature[3] / 1_000_000_000
                try:
                    with self.selections.open_file(item) as source, Image.open(source) as image:
                        work = image.width * image.height
                        pixels += work
                        if work > SimilarImageEngine.MAX_PIXELS or pixels > SimilarImageEngine.MAX_TOTAL_PIXELS:
                            raise ValueError('Image scan exceeds pixel limits')
                        taken = SimilarImageEngine.capture_time(image)
                        if taken is not None:
                            capture_times[item.name] = taken
                        if image.format == 'JPEG':
                            # Let the decoder shrink large photos while reading; the hash only needs 32x32.
                            image.draft('RGB', (256, 256))
                        image.seek(0)
                        normalized = ImageOps.exif_transpose(image)
                        if normalized.mode in {'RGBA', 'LA'} or (normalized.mode == 'P' and 'transparency' in normalized.info):
                            rgba = normalized.convert('RGBA')
                            normalized = Image.alpha_composite(Image.new('RGBA', rgba.size, 'white'), rgba)
                        luma = normalized.convert('L').resize((32, 32), Image.Resampling.LANCZOS)
                        hashes.append((item.name, SimilarImageEngine._perceptual_fingerprint(luma.tobytes())))
                except (OSError, ValueError):
                    errors.append({'name': item.name, 'message': 'Image could not be decoded within the scan limits'})
            job.phase = 'Grouping similar images'
            return {**SimilarImageEngine.group_hashes(hashes, options['threshold'], capture_times, lambda: self._check(job)), 'scanned_images': len(hashes), 'errors': errors, 'complete': not errors, 'method': 'dct-perceptual-hash'}
        if kind in INSPECT_KINDS:
            return self._inspect(job)
        if kind == 'file-inspect':
            stats = {}
            items = self._inspect_files(job, job.request.selection_ids[0], stats, options['include_subfolders'])
            return inspect_files(items, stats, check=lambda: self._check(job), open_file=self.selections.open_file, dates=self._file_dates)
        if kind == 'find-files':
            key = job.request.selection_ids[0]
            roots = self.selections.get(key).roots
            if any(not directory for _root, _root_id, directory in roots):
                raise ValueError('Choose a folder to search')
            stats = {}
            items = self._inspect_files(job, key, stats, options['include_subfolders'])
            result, reveal = find_files(items, stats, roots, selection_id=key, options=options, check=lambda: self._check(job),
                                        open_file=self.selections.open_file, dates=self._file_dates)
            job.reveal_items.update(reveal)
            return result
        if kind == 'photo-details':
            options = job.request.options
            item = self.selections.find_file(job.request.selection_ids[0], options['file_id'])
            if not image_batch.is_supported(item.name) or item.signature[2] > image_batch.size_limit(item.name):
                return {'photo': None, 'complete': True}
            return {'photo': image_batch.photo_details(item.name, self._image_bytes(item), options['include_location']), 'complete': True}
        if kind == 'image-preview':
            return self._image_preview(job)
        if kind == 'image-estimate':
            return self._image_estimate(job)
        if kind == 'image-batch':
            return self._image_batch(job, grant)
        if kind == 'rename-preview':
            items = list(self._files(job))
            if not items:
                raise ValueError('No files found in the selection.')
            basenames = [os.path.basename(item.path) for item in items]
            if options['pattern_type'] == 'date':
                names = [date_taken_name(item, self.selections.open_file, options['date_pattern']) for item in items]
                names = [f"{options['prefix']}{name}{options['suffix']}{os.path.splitext(base)[1]}" for name, base in zip(names, basenames)]
            elif options['pattern_type'] == 'extension':
                names = [os.path.splitext(base)[0] + options['new_extension'] for base in basenames]
            else:
                names = FileOpsEngine.generate_rename_plan(basenames, **{k: v for k, v in options.items() if k not in {'date_pattern', 'new_extension'}})
            return self._rename_plan(job, items, names)
        if kind == 'rename-suggest':
            return self._suggest_names(job)
        if kind == 'rename-choices':
            items = [job.rename_items[choice['file_id']] for choice in options['names']]
            names = [self._with_extension(choice['name'].strip(), item.path) for choice, item in zip(options['names'], items)]
            plan = self._rename_plan(job, items, names, check_changed=True)
            with self.lock:
                self.previews[plan['previewId']]['declined'] = [job.rename_items[file_id] for file_id in options['declined']]
            return plan
        if kind in {'rename-apply', 'rename-undo'}:
            return self._rename(job, options['preview_id'])
        return self._output(job, grant)

    def _rename_plan(self, job, items, names, check_changed=False):
        """Check every new name and keep the plan for rename-apply. Nothing is renamed here."""
        mapping = []
        rows = []
        destinations = set()
        sources = {item.path for item in items}
        source_ids = {item.signature[:2] for item in items}
        for item, name in zip(items, names):
            self._check(job)
            target = os.path.join(os.path.dirname(item.path), name)
            collision = os.path.normcase(target).casefold()
            clash = None
            try:
                self._safe_name(name)
            except ValueError:
                clash = 'invalid'
            # Only the extension left, or a new leading dot, would hide the file.
            if clash is None and check_changed and name.startswith('.') and not os.path.basename(item.path).startswith('.'):
                clash = 'invalid'
            elif clash is None and check_changed and not self._unchanged_on_disk(item):
                clash = 'changed'
            elif clash is None and collision in destinations:
                clash = 'duplicate'
            elif clash is None and self._taken_by_other(target, sources, source_ids):
                clash = 'exists'
            destinations.add(collision)
            mapping.append((item, target))
            rows.append({'id': item.id, 'oldName': item.name, 'newName': name, 'clash': clash, 'unchanged': name == os.path.basename(item.path)})
        clashes = sum(row['clash'] is not None for row in rows)
        key = str(uuid.uuid4())
        with self.lock:
            self.previews[key] = {'selection': job.request.selection_ids[0], 'mapping': mapping, 'clashes': clashes, 'expires': self.clock() + PREVIEW_TTL}
        return {'previewId': key, 'files': rows, 'clashes': clashes, 'expiresIn': PREVIEW_TTL}

    def _suggest_names(self, job):
        """By content: read only. A stop keeps the suggestions found so far, so it ends as a finished job."""
        key = job.request.selection_ids[0]
        job.phase = 'Reading files'

        def progress(scan):
            job.progress = scan.read
            job.insights = scan.live()

        items = self.selections.iter_files(key, include_subfolders=job.request.options['include_subfolders'], skip_folder=skip_folder)
        # The whole list first, so the page can show "212 of 446". Only names and sizes are looked at here.
        found = []
        for item in items:
            if job.cancel.is_set():
                break
            found.append(item)
        if not found and not job.cancel.is_set():
            raise ValueError('No files found in the selection.')
        job.total = len(found)
        scan = RenameScan(found, open_file=self.selections.open_file, stopped=job.cancel.is_set, progress=progress)
        result = scan.run()
        job.rename_items = scan.by_id
        # The rows are in the result now; the status no longer needs its live copy.
        job.insights = {'read': scan.read, 'suggested': len(scan.rows)}
        self.selections.keep(key, REVIEW_TTL)
        return result

    @staticmethod
    def _with_extension(name, path):
        """The file keeps its extension even when the person edits it away."""
        extension = os.path.splitext(path)[1]
        return name if not extension or name.casefold().endswith(extension.casefold()) else name + extension

    @staticmethod
    def _unchanged_on_disk(item):
        try:
            return identity(os.lstat(item.path))[:4] == item.signature[:4]
        except OSError:
            return False

    @staticmethod
    def _safe_name(name):
        if not name or name in {'.', '..'} or any(char in name for char in '/\\\x00:') or len(name.encode()) > 240:
            raise ValueError('Unsafe output filename')

    def _wait_for_recovery(self, job):
        """An undo would take files that are not back yet for deleted ones, and then forget them."""
        deadline = time.monotonic() + RECOVERY_WAIT_SECONDS
        while self.journal is not None and not self.journal.recovered.wait(.1):
            self._check(job)
            if time.monotonic() >= deadline:
                raise FileExistsError('An earlier rename is still being put right. Try again in a moment.')

    def _rename(self, job, key):
        self._check(job)
        self._wait_for_recovery(job)
        undoing = job.request.kind == 'rename-undo'
        # An undo that fails can be tried again, so its record goes only once it has worked.
        preview = self.previews.get(key) if undoing else self.previews.pop(key, None)
        if not preview or preview['expires'] <= self.clock():
            raise FileExistsError('Rename preview is stale')
        if self.journal is not None and self.journal.is_stranded({path for item, target in preview['mapping'] for path in (item.path, target)}):
            raise FileExistsError('An earlier rename of these files was cut off and could not be put right yet. Check that the folder can be changed, then try again.')
        mapping, missing = self._present(preview['mapping'], undoing)
        sources = {item.path for item, target in mapping}
        for item, target in mapping:
            if self._taken_by_other(target, sources, {member.signature[:2] for member, _ in mapping}):
                raise FileExistsError('Rename destination changed')
        moves = [(item, target, TEMPORARY_PREFIX + str(uuid.uuid4())) for item, target in mapping if item.path != target]
        selection_id = job.request.selection_ids[0]
        journal_id = str(uuid.uuid4())
        self._begin_mutation(job)
        # Written before the first file moves, so a stop halfway can be put right at the next start.
        journaled = bool(moves) and self.journal is not None and self.journal.begin(journal_id, selection_id, self.selections.get(selection_id), moves)
        staged = []
        staged_by_path = {}
        published = []
        parents = contextlib.ExitStack()
        folders = {}
        try:
            self._allow_open_folders(len({os.path.dirname(item.path) for item, _ in mapping}))
            for item, target, temporary in moves:
                # One descriptor per folder, not per file: macOS allows an app 256 open files by default.
                folder = os.path.dirname(item.path)
                if folder not in folders:
                    folders[folder] = parents.enter_context(open_parent(item.path))
                parent = folders[folder]
                original = os.path.basename(item.path) if parent is not None else item.path
                target = os.path.basename(target) if parent is not None else target
                if parent is None:
                    temporary = os.path.join(os.path.dirname(item.path), temporary)
                exclusive_rename(original, temporary, parent)
                if identity(os.stat(temporary, dir_fd=parent, follow_symlinks=False))[:4] != item.signature[:4]:
                    try:
                        exclusive_rename(temporary, original, parent)
                    except OSError:
                        pass
                    raise ValueError('Source changed during rename')
                staged.append((original, temporary, target, parent, item.signature))
                staged_by_path[item.path] = (temporary, target, parent)
            for original, temporary, target, parent, expected in staged:
                exclusive_rename(temporary, target, parent)
                published.append((original, temporary, target, parent, expected))
            # The new names must be on disk before the record says that all files have moved.
            for parent in folders.values():
                sync_folder(parent)
            undo_id = None
            if staged and not preview.get('undo'):
                undo_id = self._remember_undo(selection_id, [(item, target) for item, target, _ in moves], journal_id if journaled else None)
                journaled = journaled and undo_id is None
            if 'declined' in preview:
                self._settle_names([(item, target) for item, target in mapping] + [(item, item.path) for item in preview['declined']])
            if journaled:
                self.journal.remove(journal_id, needed=True)
            if undoing:
                with contextlib.suppress(OSError):  # its files have moved back, so it finds nothing to undo
                    self._forget_undo(key)
            return {'renamed': len(staged), 'missing': missing, 'rollback': None, 'complete': True, 'undoId': undo_id}
        except Exception:
            rollback_complete = True
            for original, temporary, target, parent, expected in reversed(published):
                try:
                    if identity(os.stat(target, dir_fd=parent, follow_symlinks=False))[:4] != expected[:4]:
                        raise OSError('Rename target changed during recovery')
                    # By way of the temporary name, so files that swapped names do not block each other.
                    exclusive_rename(target, temporary, parent)
                except OSError:
                    rollback_complete = False
            for original, temporary, target, parent, expected in reversed(staged):
                try:
                    os.stat(temporary, dir_fd=parent, follow_symlinks=False)
                    exclusive_rename(temporary, original, parent)
                except FileNotFoundError:
                    pass
                except OSError:
                    rollback_complete = False
            for parent in folders.values():
                sync_folder(parent)
            if rollback_complete and self.journal is not None:
                with contextlib.suppress(OSError):  # the files have their old names, so the record can do no harm
                    self.journal.remove(journal_id)
            recovery = []
            for item, target_path in mapping:
                original = os.path.basename(item.path)
                stage = staged_by_path.get(item.path)
                temporary, target, parent = stage if stage else (None, os.path.basename(target_path), None)
                def owned(name):
                    try:
                        value = os.stat(name, dir_fd=parent, follow_symlinks=False)
                        return (value.st_dev, value.st_ino) == item.signature[:2]
                    except OSError:
                        return False
                restored = owned(original if stage else item.path)
                at_target = owned(target) if stage else False
                at_stage = owned(temporary) if temporary else False
                recovery.append({'id': item.id, 'oldName': item.name, 'newName': os.path.basename(target_path),
                                 'state': 'restored' if restored else 'published' if at_target else 'staged' if at_stage else 'changed-or-missing',
                                 'currentName': original if restored else target if at_target else temporary if at_stage else None,
                                 'temporaryName': temporary if at_stage else None})
            self._retain_result(job, {'complete': False, 'rollback': 'complete' if rollback_complete else 'partial', 'recoveryRequired': not rollback_complete, 'files': recovery})
            raise
        finally:
            parents.close()

    @staticmethod
    def _settle_names(files):
        """By content only: these names were decided on, so the next scan leaves them alone. Never fails a finished rename."""
        for item, path in files:
            with contextlib.suppress(OSError, ValueError):
                if identity(os.lstat(path))[:2] == item.signature[:2]:
                    settle(path)

    def _present(self, mapping, undoing):
        """The files as they are now. Opening a file changes its times on a Mac, so only its place, size and contents
        count. An undo also accepts an edited file. It leaves out one that was moved or deleted since, and never touches
        another file that has taken its name."""
        present, missing, away = [], 0, False
        for item, target in mapping:
            self.selections.get(item.selection_id)
            try:
                with open_parent(item.path) as parent:
                    value = os.stat(os.path.basename(item.path) if parent is not None else item.path, dir_fd=parent, follow_symlinks=False)
            except FileNotFoundError:
                if not undoing:
                    raise
                missing += 1
                away = away or drive_is_away(item.path)
                continue
            now = identity(value)
            if undoing:
                # Many Mac apps save by replacing the file: a new inode, but the creation time is carried over.
                # Files unpacked from an archive share whole-second creation times, so those prove nothing.
                created = bool(now[5]) and now[5] % 1_000_000_000 != 0 and now[5] == item.signature[5]
                if now[0] != item.signature[0]:
                    # Another drive, or the same one under a new number. A backup can have the same names, sizes, times
                    # and even file ids, so nothing here tells them apart.
                    missing, away = missing + 1, True
                    continue
                if not stat.S_ISREG(value.st_mode) or not (now[1] == item.signature[1] or created):
                    missing += 1
                    continue
            elif not stat.S_ISREG(value.st_mode) or now[:4] != item.signature[:4]:
                raise ValueError('Selected file changed; select it again')
            present.append((dataclasses.replace(item, signature=now), target))
        if away:
            # Not deleted files: keep the whole undo for when the drive is back.
            raise FileNotFoundError('The folder is not available. Reconnect its drive and try again')
        return present, missing

    @staticmethod
    def _allow_open_folders(count):
        """Raise this process's own soft limit when a batch spans more folders than it allows."""
        try:
            import resource
        except ImportError:  # Windows has no such limit
            return
        soft, hard = resource.getrlimit(resource.RLIMIT_NOFILE)
        needed = count + SPARE_DESCRIPTORS
        if soft != resource.RLIM_INFINITY and soft < needed and (hard == resource.RLIM_INFINITY or needed <= hard):
            with contextlib.suppress(OSError, ValueError):
                resource.setrlimit(resource.RLIMIT_NOFILE, (needed, hard))

    @staticmethod
    def _taken_by_other(target, sources, source_ids):
        """True when the name belongs to a file outside this rename. A case-only change on a case-insensitive disk finds
        the same file under the new spelling, which is not a clash."""
        if target in sources or not os.path.lexists(target):
            return False
        try:
            return identity(os.lstat(target))[:2] not in source_ids
        except OSError:
            return True

    def _forget_undo(self, key):
        preview = self.previews.pop(key, None)
        if self.journal is not None:
            self.journal.remove(key)
        return preview

    def _remember_undo(self, selection_id, renamed, journal_id=None):
        """Keep the reverse of a finished rename so it can be undone later: on disk when the rename is written down."""
        reverse = []
        for item, target in renamed:
            try:
                signature = identity(os.lstat(target))
            except OSError:
                return None
            if signature[:2] != item.signature[:2]:
                continue  # another program has put its own file there already: that one is not ours to rename
            folder = os.path.dirname(item.name)
            name = f'{folder}/{os.path.basename(target)}' if folder else os.path.basename(target)
            reverse.append((dataclasses.replace(item, path=target, name=name, signature=signature), item.path))
        if not reverse:
            return None
        key = journal_id or str(uuid.uuid4())
        saved = journal_id is not None and self.journal.finish(key, selection_id, self.selections.get(selection_id), reverse, UNDO_TTL)
        with self.lock:
            undos = sorted((k for k, preview in self.previews.items() if preview.get('undo')), key=lambda k: self.previews[k]['expires'])
            for stale in undos[:max(0, len(undos) - MAX_UNDOS + 1)]:
                dropped = self.previews[stale]['selection']
                with contextlib.suppress(OSError):
                    self._forget_undo(stale)
                if not any(preview.get('undo') and preview['selection'] == dropped for preview in self.previews.values()):
                    self.selections.release(dropped)
            # Undo works for the rest of the session, so the selection it needs must live as long.
            self.selections.keep(selection_id, UNDO_TTL, saved=saved)
            self.previews[key] = {'selection': selection_id, 'mapping': reverse, 'clashes': 0, 'undo': True, 'saved': saved, 'expires': self.clock() + UNDO_TTL}
        return key

    def _copy(self, source, target, job, budget):
        total = 0
        while chunk := source.read(CHUNK_BYTES):
            self._check(job)
            total += len(chunk)
            if total > budget:
                raise ValueError('Output exceeds 32 GB limit')
            target.write(chunk)
        return total

    def _refuse_output_inside_selected_folder(self, job, grant):
        # QA-10: a temporary output in a selected folder would change that folder while it is read. Refuse before any
        # temporary file exists, with a message that names the cause. Only folder selections can contain the output.
        output_parent = os.path.realpath(os.path.dirname(grant.path))
        for key in job.request.selection_ids:
            for root, _root_id, directory in self.selections.get(key).roots:
                if directory and _is_within(output_parent, os.path.realpath(root)):
                    raise ValueError(OUTPUT_INSIDE_SELECTION)

    def _output(self, job, grant):
        if grant is None:
            raise ValueError('Output grant required')
        self._refuse_output_inside_selected_folder(job, grant)
        with open_parent(grant.path) as parent_fd:
            if parent_fd is not None:
                parent_stat = os.fstat(parent_fd)
                if (parent_stat.st_dev, parent_stat.st_ino) != grant.parent_identity:
                    raise FileExistsError('Output parent changed')
            return self._output_in_parent(job, grant, parent_fd)

    def _output_in_parent(self, job, grant, parent_fd):
        kind = job.request.kind
        if grant.kind != ('directory' if kind == 'archive-extract' else 'file'):
            raise ValueError('Output destination kind mismatch')
        parent = os.path.dirname(grant.path)
        if kind == 'archive-extract':
            return self._extract(job, grant, parent_fd)
        temporary_name = '.officekit-output-' + str(uuid.uuid4())
        if parent_fd is not None:
            descriptor = os.open(temporary_name, os.O_RDWR | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0), 0o600, dir_fd=parent_fd)
            temporary = temporary_name
            temporary_identity = identity(os.fstat(descriptor))
        else:
            descriptor, temporary = tempfile.mkstemp(prefix='.officekit-output-', dir=parent)
            temporary_identity = identity(os.fstat(descriptor))
        published = False
        try:
            with os.fdopen(descriptor, 'w+b') as output:
                if kind in {'archive-create', 'split'}:
                    with zipfile.ZipFile(output, 'w', compression=zipfile.ZIP_STORED, allowZip64=True) as archive:
                        items = list(self._files(job))
                        if not items:
                            raise ValueError('No files found in the selection.')
                        total = 0
                        for item in items:
                            with self.selections.open_file(item) as source:
                                if kind == 'archive-create':
                                    with archive.open(item.name, 'w', force_zip64=True) as member:
                                        total += self._copy(source, member, job, MAX_OUTPUT_BYTES - total)
                                else:
                                    if total or len(items) != 1:
                                        raise ValueError('Split requires one file')
                                    chunks = []
                                    part = 0
                                    while True:
                                        self._check(job)
                                        block = source.read(min(CHUNK_BYTES, job.request.options['chunk_size']))
                                        if not block:
                                            break
                                        part += 1
                                        name = f'part-{part:06d}'
                                        size = len(block)
                                        digest = hashlib.sha256(block)
                                        with archive.open(name, 'w') as member:
                                            member.write(block)
                                            while size < job.request.options['chunk_size']:
                                                block = source.read(min(CHUNK_BYTES, job.request.options['chunk_size'] - size))
                                                if not block:
                                                    break
                                                self._check(job)
                                                member.write(block)
                                                digest.update(block)
                                                size += len(block)
                                        total += size
                                        if total > MAX_OUTPUT_BYTES or part > 10_000:
                                            raise ValueError('Split output exceeds limits')
                                        chunks.append({'name': name, 'size': size, 'sha256': digest.hexdigest()})
                                    archive.writestr('manifest.json', json.dumps({'name': os.path.basename(item.path), 'chunks': chunks}))
                elif kind == 'join':
                    items = list(self._files(job))
                    if not items:
                        raise ValueError('No split archive found in the selection. Choose the split ZIP archive.')
                    if len(items) != 1:
                        raise ValueError('Join requires one split archive')
                    with self.selections.open_file(items[0]) as source, zipfile.ZipFile(source) as archive:
                        self._validate_archive(archive)
                        info = archive.getinfo('manifest.json')
                        if info.file_size > MAX_REPORT_BYTES:
                            raise ValueError('Split manifest exceeds limit')
                        manifest = json.loads(archive.read(info))
                        if set(manifest) != {'name', 'chunks'} or not isinstance(manifest['chunks'], list) or len(manifest['chunks']) > 10_000:
                            raise ValueError('Invalid split manifest')
                        total = 0
                        names = set()
                        for part in manifest['chunks']:
                            if set(part) != {'name', 'size', 'sha256'} or part['name'] in names:
                                raise ValueError('Invalid split part')
                            names.add(part['name'])
                            digest = hashlib.sha256()
                            size = 0
                            with archive.open(part['name']) as member:
                                while block := member.read(CHUNK_BYTES):
                                    self._check(job)
                                    total += len(block)
                                    size += len(block)
                                    if total > MAX_OUTPUT_BYTES:
                                        raise ValueError('Joined output exceeds limit')
                                    digest.update(block)
                                    output.write(block)
                            if size != part['size'] or digest.hexdigest() != part['sha256']:
                                raise ValueError('Split part failed integrity verification')
                output.flush()
                os.fsync(output.fileno())
                size = output.tell()
            self._check(job)
            self.selections.validate_output(grant)
            self._begin_mutation(job)
            destination = os.path.basename(grant.path) if parent_fd is not None else grant.path
            exclusive_rename(temporary, destination, parent_fd)
            published = True
            return {'saved': True, 'displayName': os.path.basename(grant.path), 'size_bytes': size, 'complete': True}
        finally:
            if not published:
                if parent_fd is not None:
                    remove_owned_file(temporary, parent_fd, temporary_identity)
                else:
                    try:
                        if identity(os.stat(temporary, follow_symlinks=False))[:2] == temporary_identity[:2]:
                            os.unlink(temporary)
                    except FileNotFoundError:
                        pass

    @staticmethod
    def _validate_archive(archive):
        entries = archive.infolist()
        if len(entries) > 10_000 or sum(entry.file_size for entry in entries) > MAX_OUTPUT_BYTES:
            raise ValueError('Archive exceeds extraction limits')
        names = set()
        reserved = {'CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$', *(f'COM{index}' for index in range(1, 10)), *(f'LPT{index}' for index in range(1, 10))}
        for entry in entries:
            name = entry.filename.rstrip('/')
            path = PurePosixPath(name)
            mode = entry.external_attr >> 16
            file_type = stat.S_IFMT(mode)
            parts = name.split('/')
            windows_unsafe = any(part.endswith((' ', '.')) or part.split('.')[0].upper() in reserved
                                 or any(ord(char) < 32 or char in '<>:"|?*' for char in part) for part in parts)
            if not name or len(name) > 32767 or path.is_absolute() or '\\' in name or '\x00' in name or windows_unsafe or any(part in {'', '.', '..'} or len(part) > 255 for part in parts) or name.casefold() in names or file_type not in {0, stat.S_IFREG, stat.S_IFDIR}:
                raise ValueError('Unsafe archive member')
            names.add(name.casefold())

    def _extract(self, job, grant, parent_fd):
        items = list(self._files(job))
        if not items:
            raise ValueError('No archive found in the selection.')
        if len(items) != 1 or grant.destination_identity is not None:
            raise ValueError('Extraction requires one archive and a new folder')
        with self.selections.open_file(items[0]) as source:
            is_zip = zipfile.is_zipfile(source)
        if not is_zip:
            if engine_archive_manager.extension_hint(items[0].name) not in engine_archive_manager.SEVEN_ZIP_READ:
                raise ValueError('This archive format is not enabled for extraction.')
            return self._extract_external(job, grant, items[0], parent_fd)
        if parent_fd is None:
            return self._extract_windows_zip(job, grant, items[0])
        temporary = '.officekit-output-' + str(uuid.uuid4())
        os.mkdir(temporary, 0o700, dir_fd=parent_fd)
        stage_fd = os.open(temporary, os.O_RDONLY | os.O_DIRECTORY | getattr(os, 'O_NOFOLLOW', 0), dir_fd=parent_fd)

        def directory_at(parent, name):
            try:
                os.mkdir(name, 0o700, dir_fd=parent)
            except FileExistsError:
                pass
            return os.open(name, os.O_RDONLY | os.O_DIRECTORY | getattr(os, 'O_NOFOLLOW', 0), dir_fd=parent)

        def open_member_parent(parts):
            current = os.dup(stage_fd)
            try:
                for component in parts:
                    next_fd = directory_at(current, component)
                    os.close(current)
                    current = next_fd
                return current
            except Exception:
                os.close(current)
                raise

        def clear_directory(descriptor):
            for name in os.listdir(descriptor):
                value = os.stat(name, dir_fd=descriptor, follow_symlinks=False)
                if stat.S_ISDIR(value.st_mode):
                    child = os.open(name, os.O_RDONLY | os.O_DIRECTORY | getattr(os, 'O_NOFOLLOW', 0), dir_fd=descriptor)
                    try:
                        clear_directory(child)
                    finally:
                        os.close(child)
                    os.rmdir(name, dir_fd=descriptor)
                else:
                    os.unlink(name, dir_fd=descriptor)

        published = False
        try:
            with self.selections.open_file(items[0]) as source, zipfile.ZipFile(source) as archive:
                self._validate_archive(archive)
                entries = archive.infolist()
                if not job.request.options['all']:
                    wanted = set(job.request.options['entry_ids'])
                    by_id = {str(uuid.uuid5(uuid.UUID(items[0].selection_id), entry.filename.rstrip('/'))): entry for entry in entries}
                    if not wanted or not wanted.issubset(by_id):
                        raise ValueError('Selected archive entries are unavailable. Browse the archive again.')
                    selected_names = {by_id[key].filename.rstrip('/') for key in wanted}
                    entries = [entry for entry in entries if any(entry.filename.rstrip('/') == name or entry.filename.startswith(name + '/') for name in selected_names)]
                if any(entry.flag_bits & 1 for entry in entries):
                    raise ValueError('Password-protected archives are not supported.')
                total = 0
                for entry in entries:
                    self._check(job)
                    parts = entry.filename.rstrip('/').split('/')
                    if entry.is_dir():
                        directory = open_member_parent(parts)
                        os.close(directory)
                    else:
                        parent = open_member_parent(parts[:-1])
                        try:
                            descriptor = os.open(parts[-1], os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_NOFOLLOW', 0), 0o600, dir_fd=parent)
                            with archive.open(entry) as member, os.fdopen(descriptor, 'wb') as output:
                                total += self._copy(member, output, job, MAX_OUTPUT_BYTES - total)
                        finally:
                            os.close(parent)
            parent_stat = os.fstat(parent_fd)
            if (parent_stat.st_dev, parent_stat.st_ino) != grant.parent_identity:
                raise FileExistsError('Output parent changed')
            self._begin_mutation(job)
            exclusive_rename(temporary, os.path.basename(grant.path), parent_fd)
            published = True
            return {'saved': True, 'displayName': os.path.basename(grant.path), 'size_bytes': total, 'complete': True}
        finally:
            if not published:
                stage_identity = os.fstat(stage_fd)
                quarantine = '.officekit-cleanup-' + str(uuid.uuid4())
                try:
                    exclusive_rename(temporary, quarantine, parent_fd)
                    moved = os.stat(quarantine, dir_fd=parent_fd, follow_symlinks=False)
                    if (moved.st_dev, moved.st_ino) == (stage_identity.st_dev, stage_identity.st_ino):
                        clear_directory(stage_fd)
                        os.rmdir(quarantine, dir_fd=parent_fd)
                    else:
                        exclusive_rename(quarantine, temporary, parent_fd)
                except FileNotFoundError:
                    pass
            os.close(stage_fd)

    def _extract_external(self, job, grant, item, parent_fd):
        """Extract a 7-Zip-readable format into validated private staging."""
        parent = os.path.dirname(grant.path)
        if parent_fd is not None:
            parent_stat = os.fstat(parent_fd)
            if (parent_stat.st_dev, parent_stat.st_ino) != grant.parent_identity:
                raise FileExistsError('Output parent changed')
            work_name = '.officekit-archive-work-' + str(uuid.uuid4())
            stage_name = '.officekit-output-' + str(uuid.uuid4())
            work_fd = stage_fd = None
            try:
                os.mkdir(work_name, 0o700, dir_fd=parent_fd)
                os.mkdir(stage_name, 0o700, dir_fd=parent_fd)
                work_fd = os.open(work_name, os.O_RDONLY | os.O_DIRECTORY | getattr(os, 'O_NOFOLLOW', 0), dir_fd=parent_fd)
                stage_fd = os.open(stage_name, os.O_RDONLY | os.O_DIRECTORY | getattr(os, 'O_NOFOLLOW', 0), dir_fd=parent_fd)
            except BaseException:
                for descriptor in (work_fd, stage_fd):
                    if descriptor is not None:
                        os.close(descriptor)
                self._remove_tree_at(parent_fd, work_name)
                self._remove_tree_at(parent_fd, stage_name)
                raise
            work_path = f'/dev/fd/{parent_fd}/{work_name}'
            stage_path = f'/dev/fd/{parent_fd}/{stage_name}'
        else:
            if identity(os.stat(parent, follow_symlinks=False))[:2] != grant.parent_identity[:2]:
                raise FileExistsError('Output parent changed')
            operation_root = tempfile.mkdtemp(prefix='.officekit-archive-', dir=parent)
            work_name, stage_name = 'work', 'publish'
            work_path, stage_path = (os.path.join(operation_root, work_name), os.path.join(operation_root, stage_name))
            try:
                os.mkdir(work_path, 0o700)
                os.mkdir(stage_path, 0o700)
            except BaseException:
                shutil.rmtree(operation_root, ignore_errors=True)
                raise
            work_fd = stage_fd = None
        published = False
        try:
            with self.selections.open_file(item) as source:
                if os.name == 'nt':
                    archive_path, pass_fds = item.path, ()
                else:
                    archive_path, pass_fds = f'/dev/fd/{source.fileno()}', (source.fileno(), parent_fd)
                entries = engine_archive_manager.list_archive(archive_path, pass_fds=pass_fds)
                if not entries:
                    raise ValueError('The archive contains no extractable entries.')
                by_id = {str(uuid.uuid5(uuid.UUID(item.selection_id), entry['name'])): entry for entry in entries}
                if job.request.options['all']:
                    chosen = entries
                else:
                    wanted = set(job.request.options['entry_ids'])
                    if not wanted or not wanted.issubset(by_id):
                        raise ValueError('Selected archive entries are unavailable. Browse the archive again.')
                    selected_names = {by_id[key]['name'] for key in wanted}
                    chosen = [entry for entry in entries if any(entry['name'] == name or entry['name'].startswith(name + '/') for name in selected_names)]
                if any(entry['encrypted'] for entry in chosen):
                    raise ValueError('Password-protected archives are not supported.')
                engine_archive_manager.extract_archive(archive_path, work_path, lambda: self._check(job), pass_fds=pass_fds)
                self._validate_engine_output(work_path, entries, job)
                total = 0
                for entry in chosen:
                    self._check(job)
                    target = os.path.join(stage_path, *entry['name'].split('/'))
                    if entry['kind'] == 'directory':
                        os.makedirs(target, mode=0o700, exist_ok=True)
                        continue
                    os.makedirs(os.path.dirname(target), mode=0o700, exist_ok=True)
                    with open(os.path.join(work_path, *entry['name'].split('/')), 'rb') as source_file:
                        descriptor = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_BINARY', 0), 0o600)
                        with os.fdopen(descriptor, 'wb') as output:
                            total += self._copy(source_file, output, job, MAX_OUTPUT_BYTES - total)
            if parent_fd is not None:
                parent_stat = os.fstat(parent_fd)
                if (parent_stat.st_dev, parent_stat.st_ino) != grant.parent_identity:
                    raise FileExistsError('Output parent changed')
                self._begin_mutation(job)
                exclusive_rename(stage_name, os.path.basename(grant.path), parent_fd)
                published = True
                return {'saved': True, 'displayName': os.path.basename(grant.path), 'size_bytes': total, 'complete': True}
            if identity(os.stat(parent, follow_symlinks=False))[:2] != grant.parent_identity[:2]:
                raise FileExistsError('Output parent changed')
            self._begin_mutation(job)
            exclusive_rename(stage_path, grant.path, None)
            published = True
            return {'saved': True, 'displayName': os.path.basename(grant.path), 'size_bytes': total, 'complete': True}
        finally:
            if parent_fd is not None:
                for descriptor in (work_fd, stage_fd):
                    if descriptor is not None:
                        os.close(descriptor)
                for name in (work_name, stage_name):
                    if name == stage_name and published:
                        continue
                    self._remove_tree_at(parent_fd, name)
            elif os.path.exists(operation_root):
                shutil.rmtree(operation_root, ignore_errors=True)

    @staticmethod
    def _remove_tree_at(parent_fd, name):
        try:
            descriptor = os.open(name, os.O_RDONLY | os.O_DIRECTORY | getattr(os, 'O_NOFOLLOW', 0), dir_fd=parent_fd)
        except FileNotFoundError:
            return
        try:
            for child in os.listdir(descriptor):
                value = os.stat(child, dir_fd=descriptor, follow_symlinks=False)
                if stat.S_ISDIR(value.st_mode):
                    FileJobStore._remove_tree_at(descriptor, child)
                else:
                    os.unlink(child, dir_fd=descriptor)
        finally:
            os.close(descriptor)
        os.rmdir(name, dir_fd=parent_fd)

    @staticmethod
    def _validate_engine_output(root, entries, job):
        expected_files = {entry['name']: entry for entry in entries if entry['kind'] == 'file'}
        allowed_dirs = {entry['name'] for entry in entries if entry['kind'] == 'directory'}
        for name in expected_files:
            parts = name.split('/')[:-1]
            for index in range(1, len(parts) + 1):
                allowed_dirs.add('/'.join(parts[:index]))
        seen_files = set()
        total = 0
        for current, directories, files in os.walk(root, followlinks=False):
            job.cancel.is_set() and FileJobStore._raise_cancelled()
            relative_dir = os.path.relpath(current, root)
            relative_dir = '' if relative_dir == '.' else relative_dir.replace(os.sep, '/')
            for name in list(directories):
                path = os.path.join(current, name)
                value = os.lstat(path)
                if stat.S_ISLNK(value.st_mode) or getattr(value, 'st_file_attributes', 0) & 0x400:
                    raise ValueError('The archive produced an unsafe link or reparse point.')
                rel = '/'.join(part for part in (relative_dir, name) if part)
                if rel not in allowed_dirs:
                    raise ValueError('The archive produced an unlisted directory.')
            for name in files:
                path = os.path.join(current, name)
                value = os.lstat(path)
                if not stat.S_ISREG(value.st_mode) or getattr(value, 'st_file_attributes', 0) & 0x400:
                    raise ValueError('The archive produced a special file or reparse point.')
                rel = '/'.join(part for part in (relative_dir, name) if part)
                expected = expected_files.get(rel)
                if expected is None or expected['size_bytes'] != value.st_size:
                    raise ValueError('The extracted files do not match the validated archive listing.')
                seen_files.add(rel)
                total += value.st_size
                if total > MAX_OUTPUT_BYTES:
                    raise ValueError('Archive exceeds the 32 GB extraction limit')
        if seen_files != set(expected_files):
            raise ValueError('The extracted files do not match the validated archive listing.')

    @staticmethod
    def _raise_cancelled():
        raise Cancelled()

    def _extract_windows_zip(self, job, grant, item):
        """Extract validated ZIP members into a private sibling, then publish once."""
        parent = os.path.dirname(grant.path)
        parent_identity = identity(os.stat(parent, follow_symlinks=False))
        if parent_identity[:2] != grant.parent_identity[:2]:
            raise FileExistsError('Output parent changed')
        temporary = tempfile.mkdtemp(prefix='.officekit-output-', dir=parent)
        published = False
        try:
            with self.selections.open_file(item) as source, zipfile.ZipFile(source) as archive:
                self._validate_archive(archive)
                entries = archive.infolist()
                if not job.request.options['all']:
                    wanted = set(job.request.options['entry_ids'])
                    by_id = {str(uuid.uuid5(uuid.UUID(item.selection_id), entry.filename.rstrip('/'))): entry for entry in entries}
                    if not wanted or not wanted.issubset(by_id):
                        raise ValueError('Selected archive entries are unavailable. Browse the archive again.')
                    selected_names = {by_id[key].filename.rstrip('/') for key in wanted}
                    entries = [entry for entry in entries if any(entry.filename.rstrip('/') == name or entry.filename.startswith(name + '/') for name in selected_names)]
                if any(entry.flag_bits & 1 for entry in entries):
                    raise ValueError('Password-protected archives are not supported.')
                total = 0
                for entry in entries:
                    self._check(job)
                    parts = entry.filename.rstrip('/').split('/')
                    destination = os.path.join(temporary, *parts)
                    if entry.is_dir():
                        os.makedirs(destination, mode=0o700, exist_ok=True)
                        continue
                    os.makedirs(os.path.dirname(destination), mode=0o700, exist_ok=True)
                    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, 'O_BINARY', 0)
                    descriptor = os.open(destination, flags, 0o600)
                    with archive.open(entry) as member, os.fdopen(descriptor, 'wb') as output:
                        total += self._copy(member, output, job, MAX_OUTPUT_BYTES - total)
            if identity(os.stat(parent, follow_symlinks=False))[:2] != grant.parent_identity[:2]:
                raise FileExistsError('Output parent changed')
            self._begin_mutation(job)
            exclusive_rename(temporary, grant.path, None)
            published = True
            return {'saved': True, 'displayName': os.path.basename(grant.path), 'size_bytes': total, 'complete': True}
        finally:
            if not published:
                shutil.rmtree(temporary, ignore_errors=True)

    def close(self):
        with self.lock:
            for job in self.jobs.values():
                if not job.mutation:
                    job.cancel.set()
        self.executor.shutdown(wait=True, cancel_futures=False)
        self.jobs.clear()
        self.previews.clear()
