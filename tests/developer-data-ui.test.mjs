import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadToolCatalog } from '../scripts/tool-catalog.mjs';

// UI item 21: pure logic of the Developer utilities Timestamp, Text and UUID views and QR code. These 1.0.190 files are
// in the new app's bundle whole (scripts/build-app-ui.mjs: OfficeKitDevCode.views, OfficeKitImageCode.qr) and the new
// wiring calls them (ui/wire/developer.js, ui/wire/images.js). Compare > Text is no longer run from
// assets/officekit-compare-text.js: its cases moved to tests/app-developer-parity.test.mjs (docs/parity/test-migration).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));

function load(file, withSlice = false) {
  const context = { console, TextEncoder, JSON, Date, Math, Number, Array, Object, String, Set, Map, Promise, Error, Intl, parseInt, setTimeout, clearTimeout, URL, Blob };
  context.window = context;
  context.document = { addEventListener() {}, getElementById: () => null, createElement: () => ({}) };
  context.OfficeKitExtensions = { register() {} };
  vm.createContext(context);
  if (withSlice) vm.runInContext(read('assets/officekit-slice-developer.js'), context);
  vm.runInContext(read(file), context);
  return context;
}
const views = load('assets/officekit-dev-views.js').OfficeKitDevViews;
const qr = load('assets/officekit-qr.js').OfficeKitQr;

test('timestamp input is detected as seconds, milliseconds, microseconds, an ISO date or a local time', () => {
  const detect = value => plain(views.detectTimestamp(value));
  assert.deepEqual(detect('1733307200'), { value: '1733307200', inputType: 'unix_seconds', unit: 'seconds' });
  assert.deepEqual(detect(' 1733307200000 '), { value: '1733307200000', inputType: 'unix_milliseconds', unit: 'milliseconds' });
  assert.deepEqual(detect('1733307200000000'), { value: '1733307200000000', inputType: 'unix_microseconds', unit: 'microseconds' });
  assert.deepEqual(detect('-86400'), { value: '-86400', inputType: 'unix_seconds', unit: 'seconds' });
  assert.deepEqual(detect('0'), { value: '0', inputType: 'unix_seconds', unit: 'seconds' });
  assert.deepEqual(detect('2024-12-04T09:30:00Z'), { value: '2024-12-04T09:30:00Z', inputType: 'iso_8601', unit: 'date' });
  assert.deepEqual(detect('2024-12-04 09:30:15.5 +0530'), { value: '2024-12-04T09:30:15.5+05:30', inputType: 'iso_8601', unit: 'date' });
  assert.deepEqual(detect('2024-12-04T09:30+01:00'), { value: '2024-12-04T09:30:00+01:00', inputType: 'iso_8601', unit: 'date' });
  assert.deepEqual(detect('2024-12-04 15:00'), { value: '2024-12-04T15:00', inputType: 'local_datetime', unit: 'your time' });
  assert.deepEqual(detect('2024-12-04'), { value: '2024-12-04T00:00:00', inputType: 'local_datetime', unit: 'your time' });
});

test('timestamp input that is not a time is refused', () => {
  for (const bad of ['', '   ', 'next tuesday', '12/04/2024', '1e9', '2024-13', 'NaN', '12345abc']) assert.equal(views.detectTimestamp(bad), null, JSON.stringify(bad));
  assert.equal(views.detectTimestamp(null), null);
  assert.equal(views.detectTimestamp(undefined), null);
});

test('time zones are remembered as names only, at most eight, and bad stored values are dropped', () => {
  const store = new Map();
  const storage = { getItem: key => (store.has(key) ? store.get(key) : null), setItem: (key, value) => store.set(key, value) };
  assert.deepEqual(plain(views.loadZones(storage)), []);
  views.saveZones(['Asia/Tokyo', 'Europe/London'], storage);
  assert.equal(store.get('officekit.timestamp.zones.v1'), '["Asia/Tokyo","Europe/London"]');
  assert.deepEqual(plain(views.loadZones(storage)), ['Asia/Tokyo', 'Europe/London']);
  store.set('officekit.timestamp.zones.v1', JSON.stringify(['Asia/Tokyo', 'Asia/Tokyo', 7, '<script>', '../x y', 'America/Argentina/Buenos_Aires']));
  assert.deepEqual(plain(views.loadZones(storage)), ['Asia/Tokyo', 'America/Argentina/Buenos_Aires']);
  store.set('officekit.timestamp.zones.v1', JSON.stringify(Array.from({ length: 12 }, (_, i) => `Etc/GMT+${i}`)));
  assert.equal(views.loadZones(storage).length, 8);
  store.set('officekit.timestamp.zones.v1', '{broken');
  assert.deepEqual(plain(views.loadZones(storage)), []);
  store.set('officekit.timestamp.zones.v1', '{"a":1}');
  assert.deepEqual(plain(views.loadZones(storage)), []);
  assert.deepEqual(plain(views.loadZones({ getItem() { throw new Error('blocked'); } })), []);
  assert.doesNotThrow(() => views.saveZones(['UTC'], { setItem() { throw new Error('blocked'); } }));
  assert.equal(views.MAX_ZONES, 8);
});

test('zones are converted in requests of at most eight', () => {
  assert.deepEqual(plain(views.zoneChunks([])), []);
  assert.deepEqual(plain(views.zoneChunks(['a'])), [['a']]);
  assert.equal(views.zoneChunks(Array.from({ length: 8 }, (_, i) => `z${i}`)).length, 1);
  assert.deepEqual(plain(views.zoneChunks(Array.from({ length: 9 }, (_, i) => `z${i}`)).map(chunk => chunk.length)), [8, 1]);
});

test('relative time reads naturally in both directions', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  assert.equal(views.relativeText(now + 2000, now), 'now');
  assert.equal(views.relativeText(now + (2 * 3600 + 18 * 60) * 1000, now), 'in 2 hours 18 minutes');
  assert.equal(views.relativeText(now - 3600 * 1000, now), '1 hour ago');
  assert.equal(views.relativeText(now - 90 * 1000, now), '1 minute 30 seconds ago');
  assert.equal(views.relativeText(now + 86400 * 1000 * 3, now), 'in 3 days');
});

test('UUID options keep v5 at one and count text, case and the nine case styles in order', () => {
  assert.deepEqual(plain(views.uuidOptions({ version: 4, count: 5, letters: 'lower' })), { version: 4, count: 5, letters: 'lower' });
  assert.deepEqual(plain(views.uuidOptions({ version: 5, count: 100, namespace: 'dns', name: 'python.org', letters: 'upper' })), { version: 5, count: 1, namespace: 'dns', name: 'python.org', letters: 'upper' });
  assert.deepEqual(plain(views.caseRows({ lower: 'a', constant: 'C' }).map(([style]) => style)), ['lower', 'upper', 'title', 'sentence', 'camel', 'pascal', 'snake', 'kebab', 'constant']);
  assert.deepEqual(plain(views.countRows({ graphemes: 1234, words: 2, lines: 1, utf8_bytes: 5, code_points: 5, blank_lines: 0 })), [['Characters', '1,234'], ['Words', '2'], ['Lines', '1'], ['UTF-8 bytes', '5'], ['Code points', '5'], ['Blank lines', '0']]);
});

test('QR kinds encode what a phone expects', () => {
  assert.equal(qr.payload('link', { url: ' https://officekit.app ' }), 'https://officekit.app');
  assert.equal(qr.payload('link', {}), '');
  assert.equal(qr.payload('text', { text: 'hello\n\n' }), 'hello');
  assert.equal(qr.payload('wifi', { ssid: 'Studio-5G', password: 'hunter2' }, 'WPA'), 'WIFI:T:WPA;S:Studio-5G;P:hunter2;;');
  assert.equal(qr.payload('wifi', { ssid: 'Studio-5G', password: 'hunter2' }, 'WEP'), 'WIFI:T:WEP;S:Studio-5G;P:hunter2;;');
  assert.equal(qr.payload('wifi', { ssid: 'Cafe' }, 'nopass'), 'WIFI:T:nopass;S:Cafe;;');
  assert.equal(qr.payload('wifi', { ssid: 'a;b:c,d"e\\f', password: 'p;q' }, 'WPA'), 'WIFI:T:WPA;S:a\\;b\\:c\\,d\\"e\\\\f;P:p\\;q;;');
  assert.equal(qr.payload('wifi', { ssid: 'Cafe' }, 'WPA'), '');
  assert.equal(qr.payload('wifi', { password: 'x' }, 'WPA'), '');
  assert.equal(qr.payload('wifi', { ssid: 'Cafe', password: 'x' }, 'bogus'), 'WIFI:T:WPA;S:Cafe;P:x;;');
  assert.equal(qr.payload('email', { to: 'a@b.co' }), 'mailto:a@b.co');
  assert.equal(qr.payload('email', { to: 'a@b.co', subject: 'Hi there', body: 'x&y=z' }), 'mailto:a@b.co?subject=Hi%20there&body=x%26y%3Dz');
  assert.equal(qr.payload('email', { subject: 'no recipient' }), '');
  assert.equal(qr.payload('contact', {}), '');
  assert.equal(qr.payload('contact', { name: 'Ada Lovelace', phone: '+44 20 7946 0000', email: 'ada@example.com', company: 'Analytical; Ltd' }),
    'BEGIN:VCARD\nVERSION:3.0\nN:Lovelace;Ada;;;\nFN:Ada Lovelace\nORG:Analytical\\; Ltd\nTEL;TYPE=CELL:+44 20 7946 0000\nEMAIL:ada@example.com\nEND:VCARD');
  assert.equal(qr.payload('contact', { name: 'Cher' }), 'BEGIN:VCARD\nVERSION:3.0\nN:Cher;;;;\nFN:Cher\nEND:VCARD');
  assert.equal(qr.payload('nonsense', {}), '');
});

test('QR size, colour and error correction follow the choices', () => {
  assert.deepEqual(plain(qr.SIZES.map(([key]) => key)), ['small', 'medium', 'large']);
  assert.equal(qr.sizePx('small'), 256);
  assert.equal(qr.sizePx('large'), 1024);
  assert.equal(qr.sizePx('unknown'), 512);
  assert.equal(qr.colourHex('black'), '#000000');
  assert.equal(qr.colourHex('navy'), '#1e3a8a');
  assert.equal(qr.colourHex('unknown'), '#000000');
  assert.equal(qr.errorCorrection(false), 'M');
  assert.equal(qr.errorCorrection(true), 'H');
  assert.deepEqual(plain(qr.KINDS.map(([, label]) => label)), ['Link', 'Wi-Fi', 'Text', 'Contact', 'Email']);
});

test('an SVG code takes the chosen colour and a logo goes in the middle', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 29 29"><rect width="29" height="29" fill="#fff"/><path fill="#000" d="M0 0h1v1H0z"/></svg>';
  const slice = { MESSAGES: { invalidResponse: 'bad' } };
  const context = load('assets/officekit-qr.js');
  context.OfficeKitDeveloperSlice = slice;
  const colored = context.OfficeKitQr.styleSvg(svg, '#1e3a8a', '');
  assert.ok(colored.includes('fill="#1e3a8a"'));
  assert.ok(!colored.includes('<image'));
  const withLogo = context.OfficeKitQr.styleSvg(svg, '#000000', 'data:image/png;base64,AAAA');
  assert.ok(withLogo.includes('<image href="data:image/png;base64,AAAA"'));
  assert.ok(withLogo.endsWith('</svg>'));
  assert.throws(() => context.OfficeKitQr.styleSvg('not an svg', '#000000', ''), { message: 'bad' });
});

test('the catalogue lists four Developer & network tools; Compare is also there; QR code is under Images', () => {
  const tools = loadToolCatalog().tools;
  const hidden = new Set(tools.filter(tool => tool.search_only).map(tool => tool.id));
  const inCategory = name => tools.filter(tool => !hidden.has(tool.id) && [tool.category, ...(tool.also_in || [])].includes(name)).map(tool => tool.id).sort();
  // Clipboard and Global Launcher stay listed as Mac features (items 4 and 15), opening in Settings.
  // Tools batch 1 (TB-8) adds the Lines and Find views as browse entries; the folded text tools are search entries.
  assert.deepEqual(inCategory('Developer & network'), ['clipboard_manager', 'data_converter', 'developer_utilities', 'folder_compare', 'global_launcher', 'markdown_editor', 'network_diagnostics', 'text_find', 'text_lines']);
  for (const id of ['text_find_replace', 'text_extract_emails', 'text_extract_links', 'text_extract_phones', 'text_slug', 'text_strip_html', 'text_smart_quotes', 'text_placeholder', 'markdown_to_html', 'html_to_markdown', 'markdown_toc']) assert.ok(hidden.has(id), `${id} is a search entry`);
  assert.ok(inCategory('File Utilities').includes('folder_compare'));
  assert.equal(inCategory('Images').length, 5);
  assert.ok(inCategory('Images').includes('qr_generator'));
  assert.equal(tools.find(tool => tool.id === 'qr_generator').name, 'QR code');
  for (const id of ['json_compare', 'text_diff', 'timestamp_converter', 'uuid_generator', 'text_metrics', 'text_case', 'devtools_format', 'url_codec', 'jwt_inspector', 'crypto_hashes', 'network_dns', 'network_ping', 'network_interfaces']) {
    assert.ok(tools.some(tool => tool.id === id), `${id} stays as a search entry`);
    assert.ok(hidden.has(id), `${id} is hidden from browsing`);
  }
});

