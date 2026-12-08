"""Files slice catalogue entries.

Six tools are listed for the Files category (UI item 19): Rename files (``batch_rename``), ZIP & archives
(``archive_manager``), Compare (``folder_compare``), File inspector (``file_inspector``), Find files (``find_files``)
and Split & join (``file_split_join``). The four of those that were already catalogued live in ``engine_comms``.

Every other ID below is a search entry only: the app hides it from browsing and opens the merged tool in the matching
mode or chip, so old names, keywords, favourites and recents keep working. They add no engine. Development-only: none of
these IDs appear in ``release-profile.json``. In the private beta the app treats ``file_inspector`` as allowed when the
released ``file_hash`` or ``file_type`` tool is, because it replaces them.
"""

TOOLS = [
    {"id": "file_inspector", "name": "File inspector", "category": "File Utilities", "tab": "workspace", "desc": "Real type, size, dates, permissions and checksums for a file, with a check-against field", "icon": "fa-circle-info"},
    {"id": "find_files", "name": "Find files", "category": "File Utilities", "tab": "workspace", "desc": "In one folder: files not opened for a while, empty files and folders, broken links, wrong extensions. Review only", "icon": "fa-magnifying-glass"},
    {"id": "zip_create", "search_only": True, "name": "Create ZIP", "category": "File Utilities", "tab": "workspace", "desc": "Pack selected files and folders into a new ZIP. Originals stay unchanged", "icon": "fa-file-zipper"},
    {"id": "zip_extract", "search_only": True, "name": "Extract ZIP", "category": "File Utilities", "tab": "workspace", "desc": "Extract selected entries from a ZIP or supported archive into a new folder. The archive is not changed", "icon": "fa-file-zipper"},
    {"id": "archive_inspector", "search_only": True, "name": "Archive inspector", "category": "File Utilities", "tab": "workspace", "desc": "Browse the contents and sizes of a supported archive without extracting it", "icon": "fa-file-zipper"},
    {"id": "file_info", "search_only": True, "name": "File info", "category": "File Utilities", "tab": "workspace", "desc": "See size, dates, permissions and hard-link counts for selected files. Links are shown, not followed", "icon": "fa-circle-info"},
    {"id": "file_compare", "search_only": True, "name": "Compare two files", "category": "File Utilities", "tab": "workspace", "desc": "Check whether two files are identical and see where they first differ, with a bounded text view", "icon": "fa-code-compare"},
    {"id": "file_age_finder", "search_only": True, "name": "File age finder", "category": "File Utilities", "tab": "workspace", "desc": "Find files whose modified or created date falls inside a range, using this Mac's time zone", "icon": "fa-calendar-days"},
    {"id": "empty_file_finder", "search_only": True, "name": "Empty file finder", "category": "File Utilities", "tab": "workspace", "desc": "List zero-byte files for review. Nothing is removed", "icon": "fa-file"},
    {"id": "empty_folder_finder", "search_only": True, "name": "Empty folder finder", "category": "Storage & Cleanup", "tab": "workspace", "desc": "Find empty folders from the deepest level up. Review only; nothing is removed", "icon": "fa-folder-open"},
    {"id": "symlink_inspector", "search_only": True, "name": "Symlink inspector", "category": "File Utilities", "tab": "workspace", "desc": "Find links in a folder and see where each one points, without following them", "icon": "fa-link"},
    {"id": "trash_restore", "name": "Restore from Trash", "category": "Storage & Cleanup", "tab": "workspace", "desc": "Put back files and folders that OfficeKit moved to Trash", "icon": "fa-trash-arrow-up"},
]

KEYWORDS = {
    "file_inspector": ["inspect file", "file info", "file information", "file properties", "file size", "file details", "file type", "detect file type",
                       "real file type", "extension mismatch", "checksum", "file checksum", "sha256", "sha-256", "sha512", "sha-512", "md5", "file hash",
                       "file digest", "verify checksum", "compare checksum", "permissions", "file dates", "symlink", "symbolic link",
                       "photo details", "exif", "photo metadata", "camera info", "gps in photo", "dominant colors", "dominant colours", "photo colors"],
    "find_files": ["find files", "old files", "files not opened", "files older than", "recent files", "empty files", "zero byte files", "find empty files",
                   "empty folders", "find empty folders", "empty directories", "broken links", "dangling links", "symlinks", "wrong extension", "files by date",
                   "modified between", "date range files"],
    "zip_create": ["new zip", "pack zip", "zip selected files"],
    "zip_extract": ["unpack zip", "zip extraction", "extract files from zip"],
    "archive_inspector": ["inspect archive", "archive contents", "list archive contents"],
    "file_info": ["file information", "file properties", "file size", "file details", "file attributes", "hard links", "permissions"],
    "file_compare": ["compare files", "file diff", "binary compare", "byte compare", "identical files", "file difference", "diff two files"],
    "file_age_finder": ["old files", "files by date", "modified date", "created date", "date range files", "files older than", "recent files"],
    "empty_file_finder": ["zero byte", "zero byte files", "empty files", "find empty files", "0 byte files"],
    "empty_folder_finder": ["empty folders", "find empty folders", "empty directories", "blank folders", "empty dirs"],
    "symlink_inspector": ["symlinks", "symbolic links", "find links", "broken links", "dangling links", "link checker", "where links point"],
    "trash_restore": ["restore", "put back", "undelete", "recover from trash", "restore from trash", "undo trash", "trash restore"],
}
