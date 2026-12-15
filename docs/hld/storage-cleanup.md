# Storage cleanup — HLD

**Version:** 1.0.6 · Renamed to storage cleanup; PR 71 review: skipped and protected folders inside units, measured identity, home boundary for generated folders, bounded Downloads pass, per-folder in-use refresh and Downloads recheck (stated limits), guarded unlink, development-only tools, 2026-12-15. Earlier: 1.0.5 · Review round 2: `~/.claude/projects` and `~/.cursor/projects` are never units (project memory), 2026-12-15. Earlier: 1.0.4 · Owner choices 2026-12-14 (ADR "Storage cleanup" in `docs/ARCHITECTURE.md`); approved mock
`design/mocks/storage-cleanup.html` ("Approved, build it"). Requirements: `review/storage-cleanup/requirements.md`.

## Problem and scope

The Storage analyser finds plenty, but it frees space slowly. Caches are moved to the Trash file by file, in 200-file plans and
2,000 files per check, and nothing comes back until Empty Trash. It also misses browser profile caches, logs and Xcode device
support, offers iCloud sync state as a cache, judges old downloads file by file by modified date only, and shows
nothing until a two-minute whole-disk walk ends. There is also no way to remove an app with its leftovers, review startup items or
check the Mac's security settings in one place.

In scope: R1–R9. Not in scope: Windows or Linux cleanup (still macOS-only mutation), an AI chat (agents already use MCP),
and changing Docker handling.

This is a local desktop feature. It has no database, tenant or network. The multi-tenant, DBA and AWS rules don't apply
(`.claude/se-rules/conventions.md`). Data-model changes are limited to the report DTOs and the saved last check
(`STATE_VERSION` 1 → 2; a version 1 file is discarded, so the page asks for a new check).

## 1 · Storage analyser

### 1.1 Cache folders as units, deleted now (R1, AC1, AC2)

- A safe candidate becomes one **cache folder**: `~/Library/Caches/<app>`, a browser profile's cache folder, a
  `DerivedData/<project>`, a `DeviceSupport/<version>`, `CoreSimulator/Caches`, `~/Library/Logs/<entry>`, a package cache
  root, an AI assistant cache folder (group `assistant`, owner decision 2026-12-15 "Delete like caches"; settings and
  config are never units, nor are `~/.claude/projects` and `~/.cursor/projects`, which hold each project's memory
  beside its transcripts), or a project's generated folder (`node_modules`, `target`, …).
- `method: "delete"` (new). `sizeBytes` counts the regular files in it that weren't changed in the last 24 hours
  (changed = the newer of the modified and status-change times: package tools keep an archive's old modified time when
  they extract or download a file, review round 1 CR-1)
  (`FRESH_SECONDS = 86_400`). `fileCount` and `newestAt` are new optional fields. A folder that has only fresh files
  is listed with `eligible: false` ("In use — kept").
- Execution (`_purge`) opens the unit through `open_parent` and checks its recorded identity (device and inode).
  It walks the folder descriptor-relative (`os.open(name, O_RDONLY|O_DIRECTORY|O_NOFOLLOW, dir_fd=…)`) and never follows
  a link (links are unlinked, not followed). It unlinks each regular file that is older than 24 hours, owned by the
  user and not open. Then it removes the emptied subfolders bottom-up. The unit folder itself stays, so the owning app
  keeps its folder.
- "Open" comes from an `lsof -Fn -w` snapshot of the user's processes, matched by prefix. It is taken again before
  each cache folder or Downloads folder once the last one is `OPEN_SNAPSHOT_MAX_AGE_SECONDS` (2 s) old (PR 71 review).
  If lsof fails, nothing in that folder is deleted or moved (fail closed). The outcome is `skipped` with "In-use check
  unavailable". **Stated limit:** in-use detection is best effort. A file an app opens after the snapshot, or while a
  large folder is being emptied, is not seen; the 24-hour freshness rule is the backstop.
- Just before each unlink, the file is read again by name in the held folder (no-follow). If it is no longer the same
  inode, owner and regular file, or it changed since the cutoff, it is kept. **Stated limit:** macOS has no unlink bound
  to an inode, so a replacement in the few instructions between that read and the unlink is not caught.
- Protected folders (`.git`, `.venv`, `venv`, `env`, `.ssh`, `.aws`, `.gnupg`, Trash) inside a unit are neither
  measured nor emptied; build artifacts beside them still are (`PROTECTED_FOLDERS`, shared with the disk walk).
- A purge looks at no more than 500,000 entries (`UNIT_ENTRY_LIMIT`, the same cap as measurement) and checks Stop
  before each one. A unit left with failures, or cut short by that cap or by Stop, stays in its check, smaller by what
  was freed, and can be cleaned again without a new scan. The listing of one folder is still read whole before its
  entries are removed: removing entries while APFS is mid-listing can skip entries.
- A measurement carries the identity of the folder it measured. When the path names another folder by the time the
  measurement ends, the figures are discarded and nothing is offered for it.
- A unit (cache, generated or Downloads folder) that is, holds or sits inside a skipped folder is not offered; the walk
  goes through it like any other folder and keeps out of the skipped one.
- A generated folder outside the home folder (another volume's project) is reported with its size but is `unsupported`;
  the purge checks the home boundary again and skips anything outside it.
- Freed bytes are the sum of `st_blocks × 512` of the unlinked single-link files. The new outcome status `deleted`
  reports them, and the execution's `reclaimedBytes` carries the total. `measuredFreeSpaceChangeBytes` stays as measured.
- Package caches are measured folder units. The npm, pip and uv tool-run cleanup is retired. Assumed: one deletion path
  is simpler, and it measures what it frees. Docker handling is out of scope and unchanged: its usage rows and its
  build-cache prune (`method: "tool"`, outcome `cleaned`) stay as they were. npm, pip and uv now report
  `cleanupSupported: false`.
- Your files (downloads, duplicates, similar photos) keep `method: "trash"`, the Restore ledger and the identity checks.
  `_trash` accepts a directory (a downloads folder). The single-link rule applies to regular files only, and a
  directory's open check uses the same lsof snapshot by prefix.

### 1.2 New groups (R2, AC3) and exclusions (R3, AC4)

| Group | Units (macOS, home-relative) |
|---|---|
| `browser` (new, safe) | Chromium family (`Library/Application Support/{Google/Chrome, BraveSoftware/Brave-Browser, Microsoft Edge, Arc/User Data, Vivaldi, com.operasoftware.Opera}`): each profile (`Default`, `Profile N`, `Guest Profile`, `System Profile`) × `Cache`, `Code Cache`, `GPUCache`, `DawnCache`, `DawnGraphiteCache`, `DawnWebGPUCache`, `Service Worker/CacheStorage`, `Service Worker/ScriptCache`; user-data `GrShaderCache`, `ShaderCache`, `GraphiteDawnCache`. Firefox `Library/Caches/Firefox/Profiles/*/cache2`. `Library/Caches/{Google, BraveSoftware, Microsoft Edge, Arc, company.thebrowser.Browser, com.apple.Safari, Firefox, Vivaldi, com.operasoftware.Opera}`. |
| `logs` (new, safe) | each entry of `Library/Logs` (DiagnosticReports included) |
| `xcode` (extended) | `Library/Developer/Xcode/DerivedData/<project>`, `Library/Developer/Xcode/{iOS,watchOS,tvOS,visionOS} DeviceSupport/<version>`, `Library/Developer/CoreSimulator/Caches` |
| `app-caches` | each other `Library/Caches/<app>` |

- Never offered, and not traversed for candidates (`SYNC_STATE_CACHES`): `com.apple.bird`, `CloudKit`, `com.apple.cloudd`,
  `com.apple.nsurlsessiond`, `com.apple.akd`, `FamilyCircle`. Their bytes still count in the disk bar's Caches category.
- Logins, history, cookies, bookmarks and settings sit beside these folders. Only the named cache folders are units.

### 1.3 Old downloads (R4, AC5)

- A pre-pass lists the top-level entries of `~/Downloads`, skipping `.DS_Store`, `.localized` and links. An entry's
  "last touched" is the newest of mtime, birth time, atime and Spotlight's `kMDItemLastUsedDate`. The Spotlight dates
  come from one `mdls` per 50 paths with a 10 s timeout; a missing value is ignored.
- The pass shares the walk's deadline (70% of the scan's 120 s) and stops on cancel. Spotlight is asked one window of
  four batches (200 paths) at a time, and no further window once 500 candidates are found (PR 71 review).
- A folder is walked (up to 200,000 entries). Any recent descendant makes it recent, and so does hitting the cap,
  the deadline or a cancel.
- An old entry becomes one `downloads` candidate (`method: "trash"`), whether it is a file or a folder. Files inside an
  offered entry don't enter the duplicate pool, and a generated folder inside Downloads (`target`, `.next`, …) is never
  a `delete` candidate on its own; its size stays in the Space map.
- The scan's age cutoff is kept with the check (and the saved last check). Just before a Downloads folder moves, its
  identity is checked and it is walked again against that cutoff; a recent descendant, or a walk that cannot finish,
  keeps it (`skipped`). A check restored without a cutoff keeps every Downloads folder. **Stated limit:** a file saved
  between that walk and the move goes to the Trash with its folder (it can be put back from Restore from Trash).

### 1.4 Fast pass, then the walk (R5, AC6)

- Phase `caches`: a `ThreadPoolExecutor(8)` measures every known unit, publishes the safe candidates and sets
  `safeReady: true` on the scan status (new field) along with `phase`. `POST /api/storage-cleanup-plans` accepts
  safe-group candidates while the scan is running once `safeReady` is true. Every other selection still needs `ready`.
  The UI reads those candidates once with `GET /api/storage-scans/{id}?candidates=safe` (`safeCandidates`, empty
  unless asked while the check runs); the finished report still lists folders freed early, so the UI leaves out the
  ids it already cleaned for that scan.
- Phase `disk`: the volume walk skips the measured unit folders (their totals go into the volume's categories) and the
  sync-state folders. Directory reads run on the same 8-thread pool, with a bounded queue of pending folders.
  The limits stay at 250,000 entries and 120 s.
- Phase `extras`: duplicates and similar photos, as today. Duplicate hashing reads the first and last 64 KB before the
  full hash, so files with identical headers split early.
- The automatic weekly check and `GET …/summary` are unchanged. `safeBytes` now counts delete units.

### 1.5 Space map (R6, AC7)

- The report gains an optional `tree`: one root per scanned volume (or the chosen folder), and nodes
  `{name, path, sizeBytes, cleanableBytes, category, children}`. Depth is at most 6 below the root, with at most 12
  children per node by size; the rest are folded into `{name: "N more", children: []}`. There are at most 2,000 nodes.
  `category` is the node's largest category. `cleanableBytes` is the sum of eligible candidates under it, capped at the
  node's size. After a cleanup, a partial clean or a restored check it is counted again from the candidates that are
  left (never subtracted); a folded "N more" block gets what its parent holds beyond its shown children and its own
  files, capped at its size and its earlier figure. A measured unit adds every file it holds to its folders' counts.
- Built from the walk's folder totals. Per-folder tracking is capped at 50,000 folders up to depth 7.
- UI: a "Clean up | Space map" segmented toggle in the meta line. The map is a squarified treemap, drawn with absolutely
  positioned buttons in plain DOM (solid category colour, white labels that hide by the block's rendered size through
  container queries), with a breadcrumb, hatching for the cleanable part, and a focus/hover detail row with
  Show in Finder (the existing `storage_reveal` for candidates; a folder reveal is new, see below) and Open.
  The keyboard works as mocked.
- A folder reveal needs a path the scan found: `POST /api/storage-scans/{id}/reveals` also accepts `{nodePath}` only when
  that path is a node in the scan's tree (an exact match; never a client-built path).

### 1.6 Storage UI changes (mocked)

- Primary label: "Free N GB" (delete only), "Clean up N GB" (mixed), or "Move N GB to Trash" (your files only).
- One confirmation dialog whenever something is deleted. It replaces the tool-cache dialog.
- Done state: "N freed", the old → new free space, per-group outcomes ("Deleted · 1 file in use and 2 changed today were kept"), and
  Empty Trash… only when something went to the Trash.
- While checking: once `safeReady`, the safe groups are actionable and the headline shows the safe total with
  "Still checking…".

## 2 · Applications tool (R7, AC9)

- Engine `officekit/engines/engine_applications.py`, routes:
  `POST /api/application-scans` (native grant) → 201 status;
  `GET /api/application-scans/{id}`;
  `POST /api/application-removal-plans {scanId, appIds[0..50], orphanIds[0..200]}` (at least one id; an app's own
  leftovers go with it, `orphanIds` are leftovers of apps no longer installed) → plan (5-minute expiry, identity snapshot);
  `POST /api/application-removal-plans/{id}/execution` (native grant);
  `POST /api/application-scans/{id}/reveals {itemId}` and `POST /api/application-scans/{id}/uninstallers {appId}`
  (native grant; both return `{path}` and the shell opens it).
- Discovery: `.app` bundles one level deep (and one vendor folder deep) in `/Applications` and `~/Applications`.
  It reads `Info.plist` (bundle id, name, version), the App Store receipt, the bundle size (parallel walk), and
  `kMDItemLastUsedDate` (batched `mdls`). Apple apps (`com.apple.*`) are listed but can't be selected.
  `/System/Applications` is not listed.
- Leftovers, by exact bundle id only, in `~/Library/{Application Support, Caches, Containers, Preferences (id.plist,
  ByHost/id.*.plist), Saved Application State/id.savedState, Logs, HTTPStorages (id, id.binarycookies), WebKit,
  Application Scripts, Cookies/id.binarycookies}`.
- Leftovers of removed apps are reverse-DNS-named entries in the same folders whose id matches no installed bundle id,
  neither as a prefix nor as an extension. The installed set is the bundle ids of every application Spotlight knows
  (`mdfind kMDItemContentType == com.apple.application-bundle`, 10 s timeout). Without Spotlight, orphans aren't offered.
  `com.apple.*` and Group Containers are never offered.
- Selectable only when the bundle and its parent are writable by the user, it isn't running (a `ps -axo comm=`
  snapshot matched by bundle prefix, checked again at execution), and it isn't Apple's. An app with an `Uninstall*.app`
  inside its bundle or vendor folder offers "Open uninstaller" instead.
- Removal moves the bundle and each leftover with the storage engine's `_trash` (identity, lsof, ledger). Outcomes are
  `moved`, `skipped` or `failed` per path.

## 3 · Startup items tool (R8, AC10)

- Engine `officekit/engines/engine_startup_items.py`, routes:
  `GET /api/startup-items` and `POST /api/startup-item-changes {itemId, enabled}` (native grant) → the updated item.
  Response shapes are in `API-CONTRACT.md`. A change is a POST to a change resource rather than
  `PATCH /api/startup-items/{itemId}` because the release manifest accepts only GET, POST and DELETE
  (`engine_release_profile.py`); kept on purpose (review round 1, ARCH-1).
- Lists `*.plist` in `~/Library/LaunchAgents` (scope user) and `/Library/LaunchAgents` (scope all). Labels
  `com.apple.*` and LaunchDaemons are never listed. `id` is a hash of the plist path.
  The label must match `^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$`, or the item is shown but can't be switched.
- `enabled` comes from `launchctl print-disabled gui/<uid>`, falling back to the plist's `Disabled` key. `loaded` comes
  from `launchctl list`. `broken` means the program is missing. `publisher` is the `codesign -dv` Authority Team name,
  best effort with a 3 s timeout, cached per program.
- A switch runs `launchctl enable|disable gui/<uid>/<label>`, then `bootstrap` or `bootout gui/<uid> <plist>`
  (an argument vector, never a shell). An all-users item tries that first; on a permission error it runs the same two
  commands through `osascript … with administrator privileges`. The label and plist path go in as validated literals,
  quoted with a dedicated quoting function. The admin prompt is the only shell string, and it is unit-tested against
  injection.
- Agents: the list is an agent action; the change route goes in `NOT_FOR_AGENTS` (process control).

## 4 · Security check tool (R9, AC11)

- Engine `officekit/engines/engine_security_check.py`, route `GET /api/security-status` →
  `{checkedAt, items:[{id, state: on|off|current|outdated|unknown, detail}]}`.
  Ids: `firewall`, `filevault`, `gatekeeper`, `sip`, `xprotect`, `auto-security-updates`.
- Sources: `socketfilterfw --getglobalstate`, `fdesetup status`, `spctl --status`, `csrutil status`, XProtect
  `Info.plist` version and bundle date (outdated after 30 days), and `/Library/Preferences/com.apple.SoftwareUpdate.plist`
  `CriticalUpdateInstall` and `ConfigDataInstall` (missing means on). Each command has a 5 s timeout and a pure
  parser; unparseable output is `unknown`.
- Native `security_settings_open({pane})`, where pane is one of `firewall`, `filevault`, `privacy-security`,
  `software-update` or `login-items` (the Startup items page's Login Items link), opens a fixed
  `x-apple.systempreferences:` URL. It is a main-window native command, not an agent action: agents reach API routes
  only, and `GET /api/security-status` is the agent action (review round 1, ARCH-3). Response shapes are in
  `API-CONTRACT.md`.

## 5 · Cross-cutting

- Registration: the new tools are in the catalogue (Applications under Storage & Cleanup; Startup items and Security check
  under System), search and licence classes like their category neighbours. They are development-only: they are not in
  `release-profile.json`, and adding them there needs the owner's later approval. Every new route is in
  `officekit/mcp/registry.py` (reads as actions; mutations in `NOT_FOR_AGENTS` with "moves or changes user files or
  processes"), and the consumers are kept in step (AGENTS.md).
- Native commands: `application_scan_start`, `application_removal_apply`, `application_reveal`,
  `application_uninstaller_open`, `startup_item_set` and `security_settings_open`. Each is classified in
  `license_gate.rs` and registered in both `invoke_handler` lists.
- Request body caps are added in `app.py` for each new route (1–32 KiB).

## Pitfalls check

- P-157 (paths are not deletion authority): every mutation addresses a scan or plan id. Paths come only from the
  engine's own discovery, with identity re-checked under a held parent descriptor.
- P-034 (protected descendants): the protected and sync-state names are never units; the unit walk never leaves its root
  (no-follow, same device).
- P-002 (native behaviour tested only through helpers): `_purge`, `startup_item_set` and the admin path are tested
  through their production entry points with fake `lsof`, `launchctl` and `osascript` executables on a fixture tree.
  The test plan asks for a mutation proof on each wiring line.
- P-003 does not apply (no capture-bar overlay).

## Risks

- Deleting a cache an app is using without holding it open. Mitigations: the 24-hour freshness rule, the lsof
  snapshot (refreshed before each folder), the re-read before each unlink, the warning copy, and the units are
  rebuildable caches only. The windows that remain (a file opened after the snapshot; a file replaced between the
  re-read and the unlink; a file saved into a Downloads folder between its last walk and its move) cannot be closed
  from user space and are stated limits, not guarantees.
- The saved last check: writes are ordered (`persist_lock`), and each builds its payload under the engine lock, so the
  file last written always holds the latest report.
- Spotlight dates can be missing. That makes downloads look older, so the stat times are still used and the folder
  walk decides "recent".
- Removing apps: the Trash move keeps a Restore record, and the confirmation names each app.
