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
const { homeWeatherTone, homeWeatherLabel, homeWeatherHTML } = new Function(
  `${source.slice(start, end)}; return { homeWeatherTone, homeWeatherLabel, homeWeatherHTML };`
)();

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
