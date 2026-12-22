"""A small hidden tag (extended attribute) on files whose name was settled in Rename files › By content.

The tag holds a fingerprint of the file's name, not the name itself, and counts only while the file still has that name.
Renaming the file elsewhere, or undoing the rename, therefore makes it eligible again. macOS only; elsewhere, and on disks
without extended attributes, nothing is written and nothing counts as settled.
"""

import ctypes
import hashlib
import os
import sys
import unicodedata

ATTRIBUTE = b'com.officekit.name-settled'
FINGERPRINT_BYTES = 16
XATTR_NOFOLLOW = 1

_libc = None
if sys.platform == 'darwin':
    _libc = ctypes.CDLL(None, use_errno=True)
    _libc.getxattr.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.c_uint32, ctypes.c_int]
    _libc.getxattr.restype = ctypes.c_ssize_t
    _libc.setxattr.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_size_t, ctypes.c_uint32, ctypes.c_int]
    _libc.setxattr.restype = ctypes.c_int


def _fingerprint(path):
    name = unicodedata.normalize('NFC', os.path.basename(path))
    return hashlib.sha256(name.encode('utf-8', 'surrogatepass')).hexdigest()[:FINGERPRINT_BYTES].encode('ascii')


def is_settled(path):
    """True when the person already renamed this file, or declined a new name, and it still has the same name."""
    if _libc is None:
        return False
    # One byte more than a tag holds, so a longer value never matches.
    value = ctypes.create_string_buffer(FINGERPRINT_BYTES + 1)
    size = _libc.getxattr(os.fsencode(path), ATTRIBUTE, value, len(value), 0, XATTR_NOFOLLOW)
    return size == FINGERPRINT_BYTES and value.raw[:size] == _fingerprint(path)


def settle(path):
    """Tag the file with its present name. A disk that refuses costs only a repeated suggestion, so it is no error."""
    if _libc is None:
        return False
    tag = _fingerprint(path)
    return _libc.setxattr(os.fsencode(path), ATTRIBUTE, tag, len(tag), 0, XATTR_NOFOLLOW) == 0
