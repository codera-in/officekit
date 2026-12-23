"""Adapter for the bundled ``officekit-file-namer`` helper: Apple's on-device language model, one process per scan.

The helper answers one JSON line per request. It is optional everywhere: when it is missing, off or failing, the scan
falls back to titles and headings. File text goes to the helper's stdin only and is never logged.
"""

import json
import os
import queue
import subprocess
import sys
import threading
from pathlib import Path

HELPER_BASENAME = 'officekit-file-namer'
STATUSES = frozenset({'available', 'off', 'preparing', 'unsupported'})
STATUS_TIMEOUT_SECONDS = 10
# The first answer also loads the model.
FIRST_REPLY_TIMEOUT_SECONDS = 45
REPLY_TIMEOUT_SECONDS = 15
MAX_REPLY_BYTES = 16 * 1024
MAX_FIELD_CHARACTERS = 200
MAX_FAILURES_IN_A_ROW = 3
REPLY_FIELDS = frozenset({'kind', 'organisation', 'person', 'topic'})


def find_helper(platform=sys.platform, executable_path=sys.executable, module_file=__file__):
    """The helper inside the signed app, or this checkout's sidecar build."""
    # The browser tests turn the model off so their names do not depend on the machine.
    if platform != 'darwin' or os.environ.get('OFFICEKIT_FILE_NAMER_OFF') == '1':
        return None
    candidates = [Path(executable_path).parent / HELPER_BASENAME,
                  Path(module_file).resolve().parents[2] / '.build' / 'backend-sidecar' / 'dist' / 'officekit-backend' / HELPER_BASENAME]
    return next((path for path in candidates if path.is_file() and os.access(path, os.X_OK)), None)


def parse_reply(line):
    """The described fields, or None for an error or anything unexpected."""
    try:
        value = json.loads(line)
    except (ValueError, RecursionError):
        return None
    if not isinstance(value, dict) or set(value) != REPLY_FIELDS:
        return None
    if any(not isinstance(field, str) or len(field) > MAX_FIELD_CHARACTERS for field in value.values()):
        return None
    return value


class FileNamer:
    """Use as a context manager. ``status`` is known on entry; ``describe`` returns None whenever there is no answer."""

    def __init__(self, helper=None, find=find_helper, first_timeout=FIRST_REPLY_TIMEOUT_SECONDS, timeout=REPLY_TIMEOUT_SECONDS):
        self.helper = helper or find()
        self.first_timeout = first_timeout
        self.timeout = timeout
        self.status = 'unsupported'
        self.process = None
        self.replies = None
        self.failures = 0
        self.answered = False
        self.closed = False
        self.lock = threading.Lock()

    def __enter__(self):
        if self.helper:
            try:
                result = subprocess.run([str(self.helper), '--status'], capture_output=True, check=False, timeout=STATUS_TIMEOUT_SECONDS)
                answer = result.stdout.decode('ascii', 'ignore').strip()
                self.status = answer if result.returncode == 0 and answer in STATUSES else 'unsupported'
            except (OSError, subprocess.TimeoutExpired):
                self.status = 'unsupported'
        return self

    def __exit__(self, *_exc):
        self.close()

    def close(self):
        """Also called from the thread that stops a scan, so a waiting ``describe`` returns at once."""
        self.closed = True
        self._stop()

    def _stop(self):
        with self.lock:
            process, self.process = self.process, None
        if process is None:
            return
        process.kill()
        process.wait()
        for stream in (process.stdin, process.stdout):
            try:
                stream.close()
            except OSError:
                pass

    def _start(self):
        with self.lock:
            if self.process is not None or self.closed:
                return self.process
            process = subprocess.Popen([str(self.helper)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, close_fds=True)
            replies = queue.Queue()

            def read():
                try:
                    while line := process.stdout.readline(MAX_REPLY_BYTES):
                        replies.put(line)
                except (OSError, ValueError):
                    pass
                replies.put(None)

            threading.Thread(target=read, name='officekit-file-namer', daemon=True).start()
            self.process, self.replies = process, replies
            return process

    def describe(self, text):
        if self.status != 'available' or self.closed or not text.strip():
            return None
        try:
            process = self._start()
            if process is None:
                return None
            process.stdin.write(json.dumps({'text': text}).encode('utf-8') + b'\n')
            process.stdin.flush()
            line = self.replies.get(timeout=self.timeout if self.answered else self.first_timeout)
        except (OSError, ValueError, queue.Empty):
            line = None
        if self.closed:
            return None
        if line is None:
            # A late answer must not be taken for the next file's, so the process is replaced.
            self._stop()
            self.failures += 1
        else:
            self.answered = True
            self.failures = 0
        if self.failures >= MAX_FAILURES_IN_A_ROW:
            self.status = 'unsupported'
        return parse_reply(line) if line else None
