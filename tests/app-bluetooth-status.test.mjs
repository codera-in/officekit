// The Home's Bluetooth status line: a device at or below 20% is named; a component level counts (AirPods with only
// left and right known); with no level known it says "Connected", not "All charged".
// core.js is a browser script, so the expression is cut out of its source and evaluated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', 'ui');
const core = readFileSync(join(root, 'proto', 'core.js'), 'utf8');
const menubar = readFileSync(join(root, 'proto', 'parity-menubar.js'), 'utf8');

const start = core.indexOf("set('d-bts',");
const end = core.indexOf('})());', start) + '})());'.length;
assert.ok(start > 0 && end > start, 'the d-bts line is in core.js');
const line = core.slice(start, end);
const helperStart = menubar.indexOf('const mbBtLow=');
const helperEnd = menubar.indexOf('\n', helperStart);
const helper = menubar.slice(helperStart, helperEnd);

function status(devices) {
  let shown = null;
  const esc = s => String(s);
  const set = (_id, html) => { shown = html; };
  new Function('MB_BT', 'esc', 'set', `${helper}; ${line}`)(devices, esc, set);
  return shown;
}

test('an overall level at or below 20% names the device', () => {
  assert.equal(status([['Magic Mouse', 18, []]]), '<span class="f-low">Magic Mouse at 18%</span>');
});

test('a component level counts, so AirPods with only left and right known can be low', () => {
  const airpods = ['AirPods Pro', null, [['Left', 10], ['Right', 64]]];
  assert.equal(status([airpods]), '<span class="f-low">AirPods Pro at 10%</span>');
});

test('the case level does not count towards the warning', () => {
  assert.equal(status([['AirPods Pro', null, [['Left', 60], ['Case', 5]]]]), 'All charged');
});

test('known levels above 20% say All charged', () => {
  assert.equal(status([['AirPods Pro', 64, []]]), 'All charged');
});

test('devices with no level known say Connected, not All charged', () => {
  assert.equal(status([['Cyd k8pro', null, []]]), 'Connected');
  assert.equal(status([]), 'Connected');
});
