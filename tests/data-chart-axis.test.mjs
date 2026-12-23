import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The chart's axis (Clean & explore › Chart) reads in round numbers and always holds every bar.
const window = {};
vm.runInNewContext(fs.readFileSync(new URL('../assets/officekit-data-workbench.js', import.meta.url), 'utf8'), { window, console });
const api = Object.values(window).find(x => x && typeof x.chartGeometry === 'function');
const ticks = values => Array.from(api.chartGeometry(values.map((value, i) => ({ label: `g${i}`, value })), 'bar').ticks, t => t.value);

test('the axis has round, evenly spaced numbers that hold every value', () => {
  assert.deepEqual(ticks([103, 40]), [0, 50, 100, 150]);
  assert.deepEqual(ticks([1, 1]), [0, 1]);
  assert.deepEqual(ticks([0.3, 0.1]), [0, 0.1, 0.2, 0.3]);
  assert.deepEqual(ticks([-30, 80]), [-50, 0, 50, 100]);
  assert.deepEqual(ticks([0, 0]), [0, 1]);
  for (const v of [7, 99, 1234.5, 2e6, 0.0042]) { const t = ticks([v]); assert.ok(t[0] <= 0 && t.at(-1) >= v && t.length <= 6, `${v}: ${t}`); }
});
