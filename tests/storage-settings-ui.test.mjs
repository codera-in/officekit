import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync('assets/officekit-storage-settings.js', 'utf8');
function load() {
  const context = { console, Number, Array, Object, Promise, document: { readyState: 'complete', getElementById: () => null, querySelector: () => null } };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(source, context);
  return context.officekitStorageSettings;
}
const plain = value => JSON.parse(JSON.stringify(value));

test('Settings › Storage defaults: automatic check on, weekly, under 10% or over 10 GB, whole computer, 90 days', () => {
  const settings = load();
  assert.deepEqual(plain(settings.normalise(null)), { version: 1, autoCheck: true, frequencyDays: 7, freePercent: 10, safeGb: 10, scope: 'system', olderThanDays: 90, skipFolders: [] });
});

test('only the offered choices survive; anything else falls back to the default', () => {
  const settings = load();
  const value = settings.normalise({ autoCheck: false, frequencyDays: 30, freePercent: 3, safeGb: 50, scope: 'everything', olderThanDays: 365, skipFolders: ['/Users/demo/VMs', 'relative', 42, `/${'x'.repeat(5000)}`], extra: 'ignored' });
  assert.deepEqual(plain(value), { version: 1, autoCheck: false, frequencyDays: 30, freePercent: 10, safeGb: 50, scope: 'system', olderThanDays: 365, skipFolders: ['/Users/demo/VMs'] });
  assert.equal(settings.normalise({ skipFolders: Array.from({ length: 40 }, (_, index) => `/f${index}`) }).skipFolders.length, 32);
});

test('the choices match the bounds the menu-bar process accepts', () => {
  const settings = load();
  const rust = fs.readFileSync('src-tauri/src/storage_auto.rs', 'utf8');
  const values = key => plain(settings.choices[key].map(([value]) => value));
  assert.deepEqual(values('frequencyDays'), [1, 7, 30]);
  assert.deepEqual(values('freePercent'), [5, 10, 15, 20]);
  assert.deepEqual(values('safeGb'), [5, 10, 20, 50]);
  assert.deepEqual(values('olderThanDays'), [30, 60, 90, 180, 365]);
  for (const list of ['[1, 7, 30]', '[5, 10, 15, 20]', '[5, 10, 20, 50]', '[30, 60, 90, 180, 365]']) assert.ok(rust.includes(list), `storage_auto.rs allows ${list}`);
});

test('the settings section saves on change and has no buttons, only links', () => {
  assert.match(source, /storage_settings_set', \{ settings: next \}/);
  assert.doesNotMatch(source, /'btn btn-primary'|'btn btn-outline'/);
  assert.match(source, /link\('Add folder…'/);
  assert.doesNotMatch(source, /innerHTML|console\.log/);
});
