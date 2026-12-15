# Storage: developer devices, Claude session history and System Data — HLD

**Version:** 1.0.2 · PR review: unavailable simulators deleted by udid, only those the check listed, 2026-12-15. Earlier: 1.0.1 · Review round 1: devices run before the duplicate pass with simctl timeouts, xcrun only when a CoreSimulator folder exists, System Data for whole-computer checks only, 2026-12-15. Earlier: 1.0.0 · First version, 2026-12-15.

Mock: `design/mocks/storage-system-data.html` (owner: "1" = "Approve, build it", 2026-12-15).
Requirements and acceptance criteria: `review/storage-system-data/requirements.md`. Builds on
`docs/hld/storage-cleanup.md` (cache folders, fast pass, Space map); nothing there changes unless named here.

## Problem and scope

macOS showed 190.56 GB of "System Data" on the owner's Mac. Measured, it was Android emulators and SDK images
(33.6 GB), iOS simulator runtimes and devices (~42 GB), app data, swap, system temp and toolchains — not failed
updates. The Storage analyser listed none of the large developer items as something to clean, and gave the rest
one unexplained "System" figure.

In scope: four developer-device groups, Claude session history, an installer leftover group, and a read-only
"What else is System Data" list. Out of scope: anything that needs admin rights, Android SDK platforms, build-tools
and the NDK, other assistants' history, Windows and Linux mutation.

## Groups and how each is removed

| Group id | Section | One candidate per | Method | Removal | Eligible when |
|---|---|---|---|---|---|
| `android-emulators` | DEVELOPER DEVICES | `~/.android/avd/<name>.avd` folder | `trash` | `move_to_trash` of the folder, then its `<name>.ini` if that file's `path=` names this folder | darwin, owned, in home |
| `android-images` | DEVELOPER DEVICES | `~/Library/Android/sdk/system-images/<api>/<tag>/<abi>` | `trash` | `move_to_trash` of the folder | darwin, owned, in home |
| `ios-runtimes` | DEVELOPER DEVICES | runtime in `xcrun simctl runtime list -j` | `tool` | `/usr/bin/xcrun simctl runtime delete <identifier>` | darwin, `deletable: true` |
| `ios-unavailable` | DEVELOPER DEVICES | one, when `simctl list devices unavailable -j` lists any | `tool` | `/usr/bin/xcrun simctl delete <udid>…`: only the simulators this check listed that are still unavailable | darwin, count > 0 |
| `claude-history` | YOUR FILES | `~/.claude/projects/<project>` that holds session items | `trash` | each session item moved on its own (see below) | darwin, owned, in home, old session bytes > 0 |
| `leftovers` | LEFTOVERS | `/Applications/Install macOS*.app` | `trash` | `move_to_trash` | darwin, owned by the user (a root-owned installer is listed, not eligible) |

None of these groups is `safe`: nothing is pre-selected, nothing counts in "can be freed right now", and the menu-bar
summary's `safeBytes` and `yourFilesBytes` keep counting only the groups they counted before (R6, AC8).

### Claude session history (P-007)

A session item is a direct child of a project folder whose name is a UUID (`8-4-4-4-12` lower-case hex), either
`<uuid>.jsonl` (a regular file) or `<uuid>` (a folder of that session's side files). Nothing else in a project folder
is ever matched: `memory/` and any other name stay. The project folder itself is never moved or deleted.

- Scan: size = allocated bytes of the session items whose newest change (`max(mtime, ctime)`, the newest inside a
  folder) is older than 24 hours; the rest are counted as fresh. A project with no old session bytes is not listed.
- Cleanup: the project folder is re-listed under its held identity; each matching item that is still old, not a link,
  owned by the user and not open (one lsof snapshot, by prefix) is moved with `move_to_trash`, which records it for
  Restore. Outcome `moved` with the bytes moved, or `skipped` when nothing qualified.

### Simulator tool items

The candidate's private signature is `{'simctl': 'runtime', 'identifier': <uuid>}` or `{'simctl': 'unavailable'}`.
Execute lists again and runs only if the runtime is still listed and `deletable` (or unavailable devices still exist);
otherwise `skipped`. Commands run through `_command` (`shell=False`, trimmed env, 120 s timeout for simctl). The
saved last check stores the same marker, so a restored check keeps these rows and re-validates them the same way.

## System Data list

`report.systemData`: up to 8 read-only items, whole-computer checks on macOS only (empty otherwise).

```
StorageSystemItem = {id: 'swap'|'app-data'|'system-temp'|'toolchains'|'macos'|'snapshots'|'updates',
                     label: str, sizeBytes: int | null, note: str, partial: bool}
```

| id | Size from | Note |
|---|---|---|
| `swap` | sum of `st_size` of the files in `/System/Volumes/VM` | A restart frees it |
| `app-data` | the walk's folder size of `~/Library/Application Support` | Belongs to your apps |
| `system-temp` | the walk's size of `/private/var` | A restart clears part of it |
| `toolchains` | walk sizes of `/opt/homebrew`, `/usr/local`, `~/.rustup`, `~/.nvm`, `~/.fnm`, `~/.pyenv`, `~/.sdkman`, and the SDK's `ndk`, `build-tools`, `platforms` | In use |
| `macos` | walk size of `/System/Library/AssetsV2` | Needs admin; could not be measured in full (`partial: true`) |
| `snapshots` | `tmutil listlocalsnapshots /` count; size `null` | Shown only when there are some; macOS removes them when space is needed |
| `updates` | walk sizes of `/Library/Updates` and `/macOS Install Data` | Shown only when non-zero; macOS manages them |

A size the walk did not reach is `null` with "Could not be measured" (never a guess). `partial` is true when the
walk was truncated or the folder was not fully readable. The tree keeps folder sizes to depth 6, which covers every
path above. Deviation from the mock, stated: Time Machine local snapshots are a read-only row, not a selectable one;
deleting them needs `tmutil deletelocalsnapshots`, which asks for admin on current macOS (R10).

## Contract surface

- `StorageGroup` gains the six ids above; `StorageStatus.groups` max 16.
- `StorageReport.systemData: list[StorageSystemItem]` (default `[]`, max 8). The saved last check keeps
  `STATE_VERSION` 2: a saved report without `systemData` validates with the default (AC12).
- Plan `impact` adds "Xcode removes the selected simulator runtimes or unavailable simulators for good." when a
  simulator item is in the plan.
- No new routes. `officekit/mcp/registry.py` keeps every storage route as it is.

## UI

Per the approved mock. Sections in order: SAFE, DEVELOPER DEVICES, YOUR FILES (Claude session history first), WHAT
ELSE IS SYSTEM DATA (collapsed, Show/Hide row action), LEFTOVERS (only when found). Ticking Claude session history or
an iOS runtime shows a warning line under its group row. The confirm dialog names the simulator items; the primary
label follows the existing rule (Free / Move to Trash / Clean up). No new buttons.

## Flows

1. Check: fast pass (unchanged) → Downloads → walk → **devices** (Android, Claude, installer, simctl) → extras →
   tools → tree → **systemData** from the walk's tree (a whole-computer check only; a home or folder check returns
   `[]`). Devices run before the duplicate pass so a long walk never leaves them out; they have no deadline of their
   own, but each simctl listing gives up after 15 s and a delete after 120 s (measured on the developer's Mac: 0.4 s
   for the whole pass). `xcrun` runs only when a CoreSimulator folder exists (`/Library/Developer/CoreSimulator` or
   `~/Library/Developer/CoreSimulator`): on a Mac without Xcode, `/usr/bin/xcrun` is a stub that offers to install
   the developer tools.
2. Clean: plan (unchanged rules; tool items cannot run early) → execute routes by group: `claude-history` to the
   session mover, `android-emulators` to the folder move plus `.ini`, other folder trash items to the folder move
   (the Downloads recheck runs for `downloads` only), simctl tools to the simctl runner.

## Pitfalls check

- **P-007** (whole folder deleted on a decision about part of it): Claude history never moves the project folder;
  only UUID-named session items. Test writes `memory/` notes and other files and asserts each survives; mutation:
  widen the name match and see it red.
- **P-005** (guards that cannot fail): the UUID pattern, the freshness rule, the open-file check and the simctl
  re-validation each get a test that steps over the other guards; protected names are literals in the tests.
- **P-006** (open-file check on the item's own path only): emulator folders and session folders use the prefix
  snapshot (`OpenFiles.holds`), not the folder path alone.
- **P-004** (freshness by mtime alone): session freshness is `max(mtime, ctime)`.
- **P-002** (wiring tested only through helpers): tests drive `StorageCleaner.execute` with a fake runner, not only
  the parsers.

## Risks

- `simctl runtime delete` returns before the disk image is gone; the done screen says Xcode removes it.
- A running emulator holds open files under its folder; it is skipped. An emulator started after the snapshot is not
  seen (same stated limit as cache folders).
- The `.ini` beside an emulator is matched by its `path=` line; a hand-edited `.ini` that points elsewhere stays.
