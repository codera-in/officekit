import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// The shared settings list (⌘K, the tool catalogue and the launcher), item 4 of the 2026-12-04 UI plan. The file is
// built into the app bundle (scripts/build-app-ui.mjs settingsIndexSource) and read by the native launcher. How the
// redesigned window searches it and opens a row is in tests/app-settings-parity.test.mjs.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexSource = fs.readFileSync(path.join(root, 'assets/officekit-settings-index.js'), 'utf8');

// Rust reads the object between the first "= {" and the last "}", so that slice must be plain JSON.
function indexJson() {
  const start = indexSource.indexOf('= {');
  const end = indexSource.lastIndexOf('}');
  return JSON.parse(indexSource.slice(start + 2, end + 1));
}

test('the list file assigns one plain-JSON object that Rust can parse', () => {
  assert.match(indexSource, /\nwindow\.OFFICEKIT_SETTINGS_INDEX = \{\n/);
  assert.equal(indexSource.indexOf('= {'), indexSource.indexOf('window.OFFICEKIT_SETTINGS_INDEX = {') + 'window.OFFICEKIT_SETTINGS_INDEX '.length);
  assert.match(indexSource.trimEnd(), /\};$/);
  const index = indexJson();
  assert.equal(index.version, 1);
  assert.ok(index.settings.length > 40);
});

test('every entry has a unique id, a known category, a label, help, keywords and a selector', () => {
  const index = indexJson();
  // That each category is a pane of the redesigned Settings: tests/app-settings-parity.test.mjs.
  const categoryIds = Object.keys(index.categories);
  assert.ok(categoryIds.length >= 8);
  const ids = new Set();
  for (const entry of index.settings) {
    assert.match(entry.id, /^[a-z0-9.-]{1,80}$/, entry.id);
    assert.ok(!ids.has(entry.id), `duplicate ${entry.id}`);
    ids.add(entry.id);
    assert.ok(categoryIds.includes(entry.category), `${entry.id} category`);
    assert.ok(entry.label && entry.help, `${entry.id} text`);
    assert.ok(Array.isArray(entry.keywords) && entry.keywords.length > 0, `${entry.id} keywords`);
    assert.ok(typeof entry.selector === 'string' && entry.selector.length > 0, `${entry.id} selector`);
  }
  for (const feature of index.features) assert.ok(categoryIds.includes(feature.id), feature.id);
});
