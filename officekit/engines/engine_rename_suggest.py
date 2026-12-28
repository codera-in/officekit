"""Rename files › By content: find names that do not match the file and suggest better ones. Read only.

Speed comes from doing as little as possible. Names, types and short reads run first for every file; text recognition
(pictures and scans) and the on-device language model each run in their own lane, and only for the files that need them.
Suggestions are visible while the scan runs and survive a stop.
"""

import os
import queue
import re
import threading
from collections import Counter

from .engine_content_names import first_line_title, is_random_name, matches_contents, meaningful_words, name_from_description, unique_name, usable_title, with_date
from .engine_content_peek import SF_DATALESS, PasswordProtected, first_page_picture, reader_for
from .engine_file_namer import FileNamer
from .engine_image_text import read_image_text
from .engine_name_marks import is_settled

MAX_SUGGESTIONS = 2000
MAX_LISTED_NAMES = 500
LIVE_ROWS = 50
MIN_TEXT_CHARACTERS = 20
MIN_PICTURE_WORDS = 4
STOP_WAIT_SECONDS = 2
SKIPPED_FOLDERS = frozenset({'node_modules', '__pycache__', 'venv'})
PACKAGE_SUFFIXES = ('.app', '.bundle', '.framework', '.photoslibrary', '.xcodeproj', '.rtfd', '.pages', '.numbers', '.key', '.lproj', '.plugin', '.pkg', '.download')
PROJECT_MARKERS = ('.git', 'package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'pom.xml')


def skip_folder(path):
    """Folders whose files belong together: apps, packages, hidden folders and code projects. Renaming inside breaks them."""
    name = os.path.basename(path)
    if name.startswith('.') or name in SKIPPED_FOLDERS or name.lower().endswith(PACKAGE_SUFFIXES):
        return True
    return any(os.path.lexists(os.path.join(path, marker)) for marker in PROJECT_MARKERS)


def _picture_bytes(picture):
    import io

    output = io.BytesIO()
    picture.save(output, 'JPEG', quality=90)
    return output.getvalue()


def recognize(picture):
    """Text lines of a picture, largest reading order first; '' when no reader can run."""
    return read_image_text(_picture_bytes(picture))['text']


class RenameScan:
    def __init__(self, items, *, open_file, stopped, progress=lambda _scan: None, namer=FileNamer, recognize_text=recognize, list_folder=os.listdir):
        # Files are taken in name order, not in the order the folder lists them: two files with the same text
        # get the plain suggested name for the first and a number for the second, and that choice must not depend
        # on the filesystem (macOS and Linux list folders differently).
        # The original name breaks ties between names that differ only in case, so the order never depends on the filesystem.
        self.items = sorted(items, key=lambda item: (item.name.casefold(), item.name))
        self.open_file = open_file
        self.stopped = stopped
        self.progress = progress
        self.recognize_text = recognize_text
        self.list_folder = list_folder
        self.lock = threading.Lock()
        self.namer = namer()
        self.namer_ready = False
        self.model = 'unused'
        self.rows = []
        self.by_id = {}
        self.fine = []
        self.fine_count = 0
        self.nothing = 0
        self.skipped = Counter()
        self.read = 0
        self.found = 0
        self.over_limit = 0
        self.sealed = False
        # The folders' names as they were listed, and each suggestion's stem, so the final names can be given in order.
        self.listed = {}
        self.stems = {}
        self.pictures = queue.Queue()
        self.descriptions = queue.Queue()

    # ------------------------------------------------------------ results
    def _finish(self, item, outcome, reason=None):
        with self.lock:
            if self.sealed:
                return
            self.read += 1
            if outcome == 'fine':
                self.fine_count += 1
                if len(self.fine) < MAX_LISTED_NAMES:
                    self.fine.append(item.name)
            elif outcome == 'skipped':
                self.skipped[reason] += 1
            else:
                self.nothing += 1
        self.progress(self)

    def _suggest(self, item, stem, basis, random):
        folder, current = os.path.split(item.path)
        old_stem, extension = os.path.splitext(current)
        # "Photo 2026-10-01 2" already carries this name; the number only told it apart from another file.
        if not stem or re.fullmatch(re.escape(stem) + r'(?: \d+)?', old_stem, re.I):
            return self._finish(item, 'fine' if stem else 'nothing')
        with self.lock:
            if self.sealed:
                return None
            self.read += 1
            if len(self.rows) >= MAX_SUGGESTIONS:
                self.over_limit += 1
                return None
            if folder not in self.listed:
                try:
                    self.listed[folder] = {name.casefold() for name in self.list_folder(folder)}
                except OSError:
                    self.listed[folder] = set()
            # Provisional while lanes are still running; _settle_names gives the final name in file-name order.
            self.stems[item.id] = (stem, extension)
            row = {'id': item.id, 'oldName': item.name, 'newName': f'{stem}{extension}',
                   'group': 'random' if random and basis != 'date' else 'mismatch', 'basis': basis}
            self.rows.append(row)
            self.by_id[item.id] = item
        return self.progress(self)

    # ------------------------------------------------------------ decisions
    def _decide(self, item, text, title, basis, random):
        """Leave a name that fits; else use the file's own title; else ask the model."""
        stem = os.path.splitext(os.path.basename(item.path))[0]
        if not random and matches_contents(stem, f'{title}\n{text}'):
            return self._finish(item, 'fine')
        own = usable_title(title, text)
        if own:
            shown = {'text': 'title', 'email': 'title'}.get(basis, basis)
            return self._suggest(item, with_date(own, text) if basis == 'email' else own, shown, random)
        if len(text.strip()) < MIN_TEXT_CHARACTERS or basis == 'archive':
            return self._finish(item, 'nothing')
        return self.descriptions.put((item, text, basis, random))

    def _look(self, item):
        name = os.path.basename(item.path)
        if name.startswith('.'):
            return self._finish(item, 'skipped', 'other')
        action, reader = reader_for(name)
        if action == 'skip':
            return self._finish(item, 'skipped', reader)
        try:
            if getattr(os.lstat(item.path), 'st_flags', 0) & SF_DATALESS:
                return self._finish(item, 'skipped', 'cloud')
        except OSError:
            return self._finish(item, 'skipped', 'unreadable')
        if is_settled(item.path):
            return self._finish(item, 'fine')
        random = is_random_name(os.path.splitext(name)[0])
        if action == 'image':
            # A photo rarely holds text to compare with, so a picture somebody already named is left alone.
            return self.pictures.put((item, reader, None)) if random else self._finish(item, 'fine')
        try:
            with self.open_file(item) as source:
                peek = reader(source, name, item.signature[2])
        except PasswordProtected:
            return self._finish(item, 'skipped', 'password')
        except Exception:
            return self._finish(item, 'skipped', 'unreadable')
        if peek.basis == 'scan':
            return self.pictures.put((item, None, peek))
        return self._decide(item, peek.text, peek.title, peek.basis, random)

    def _look_at_picture(self, item, reader, peek):
        name = os.path.basename(item.path)
        random = is_random_name(os.path.splitext(name)[0])
        try:
            if peek is None:
                with self.open_file(item) as source:
                    peek = reader(source, name, item.signature[2])
            elif peek.picture is None:
                with self.open_file(item) as source:
                    peek.picture = first_page_picture(source, name)
        except Exception:
            return self._finish(item, 'skipped', 'unreadable')
        try:
            text = self.recognize_text(peek.picture)
        except Exception:
            text = ''
        if len(set(meaningful_words(text[:3000]))) >= MIN_PICTURE_WORDS:
            return self._decide(item, text[:1500], peek.title, 'image', random)
        if peek.taken:
            return self._suggest(item, f'Photo {peek.taken}', 'date', random)
        return self._finish(item, 'nothing' if random else 'fine')

    def _describe(self, item, text, basis, random):
        if not self.namer_ready:
            self.namer.__enter__()
            self.namer_ready = True
        answer = self.namer.describe(text)
        with self.lock:
            self.model = self.namer.status
        stem = name_from_description(answer, text, is_table=basis == 'table') if answer else ''
        if stem:
            return self._suggest(item, stem, 'ai' if basis in {'text', 'email'} else basis, random)
        return self._suggest(item, with_date(first_line_title(text, is_table=basis == 'table'), text), 'heading' if basis in {'text', 'email'} else basis, random)

    # ------------------------------------------------------------ lanes
    def _lane(self, source, handle, after=None):
        while (work := source.get()) is not None:
            if self.stopped():
                break
            try:
                handle(*work)
            except Exception:
                # One odd file must not end the scan.
                self._finish(work[0], 'skipped', 'unreadable')
        if after is not None:
            after.put(None)

    def run(self):
        # Pictures feed descriptions, so the end marker travels the same way.
        lanes = [threading.Thread(target=self._lane, args=(self.pictures, self._look_at_picture, self.descriptions), daemon=True),
                 threading.Thread(target=self._lane, args=(self.descriptions, self._describe), daemon=True)]
        for lane in lanes:
            lane.start()
        try:
            for item in self.items:
                if self.stopped():
                    break
                with self.lock:
                    self.found += 1
                try:
                    self._look(item)
                except Exception:
                    self._finish(item, 'skipped', 'unreadable')
        finally:
            self.pictures.put(None)
            waited = 0
            while any(lane.is_alive() for lane in lanes) and waited < STOP_WAIT_SECONDS:
                for lane in lanes:
                    lane.join(.05)
                if self.stopped():
                    self.namer.close()
                    self.descriptions.put(None)
                    waited += .1
            with self.lock:
                self._settle_names()
                self.sealed = True
            self.namer.close()
        return self.result()

    def _settle_names(self):
        """Gives each suggestion its final name, in the files' name order, once every lane has finished. A lane that
        finishes first must not decide which file keeps the plain name. The caller holds the lock."""
        order = {item.id: index for index, item in enumerate(self.items)}
        taken = {}
        for row in sorted(self.rows, key=lambda row: order[row['id']]):
            folder = os.path.dirname(self.by_id[row['id']].path)
            if folder not in taken:
                taken[folder] = set(self.listed.get(folder, ()))
            stem, extension = self.stems[row['id']]
            row['newName'] = unique_name(stem, extension, taken[folder])

    def live(self):
        with self.lock:
            return {'read': self.read, 'suggested': len(self.rows), 'rows': [dict(row) for row in self.rows[:LIVE_ROWS]]}

    def result(self):
        with self.lock:
            rows = sorted(self.rows, key=lambda row: (row['group'] != 'random', row['oldName'].casefold()))
            return {'files': rows, 'fine': sorted(self.fine, key=str.casefold), 'fineCount': self.fine_count, 'nothing': self.nothing,
                    'skipped': dict(self.skipped), 'overLimit': self.over_limit, 'model': self.model, 'stopped': bool(self.stopped()),
                    'read': self.read, 'complete': not self.stopped()}
