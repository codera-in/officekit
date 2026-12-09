# Building OfficeKit

OfficeKit is a Tauri 2 desktop app (Rust shell, HTML/JavaScript UI) with a local Python API. This page builds an
**unsigned** copy on your own Mac. Official signed and notarized releases are built by the maintainers in a private
pipeline; you do not need it to build, run or change the app.

## What you need

| Tool | Version | Why |
|---|---|---|
| macOS | 14 or later | The native shell uses Swift and macOS frameworks. Other platforms are not supported yet. |
| Xcode command line tools | current | `swiftc` compiles the native bridges. |
| Node.js and npm | 24 | UI build, scripts, tests. |
| Python | 3.14 | The local API, engines and sidecar. |
| Rust | stable | The Tauri shell. Install with [rustup](https://rustup.rs). |

## Building the Intel app

The Intel app (`OfficeKit_<version>_x64.dmg`, macOS 15 or later) is built on an Apple silicon Mac, with the Python sidecar run under Rosetta. The Apple silicon build does not change. You need, on top of the table above:

1. Rosetta (`softwareupdate --install-rosetta`) and the Rust target: `rustup target add x86_64-apple-darwin`. Build folders are separate (`src-tauri/target/x86_64-apple-darwin/`), but `build/` and `src-tauri/binaries/` are shared, so run one architecture's build at a time.
2. An x86_64 Python 3.14 (the python.org installer is universal) and a virtual environment made with it: `arch -x86_64 python3.14 -m venv .venv-x64`. The sidecar build stops with this advice if the Python is not x86_64.
3. Build `cryptography` first. It has no Intel wheel for Python 3.14, so it is built from source against a static x86_64 OpenSSL. Download one pinned OpenSSL release (3.5 LTS) source tarball, check it against the SHA-256 on openssl.org, and build it for `darwin64-x86_64-cc` with `no-shared` under `arch -x86_64`. Then: `OPENSSL_STATIC=1 OPENSSL_DIR=<its prefix> arch -x86_64 .venv-x64/bin/pip install --no-binary cryptography cryptography==50.0.2`. Record the OpenSSL version and checksum in the release notes for that build.
4. Install the rest into the same environment, with `PYTHON=.venv-x64/bin/python`: `arch -x86_64 .venv-x64/bin/pip install -r requirements.txt -r requirements-build.txt` (the `cryptography` pin is already met; the Intel markers pick `pikepdf` 10.13.0 and leave out `onnxruntime` and `rawpy`).
5. Build: `npm run build:x64`. It ends by running `npm run check:app-arch:x64`, which fails unless every executable is x86_64, needs macOS 15 or earlier and loads no Homebrew library. The notarize `stage` step runs the same check before anything goes to Apple.
6. Notarize with `--target x86_64-apple-darwin` on every `scripts/macos-notarize.mjs` step; the Intel build has its own state folder (`<tag>-x64`) so it cannot touch the Apple silicon release.

Speech (Dictation, Meeting Notes, Speech Coach) is not built for Intel; the shell refuses those commands there. What is left out and why is in [docs/FEATURE-LIST.md](docs/FEATURE-LIST.md).

## Get set up

```bash
git clone <this repository>
cd office-tools
python3 -m venv .venv && source .venv/bin/activate
python -m pip install -r requirements.txt -r requirements-build.txt
npm ci
```

## Run it

```bash
npm run dev
```

This starts the desktop app against the local API. `npm run build` produces an unsigned `.app` and `.dmg` under
`src-tauri/target/release/bundle/`. With no signing identity in your keychain the build is signed ad hoc, which is
enough to run it on the Mac that built it. macOS will ask for microphone, calendar and similar permissions again each
time the signature changes.

## Licensing in a source build

A build made without release keys is a **development build**. Its licence keyring is empty, so it cannot verify a paid
licence, and it does not contact the licensing service to activate one. Which tools the licence gate covers is listed
in `src-tauri/src/license_gate.rs`. The licensing service itself is not part of this repository.

Without a licence only the free tools (Calculators, Converters, Developer) open. To work on any other tool, start the
app with the development switch:

```bash
OFFICEKIT_DEV_UNLOCK=1 npm run dev
```

- `OFFICEKIT_DEV_UNLOCK=1` skips the licence gate in the desktop shell and in the local API. It only has an effect in a
  debug build (`npm run dev`); the Rust shell ignores it in a release build.
- Running the local API on its own (`uvicorn app:app`) needs `OFFICEKIT_DEV_NOAUTH=1` as well. Without an
  `OFFICEKIT_API_TOKEN` the API refuses every `/api/` request, and the desktop shell always sets a token itself.
  Example: `OFFICEKIT_DEV_NOAUTH=1 OFFICEKIT_DEV_UNLOCK=1 uvicorn app:app --host 127.0.0.1 --port 8000`.
- The API accepts only `127.0.0.1` and `localhost` in the `Host` header, so open it by one of those names.

## Run the tests

Order matters on a clean checkout:

```bash
npm test                       # builds the UI, then the Node and Python suites
npx playwright install webkit  # once, for the browser UI tests
npm run test:ui                # browser UI tests (optional, slow)
mkdir -p src-tauri/binaries
rustc --edition=2021 src-tauri/media-cli-launcher.rs -o src-tauri/binaries/officekit-media
cargo test --manifest-path src-tauri/Cargo.toml --locked
```

Run `npm test` before you build the media launcher. A launcher built without the packaged backend sidecar makes one
Python test fail; with no launcher that test is skipped.

`.github/workflows/ci.yml` runs the same steps on GitHub-hosted macOS for every pull request.

## Speech models

Speech models are not in the repository and not in the installer. They download on first use from pinned sources and
are checked by size and SHA-256. Their licences are listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Troubleshooting

- **`resource path binaries/officekit-media doesn't exist`:** build the media launcher as shown above.
- **`externally-managed-environment` from pip:** use the virtual environment from the setup step.
- **Swift deprecation warnings during the Rust build:** expected; they do not fail the build.
