import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// How each menu-bar item looks (Settings › Menu bar): saved looks are checked, then added to the 1.0.190 drawers.
const window = {};
vm.runInNewContext(fs.readFileSync(new URL('../ui/data/menubar.js', import.meta.url), 'utf8'), { window });
const B = window.OfficeKitMenuBar, plain = v => JSON.parse(JSON.stringify(v));
const STYLES = { cpu: ['text', 'mini', 'graph', 'bars', 'ring'], ram: ['text', 'mini', 'graph', 'ring'], net: ['text', 'mini', 'graph'], sensors: ['text', 'mini'], battery: ['batt', 'text'] };
const text = { style: 'text', label: true, icon: false, color: 'mono' };

test('saved looks: unknown items, styles and values fall back; every item keeps a place', () => {
  const d = plain(B.clean(null, STYLES));
  assert.deepEqual(d.order, Object.keys(STYLES));
  assert.deepEqual(d.w.cpu, text);
  assert.equal(d.w.battery.style, 'batt');
  const c = plain(B.clean({ order: ['ram', 'ram', 'evil', 'cpu', 7], w: { cpu: { style: 'graph', label: false, icon: true, color: 'load' }, net: { style: 'ring', label: 'yes', color: 'red' }, evil: {} } }, STYLES));
  assert.deepEqual(c.order, ['ram', 'cpu', 'net', 'sensors', 'battery']);
  assert.deepEqual(c.w.cpu, { style: 'graph', label: false, icon: true, color: 'load' });
  assert.deepEqual(c.w.net, text);
  assert.equal('evil' in c.w, false);
  for (const bad of ['x', 3, [], { order: 'cpu', w: 4 }]) assert.deepEqual(plain(B.clean(bad, STYLES)), d);
});

test('each drawer gets its look, in the chosen order, and nothing else changes', () => {
  const saved = B.clean({ order: ['net', 'ram', 'cpu'], w: { cpu: { style: 'ring', color: 'load' }, net: { style: 'mini', color: 'accent' }, ram: { label: false } } }, STYLES);
  const drawers = [{ id: 'cpu', bar: 'CPU 37%', x: 1 }, { id: 'ram', bar: 'RAM 87%' }, { id: 'net', bar: '↑40K ↓1.2M' }, { id: 'battery', bar: 'Battery 80%' }, { id: 'sensors', bar: '51°' }, { id: 'later', bar: 'L' }];
  const out = plain(B.look(drawers, saved));
  assert.deepEqual(out.map(d => d.id), ['net', 'ram', 'cpu', 'sensors', 'battery', 'later']);
  const by = Object.fromEntries(out.map(d => [d.id, d]));
  assert.deepEqual(by.cpu, { id: 'cpu', bar: 'CPU 37%', x: 1, look: { style: 'ring', label: 'CPU', icon: false, color: 'load', value: 37, text: '37%' } });
  assert.deepEqual(by.net.look.lines, ['↑ 40K/s', '↓ 1.2M/s']);
  assert.equal(by.net.look.value, 53); // the prototype's scale: 2.4 MB a second is full
  assert.equal(by.ram.look.label, undefined);
  assert.equal(by.sensors.look.label, undefined, 'a plain temperature needs no name');
  assert.equal(by.battery.look.text, '80%');
  assert.equal(by.later.look, undefined);
  assert.equal(by.battery.look.mood, undefined);
  assert.equal(B.look([{ id: 'battery', bar: 'Battery 41%', mood: 'fast' }], saved)[0].look.mood, 'fast');
});

test('a plain text battery says Battery, and a reading macOS has not given stays a dash', () => {
  const saved = B.clean({ w: { battery: { style: 'text' } } }, STYLES);
  assert.equal(B.look([{ id: 'battery', bar: 'Battery 80%' }], saved)[0].look.label, 'Battery');
  assert.deepEqual(plain(B.read({ id: 'cpu', bar: 'CPU —' })), { text: '—', value: 0 });
  assert.deepEqual(plain(B.read({ id: 'net', bar: '↑— ↓—' })), { text: '↑— ↓—', value: 0, lines: ['↑ —', '↓ —'] });
  assert.deepEqual(plain(B.read({ id: 'sensors', bar: '2100 RPM' })), { text: '2100 RPM', value: 0 }, 'a fan speed is not a temperature');
});

test('switches: only what differs from the shell is sent', () => {
  assert.deepEqual(plain(B.changes({ cpu: true, ram: false, ssd: true, bluetooth: false }, B.fromShell({ cpu: true, ram: true, storage: false }))), [['ram', 'menuRam', false], ['ssd', 'menuStorage', true]]);
  assert.deepEqual(plain(B.fromShell({ cpu: true, temperature: true, storage: 1 })), { cpu: true, gpu: false, sensors: true, ram: false, ssd: false, net: false, battery: false, bluetooth: false });
});
