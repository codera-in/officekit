// Quick controls: "Shortcuts" on the Window Manager row opens Settings › Windows (2026-12-05, "where do I change window shortcuts").
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const quick = fs.readFileSync('quick-controls.html', 'utf8');
const script = fs.readFileSync('assets/quick-controls.js', 'utf8');
const settingsIndex = fs.readFileSync('assets/officekit-settings-index.js', 'utf8');
const globalDesktop = fs.readFileSync('assets/officekit-global-desktop.js', 'utf8');
const lib = fs.readFileSync('src-tauri/src/lib.rs', 'utf8');
const gate = fs.readFileSync('src-tauri/src/license_gate.rs', 'utf8');

function windowManagerRow() {
  const start = quick.indexOf('data-tool="windowManager"');
  const end = quick.indexOf('</div>', start);
  return quick.slice(start, end);
}

test('option D: the name and chevron open Settings, and only the switch toggles', () => {
  const row = windowManagerRow();
  // The row is a plain container, not a label, so tapping the name cannot flip the switch.
  assert.match(quick, /<div class="quick-control-row" data-tool="windowManager"[^>]*>/);
  // A link, not a button: the Quick controls spec expects no buttons on the page.
  assert.match(row, /<a href="#" class="quick-control-open" data-open-setting="windows\.layouts"/);
  assert.match(row, /<svg class="i quick-control-chevron"/);
  // The switch has its own label around only the input (and the prototype's drawn switch).
  assert.match(row, /<label class="quick-control-switch-wrap[^"]*"[^>]*>\s*<input class="quick-control-switch" type="checkbox" aria-label="Enable Window Manager"/);
  assert.doesNotMatch(row, /quick-link quick-control-shortcuts/);
});

test('the link targets a row that the settings index really has', () => {
  assert.match(settingsIndex, /"id": "windows\.layouts"/);
  const target = windowManagerRow().match(/data-open-setting="([^"]+)"/)?.[1];
  assert.equal(target, 'windows.layouts');
});

test('clicking the link asks the native side to open that setting, and never toggles the row', () => {
  assert.match(script, /document\.querySelectorAll\('\[data-open-setting\]'\)\.forEach\(link => link\.addEventListener\('click', event => \{\s*event\.preventDefault\(\);\s*event\.stopPropagation\(\);/);
  assert.match(script, /invoke\('quick_controls_open_setting', \{ settingId: link\.dataset\.openSetting \}\)/);
});

test('the main window listens for the deep-link event the native command emits', () => {
  assert.match(globalDesktop, /window\.__TAURI__\?\.event\?\.listen\?\.\('launcher-open-setting'/);
  // Whitespace-tolerant: rustfmt may split the call across lines.
  assert.match(lib, /app\.emit\(\s*"launcher-open-setting",\s*serde_json::json!\(\{ "settingId": setting_id \}\),?\s*\)/);
});

test('the native command validates the id, is registered once per handler list, and is on the license gate', () => {
  assert.match(lib, /fn quick_controls_open_setting\(app: tauri::AppHandle, setting_id: String\)/);
  assert.match(lib, /if !valid_setting_id\(&setting_id\)/);
  const registrations = lib.match(/quick_controls_open_setting,?\n/g) || [];
  assert.ok(registrations.length >= 2, 'registered in both command lists');
  assert.match(gate, /\("quick_controls_open_setting", Paid\),/);
});
