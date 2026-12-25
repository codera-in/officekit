// Install and restart (approved 2026-12-05, item 5): the native half (src-tauri/src/update_install.rs, lib.rs, the
// licence gate). The dialog, the recording guard and the fallback as the window runs them are in
// tests/app-updates-parity.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const gate = fs.readFileSync('src-tauri/src/license_gate.rs', 'utf8');
const install = fs.readFileSync('src-tauri/src/update_install.rs', 'utf8');

test('the fallback install opens the installer and quits without swapping the app', () => {
  assert.match(lib, /fallback: bool,/);
  assert.match(lib, /if fallback \{[\s\S]*?app\.exit\(0\);\s*return Ok\(\(\)\);/);
});

test('the install command is registered, gated, and not reachable from the page without the verified image', () => {
  assert.match(lib, /fn update_install_and_restart\(/);
  assert.match(lib, /let image = state\s*\.ready_path\(\)/);
  assert.match(gate, /\("update_install_and_restart", Paid\)/);
  const registrations = lib.match(/update_install_and_restart,?\n/g) || [];
  assert.ok(registrations.length >= 2, 'registered in both command lists');
  // The reopened app reads how the install went once (approved mock update-install-progress, 2026-12-16).
  assert.ok((lib.match(/update_install_outcome,?\n/g) || []).length >= 2, 'the outcome command is registered in both lists');
  assert.match(gate, /\("update_install_outcome", Exempt\)/);
});

test('the native module never runs a path through a shell and refuses unsafe names', () => {
  assert.match(install, /pub fn sh_quote\(/);
  assert.match(install, /b'\\n' \|\| byte == b'\\r' \|\| byte == 0/);
  assert.match(install, /Command::new\("\/bin\/sh"\)/);
  assert.doesNotMatch(install, /Command::new\("\/bin\/sh"\)\.arg\("-c"\)/, 'no inline shell string');
  assert.match(install, /codesign/);
  assert.match(install, /"--verify", "--deep", "--strict"/);
});
