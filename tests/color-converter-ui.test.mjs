import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from './helpers/vm.mjs';
import { fileURLToPath } from 'node:url';

// Item 13 (approved mock color-converter, 2026-12-04): one field, every format at once, pick from the screen.
// The model (assets/officekit-color.js) is the one the new Color converter runs on: scripts/build-app-ui.mjs puts it
// in the bundle whole and ui/wire/calculators.js (colorCompute) reads window.OfficeKitColor. Its old page half is not
// used any more, so the two cases about the old page's markup are gone (docs/parity/test-migration).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const registry = readFileSync(path.join(root, 'officekit/engines/engine_comms.py'), 'utf8');
const source = readFileSync(path.join(root, 'assets/officekit-color.js'), 'utf8');
const buildApp = readFileSync(path.join(root, 'scripts/build-app-ui.mjs'), 'utf8');
const wire = readFileSync(path.join(root, 'ui/wire/calculators.js'), 'utf8');

function loadModel() {
  const context = { Math, Number, String, Array, Object, JSON, Error, Set, RegExp, parseInt };
  vm.runInNewContext(source, context);
  return context.OfficeKitColor;
}
const plain = value => JSON.parse(JSON.stringify(value));
const model = loadModel();
const BLUE = { r: 31, g: 111, b: 235, a: 1 };

test('every format parses, with and without alpha, and the format is detected', () => {
  const cases = [
    ['#1f6feb', 'hex', false, BLUE],
    ['#1F6FEB80', 'hex', true, { ...BLUE, a: 128 / 255 }],
    ['1f6feb', 'hex', false, BLUE],
    ['#fff', 'hex', false, { r: 255, g: 255, b: 255, a: 1 }],
    ['#f008', 'hex', true, { r: 255, g: 0, b: 0, a: 136 / 255 }],
    ['rgb(31 111 235)', 'rgb', false, BLUE],
    ['rgb(31, 111, 235)', 'rgb', false, BLUE],
    ['rgba(31, 111, 235, 0.5)', 'rgb', true, { ...BLUE, a: 0.5 }],
    ['rgb(31 111 235 / 50%)', 'rgb', true, { ...BLUE, a: 0.5 }],
    ['rgb(100% 0% 0%)', 'rgb', false, { r: 255, g: 0, b: 0, a: 1 }],
    ['hsl(120, 100%, 50%)', 'hsl', false, { r: 0, g: 255, b: 0, a: 1 }],
    ['hsl(240deg 100% 50% / 0.25)', 'hsl', true, { r: 0, g: 0, b: 255, a: 0.25 }],
    ['hsla(0, 100%, 50%, 1)', 'hsl', true, { r: 255, g: 0, b: 0, a: 1 }],
    ['hsv(0, 100%, 100%)', 'hsv', false, { r: 255, g: 0, b: 0, a: 1 }],
    ['hsva(240, 100%, 100%, 0.25)', 'hsv', true, { r: 0, g: 0, b: 255, a: 0.25 }],
    // Whole-number HSV is a step coarser than 8-bit RGB, so #1f6feb comes back one step off.
    ['hsv(216 87% 92% / 50%)', 'hsv', true, { r: 30, g: 112, b: 235, a: 0.5 }],
  ];
  for (const [input, format, alpha, color] of cases) {
    const parsed = model.parseColor(input);
    assert.equal(parsed.ok, true, input);
    assert.equal(parsed.format, format, input);
    assert.equal(parsed.alpha, alpha, input);
    assert.deepEqual(plain(parsed.color), color, input);
  }
  assert.equal(model.describe(model.parseColor('#1f6feb80')), 'HEX with alpha');
  assert.equal(model.describe(model.parseColor('hsl(1 2% 3%)')), 'HSL');
});

test('every format is shown at once, matching the approved mock for #1f6feb80', () => {
  const color = model.parseColor('#1f6feb80').color;
  assert.deepEqual(plain(model.formatAll(color)).map(row => [row.label, row.value]), [
    ['HEX', '#1F6FEB80'],
    ['RGB', 'rgb(31 111 235 / 50%)'],
    ['HSL', 'hsl(216 84% 52% / 50%)'],
    ['HSV', 'hsv(216 87% 92% / 50%)'],
    ['Swift', 'Color(red: 0.122, green: 0.435, blue: 0.922, opacity: 0.5)'],
  ]);
  // Opaque colours carry no alpha part.
  assert.equal(model.formatColor(BLUE, 'hex'), '#1F6FEB');
  assert.equal(model.formatColor(BLUE, 'rgb'), 'rgb(31 111 235)');
  assert.equal(model.formatColor(BLUE, 'swift'), 'Color(red: 0.122, green: 0.435, blue: 0.922, opacity: 1)');
  assert.equal(model.formatColor({ r: 255, g: 0, b: 0, a: 1 }, 'hsl'), 'hsl(0 100% 50%)');
});

test('formats round-trip: HEX and RGB exactly, HSL and HSV within one step per channel', () => {
  const samples = ['#000000', '#FFFFFF', '#1F6FEB', '#1F6FEB80', '#E5484D', '#30A46C', '#F5D90A', '#8E4EC6', '#11182700', '#7F7F7F'];
  for (const hex of samples) {
    const color = model.parseColor(hex).color;
    for (const format of ['hex', 'rgb']) {
      assert.equal(model.formatColor(model.parseColor(model.formatColor(color, format)).color, 'hex'), hex, `${hex} via ${format}`);
    }
    for (const format of ['hsl', 'hsv']) {
      const back = model.parseColor(model.formatColor(color, format)).color;
      for (const channel of ['r', 'g', 'b']) assert.ok(Math.abs(back[channel] - color[channel]) <= 3, `${hex} via ${format} ${channel}`);
      assert.ok(Math.abs(back.a - color.a) <= 0.005 + 0.5 / 100, `${hex} via ${format} alpha`);
    }
  }
});

test('invalid input is explained in place', () => {
  const message = input => model.parseColor(input).message;
  assert.equal(message('#1f6feg'), '#1f6feg: g isn\'t a hex digit');
  assert.equal(message('#1f6f'.slice(0, 5) + 'e'), '#1f6fe: HEX needs 3, 4, 6 or 8 digits, not 5');
  assert.equal(message('rgb(300 0 0)'), 'rgb(): red must be 0–255, not 300');
  assert.equal(message('rgb(0 0)'), 'rgb() needs 3 values, plus an optional opacity');
  assert.equal(message('rgb(0 0 0'), 'rgb(: close the bracket');
  assert.equal(message('rgb(a 0 0)'), 'rgb(): "a" isn\'t a number');
  assert.equal(message('hsl(400 50% 50%)'), 'hsl(): hue must be 0–360, not 400');
  assert.equal(message('hsl(40 150% 50%)'), 'hsl(): saturation must be 0–100%, not 150%');
  assert.equal(message('hsv(40 50% 101%)'), 'hsv(): brightness must be 0–100%, not 101%');
  assert.equal(message('rgb(0 0 0 / 2)'), 'rgb(): opacity must be 0–1 or 0–100%, not 2');
  assert.equal(message('cmyk(0, 0, 0, 0)'), 'cmyk(0, 0, 0, 0): cmyk() isn\'t supported. Use HEX, rgb(), hsl() or hsv().');
  assert.equal(message('red'), 'red isn\'t a color this reads. Use HEX, rgb(), hsl() or hsv().');
  assert.equal(message('   '), 'Type or paste a color: HEX, rgb(), hsl() or hsv().');
  assert.match(message('#'.padEnd(200, 'a')), /longer than 128 characters/);
});

// A see-through color is scored as it looks on white (owner change 5eb6393, 2026-12-23); 1.0.190 scored it solid.
test('contrast matches known WCAG values and scores a see-through color as it looks on white', () => {
  const ratio = (a, b) => model.contrastRatio(model.parseColor(a).color, model.parseColor(b).color);
  assert.equal(ratio('#000', '#fff'), 21);
  assert.equal(ratio('#fff', '#fff'), 1);
  assert.equal(Number(ratio('#777777', '#ffffff').toFixed(2)), 4.48);
  assert.equal(Number(ratio('#767676', '#ffffff').toFixed(2)), 4.54);
  assert.equal(Number(ratio('#0000ff', '#ffffff').toFixed(2)), 8.59);
  const checks = plain(model.contrastChecks(model.parseColor('#1f6feb80').color));
  assert.deepEqual(checks.map(check => [check.label, check.text, check.pass]), [
    ['Text on this color', '2.0', false],
    ['This color on white', '2.0', false],
  ]);
  const solid = plain(model.contrastChecks(model.parseColor('#1f6feb').color));
  assert.deepEqual(solid.map(check => [check.label, check.text, check.pass]), [
    ['Text on this color', '4.6', true],
    ['This color on white', '4.6', true],
  ]);
  assert.deepEqual(plain(model.onWhite(model.parseColor('#1f6feb80').color)), { r: 143, g: 183, b: 245 });
  // #777 is 4.48: shown rounded down so a failing ratio never reads 4.5.
  const grey = plain(model.contrastChecks(model.parseColor('#777').color))[0];
  assert.deepEqual([grey.text, grey.pass], ['4.4', false]);
  assert.equal(model.AA_RATIO, 4.5);
});

test('recent colours keep the last 12, newest first, without duplicates', () => {
  let list = [];
  for (let index = 0; index < 15; index += 1) list = model.addRecent(list, `#0000${index.toString(16).padStart(2, '0')}`);
  assert.equal(list.length, model.RECENT_LIMIT);
  assert.equal(model.RECENT_LIMIT, 12);
  assert.equal(list[0], '#00000E');
  assert.equal(list.at(-1), '#000003');
  list = model.addRecent(list, '#000005');
  assert.equal(list[0], '#000005');
  assert.equal(list.length, 12);
  assert.equal(new Set(list).size, 12);
  assert.deepEqual(plain(model.addRecent(['#111111'], 'not a colour')), ['#111111']);
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  model.saveRecent(storage, list);
  assert.deepEqual(plain(model.loadRecent(storage)), plain(list));
  storage.setItem(model.RECENT_KEY, JSON.stringify(['#ABCDEF', '<script>', '#ABCDEF', 7]));
  assert.deepEqual(plain(model.loadRecent(storage)), ['#ABCDEF']);
  storage.setItem(model.RECENT_KEY, '{broken');
  assert.deepEqual(plain(model.loadRecent(storage)), []);
  assert.deepEqual(plain(model.loadRecent({ getItem() { throw new Error('blocked'); } })), []);
});

test('color conversion is searchable, and the app runs on this model', () => {
  assert.match(registry, /"id": "color_converter"/);
  assert.match(registry, /"color_converter": \[[^\]]*hex/);
  assert.match(buildApp, /\$\{await asset\('officekit-color\.js'\)\}/);
  assert.match(wire, /const C=window\.OfficeKitColor, p=C\.parseColor\(/);
});
