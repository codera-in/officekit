# OfficeKit Tauri patch

Base crate: Tauri 2.13.0, MIT or Apache-2.0.

`src/manager/window.rs` and `src/manager/webview.rs` keep native
drag-and-drop paths in Rust. Tauri's upstream managers serialize dropped
paths into webview events and grant them to the webview filesystem scope.
OfficeKit's native handlers use the OS paths to create a file-selection
grant (`src/workspace_native.rs`, `register_window_drop`) and emit only its
opaque ID to the webview, so these patches clear the path payload and skip
filesystem-scope grants.

`src-tauri/Cargo.toml` asks for this version exactly (`tauri = "=2.13.0"`,
in `[dependencies]` and `[dev-dependencies]`), so `cargo update` cannot move
to a registry release that leaves the patch unused.
`tests/tauri-patch.test.mjs` checks the pin, the lockfile and the patch.

To refresh this vendored crate:

1. Copy the matching Tauri release here and reapply the `window.rs` and
   `webview.rs` changes. Keep the upstream LICENSE files.
2. Change "Base crate" above and both `=` pins in `src-tauri/Cargo.toml` to
   the new version. The other `tauri-*` crates have their own versions.
3. Run `cargo update -p tauri` and review the lockfile diff: `tauri` must
   have no `source` line and there must be no `[[patch.unused]]` section.
4. Run `node --test tests/tauri-patch.test.mjs` and the Rust tests.
