// "At a glance" row on the Tools page (approved 2026-12-05, docs/ui-research/2026-12-05-tools-landing-and-workspaces.md).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync('assets/officekit-tools-glance.js', 'utf8');
const html = fs.readFileSync('index.html', 'utf8');
const css = fs.readFileSync('assets/officekit.input.css', 'utf8');

function load() {
  const context = vm.createContext({ console, Date, Promise, Math, Number, Array, Object, String, JSON, Set, Map, Error });
  vm.runInContext(source, context);
  return context.OfficeKitToolsGlance;
}
const glance = load();
const MIN = 60 * 1000;
const NOW = new Date(2026, 11, 5, 14, 30, 0).getTime();
const MIDNIGHT = new Date(2026, 11, 5, 0, 0, 0).getTime();
// Objects made inside the sandbox have another realm's prototype; compare them as plain data.
const plain = value => JSON.parse(JSON.stringify(value));

test('storage shows the percentage used and the volume name, clamped to 0–100', () => {
  assert.deepEqual(plain(glance.formatStorage({ storage_percent: 63.4, volume_label: 'Macintosh HD' })),
    { value: '63%', unit: 'used', meter: 63, sub: 'Macintosh HD' });
  assert.equal(glance.formatStorage({ storage_percent: 140 }).value, '100%');
  assert.equal(glance.formatStorage({ storage_percent: -3 }).value, '0%');
  assert.equal(glance.formatStorage({ storage_percent: 10 }).sub, 'Startup disk');
});

test('storage is unknown (null) when the metric is missing or not a number', () => {
  assert.equal(glance.formatStorage(null), null);
  assert.equal(glance.formatStorage({}), null);
  assert.equal(glance.formatStorage({ storage_percent: 'lots' }), null);
  assert.equal(glance.formatStorage({ storage_percent: Number.NaN }), null);
});

test('memory is the headline and CPU the sub line; both must be present', () => {
  assert.deepEqual(plain(glance.formatCpuMemory({ memory_percent: 61.6, cpu_percent: 17.9 })),
    { value: '62%', unit: 'memory used', meter: 62, sub: 'CPU 18%' });
  assert.equal(glance.formatCpuMemory({ memory_percent: 40 }), null);
  assert.equal(glance.formatCpuMemory({ cpu_percent: 40 }), null);
  assert.equal(glance.formatCpuMemory({ memory_percent: 200, cpu_percent: -1 }).value, '100%');
});

test('relative times step through minutes, hours and days, and never go negative', () => {
  assert.equal(glance.relativeTime(NOW - 20_000, NOW), 'just now');
  assert.equal(glance.relativeTime(NOW - 4 * MIN, NOW), '4 min ago');
  assert.equal(glance.relativeTime(NOW - 60 * MIN, NOW), '1 hour ago');
  assert.equal(glance.relativeTime(NOW - 3 * 60 * MIN, NOW), '3 hours ago');
  assert.equal(glance.relativeTime(NOW - 30 * MIN, NOW), '30 min ago');
  assert.equal(glance.relativeTime(NOW - 26 * 60 * MIN, NOW), '1 day ago');
  assert.equal(glance.relativeTime(NOW - 3 * 24 * 60 * MIN, NOW), '3 days ago');
  assert.equal(glance.relativeTime(NOW + 5 * MIN, NOW), 'just now');
});

test('clipboard counts clips copied since local midnight and shows when the last one was copied', () => {
  const clips = [
    { created_at: new Date(NOW - 4 * MIN).toISOString() },
    { created_at: new Date(MIDNIGHT + 1000).toISOString() },
    { created_at: new Date(MIDNIGHT - 1000).toISOString() },
  ];
  assert.deepEqual(plain(glance.formatClipboard(clips, NOW, MIDNIGHT)),
    { value: '2', unit: 'clips today', sub: 'Last copied 4 min ago' });
});

test('clipboard reads the epoch-second created_at the history returns, as well as date strings', () => {
  const epochSeconds = Math.floor((NOW - 4 * MIN) / 1000);
  assert.deepEqual(plain(glance.formatClipboard([{ created_at: epochSeconds }], NOW, MIDNIGHT)),
    { value: '1', unit: 'clip today', sub: 'Last copied 4 min ago' });
});

test('clipboard uses singular wording for one clip, and an empty history reads as nothing copied yet', () => {
  assert.equal(glance.formatClipboard([{ created_at: new Date(NOW - MIN).toISOString() }], NOW, MIDNIGHT).unit, 'clip today');
  assert.deepEqual(plain(glance.formatClipboard([], NOW, MIDNIGHT)), { value: '0', unit: 'clips today', sub: 'Nothing copied yet' });
  assert.equal(glance.formatClipboard(null, NOW, MIDNIGHT), null);
});

test('clipboard tiles never carry the copied text, only counts and times', () => {
  const secret = 'hunter2-api-token';
  const clip = { created_at: new Date(NOW - MIN).toISOString(), text: secret, content: secret };
  const data = glance.formatClipboard([clip], NOW, MIDNIGHT);
  assert.doesNotMatch(JSON.stringify(data), /hunter2/);
  assert.doesNotMatch(glance.tileMarkup(glance.TILES[2], data), /hunter2/);
});

test('dictation reads Ready with the key named, or Off when the shortcut is disabled', () => {
  const labelOf = status => (status.key === 'right_option' ? 'Right ⌥' : '');
  assert.deepEqual(plain(glance.formatDictation({ state: 'ready', key: 'right_option' }, labelOf)),
    { value: 'Ready', unit: '', sub: 'Hold Right ⌥ to dictate' });
  assert.equal(glance.formatDictation({ state: 'ready', key: 'fn' }, labelOf).sub, 'Hold the shortcut to dictate');
  assert.equal(glance.formatDictation({ state: 'disabled' }).value, 'Off');
  assert.equal(glance.formatDictation(null), null);
});

test('a tile names its tool and escapes anything it prints', () => {
  const markup = glance.tileMarkup(glance.TILES[0], { value: '<b>x</b>', unit: '', sub: 'a & "b"', meter: 10 });
  assert.match(markup, /data-glance-tool="storage_analyzer"/);
  assert.match(markup, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(markup, /a &amp; &quot;b&quot;/);
  assert.match(markup, /<i style="width:10%">/);
  assert.doesNotMatch(markup, /<b>x<\/b>/);
});

test('every tile opens a tool that exists in the engine catalogue', () => {
  const engine = fs.readFileSync('officekit/engines/engine_comms.py', 'utf8');
  for (const tile of glance.TILES) assert.match(engine, new RegExp(`"id": "${tile.tool}"`), `${tile.tool} is a real tool`);
});

test('a tile with no data reads as a dash, and an unavailable page shows dashes instead of failing', async () => {
  const container = { innerHTML: '' };
  const data = await glance.render(container, {
    invoke: async () => { throw new Error('no desktop'); },
    fetchJson: async () => { throw new Error('offline'); },
    labelOf: () => '',
  });
  assert.equal(data.storage, null);
  assert.equal(data.dictation, null);
  assert.equal((container.innerHTML.match(/class="ok-glance__value">—</g) || []).length, 4);
});

test('render fills all four tiles from the live data it is given', async () => {
  const container = { innerHTML: '' };
  const data = await glance.render(container, {
    invoke: async command => (command === 'dictation_hotkey_status' ? { state: 'ready', key: 'right_option' } : null),
    fetchJson: async path => {
      if (path === '/api/system/metrics') return { storage_percent: 50, memory_percent: 30, cpu_percent: 12, volume_label: 'Data' };
      if (path === '/api/clipboard/history?limit=100&include_images=false') return { clips: [{ created_at: new Date().toISOString() }] };
      throw new Error(`unexpected ${path}`);
    },
    labelOf: () => 'Right ⌥',
  });
  assert.equal(data.storage.value, '50%');
  assert.equal(data.storage.sub, 'Data');
  assert.equal(data['cpu-memory'].value, '30%');
  assert.equal(data.clipboard.value, '1');
  assert.equal(data.dictation.sub, 'Hold Right ⌥ to dictate');
  assert.match(container.innerHTML, /50%/);
  assert.match(container.innerHTML, /Hold Right ⌥ to dictate/);
});

test('without a fetchJson option the row asks the local API through officekitApiUrl, as the desktop webview needs', async () => {
  // In the desktop app the page is not served from the API's origin: a bare "/api/…" fails, so every tile read a dash.
  const requested = [];
  const context = vm.createContext({
    console, Date, Promise, Math, Number, Array, Object, String, JSON, Set, Map, Error,
    officekitApiUrl: path => `http://127.0.0.1:8000${path}`,
    fetch: async url => {
      requested.push(url);
      const body = url.includes('/api/system/metrics') ? { storage_percent: 40, memory_percent: 50, cpu_percent: 10 } : { clips: [] };
      return { ok: true, json: async () => body };
    },
  });
  vm.runInContext(source, context);
  const container = { innerHTML: '' };
  const data = await context.OfficeKitToolsGlance.render(container, { invoke: null });
  assert.ok(requested.length === 2 && requested.every(url => url.startsWith('http://127.0.0.1:8000/api/')), requested.join(', '));
  assert.equal(data.storage.value, '40%');
  assert.equal(data['cpu-memory'].value, '50%');
  assert.equal(data.clipboard.value, '0');
});

test('without officekitApiUrl (the browser build) the row keeps the same-origin path', async () => {
  const requested = [];
  const context = vm.createContext({
    console, Date, Promise, Math, Number, Array, Object, String, JSON, Set, Map, Error,
    fetch: async url => { requested.push(url); return { ok: false }; },
  });
  vm.runInContext(source, context);
  const data = await context.OfficeKitToolsGlance.render({ innerHTML: '' }, { invoke: null });
  assert.ok(requested.every(url => url.startsWith('/api/')));
  assert.equal(data.storage, null, 'a failed read still shows a dash');
});

test('render with no container does nothing', async () => {
  assert.equal(await glance.render(null), null);
});

test('the page loads the row when the Tools page opens, shows it only on the plain All view, and opens tiles through the tool route', () => {
  assert.match(html, /<script src="\.\/assets\/officekit-tools-glance\.js"><\/script>/);
  assert.match(html, /<div id="tools-glance" class="ok-glance" role="group" aria-label="At a glance" hidden><\/div>/);
  assert.match(html, /glance\.hidden = !showHead;/);
  assert.match(html, /globalThis\.OfficeKitToolsGlance\?\.render\(document\.getElementById\('tools-glance'\)/);
  assert.match(html, /const tile = event\.target instanceof Element \? event\.target\.closest\('\[data-glance-tool\]'\) : null;\s*if \(tile\) selectSearchTool\(tile\.dataset\.glanceTool\);/);
});

test('the four tiles are a single row on a wide window and two across on a narrow one', () => {
  assert.match(css, /\.ok-glance \{ display: grid; grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
  assert.match(css, /@media \(max-width: 760px\) \{ \.ok-glance \{ grid-template-columns: repeat\(2,/);
});

test('glance tiles are not counted buttons on the mock check', () => {
  const sample = glance.tileMarkup(glance.TILES[1], { value: '30%', unit: 'memory used', meter: 30, sub: 'CPU 12%' });
  assert.doesNotMatch(sample, /class="[^"]*\bbtn\b/);
});
