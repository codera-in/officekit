# Storage cleanup — LLD

**Version:** 1.0.5 · Renamed to storage cleanup; PR 71 review: Trash helper interfaces corrected, tool and cleaned statuses, purge budget, 2026-12-15. Earlier: 1.0.4 · Review round 2: project memory folders are never units, 2026-12-15. Earlier: 1.0.3 · Review round 1 fixes, 2026-12-15. Earlier: 1.0.2 · HLD: `docs/hld/storage-cleanup.md` (owner agreed 2026-12-14). Section refs (§) point to the HLD.

## File map

| Path | Change | Ref |
|---|---|---|
| `officekit/engines/engine_storage_cleaner.py` | Unit rules (`CACHE_UNIT_RULES`, `BROWSER_*`, `SYNC_STATE_CACHES`, `FRESH_SECONDS`), `_known_units()`, `_measure_unit()`, fast pass on an 8-thread pool, `safeReady`/`phase` on the job, `_purge()` + `_open_snapshot()`, `method: delete`, outcome `deleted`, `reclaimedBytes`, downloads pre-pass (`_downloads_items`, `_spotlight_last_used`), directory-capable `_trash`, head+tail duplicate pass, the folder tree (`_tree`), a node-path reveal, retired tool cleanup, `STATE_VERSION = 2` | §1 |
| `officekit/engines/engine_app_trash.py` (new) | `move_to_trash(path, expected_identity, ledger, open_paths)`: a no-replace move of a file **or folder** into `~/.Trash` with a ledger record, shared by Storage and Applications. `lsof_snapshot()` returns the open paths of the user's processes and fails closed. | §1.1, §2 |
| `officekit/engines/engine_applications.py` (new) | DTOs `ApplicationScanStatus`, `ApplicationRemovalPlanRequest`, `ApplicationRemovalPlan`, `ApplicationRemovalExecution`, `ApplicationRevealRequest`; `ApplicationsEngine` with scan, plan, execute, reveal and uninstaller. | §2 |
| `officekit/engines/engine_startup_items.py` (new) | DTOs `StartupItemList`, `StartupItemChange`; `StartupItemsEngine.list()` and `.set(item_id, enabled)`; pure parsers for `print-disabled` and `launchctl list`; `admin_script(commands)` quoting. | §3 |
| `officekit/engines/engine_security_check.py` (new) | DTO `SecurityStatus`; pure parsers per source; `SecurityCheck.status()`. | §4 |
| `app.py` | Routes: `POST/GET /api/application-scans[/{id}]`, `POST /api/application-scans/{id}/reveals`, `POST /api/application-scans/{id}/uninstallers`, `POST /api/application-removal-plans`, `POST /api/application-removal-plans/{id}/execution`, `GET /api/startup-items`, `POST /api/startup-item-changes`, `GET /api/security-status`; body caps; reveal accepts `nodePath`. | §1.5, §2–4 |
| `officekit/engines/engine_license_gate.py` | `ROUTE_FEATURES` entries (`None`, like storage) | §5 |
| `release-profile.json` | Unchanged: new tools stay development-only until the owner adds them | §5 |
| `officekit/mcp/registry.py` | `system` group actions `startup-items` (GET) and `security-status` (GET); `NOT_FOR_AGENTS` for `/api/application-*` and `/api/startup-item-changes` | §5 |
| `assets/agent-skill/SKILL.md`, `docs/MCP-AGENT-SUPPORT.md` | the `system` action lines | §5 |
| `officekit/engines/engine_comms.py` | `TOOL_REGISTRY` + keywords: `applications` (Storage & Cleanup), `startup_items`, `security_check` (System) | §5 |
| `index.html` | `OFFICEKIT_TOOL_DESTINATIONS` (workspace direct pages), script tags, a System tile colour (unchanged) | §5 |
| `assets/officekit-files.js` | shell actions for the three ids; each screen hides the others | §5 |
| `assets/officekit-storage.js` | delete units, new groups, new labels and dialog, done state, safeReady during the check, Space map view | §1.6, §1.5 |
| `assets/officekit-storage-map.js` (new) | pure `squarify(nodes, w, h)` + `officekitStorageMap(report)` renderer | §1.5 |
| `assets/officekit-applications.js`, `assets/officekit-startup.js`, `assets/officekit-security.js` (new) | the three tool pages as mocked | §2–4 |
| `assets/officekit.input.css` | treemap, app rows, switches, status pills | mock |
| `scripts/build-ui-assets.mjs` | the new asset files | §5 |
| `src-tauri/src/workspace_native.rs` | commands `application_scan_start`, `application_removal_apply`, `application_reveal`, `application_uninstaller_open`, `startup_item_set`, `security_settings_open`; `storage_reveal` gains optional `node_path` | §5 |
| `src-tauri/src/lib.rs`, `license_gate.rs`, `ergonomics_access.rs` | register (both lists), classify `Paid`, main-window prefixes `application_`, `startup_item_`, `security_settings_` | §5 |
| `API-CONTRACT.md`, `DESIGN_SYSTEM.md`, `docs/TOOL-GUIDE.md`, `docs/FIRST-MAC-RELEASE.md`, `docs/PRD.md`, `docs/TESTING.md`, `docs/VERSION-HISTORY.md` | contract rows, design rules, tool rows and counts, AC list, test map, version rows | §5 |

## Key interfaces

```python
# engine_app_trash.py
def lsof_snapshot(executable=LSOF, runner=subprocess.run) -> OpenFiles  # this user's processes; ValueError when inconclusive
OpenFiles.holds(path: str) -> bool               # path itself or any descendant open
def move_to_trash(path, expected, *, home, ledger, open_files, size, rename=..., remember=None) -> bool
                                                 # True = ledger record kept; Trash name bounded to 255 bytes

# engine_storage_units.py
def measure_unit(path, now, ...) -> dict         # adds totalCount and identity (the folder measured)
def purge_unit(path, expected, *, now, open_files, uid=None, fresh_seconds=..., limit=UNIT_ENTRY_LIMIT,
               stopped=None) -> dict             # adds truncated; protected folders kept

# engine_storage_cleaner.py
StorageCandidate.method: Literal['trash', 'unsupported', 'delete', 'tool']
StorageCandidate.fileCount: int = 0
StorageOutcome.status: Literal['moved', 'deleted', 'cleaned', 'skipped', 'failed']
StorageStatus.safeReady: bool; StorageStatus.phase: Literal['caches', 'disk', 'extras', 'done']
StorageReport.tree: list[StorageTreeNode] = []        # max 2000 nodes total
RevealRequest: candidateId | nodePath (exactly one)
```

Errors keep the existing safe-detail envelope. New 4xx: a plan during a running check that includes a non-safe candidate,
or any plan before the cache folders are measured (`safeReady` false), returns 409 "Wait for the check to finish to
clean your files." (`ScanStillRunningError`); a cancelled or failed check stays 422.

## Test-plan hooks

- `tests/test_storage_cleanup_unittest.py` (new). A fixture home with Chrome profile caches, `Library/Logs`, DeviceSupport,
  sync-state folders, a Downloads folder with a recently opened file, a symlink out of a cache unit and a fresh file.
  Tests drive `submit`, then `plan`, then `execute` (the production entry points) with a fake `lsof` on `PATH`. Mutation
  proofs: removing the no-follow flag, the freshness check, the lsof check or the sync-state exclusion turns a test red.
- `tests/test_applications_unittest.py`, `tests/test_startup_items_unittest.py`,
  `tests/test_security_check_unittest.py` (new): parsers, fake executables, identity and running checks, and
  admin-script injection cases.
- `tests/storage-cleaner-ui.test.mjs`: the new keys and groups, delete labels, the dialog and the done state.
  `tests/storage-map.test.mjs`: squarify areas and bounds. Button counts for the new pages go in
  `tests/new-system-tools-ui.test.mjs`.
- Existing route, licence, release, MCP, catalogue and count tests are updated as each registry grows.

## Checkpoint commits

1. docs: ADR, HLD, LLD, mock, requirements
2. feat(storage): delete units, new groups, sync exclusion, downloads rule, fast pass, tree (engine + tests)
3. feat: Applications, Startup items and Security check engines and routes (+ registries, tests)
4. feat(tauri): native commands
5. feat(ui): storage page changes, Space map, three tool pages (+ UI tests)
6. docs: contract, design system, guides, version history

As built: the early cache candidates come from `StorageCleaner.status(key, safe_candidates=True)` behind
`?candidates=safe`; the Space map lives in `assets/officekit-storage-map.js` (`officekitStorageSquarify`,
`officekitStorageMapView`); the three new pages share `assets/officekit-system-tools.js` and `.css`.

Simplify pass: the engine owns what was cleaned. A plan records its `scanId`; after execution `_forget` drops the
moved, deleted and cleaned ids from that check's candidates, tallies, report and saved copy (so the menu-bar
summary and agents see the disk as it is, and a plan cannot name them again), and a check still running leaves
them out of its report when it ends. The UI no longer keeps its own cleaned-id map. `safeReady` is set before the
Downloads pass, and Spotlight is asked only about items the file dates already call old, in 50-path `mdls` batches run four at a time (`SPOTLIGHT_WORKERS`). One Spotlight date
parser (`parse_mdls` in `engine_app_trash.py`) serves Storage and Applications; the new engines check the grant
with `is_native_grant_valid`.

## Review round 1 fixes (2026-12-15)

- Freshness: `changed_at(value) = max(st_mtime, st_ctime)` in `engine_storage_units.py` decides "changed today" for the
  measure and the purge (CR-1). Tests run on a clock three days ahead (`LATER`), because a test cannot set ctime.
- AI assistant caches (owner decision): `ASSISTANT_CACHE_FOLDERS`, `ASSISTANT_FOLDERS` and `ASSISTANT_HOME_PATHS`
  live in `engine_storage_units.py` and become units of group `assistant`; per-file assistant candidates are gone.
- A check that finishes after a cleanup leaves the cleaned candidates out and lowers `cleanableBytes` on the tree
  nodes that held them (`StorageCleaner._without`, CR-4). `phase` changes under the lock (CR-7).
- A Downloads folder is moved only with an lsof snapshot that shows nothing open inside it (CR-3).
- Purge outcomes split "N files in use kept" and "M changed today kept" (QA-7).
- Applications: a check still running is `CheckRunningError` (409), an id not in the check is
  `ItemUnavailableError` (404), other OS errors 500 (ARCH-2); the unreachable plan-path dedupe was removed (QA-5).
- Rust: Applications and Startup items commands map the API status to their own fixed messages
  (`system_tool_error`, DEVOPS-3); `security_settings_open` accepts `login-items`.
- Round 2 (CR-8): `.claude/projects` left `ASSISTANT_HOME_PATHS` and `_cache_roots`, and `.cursor/projects` left
  `ASSISTANT_FOLDERS`: both hold a project's memory or notes beside its transcripts.
