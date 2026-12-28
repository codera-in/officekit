// Bluetooth battery readings (approved mock design/mocks/bluetooth-battery-readings.html, owner approval 2026-12-28):
// a device with no reading gives a neutral face, not an empty red one; a reported 0% stays a real, depleted zero;
// the drawer names each reported level (left, right, case) instead of only the top one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const window = {};
vm.runInNewContext(fs.readFileSync(new URL('../ui/data/menubar.js', import.meta.url), 'utf8'), { window });
const MB = window.OfficeKitMenuBar;

test('a Bluetooth item with no reading has no level and a neutral face, not the depleted red one', () => {
  const r = MB.read({ id: 'bluetooth', bar: 'BT' });
  assert.equal(r.value, null);
  assert.equal(MB.mood('bluetooth', r), 'sleep');
});

test('a reported 0% is a real zero: the depleted face', () => {
  const r = MB.read({ id: 'bluetooth', bar: 'BT 0%' });
  assert.equal(r.value, 0);
  assert.equal(MB.mood('bluetooth', r), 'max');
});

test('low and healthy readings keep their faces', () => {
  assert.equal(MB.mood('bluetooth', MB.read({ id: 'bluetooth', bar: 'BT 30%' })), 'low');
  assert.equal(MB.mood('bluetooth', MB.read({ id: 'bluetooth', bar: 'BT 80%' })), 'calm');
});

test('the drawer names every level a device reports, and Connected only when none is known', () => {
  const source = fs.readFileSync(new URL('../assets/officekit-workspace.js', import.meta.url), 'utf8');
  const build = vm.runInNewContext(`${source}; officekitBuildDrawers`, { window: {} });
  const { drawers } = build({ bluetooth: [
    { name: 'AirPods Pro', percent: null, left: 60, right: 80, case: 5 },
    { name: 'Keychron keyboard', percent: null, left: null, right: null, case: null },
    { name: 'Case only', percent: null, left: null, right: null, case: 40 },
  ] }, { cpu: [], memory: [], gpu: [] });
  const bt = drawers.find(d => d.id === 'bluetooth');
  assert.ok(bt, 'the Bluetooth drawer is built');
  const [airpods, keyboard, caseOnly] = bt.details;
  assert.equal(airpods.value, 'Left 60% · Right 80% · Case 5%');
  assert.equal(keyboard.value, 'Connected');
  assert.equal(caseOnly.value, 'Case 40%');
  // The menu-bar minimum still leaves the case out: the lowest of left and right is 60%.
  assert.equal(bt.bar, 'BT 60%');
});
