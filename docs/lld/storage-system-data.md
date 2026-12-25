# Storage: developer devices, Claude session history and System Data — LLD

**Version:** 1.0.2 · Note on test files of the 1.0.190 window named here, 2026-12-25. Earlier: 1.0.1 · Review round 1: file map names what was built (`_xcrun` seam, simulator gate, `system_facts`), 2026-12-15. Earlier: 1.0.0 · First version, 2026-12-15.

Test files (2026-12-25): tests named here that are no longer in the tree were the 1.0.190 window's. They were migrated to the redesigned window and deleted; `docs/parity/test-migration/README.md` lists each one with the test files that hold its cases now.

HLD: `docs/hld/storage-system-data.md`. Contract: `API-CONTRACT.md` → "System-wide storage analysis and reviewed
cleanup" (v1.123.0).

## File map

| Path | Change | Ref |
|---|---|---|
| `officekit/engines/engine_storage_devices.py` (new) | Pure finders: `android_emulators(home)`, `android_images(home, emulators)`, `parse_runtimes(text)`, `parse_unavailable(text)`, `claude_projects(home, now)`, `session_items(folder)`, `is_session_name(name)`, `installer_apps(applications)`, `swap_bytes(folder)`, `snapshot_count(text)` | HLD Groups, System Data |
| `officekit/engines/engine_storage_cleaner.py` | New group ids, `DEVICE_GROUPS`, `SIMCTL_GROUPS`, `FOLDER_GROUPS`, `DEVICE_IMPACTS` (`YOUR_FILES_GROUPS` unchanged, so `summary()` is unchanged); `StorageSystemItem`; `StorageReport.systemData`; `_devices(job, candidates, skipped)`; `_system_data(walk)`; `_xcrun(argv)` seam with `_has_simulators()`, `_simctl_runtimes()`, `_simctl_unavailable()`; `system_facts`, `applications_root`, `vm_folder`, `simulator_folders`; execute routing (`_claude_outcome`, `_simctl_outcome`, `_move_companion` for the emulator `.ini`); `_private_marker`/`_simctl_marker` for saved checks; plan impact line | HLD Contract, Flows |
| `assets/officekit-storage.js` | Group ids/copy/sections, `systemData` validation, DEVELOPER DEVICES and LEFTOVERS sections, System Data section, warning lines, confirm copy for simulator items | HLD UI, mock frames 2–4 |
| `assets/officekit.input.css` | `.ok-storage-tag.is-dev`, `.is-info`, `.ok-storage-warn` | mock |
| `tests/test_storage_devices_unittest.py` (new) | Finders, Claude matcher, execute wiring with fake runner and fake lsof | AC1–AC10, AC12 |
| `tests/storage-cleaner-ui.test.mjs` | Validation, sections, preselect, warnings, confirm copy, System Data rows | AC1, AC7, AC9, AC11 |
| `ui-tests/storage-cleaner.spec.mjs` | Sections render, warning toggles, button count ≤ 3 | AC7, AC11 |
| Docs | HLD/LLD, ADR, contract, TEST-PLAN, TESTING, PRD rows, VERSION-HISTORY | versioning.md |

## Key interfaces

```python
# engine_storage_devices.py
SESSION_NAME = re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.jsonl)?')
def is_session_name(name) -> bool            # fullmatch only
def session_items(folder, now, fresh_seconds) -> dict  # {'old': [(path, stat, bytes)], 'freshCount', 'oldBytes', 'newestAt'}
def android_emulators(home) -> list[dict]    # {path, name, ini, sysdir, sizeBytes, lastUsedAt, stat}
def android_images(home, emulators) -> list[dict]  # {path, label, usedBy: [names], sizeBytes, stat}
def parse_runtimes(text) -> list[dict]       # {identifier, name, build, sizeBytes, deletable, lastUsedAt, path}
def parse_unavailable(text) -> list[dict]    # {udid, name, dataPath}
def snapshot_count(text) -> int
```

## Error handling

- Every finder swallows `OSError` per entry and returns what it could read; a JSON parse failure returns `[]`.
- simctl list/delete failures: `ValueError` → the candidate is not offered (scan) or `skipped` (execute).
- Execute keeps the existing exception mapping: `FileExistsError`/`ValueError` → `skipped`, other `OSError` → `failed`.

## Test-plan hooks

- Claude: memory notes, `CLAUDE.md`, a non-UUID folder and a UUID-named folder with `.md` inside a `memory/` all
  checked; mutation: change `fullmatch` to `match`/`search` and the test goes red.
- Fresh session kept: written "now", engine clock ahead (`LATER`) for old ones (P-004 method).
- Open session kept: fake `OpenFiles` holding a file inside a session folder (P-006).
- Emulator `.ini` moves only when its `path=` names the folder; a mismatching `.ini` stays.
- simctl: a fake `_xcrun` seam records argv; runtime gone or not deletable at execute → `skipped`, no delete argv.
- Whole-Mac facts (simctl, `tmutil`, `/Applications`, the VM volume) are read only when `system_facts` is on, which
  is the case for the app's instance (no roots). An instance built with fixture roots leaves them off, so no existing
  test reads this Mac's simulators; the new suite turns it on beside its fakes.
- An exception in the device pass is swallowed like tool detection's: an unreadable device folder never fails a check.
- Summary unchanged by device and Claude candidates (AC8).
- Old saved state without `systemData` restores (AC12).

## Checkpoint commits

1. `feat(storage): developer devices, Claude session history and leftovers in the engine` (+ tests)
2. `feat(storage): System Data list in the report` (+ tests)
3. `feat(ui): developer devices, Claude warning and System Data on the storage page` (+ tests)
4. `docs: storage system data design, contract and test map`
