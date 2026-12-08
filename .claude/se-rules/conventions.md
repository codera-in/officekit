---
version: 1.0.1
---

# Repo conventions: OfficeKit desktop app (public, GPL-3.0-only)

> Catch-all for repo-specific rules. The licensing and support services, infrastructure and signing live in a
> private repository; nothing in this repo may depend on them to build or run unlicensed.

## Stack

- Shell: Tauri 2 (Rust, `src-tauri/`). UI: `index.html` and `assets/` (plain JavaScript, no framework).
- Local API: Python FastAPI (`app.py`, `officekit/engines/`), launched as a sidecar (`backend_main.py`).
- Package manager: npm (`package-lock.json`), pip (`requirements*.txt`), cargo.
- **Scripting:** the house rule is JavaScript or TypeScript for scripts and one-offs. This repo is the exception for its
  product code: the local API and its tests are Python because the engines (PDF, OCR, media) need it. New tooling and
  scripts under `scripts/` stay in `.mjs`.

## Not applicable here

- `tenant.md` and `aws.md` are omitted: the app is single-user and local-first, with no hosted database and no AWS.
  Those rules live in the private backend repository.
- No `dba` persona: there is no hosted database. Local files and settings are reviewed by the code reviewer and QA.

## Folder layout

- `officekit/engines/engine_*.py`: one engine per tool. Routes in `app.py` stay thin: validate with a pydantic model,
  call the engine, map the result.
- `src-tauri/src/`: native commands. Every Tauri command is classified once in `license_gate.rs` `COMMAND_CLASSES`
  and listed in both `invoke_handler` lists in `lib.rs`; a test enforces it.
- `dist-ui/` and `src-tauri/resources/` are generated; never edit them by hand (`npm run build:ui`).
- `tests/` (Node and Python) and `ui-tests/` (browser).

## Testing

- Gate: `npm test` (Node and Python suites with the configured coverage gates), `cargo test --manifest-path
  src-tauri/Cargo.toml`, and `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`.
- > Assumed: no repo-wide coverage percentage is set; the per-module coverage scripts in `package.json` are the gates, so
  `rules.json` carries 0 for the generic percentages and `npm test` green is the gate.
- Bug fixes ship with a regression test that covers invalid input, boundaries and failures.

## UI changes

- Mock first: an HTML before and after in `design/mocks/`, opened in the Superset Browser, approved by the owner, then
  deleted with the decision kept in `DESIGN_SYSTEM.md`.
- At most 3 buttons per page (`node scripts/check-mock-buttons.mjs <mock>`); file choosers belong in the work area.

## Security and privacy

- Local-first: never log file contents, transcripts or secrets. Validate paths; no shell-interpolated input.
- Never commit signing credentials, licence secrets, installers or private files (`AGENTS.md`).

## Git

- Conventional commits, squash merges, PRs reviewed against these rules; merge only after CI is green.
- Versioned docs (`API-CONTRACT.md`, `DESIGN_SYSTEM.md`, `docs/**`, `.claude/se-rules/**`) bump their version and add a
  `docs/VERSION-HISTORY.md` row on every edit.
- A pull request changes no more than 50 files. Larger work is split into stacked or sequential PRs, each reviewable on its own. Generated artifacts under `dist-ui/` and `src-tauri/resources/` are counted too, so regenerate them in the PR that changes their source.
