import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktopScript = readFileSync(path.join(root, 'assets', 'officekit-global-desktop.js'), 'utf8');
const apiContract = readFileSync(path.join(root, 'API-CONTRACT.md'), 'utf8');

// What still ships of the 1.0.190 clipboard settings: the documented contract, and the pause wording in
// assets/officekit-global-desktop.js (built into the app bundle, scripts/build-app-ui.mjs settingsCodeSource).
// The Settings panes themselves are in tests/app-settings-parity.test.mjs.
test('the API contract documents the pause and panel settings and their choices', () => {
  assert.match(apiContract, /`capture_pause` \(`off`, `15m`, `1h`, `until_resume`\)/);
  assert.match(apiContract, /`panel_default_filter` \(`all`, `text`, `images`, `links`, `pinned`\)/);
  assert.match(apiContract, /clients cannot send `capture_paused_until`/);
  assert.match(apiContract, /1\.80\.0 · Global Launcher split, capture pause and panel-filter settings/);
});

test('the desktop script keeps the approved Clipboard history wording for the pause banner', () => {
  assert.match(desktopScript, /Capture paused until you resume/);
  assert.match(desktopScript, /Capture paused until \$\{until\.toLocaleTimeString/);
});
