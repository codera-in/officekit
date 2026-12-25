# Rename files: By content — low-level design

**Version:** 1.0.5 · Note on test files of the 1.0.190 window named here, 2026-12-25. Earlier: 1.0.4 · Undo waits when any file is on a drive that is away, 2026-12-22. Earlier: 1.0.3 · `engine_name_marks.py`; undo and unpacked files, ejected drives, 2026-12-22. Earlier: 1.0.2 · Undo touches only the same file (review round 2), 2026-12-22. Earlier: 1.0.1 · Review round 1: undo and descriptor behaviour, 404 for an expired scan, 2026-12-22. Earlier: 1.0.0 · First version, 2026-12-22. Design: `docs/hld/rename-by-content.md`.

Test files (2026-12-25): tests named here that are no longer in the tree were the 1.0.190 window's. They were migrated to the redesigned window and deleted; `docs/parity/test-migration/README.md` lists each one with the test files that hold its cases now.

## Files

| Path | Change |
| --- | --- |
| `src-tauri/macos-file-namer.swift` | New helper `officekit-file-namer`. `--status` prints `available`, `off`, `preparing` or `unsupported`. Otherwise one JSON line in (`{text}`), one out (`{kind, organisation, person, topic}` or `{error}`); exit 69 without the model. A new session per file, greedy sampling, 2,000 characters in, 120 tokens out. |
| `scripts/build-backend-sidecar.mjs` | `namerHelperArgs` (macOS 14 target, FoundationModels linked weakly) and `sdkHasFoundationModels`; builds the helper beside the Vision helper, where `sign-macos-helpers.mjs` signs it. |
| `officekit/engines/engine_file_namer.py` | `FileNamer`: one process per scan, 45 s for the first answer and 15 s after, process replaced after a timeout so a late answer is never used for the next file, given up after three failures, `close()` from another thread ends a wait. |
| `officekit/engines/engine_content_names.py` | Pure rules: `is_random_name`, `matches_contents`, `usable_title`, `first_line_title`, `find_date`, `name_from_description`, `clean_stem`, `unique_name`. |
| `officekit/engines/engine_content_peek.py` | `reader_for(name)` and one bounded reader per type; `render_first_page` for scans, under the preview engine's PDFium lock (other engines call PDFium without a lock, as before). |
| `officekit/engines/engine_rename_suggest.py` | `RenameScan`: main lane (short reads), picture lane, model lane; `live()` for the status, `result()` for the report; `skip_folder`. |
| `officekit/engines/engine_file_jobs.py` | Kinds `rename-suggest` and `rename-choices`; `_rename_plan` shared with `rename-preview`; clash `changed`; scans and their selection held for 2 hours. |
| `officekit/engines/engine_name_marks.py` | `settle(path)` and `is_settled(path)`: the name-settled attribute through `getxattr`/`setxattr`, never following a link. `_settle_names` in the jobs engine calls it after a `rename-choices` plan was applied, for the same inode only; `RenameScan` counts a settled file as fine before opening it. |
| `officekit/engines/engine_file_selections.py` | `iter_files(skip_folder=)`, `keep`, `release`. |
| `assets/officekit-file-tools.js`, `assets/officekit-slice-files.css` | By content page: `contentRead`, `contentPaint`, `contentCheck`, `contentApply`, `contentSummary`. |
| `officekit/engines/engine_comms.py` | Description and search words of `batch_rename`. |
| `scripts/smoke-macos-dmg.mjs` | The packaged helper targets macOS 14 and reports its status. |

## Fixed on the way

Undo was promised for the session, but its selection expired after 30 minutes without use, and Undo then failed. `_remember_undo` now holds the selection as long as the undo record, and releases it when no other undo needs it. An undo record is removed only after the undo worked, a file that was opened or edited in between can still be undone, and one that was moved, deleted or replaced by another file no longer blocks the others (`missing` in the report). "Same file" means the same inode, or the same creation time for apps that save by replacing the file; a whole-second creation time proves nothing, because unpacked files share them. When the drive of any of its files is not connected, the undo fails and is kept whole; a deleted folder ends it. A rename holds one descriptor per folder instead of one per file, so a large batch stays within the 256 open files macOS allows by default.

## Errors

| Case | Result |
| --- | --- |
| Password, damaged or oversized file | Counted under `skipped`; the scan goes on |
| Unexpected error in one file | Counted as `unreadable`; the scan goes on |
| File changed after the scan | Clash `changed`, shown beside the name |
| Name taken, repeated or invalid | Clash `exists`, `duplicate`, `invalid`; Rename is off until fixed |
| Scan not finished, not a scan, or of another selection | 409 "Read the files again before renaming" |
| Scan expired | 404 |
| File not among the suggestions | 422 |
| Stop | The job ends `ready` with `stopped: true` |

## Tests

`tests/test_rename_by_content_unittest.py`, `tests/file-tools.test.mjs`, `tests/sidecar-build.test.mjs`, `ui-tests/file-tools.spec.mjs`, `node scripts/run-macos-file-namer-tests.mjs`.
