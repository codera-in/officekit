// The Home opening's weather: which tint and label a Weather-widget symbol gets, and the markup for each state.
// look.js is a browser script, so the helpers are cut out of its source and evaluated on their own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const source = readFileSync(join(here, '..', 'ui', 'look', 'look.js'), 'utf8');
const start = source.indexOf('const HOME_WX=');
const end = source.indexOf('const homeHub=');
assert.ok(start > 0 && end > start, 'weather helpers are in look.js');
// A stand-in for the window element, so homeBarTint can be run without a page.
const fakeWin = () => {
  const classes = new Set(), props = new Map();
  return {
    classes, props, dataset: {},
    classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) },
    style: { setProperty: (k, v) => props.set(k, v), removeProperty: k => props.delete(k) },
  };
};
let win = null;
const { homeWeatherTone, homeWeatherLabel, homeWeatherHTML, homeBarTint } = new Function('$',
  `${source.slice(start, end)}; return { homeWeatherTone, homeWeatherLabel, homeWeatherHTML, homeBarTint };`
)(sel => (sel === '#win' ? win : null));

test('the words come from the symbol, not from the tint', () => {
  assert.equal(homeWeatherLabel('cloud.snow.fill'), 'Snow');
  assert.equal(homeWeatherLabel('cloud.sleet.fill'), 'Sleet');
  assert.equal(homeWeatherLabel('cloud.bolt.rain.fill'), 'Thunder');
  assert.equal(homeWeatherLabel('cloud.drizzle.fill'), 'Light rain');
  assert.equal(homeWeatherLabel('cloud.rain.fill'), 'Rain');
  assert.equal(homeWeatherLabel('cloud.fog.fill'), 'Fog');
  assert.equal(homeWeatherLabel('cloud.moon.fill'), 'Partly cloudy');
  assert.equal(homeWeatherLabel('cloud.sun.fill'), 'Partly cloudy');
  assert.equal(homeWeatherLabel('moon.stars.fill'), 'Clear');
  assert.equal(homeWeatherLabel('sun.max.fill'), 'Sunny');
  assert.equal(homeWeatherLabel('cloud.fill'), 'Cloudy');
});

test('each widget symbol gets its tint', () => {
  assert.equal(homeWeatherTone('sun.max.fill'), 'sun');
  assert.equal(homeWeatherTone('cloud.sun.fill'), 'cloud');
  assert.equal(homeWeatherTone('cloud.fill'), 'cloud');
  assert.equal(homeWeatherTone('cloud.rain.fill'), 'rain');
  assert.equal(homeWeatherTone('cloud.drizzle.fill'), 'rain');
  assert.equal(homeWeatherTone('cloud.bolt.rain.fill'), 'rain');
  assert.equal(homeWeatherTone('cloud.fog.fill'), 'fog');
  assert.equal(homeWeatherTone('moon.stars.fill'), 'night');
  assert.equal(homeWeatherTone(undefined), 'cloud');
});

test('a ready reading shows the rounded temperature and the condition', () => {
  const out = homeWeatherHTML({ state: 'ready', celsius: 21.6, sky: 'sun.max.fill' });
  assert.equal(out.cls, ' wx');
  assert.match(out.style, /--wx:oklch\(84% \.17 95\)/);
  assert.match(out.line, />22° Sunny</);
  assert.match(out.line, /aria-label="Sunny, 22 degrees"/);
});

test('a below-zero reading keeps its minus sign', () => {
  const out = homeWeatherHTML({ state: 'ready', celsius: -12.4, sky: 'cloud.snow.fill' });
  assert.match(out.line, />-12° Snow</);
  assert.match(out.line, /aria-label="Snow, -12 degrees"/);
});

test('the reading comes with the unit Settings › Temperature gives the widget, and Home shows the same', () => {
  assert.match(homeWeatherHTML({ state: 'ready', celsius: 25, sky: 'cloud.moon.fill', fahrenheit: true }).line, />77° Partly cloudy</);
  assert.match(homeWeatherHTML({ state: 'ready', celsius: 25, sky: 'cloud.moon.fill', fahrenheit: false }).line, />25° Partly cloudy</);
  assert.match(homeWeatherHTML({ state: 'ready', celsius: -40, sky: 'cloud.snow.fill', fahrenheit: true }).line, />-40° Snow</);
  assert.match(homeWeatherHTML({ state: 'ready', celsius: 21.6, sky: 'sun.max.fill', fahrenheit: true }).line, /aria-label="Sunny, 71 degrees"/);
  // The same rounding as the widget (Swift `rounded()`: halves away from zero), so the two never differ by one.
  const shown = (celsius, fahrenheit) => homeWeatherHTML({ state: 'ready', celsius, sky: 'cloud.fill', fahrenheit }).line.match(/>(-?\d+)° Cloudy</)[1];
  assert.equal(shown(-0.5, false), '-1');
  assert.equal(shown(0.5, false), '1');
  assert.equal(shown(-0.4, false), '0', 'no minus zero');
  assert.equal(shown(-22.5, true), '-9');
  assert.equal(shown(-12.4, false), '-12');
  for (const odd of [undefined, 'yes', 1]) {
    assert.match(homeWeatherHTML({ state: 'ready', celsius: 25, sky: 'cloud.fill', fahrenheit: odd }).line, />25° Cloudy</, 'only true means Fahrenheit');
  }
});

test('no card, waiting, or a bad number shows no weather and keeps the plain hero', () => {
  for (const wx of [null, undefined, { state: 'off' }, { state: 'waiting' }, { state: 'ready', celsius: NaN, sky: 'sun.max.fill' }]) {
    assert.deepEqual(homeWeatherHTML(wx), { cls: '', style: '', line: '' });
  }
});

test('with a reading, the Home title bar takes the banner colour and ink; without one it goes back to indigo', () => {
  win = fakeWin();
  homeBarTint({ state: 'ready', celsius: 25, sky: 'cloud.moon.fill' });
  const banner = homeWeatherHTML({ state: 'ready', celsius: 25, sky: 'cloud.moon.fill' }).style;
  assert.ok(win.classes.has('wx-on'));
  assert.ok(banner.includes(`--wx:${win.props.get('--wx')};--wx-ink:${win.props.get('--wx-ink')}`), 'same colour and ink as the banner');
  homeBarTint({ state: 'ready', celsius: 31, sky: 'sun.max.fill' });
  assert.equal(win.props.get('--wx-ink'), '#17171b', 'dark ink on the sunny bar');
  for (const wx of [null, { state: 'waiting' }, { state: 'ready', celsius: NaN, sky: 'sun.max.fill' }]) {
    homeBarTint(wx);
    assert.equal(win.classes.has('wx-on'), false);
    assert.equal(win.props.size, 0);
  }
  win = null;
  assert.doesNotThrow(() => homeBarTint({ state: 'ready', celsius: 1, sky: 'cloud.fill' }), 'no window, nothing to tint');
});

test('when the tint changes the bar skips its fade for two frames, so it changes with the banner; a redraw with the same tint keeps the fade', () => {
  const frames = [];
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  const bar = { style: { transition: '' } };
  win = { ...fakeWin(), querySelector: sel => (sel === '.tbar' ? bar : null) };
  try {
    const sunny = { state: 'ready', celsius: 31, sky: 'sun.max.fill' };
    homeBarTint(sunny);
    assert.equal(bar.style.transition, 'none', 'the reading arrived: no fade');
    frames.shift()(); assert.equal(bar.style.transition, 'none', 'still off after one frame');
    frames.shift()(); assert.equal(bar.style.transition, '', 'the fade is back after two');
    homeBarTint(sunny);
    assert.equal(frames.length, 0, 'same tint again: nothing changed, the fade stays');
    homeBarTint(null);
    assert.equal(bar.style.transition, 'none', 'the reading went: no fade');
    frames.splice(0).forEach(fn => fn()); frames.splice(0).forEach(fn => fn());
    // Two changes a frame apart: the first one's frames end while the second is still in its two frames.
    homeBarTint(sunny);
    frames.shift()();
    homeBarTint({ state: 'ready', celsius: 5, sky: 'cloud.rain.fill' });
    frames.shift()(); // the first change's second frame
    assert.equal(bar.style.transition, 'none', 'an earlier change does not bring the fade back during a newer one');
    frames.shift()(); frames.shift()();
    assert.equal(bar.style.transition, '', 'the newer change brings it back after its own two frames');
  } finally { delete globalThis.requestAnimationFrame; win = null; }
});

test('the bar tint is drawn with Home, off for the locked Home, and only on the Home view; the selected tab keeps its ink', () => {
  assert.match(source, /homeBarTint\(free\?null:st\.homeWx\);/);
  const css = readFileSync(join(here, '..', 'ui', 'look', 'look.css'), 'utf8');
  assert.match(css, /\.win\[data-view=start\]\.wx-on \.tbar\{background:var\(--wx\)/);
  assert.match(css, /\.win\[data-view=start\]\.wx-on \.tbar :is\(\.ni:not\(\[aria-current=page\]\)/);
  // Every rule that uses the weather tint is scoped to Home, whatever the selector starts with.
  const tinted = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').map(r => r.split('{')[0]).filter(sel => sel.includes('.wx-on'));
  assert.ok(tinted.length >= 4, 'the bar, its ink, the bell dot and the strip behind the hero');
  const topLevel = sel => { const out = ['']; let depth = 0; for (const ch of sel) { depth += ch === '(' ? 1 : ch === ')' ? -1 : 0; if (ch === ',' && !depth) out.push(''); else out[out.length - 1] += ch; } return out; };
  for (const sel of tinted) for (const one of topLevel(sel)) assert.match(one, /\[data-view=start\]\.wx-on/, `Home only: ${one.trim()}`);
  assert.match(css, /\.bars \.win\[data-view=start\]\.wx-on \.scroll\{background:linear-gradient\(var\(--wx\) 0 0\)/, 'the strip behind the hero takes the tint too');
  assert.match(css, /\.wx-on \.tbar\{[^}]*--cap:color-mix\(in srgb,var\(--wx-ink\) 12%,transparent\)/, 'the fills come from the ink, so they show on dark tones');
});
