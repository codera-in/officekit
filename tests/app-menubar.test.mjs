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
  assert.match(by.cpu.face, /^<svg /);
  delete by.cpu.face;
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

test('the faces: a new Mac starts with them in their own colors, saved looks stay as they are', () => {
  const styles = { cpu: ['pal', 'text'], ram: ['pal', 'text'], battery: ['batt', 'text'] };
  const d = plain(B.clean({ w: { ram: { style: 'text', label: true, icon: true, color: 'mono' } } }, styles));
  assert.deepEqual(d.w.cpu, { style: 'pal', label: true, icon: false, color: 'load' });
  assert.deepEqual(d.w.ram, { style: 'text', label: true, icon: true, color: 'mono' });
  assert.equal(d.w.battery.color, 'mono');
});

test('a face shows how busy its item is', () => {
  const mood = (id, bar) => B.mood(id, B.read({ id, bar }));
  assert.deepEqual([18, 60, 85].map(v => mood('cpu', `CPU ${v}%`)), ['calm', 'busy', 'max']);
  assert.deepEqual([74, 75, 90].map(v => mood('ram', `RAM ${v}%`)), ['calm', 'busy', 'max'], 'macOS keeps memory fairly full by itself');
  assert.deepEqual([43, 76, 85, 90].map(v => mood('ssd', `SSD ${v}.1%`)), ['calm', 'calm', 'low', 'max']);
  assert.deepEqual([51, 70, 90].map(v => mood('sensors', `${v}°`)), ['calm', 'busy', 'max']);
  assert.deepEqual([80, 35, 9].map(v => mood('bluetooth', `BT ${v}%`)), ['calm', 'low', 'max']);
  assert.deepEqual(['CPU —', 'CPU 0%'].map(b => mood('cpu', b)), ['sleep', 'calm']);
  assert.equal(mood('sensors', '2100 RPM'), 'calm');
  assert.equal(mood('net', '↑0B ↓300B'), 'sleep');
  assert.equal(mood('net', '↑1K ↓5M'), 'calm');
});

test('a face is one self-contained picture: monochrome has no color, and nothing points outside it', () => {
  for (const id of ['cpu', 'gpu', 'ram', 'ssd', 'net', 'sensors', 'bluetooth']) for (const value of [0, 50, 100]) {
    const r = { value, text: id === 'sensors' ? `${value}°` : id === 'net' ? '↑2K ↓9K' : `${value}%`, lines: ['↑ 2K/s', '↓ 9K/s'] };
    const mono = B.face(id, r, 'mono'), own = B.face(id, r, 'load');
    assert.match(mono, /^<svg class="mface" xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="16"/);
    assert.doesNotMatch(mono, /#[0-9a-f]{6}/i, id);
    assert.match(own, /#[0-9a-f]{6}/i, id);
    assert.doesNotMatch(own, /href|NaN|undefined|<image/);
    assert.ok(own.length < 3000, `${id} ${own.length}`);
  }
  assert.equal(B.face('battery', { value: 5, text: '5%' }, 'load'), '');
  const width = bar => /width="(\d+)"/.exec(B.face('net', B.read({ id: 'net', bar }), 'load'))[1];
  assert.equal(width('↑0B ↓0B'), width('↑9K ↓1K'), 'the network item keeps its width when traffic stops');
});

test('a drawer takes its face along, and Network shows its busier direction', () => {
  const saved = B.clean(null, { cpu: ['pal'], net: ['pal'], ram: ['text'] });
  const by = Object.fromEntries(B.look([{ id: 'cpu', bar: 'CPU 37%' }, { id: 'net', bar: '↑40K ↓1.2M' }, { id: 'ram', bar: 'RAM 50%' }], saved).map(d => [d.id, plain(d)]));
  assert.match(by.cpu.look.face, /^<svg /);
  assert.equal(by.cpu.look.label, undefined);
  assert.equal(by.net.look.text, '1.2M');
  assert.equal(by.ram.look.face, undefined);
  assert.match(by.ram.face, /^<svg /, 'the opened panel shows the face in every look');
});
