// Install and restart (approved 2026-12-05, item 5): the ready dialog, the recording guard, and the fallback.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const index = fs.readFileSync('index.html', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const gate = fs.readFileSync('src-tauri/src/license_gate.rs', 'utf8');
const install = fs.readFileSync('src-tauri/src/update_install.rs', 'utf8');

test('the ready dialog says what will happen and offers Install and restart, with Later', () => {
  const ready = index.slice(index.indexOf("} else if (status.state === 'ready') {"), index.indexOf("} else if (status.state === 'failed') {"));
  assert.match(ready, /OfficeKit will close, replace itself in Applications and open again\. It takes a few seconds\./);
  assert.match(ready, /\{ label: 'Later', action: 'closeUpdateDialog\(\)' \}/);
  assert.match(ready, /\{ label: 'Install and restart', action: 'installUpdateAndRestart\(false\)', primary: true \}/);
  assert.doesNotMatch(ready, /Open installer', action: 'openUpdateInstaller\(false\)', primary: true/, 'the drag-by-hand step is no longer the main action');
});

test('installing waits while dictation is recording, and never starts the swap in that case', () => {
  const body = index.slice(index.indexOf('async function installUpdateAndRestart(fallback)'), index.indexOf('async function openUpdateInstaller'));
  assert.match(body, /officekitUpdateInvoke\('dictation_hotkey_status'\)/);
  assert.match(body, /if \(hotkey\?\.state === 'recording'\) \{/);
  const guard = body.indexOf("hotkey?.state === 'recording'");
  const swap = body.indexOf("officekitUpdateInvoke('update_install_and_restart'");
  assert.ok(guard > 0 && swap > guard, 'the recording check runs before the install command');
});

test('when this folder cannot be replaced, the dialog offers Open installer and quit instead', () => {
  const body = index.slice(index.indexOf('async function installUpdateAndRestart(fallback)'), index.indexOf('async function openUpdateInstaller'));
  assert.match(body, /message\.startsWith\(OFFICEKIT_NOT_WRITABLE\)/);
  assert.match(body, /label: 'Open installer and quit', action: 'installUpdateAndRestart\(true\)', primary: true/);
  assert.match(body, /officekitUpdateInvoke\('update_install_and_restart', \{ fallback: fallback === true \}\)/);
  assert.match(lib, /fallback: bool,/);
  assert.match(lib, /if fallback \{[\s\S]*?app\.exit\(0\);\s*return Ok\(\(\)\);/);
});

test('failures show a sentence and nothing is changed', () => {
  const body = index.slice(index.indexOf('async function installUpdateAndRestart(fallback)'), index.indexOf('async function openUpdateInstaller'));
  assert.match(body, /The update could not be installed\. Nothing was changed\./);
  assert.match(body, /officekitUpdateShowStatus\(\{ state: 'failed', message \}\)/);
});

test('the install action is delegated, and the command is registered, gated, and not reachable from the page without the verified image', () => {
  assert.match(index, /'installUpdateAndRestart'/);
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
