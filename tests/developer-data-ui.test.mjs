import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadToolCatalog } from '../scripts/tool-catalog.mjs';

// UI item 21: pure logic of Compare > Text, the Developer utilities Timestamp, Text and UUID views and QR code.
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
const compare = load('assets/officekit-compare-text.js', true).officekitCompareText;
const qr = load('assets/officekit-qr.js').OfficeKitQr;

test('compare detects JSON only when both sides are non-empty and parse', () => {
  assert.equal(compare.parsesAsJson('{"a":1}'), true);
  assert.equal(compare.parsesAsJson('[1,2]'), true);
  assert.equal(compare.parsesAsJson('7'), true);
  assert.equal(compare.parsesAsJson(''), false);
  assert.equal(compare.parsesAsJson('   '), false);
  assert.equal(compare.parsesAsJson('{"a":1'), false);
  assert.equal(compare.parsesAsJson(undefined), false);
  assert.equal(compare.bothJson('{"a":1}', '{"a":2}'), true);
  assert.equal(compare.bothJson('{"a":1}', 'plain text'), false);
  assert.equal(compare.bothJson('{"a":1}', ''), false);
});

test('compare limits each side to 1 MiB of UTF-8 text', () => {
  assert.equal(compare.tooLarge('a'.repeat(1048576), 'b'), false);
  assert.equal(compare.tooLarge('a'.repeat(1048577), 'b'), true);
  assert.equal(compare.tooLarge('a', 'é'.repeat(524289)), true);
  assert.equal(compare.MAX_BYTES, 1048576);
});

test('compare describes each structural change and exports a patch or Markdown', () => {
  const json = { equal: false, truncated: false, changes: [
    { path: '/beta', kind: 'removed', before: 'true', after: null },
    { path: '/tags/2', kind: 'added', before: null, after: '"fast"' },
    { path: '/version', kind: 'changed', before: '"1.0.151"', after: '"1.0.152"' },
    { path: '', kind: 'type_changed', before: '1', after: '"1"' },
  ] };
  assert.deepEqual(json.changes.map(compare.changeText), ['removed', 'added "fast"', '"1.0.151" → "1.0.152"', '1 → "1"']);
  const state = { view: 'changes', format: 'patch', json, text: { patch: '--- a\n+++ b\n', stats: { deleted: 0, changed: 1, inserted: 0 } }, jsonMode: true };
  assert.equal(compare.exportText(state), '/beta: removed\n/tags/2: added "fast"\n/version: "1.0.151" → "1.0.152"\n(root): 1 → "1"\n');
  assert.equal(compare.exportText({ ...state, format: 'markdown' }), '| Where | Change |\n| --- | --- |\n| /beta | removed |\n| /tags/2 | added "fast" |\n| /version | "1.0.151" → "1.0.152" |\n| (root) | 1 → "1" |\n');
  assert.equal(compare.changeCount(state), 4);
  assert.equal(compare.exportText({ ...state, json: { ...json, changes: [] } }), '');
});

test('compare falls back to the line patch for plain text and for the line views of JSON', () => {
  const text = { patch: '--- a\n+++ b\n@@\n-two\n+2\n', stats: { deleted: 1, changed: 0, inserted: 1 } };
  const base = { view: 'changes', format: 'patch', json: null, text, jsonMode: false };
  assert.equal(compare.exportText(base), text.patch);
  assert.equal(compare.exportText({ ...base, format: 'markdown' }), `\`\`\`diff\n${text.patch}\`\`\`\n`);
  assert.equal(compare.changeCount(base), 2);
  assert.equal(compare.exportText({ ...base, jsonMode: true, view: 'side', json: { changes: [{ path: '/a', kind: 'removed' }] } }), text.patch);
  assert.equal(compare.exportText({ ...base, text: null }), '');
  assert.equal(compare.exportText({ ...base, text: { patch: '', stats: { deleted: 0, changed: 0, inserted: 0 } } }), '');
});

test('a Markdown patch fence is longer than any backtick run inside it', () => {
  const text = { patch: '+```js\n', stats: { deleted: 0, changed: 0, inserted: 1 } };
  const out = compare.exportText({ view: 'changes', format: 'markdown', json: null, text, jsonMode: false });
  assert.ok(out.startsWith('````diff\n'));
});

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

test('a zone row shows the weekday, local time and abbreviation', () => {
  assert.equal(views.zoneRowText({ weekday: 'Wednesday', local_iso: '2024-12-04T04:30:00-05:00', abbreviation: 'EST' }), 'Wed 2024-12-04 04:30:00 EST');
  assert.equal(views.zoneRowText({ local_iso: '2024-12-04T09:30:00+00:00', abbreviation: '' }), '2024-12-04 09:30:00');
});

test('UUID options keep v5 at one and count text, case and the nine case styles in order', () => {
  assert.deepEqual(plain(views.uuidOptions({ version: 4, count: 5, letters: 'lower' })), { version: 4, count: 5, letters: 'lower' });
  assert.deepEqual(plain(views.uuidOptions({ version: 5, count: 100, namespace: 'dns', name: 'python.org', letters: 'upper' })), { version: 5, count: 1, namespace: 'dns', name: 'python.org', letters: 'upper' });
  assert.deepEqual(plain(views.caseRows({ lower: 'a', constant: 'C' }).map(([style]) => style)), ['lower', 'upper', 'title', 'sentence', 'camel', 'pascal', 'snake', 'kebab', 'constant']);
  assert.deepEqual(plain(views.countRows({ graphemes: 1234, words: 2, lines: 1, utf8_bytes: 5, code_points: 5, blank_lines: 0 })), [['Characters', '1,234'], ['Words', '2'], ['Lines', '1'], ['UTF-8 bytes', '5'], ['Code points', '5'], ['Blank lines', '0']]);
});

test('the strip lists the workbench views in order', () => {
  // Tools batch 1 adds Lines and Find after Text (TB-8).
  assert.deepEqual(plain(views.VIEWS.map(view => view.label)), ['JSON & YAML', 'Base64', 'URL', 'JWT', 'Hash', 'Timestamp', 'Text', 'Lines', 'Find', 'Markdown', 'UUID']);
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
  const html = read('index.html');
  const hidden = new Set([...html.match(/const OFFICEKIT_SEARCH_ONLY_TOOL_IDS = new Set\(\[([^\]]+)\]\)/)[1].matchAll(/'([a-z0-9_]+)'/g)].map(match => match[1]));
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

test('old IDs migrate to the merged tool in favourites and recents', () => {
  const html = read('index.html');
  const map = Object.fromEntries([...html.match(/const MERGED_TOOL_IDS = Object\.freeze\(\{([\s\S]*?)\}\);/)[1].matchAll(/([a-z0-9_]+): '([a-z0-9_]+)'/g)].map(match => [match[1], match[2]]));
  assert.equal(map.json_compare, 'folder_compare');
  assert.equal(map.text_diff, 'folder_compare');
  for (const id of ['timestamp_converter', 'uuid_generator', 'text_metrics', 'text_case', 'devtools_format', 'url_codec', 'jwt_inspector', 'crypto_hashes']) assert.equal(map[id], 'developer_utilities', id);
  for (const id of ['network_dns', 'network_ping', 'network_interfaces']) assert.equal(map[id], 'network_diagnostics', id);
  assert.equal(map.qr_generator, undefined, 'QR code keeps its ID');
});
