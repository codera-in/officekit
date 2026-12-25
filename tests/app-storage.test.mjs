import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { storageCodeSource } from '../scripts/build-app-ui.mjs';

// Storage & cleanup (plan 2026-12-20-redesign-phase-d5b-storage, D5b-1): 1.0.190's storage, Space map, Applications and
// Files-shell (Restore from Trash) files run whole in the bundle, flows included; the build stops by name when one moves
// or answers differently.
const asset = f => fs.readFileSync(new URL(`../assets/${f}`, import.meta.url), 'utf8');
const named = f => new RegExp(`build-app-ui: the 1\\.0\\.190 storage code in assets/${f.replace('.', '\\.')} could not be used`);
const FILES = ['officekit-storage.js', 'officekit-storage-map.js', 'officekit-applications.js', 'officekit-files.js'];

test('the four 1.0.190 storage files are used whole', () => {
  for (const f of FILES) assert.equal(storageCodeSource(f, asset(f)), asset(f));
});

test('the build stops by name when a storage file moves or answers differently', () => {
  const change = (f, a, b) => { const s = asset(f); assert.ok(s.includes(a), a); return s.replace(a, b); };
  assert.throws(() => storageCodeSource('officekit-storage.js', change('officekit-storage.js', 'const officekitStoragePlanLimit = 200;', 'const officekitStoragePlanLimit = 500;')), named('officekit-storage.js'));
  assert.throws(() => storageCodeSource('officekit-storage.js', change('officekit-storage.js', "return `Move ${bytes} to Trash`;", "return `Trash ${bytes}`;")), named('officekit-storage.js'));
  assert.throws(() => storageCodeSource('officekit-storage.js', change('officekit-storage.js', "warning:'Deleted caches can’t be put back.'", "warning:''")), named('officekit-storage.js'));
  assert.throws(() => storageCodeSource('officekit-storage-map.js', change('officekit-storage-map.js', 'function officekitStorageSquarify', 'function officekitStorageTreemap')), named('officekit-storage-map.js'));
  assert.throws(() => storageCodeSource('officekit-applications.js', change('officekit-applications.js', 'const officekitAppsPlanApps = 50;', 'const officekitAppsPlanApps = 500;')), named('officekit-applications.js'));
  assert.throws(() => storageCodeSource('officekit-files.js', change('officekit-files.js', "if (error?.status === 403) return 'Choose the items again.';", '')), named('officekit-files.js'));
  assert.throws(() => storageCodeSource('officekit-storage.js', 'function ('), named('officekit-storage.js'));
  assert.throws(() => storageCodeSource('officekit-unknown.js', ''), named('officekit-unknown.js'));
});
