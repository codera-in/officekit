import strictAssert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

// Objects built inside the vm context carry another realm's prototypes, so deep comparisons go through JSON.
const assert = {
  ...strictAssert,
  deepEqual: (actual, expected, message) => strictAssert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected, message),
};

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sliceSource = fs.readFileSync(path.join(repoRoot, 'assets', 'officekit-slice-developer.js'), 'utf8');
const catalogueSource = fs.readFileSync(path.join(repoRoot, 'officekit', 'tool_catalog', 'developer.py'), 'utf8');
const DATA_WORKBENCH_TOOL_IDS = ['data_clean_explore', 'data_profile', 'data_duplicates', 'data_validate', 'data_chart'];
const NEW_TOOL_IDS = ['developer_utilities', 'json_compare', 'text_diff', 'timestamp_converter', 'uuid_generator', 'qr_generator', 'text_metrics', 'text_case', ...DATA_WORKBENCH_TOOL_IDS,
  // Tools batch 1 (TB-8, TB-11).
  'text_lines', 'text_dedupe_lines', 'text_sort_lines', 'text_reverse_lines', 'text_shuffle_lines', 'text_trim_lines', 'text_remove_empty_lines', 'text_find', 'text_find_replace', 'text_extract_emails', 'text_extract_links', 'text_extract_phones', 'text_slug', 'text_strip_html', 'text_smart_quotes', 'text_placeholder',
  'markdown_editor', 'markdown_to_html', 'html_to_markdown', 'markdown_toc'];

// ---- minimal DOM -------------------------------------------------------------

class FakeText {
  constructor(data) { this.nodeType = 3; this.data = data; this.parentNode = null; }
  get textContent() { return this.data; }
}

class FakeElement {
  constructor(tag, ownerDocument) {
    this.nodeType = 1;
    this.localName = tag;
    this.tagName = tag.toUpperCase();
    this.ownerDocument = ownerDocument;
    this.attributes = new Map();
    this.children = [];
    this.listeners = {};
    this.parentNode = null;
    this.hidden = false;
    this.disabled = false;
    this.className = '';
    this._value = undefined;
    this.scrollIntoViewOptions = null;
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'hidden') this.hidden = true;
    if (name === 'disabled') this.disabled = true;
  }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null; }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name === 'hidden') this.hidden = false;
    if (name === 'disabled') this.disabled = false;
  }
  get id() { return this.getAttribute('id') ?? ''; }
  get dataset() {
    const out = {};
    for (const [key, value] of this.attributes) {
      if (key.startsWith('data-')) out[key.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = value;
    }
    return out;
  }
  get value() {
    if (this._value !== undefined) return this._value;
    if (this.localName === 'select') {
      const first = this.children.find(child => child.localName === 'option');
      return first ? first.getAttribute('value') ?? first.textContent : '';
    }
    return this.getAttribute('value') ?? '';
  }
  set value(next) { this._value = String(next); }
  get textContent() { return this.children.map(child => child.textContent).join(''); }
  set textContent(next) {
    this.replaceChildren();
    if (next !== '' && next !== null && next !== undefined) this.append(String(next));
  }
  append(...nodes) {
    for (const node of nodes.flat()) {
      if (node === null || node === undefined || node === false) continue;
      const child = typeof node === 'object' ? node : new FakeText(String(node));
      child.parentNode = this;
      this.children.push(child);
    }
  }
  replaceChildren(...nodes) {
    for (const child of this.children) child.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  addEventListener(type, handler) { (this.listeners[type] ||= []).push(handler); }
  scrollIntoView(options) { this.scrollIntoViewOptions = options; }
  click() {
    this.attachedAtClick = this.parentNode !== null;
    for (const handler of this.listeners.click || []) handler({ target: this });
  }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  change() { for (const handler of this.listeners.change || []) handler({ target: this }); }
  input() { for (const handler of this.listeners.input || []) handler({ target: this }); }
  get classList() {
    const node = this;
    return {
      toggle(name, force) {
        const names = new Set(node.className.split(/\s+/).filter(Boolean));
        const on = force ?? !names.has(name);
        if (on) names.add(name); else names.delete(name);
        node.className = [...names].join(' ');
        return on;
      },
    };
  }
  closest() { return null; }
  querySelectorAll(selector) {
    const attribute = selector.match(/^\[([a-z-]+)\]$/)?.[1];
    const found = [];
    const walk = node => {
      for (const child of node.children) {
        if (child.nodeType !== 1) continue;
        if (attribute && child.attributes.has(attribute)) found.push(child);
        walk(child);
      }
    };
    walk(this);
    return found;
  }
}

class FakeDocument {
  constructor() { this.all = []; this.body = this.createElement('body'); }
  createElement(tag) { const node = new FakeElement(tag, this); this.all.push(node); return node; }
  createTextNode(text) { return new FakeText(text); }
  getElementById(id) { return this.all.find(node => node.getAttribute('id') === id) || null; }
  querySelectorAll(selector) {
    const attribute = selector.match(/^\[([a-z-]+)\]$/)?.[1];
    return this.all.filter(node => attribute && node.attributes.has(attribute));
  }
}

// ---- loader ------------------------------------------------------------------

function loadSlice({ fetchResponses = [], clipboard, toasts = [] } = {}) {
  const registrations = [];
  const doc = new FakeDocument();
  const ctx = {
    OfficeKitExtensions: { register: config => registrations.push(config) },
    document: doc,
    TextEncoder,
    officekitApiUrl: path => path,
    showAppFeedbackToast: (message, state) => toasts.push({ message, state }),
    navigator: clipboard ? { clipboard } : {},
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} },
    Blob: class { constructor(parts, options) { this.parts = parts; this.type = options?.type; } },
    officekitLocalTimeZone: () => 'UTC',
    ClipboardItem: class { constructor(items) { this.items = items; } },
    atob: value => Buffer.from(value, 'base64').toString('binary'),
    setTimeout: () => 0,
    fetchCalls: [],
    fetch: async (url, init) => {
      ctx.fetchCalls.push({ url, init });
      const next = fetchResponses.shift();
      if (next instanceof Error) throw next;
      return next;
    },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(sliceSource, ctx, { filename: 'officekit-slice-developer.js' });
  for (const id of ['tab-developer', 'developer-tools-input', 'developer-tools-input-label', 'developer-tools-hint', 'developer-slice-fields', 'developer-slice-result', 'developer-tools-output', 'developer-tools-output-label']) {
    const node = doc.createElement('section');
    node.setAttribute('id', id);
  }
  return { ctx, doc, registrations, slice: ctx.OfficeKitDeveloperSlice, toasts };
}

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function textOf(node) { return node.textContent; }

function collectElements(node, found = []) {
  if (node.nodeType === 1) found.push(node);
  for (const child of node.children || []) collectElements(child, found);
  return found;
}

// ---- routing -----------------------------------------------------------------

test('every new catalogue ID routes to a registered developer destination with the catalogue tab', () => {
  const { registrations } = loadSlice();
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].slice, 'developer');
  assert.deepEqual(registrations[0].tabs, ['developer']);
  const catalogueTabs = Object.fromEntries([...catalogueSource.matchAll(/\{"id": "([a-z_]+)".*?"tab": "([a-z]+)"/g)].map(match => [match[1], match[2]]));
  for (const id of NEW_TOOL_IDS) {
    const destination = registrations[0].destinations[id];
    assert.ok(destination, `${id} has a destination`);
    assert.equal(destination.tab, catalogueTabs[id], `${id} tab matches the catalogue`);
  }
  assert.equal(Object.keys(registrations[0].destinations).length, NEW_TOOL_IDS.length);
});


test('developer select operations are routed to the slice only for its three operations', () => {
  const { slice } = loadSlice();
  for (const operation of ['text_metrics', 'text_case', 'timestamp_convert']) assert.equal(slice.handles(operation), true);
  for (const operation of ['format_json', 'hashes', 'decode_jwt', 'base64_encode']) assert.equal(slice.handles(operation), false);
});

// ---- request building --------------------------------------------------------

test('JSON and text diff requests send only the documented fields and reject bad options', () => {
  const { slice } = loadSlice();
  assert.deepEqual(slice.jsonDiffRequest({ original: '{}', changed: '[]' }).body, { original: '{}', changed: '[]', array_order: 'ordered', numeric: 'value' });
  assert.throws(() => slice.jsonDiffRequest({ original: 1, changed: '2' }), { message: slice.MESSAGES.jsonOriginal });
  assert.throws(() => slice.jsonDiffRequest({ original: '{}', changed: '[' }), { message: slice.MESSAGES.jsonChanged });
  assert.throws(() => slice.jsonDiffRequest({ original: '{}', changed: '{}', arrayOrder: 'sorted' }), { message: slice.MESSAGES.json });
  const diff = slice.textDiffRequest({ original: 'a', changed: 'b', whitespace: 'ignore_all', lineEndings: 'exact', unicodeNfc: 1 });
  assert.deepEqual(diff.body, { original: 'a', changed: 'b', whitespace: 'ignore_all', line_endings: 'exact', unicode_nfc: true });
  assert.throws(() => slice.textDiffRequest({ original: 'a', changed: 'b', whitespace: 'loose' }), { message: slice.MESSAGES.text });
  assert.throws(() => slice.jsonDiffRequest({ original: 'x'.repeat(1_048_577), changed: '' }), { message: slice.MESSAGES.jsonOriginal });
  // Limits are UTF-8 bytes (PM-6): two quotes plus 524,287 two-byte characters is exactly 1,048,576 bytes.
  assert.doesNotThrow(() => slice.jsonDiffRequest({ original: `"${'é'.repeat(524_287)}"`, changed: '1' }));
  assert.throws(() => slice.jsonDiffRequest({ original: `"${'é'.repeat(524_287)}"x`, changed: '1' }), { message: slice.MESSAGES.jsonOriginal });
});

test('text case and text analysis requests validate style, locale and empty input', () => {
  const { slice } = loadSlice();
  assert.deepEqual(slice.textCaseRequest({ text: 'straße', style: 'upper', locale: 'tr' }).body, { text: 'straße', style: 'upper', locale: 'tr' });
  assert.equal(slice.textCaseRequest({ text: 'a', style: 'lower' }).body.locale, 'root');
  assert.throws(() => slice.textCaseRequest({ text: 'a', style: 'shout' }), { message: slice.MESSAGES.textInput });
  assert.throws(() => slice.textCaseRequest({ text: 'a', style: 'lower', locale: 'de' }), { message: slice.MESSAGES.textInput });
  assert.throws(() => slice.textAnalysisRequest(''), { message: slice.MESSAGES.empty });
  assert.deepEqual(slice.textAnalysisRequest('é\nab').body, { text: 'é\nab' });
});

test('timestamp requests dedupe zones, require a source zone for local times and cap zones at eight', () => {
  const { slice } = loadSlice();
  assert.deepEqual(
    slice.timestampRequest({ value: ' 0 ', inputType: 'unix_seconds', targetZones: ['UTC', ' UTC ', 'Asia/Tokyo', ''] }).body,
    { value: '0', input_type: 'unix_seconds', target_zones: ['UTC', 'Asia/Tokyo'] },
  );
  assert.deepEqual(
    slice.timestampRequest({ value: '2026-11-01T01:30', inputType: 'local_datetime', sourceZone: 'America/New_York', fold: 'earlier', targetZones: ['UTC'] }).body,
    { value: '2026-11-01T01:30', input_type: 'local_datetime', target_zones: ['UTC'], source_zone: 'America/New_York', fold: 'earlier' },
  );
  assert.throws(() => slice.timestampRequest({ value: '2026-11-01T01:30', inputType: 'local_datetime', targetZones: ['UTC'] }), { message: slice.MESSAGES.timestamp });
  assert.throws(() => slice.timestampRequest({ value: '  ', inputType: 'unix_seconds', targetZones: ['UTC'] }), { message: slice.MESSAGES.timestamp });
  assert.throws(() => slice.timestampRequest({ value: '0', inputType: 'unix_seconds', targetZones: [] }), { message: slice.MESSAGES.timestamp });
  const nine = ['UTC', 'Asia/Tokyo', 'Europe/Paris', 'Asia/Kolkata', 'Asia/Dubai', 'Asia/Baku', 'Europe/Berlin', 'America/Chicago', 'Pacific/Auckland'];
  assert.throws(() => slice.timestampRequest({ value: '0', inputType: 'unix_seconds', targetZones: nine }), { message: slice.MESSAGES.timestamp });
  assert.equal(slice.timestampRequest({ value: '0', inputType: 'unix_seconds', targetZones: nine.slice(0, 8) }).body.target_zones.length, 8);
});

test('UUID requests bound the batch, pin v5 to one name and forbid names outside v5', () => {
  const { slice } = loadSlice();
  assert.deepEqual(slice.uuidRequest({ version: 4, count: 1000 }).body, { version: 4, count: 1000, case: 'lower', style: 'canonical' });
  assert.throws(() => slice.uuidRequest({ version: 4, count: 1001 }), { message: slice.MESSAGES.uuid });
  assert.throws(() => slice.uuidRequest({ version: 4, count: 0 }), { message: slice.MESSAGES.uuid });
  assert.throws(() => slice.uuidRequest({ version: 4, count: Number.NaN }), { message: slice.MESSAGES.uuid });
  assert.throws(() => slice.uuidRequest({ version: 3, count: 1 }), { message: slice.MESSAGES.uuid });
  assert.deepEqual(
    slice.uuidRequest({ version: 5, count: 1, namespace: 'DNS', name: 'python.org' }).body,
    { version: 5, count: 1, namespace: 'dns', name: 'python.org', case: 'lower', style: 'canonical' },
  );
  assert.equal(slice.uuidRequest({ version: 5, count: 1, namespace: '6BA7B810-9DAD-11D1-80B4-00C04FD430C8', name: 'a' }).body.namespace, '6ba7b810-9dad-11d1-80b4-00c04fd430c8');
  assert.throws(() => slice.uuidRequest({ version: 5, count: 2, namespace: 'dns', name: 'a' }), { message: slice.MESSAGES.uuid });
  assert.throws(() => slice.uuidRequest({ version: 5, count: 1, namespace: 'dns', name: '' }), { message: slice.MESSAGES.uuid });
  assert.throws(() => slice.uuidRequest({ version: 5, count: 1, namespace: 'dns', name: 'a'.repeat(1025) }), { message: slice.MESSAGES.uuid });
  assert.throws(() => slice.uuidRequest({ version: 5, count: 1, namespace: 'not-a-namespace', name: 'a' }), { message: slice.MESSAGES.uuid });
  assert.throws(() => slice.uuidRequest({ version: 4, count: 1, letters: 'mixed' }), { message: slice.MESSAGES.uuid });
});

test('QR requests enforce payload, ECC capacity by UTF-8 bytes and size bounds', () => {
  const { slice } = loadSlice();
  assert.deepEqual(
    slice.qrRequest({ payload: 'https://example.com', errorCorrection: 'H', sizePx: 256, format: 'svg' }).body,
    { payload: 'https://example.com', error_correction: 'H', size_px: 256, format: 'svg' },
  );
  assert.throws(() => slice.qrRequest({ payload: '' }), { message: slice.MESSAGES.qr });
  assert.throws(() => slice.qrRequest({ payload: 'é'.repeat(1477), errorCorrection: 'L' }), { message: slice.MESSAGES.qr });
  assert.equal(slice.qrRequest({ payload: 'é'.repeat(1165), errorCorrection: 'L' }).body.payload.length, 1165);
  assert.throws(() => slice.qrRequest({ payload: 'a', sizePx: 127 }), { message: slice.MESSAGES.qr });
  assert.throws(() => slice.qrRequest({ payload: 'a', errorCorrection: 'X' }), { message: slice.MESSAGES.qr });
  assert.throws(() => slice.qrRequest({ payload: 'a', format: 'gif' }), { message: slice.MESSAGES.qr });
  assert.deepEqual(slice.qrCapacity('é', 'M'), { used: 2, limit: 2331 });
});

// ---- response validation -----------------------------------------------------

test('responses are validated before they reach the DOM', () => {
  const { slice } = loadSlice();
  assert.throws(() => slice.parseJsonDiffResponse(null), { message: slice.MESSAGES.invalidResponse });
  assert.throws(() => slice.parseJsonDiffResponse({ equal: 'yes', changes: [], truncated: false, counts: {} }), { message: slice.MESSAGES.invalidResponse });
  assert.throws(() => slice.parseJsonDiffResponse({ equal: true, changes: [], truncated: false }), { message: slice.MESSAGES.invalidResponse });
  assert.equal(slice.parseJsonDiffResponse({ equal: true, changes: [], truncated: false, counts: {} }).equal, true);
  assert.throws(() => slice.parseTextDiffResponse({ equal: true, rows: 'x', patch: '' }), { message: slice.MESSAGES.invalidResponse });
  assert.throws(() => slice.parseUuidResponse({ uuids: ['a', 3] }), { message: slice.MESSAGES.invalidResponse });
  assert.throws(() => slice.parseQrResponse({ format: 'png', data: '<img src=x onerror=alert(1)>' }), { message: slice.MESSAGES.invalidResponse });
  assert.throws(() => slice.parseQrResponse({ format: 'gif', data: 'R0lG' }), { message: slice.MESSAGES.invalidResponse });
  assert.equal(slice.parseQrResponse({ format: 'png', data: 'iVBORw0KGgo=' }).format, 'png');
});

test('UUID export produces plain text and CSV with one identifier per line', () => {
  const { slice } = loadSlice();
  assert.equal(slice.uuidExport(['a', 'b'], 'txt'), 'a\nb\n');
  assert.equal(slice.uuidExport(['a', 'b'], 'csv'), 'uuid\na\nb\n');
});

// ---- network and error states ------------------------------------------------

test('text metrics runs through the analysis route and renders the stat lines', async () => {
  const { slice, ctx } = loadSlice({
    fetchResponses: [jsonResponse({ graphemes: 4, code_points: 5, utf8_bytes: 6, utf16_units: 5, words: 2, lines: 2, blank_lines: 0, whitespace: 2, longest_line_graphemes: 3 })],
  });
  const output = await slice.run('text_metrics', 'é👩‍👩‍👧 x\nab');
  assert.match(output, /^Graphemes: 4$/m);
  assert.match(output, /^Longest line \(graphemes\): 3$/m);
  assert.equal(ctx.fetchCalls.length, 1);
  assert.equal(ctx.fetchCalls[0].url, '/api/developer/text-analyses');
  assert.deepEqual(JSON.parse(ctx.fetchCalls[0].init.body), { text: 'é👩‍👩‍👧 x\nab' });
});

test('server 422 and 413 responses map to the fixed client messages without echoing the body', async () => {
  const { slice } = loadSlice({
    fetchResponses: [
      jsonResponse({ detail: 'ZZ-ECHO-MARKER' }, 422),
      jsonResponse({}, 413),
      { ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } },
    ],
  });
  await assert.rejects(() => slice.run('text_metrics', 'abc'), error => error.message === slice.MESSAGES.textInput && !error.message.includes('ZZ-ECHO'));
  await assert.rejects(() => slice.run('text_metrics', 'abc'), { message: slice.MESSAGES.tooLarge });
  await assert.rejects(() => slice.run('text_metrics', 'abc'), { message: slice.MESSAGES.invalidResponse });
});

test('a failed network call reports the local-service message', async () => {
  const { slice } = loadSlice({ fetchResponses: [new TypeError('connection refused')] });
  await assert.rejects(() => slice.run('text_case', 'abc'), { message: slice.MESSAGES.network });
});

test('empty metrics input is rejected before any request is sent', async () => {
  const { slice, ctx } = loadSlice();
  await assert.rejects(() => slice.run('text_metrics', ''), { message: slice.MESSAGES.empty });
  assert.equal(ctx.fetchCalls.length, 0);
});

test('timestamp conversion sends the chosen input form and formats the zone lines', async () => {
  const { slice, ctx, doc } = loadSlice({
    fetchResponses: [jsonResponse({ zones: ['UTC'], local_zone: 'UTC' }), jsonResponse({
      instant_utc: '1970-01-01T00:00:00Z',
      unix_seconds: '0',
      unix_milliseconds: '0',
      unix_microseconds: '0',
      conversions: [{ zone: 'UTC', local_iso: '1970-01-01T00:00:00+00:00', offset: '+00:00', abbreviation: 'UTC', is_dst: false, weekday: 'Thursday' }],
      warnings: ['magnitude_suggests_milliseconds'],
    })],
  });
  slice.syncOperation('timestamp_convert');
  doc.getElementById('developer-slice-ts-type').value = 'unix_seconds';
  const output = await slice.run('timestamp_convert', '0');
  assert.match(output, /^Instant \(UTC\): 1970-01-01T00:00:00Z$/m);
  assert.match(output, /^UTC: 1970-01-01T00:00:00\+00:00 UTC \(\+00:00\), Thursday$/m);
  assert.match(output, /^Warning: magnitude_suggests_milliseconds$/m);
  assert.equal(ctx.fetchCalls.length, 2);
  assert.equal(ctx.fetchCalls[0].url, '/api/developer/time-zones');
  assert.equal(ctx.fetchCalls[1].url, '/api/developer/timestamp-conversions');
  assert.deepEqual(JSON.parse(ctx.fetchCalls[1].init.body), { value: '0', input_type: 'unix_seconds', target_zones: ['UTC'] });
});

test('text metrics shows the approved stat grid with a How these are counted Details, and hides the text result', async () => {
  const { slice, doc, ctx } = loadSlice({
    fetchResponses: [jsonResponse({ graphemes: 22, code_points: 27, utf8_bytes: 49, utf16_units: 27, words: 4, lines: 2, blank_lines: 0, whitespace: 5, longest_line_graphemes: 15 })],
  });
  slice.syncOperation('text_metrics');
  assert.equal(doc.getElementById('developer-tools-output').hidden, true, 'the text result is replaced by the stat grid');
  await slice.run('text_metrics', 'Café 👩‍👩‍👧 flag 🇮🇳\ndéjà vu\n');
  const host = doc.getElementById('developer-slice-result');
  assert.equal(host.hidden, false);
  assert.deepEqual(host.scrollIntoViewOptions, { block: 'start' }, 'the completed metrics are brought into view above the dock');
  const tiles = collectElements(host).filter(node => String(node.className).split(/\s+/).includes('ok-dev-stat'));
  assert.deepEqual(tiles.map(tile => [textOf(tile.children[0]), textOf(tile.children[1])]), [
    ['22', 'Characters you see (graphemes)'],
    ['27', 'Unicode code points'],
    ['49', 'UTF-8 bytes'],
    ['4', 'Words'],
    ['2', 'Lines'],
    ['0', 'Blank lines'],
  ]);
  const details = collectElements(host).find(node => node.localName === 'details');
  assert.ok(details, 'the counting rules are in a Details');
  assert.equal(details.getAttribute('open'), null, 'the Details is closed');
  assert.match(textOf(details), /How these are counted/);
  assert.match(textOf(details), /extended grapheme clusters/);
  assert.equal(ctx.fetchCalls.length, 1);
  assert.equal(ctx.fetchCalls[0].url, '/api/developer/text-analyses');
  assert.deepEqual(JSON.parse(ctx.fetchCalls[0].init.body), { text: 'Café 👩‍👩‍👧 flag 🇮🇳\ndéjà vu\n' });
});

const TIMESTAMP_TABLE_BODY = {
  instant_utc: '2023-11-14T22:13:20Z',
  unix_seconds: '1700000000',
  unix_milliseconds: '1700000000000',
  unix_microseconds: '1700000000000000',
  conversions: [
    { zone: 'UTC', local_iso: '2023-11-14T22:13:20.000Z', offset: '+00:00', abbreviation: 'UTC', is_dst: false, weekday: 'Tuesday' },
    { zone: 'America/New_York', local_iso: '2023-11-14T17:13:20.000-05:00', offset: '-05:00', abbreviation: 'EST', is_dst: false, weekday: 'Tuesday' },
  ],
  warnings: [],
};

test('Convert timestamp hides the shared Input, uses a single-line Value and chips for zones, and draws a table', async () => {
  const { slice, doc, ctx } = loadSlice({ fetchResponses: [jsonResponse({ zones: ['UTC'] }), jsonResponse(TIMESTAMP_TABLE_BODY)] });
  slice.syncOperation('timestamp_convert');
  assert.equal(doc.getElementById('developer-tools-input').hidden, true, 'the shared Input textarea is hidden');
  assert.equal(doc.getElementById('developer-tools-input-label').hidden, true);
  assert.equal(doc.getElementById('developer-tools-output').hidden, true, 'the text result is replaced by the table');
  assert.equal(doc.getElementById('developer-slice-ts-value').tagName, 'INPUT');
  const chips = collectElements(doc.getElementById('developer-slice-ts-zones')).filter(node => String(node.className).includes('ok-chip')).map(textOf);
  assert.deepEqual(chips.map(text => text.replace('×', '')), ['UTC']);
  doc.getElementById('developer-slice-ts-add').click();
  assert.equal(doc.getElementById('developer-slice-ts-zone-input').hidden, false);
  doc.getElementById('developer-slice-ts-zone-input').value = 'America/New_York';
  doc.getElementById('developer-slice-ts-zone-input').change();
  doc.getElementById('developer-slice-ts-type').value = 'unix_seconds';
  await slice.run('timestamp_convert', '1700000000');
  assert.equal(ctx.fetchCalls.length, 2);
  assert.equal(ctx.fetchCalls[0].url, '/api/developer/time-zones');
  assert.equal(ctx.fetchCalls[1].url, '/api/developer/timestamp-conversions');
  assert.deepEqual(JSON.parse(ctx.fetchCalls[1].init.body), { value: '1700000000', input_type: 'unix_seconds', target_zones: ['UTC', 'America/New_York'] });
  const table = collectElements(doc.getElementById('developer-slice-result')).find(node => node.localName === 'table');
  assert.ok(table, 'the result is a table');
  const headers = collectElements(table).filter(node => node.localName === 'th').map(textOf);
  assert.deepEqual(headers, ['Zone', 'Date and time', 'Offset', 'Note']);
  const rows = collectElements(table).filter(node => node.localName === 'tr').slice(1).map(row => collectElements(row).filter(node => node.localName === 'td').map(textOf));
  assert.deepEqual(rows, [
    ['UTC', '2023-11-14T22:13:20.000Z', '+00:00', 'Tuesday'],
    ['America/New_York', '2023-11-14T17:13:20.000-05:00', 'EST -05:00', 'Tuesday · standard time'],
  ]);
});

test('a seconds value that looks like milliseconds offers Read as milliseconds and converts that way', async () => {
  const warned = { ...TIMESTAMP_TABLE_BODY, instant_utc: '7357-01-31T14:13:20Z', warnings: ['magnitude_suggests_milliseconds'] };
  const { slice, doc, ctx } = loadSlice({ fetchResponses: [jsonResponse({ zones: ['UTC'] }), jsonResponse(warned), jsonResponse({ ...TIMESTAMP_TABLE_BODY, warnings: [] })] });
  slice.syncOperation('timestamp_convert');
  doc.getElementById('developer-slice-ts-type').value = 'unix_seconds';
  doc.getElementById('developer-slice-ts-value').value = '170000000000';
  await slice.run('timestamp_convert', '170000000000');
  const link = collectElements(doc.getElementById('developer-slice-result')).find(node => node.localName === 'button' && textOf(node) === 'Read as milliseconds');
  assert.ok(link, 'the action is an in-text link');
  assert.equal(String(link.className).includes('ok-text-link'), true);
  link.click();
  await settle();
  assert.equal(doc.getElementById('developer-slice-ts-type').value, 'unix_milliseconds');
  assert.equal(ctx.fetchCalls.length, 3);
  assert.equal(ctx.fetchCalls[2].url, '/api/developer/timestamp-conversions');
  assert.deepEqual(JSON.parse(ctx.fetchCalls[2].init.body), { value: '170000000000', input_type: 'unix_milliseconds', target_zones: ['UTC'] });
});

test('the DST fold is a segmented Earlier and Later choice with an inline warning when a time is ambiguous', async () => {
  const earlier = { ...TIMESTAMP_TABLE_BODY, conversions: [{ zone: 'America/New_York', local_iso: '2026-11-01T01:30:00-04:00', offset: '-04:00', abbreviation: 'EDT', is_dst: true, weekday: 'Sunday' }] };
  const later = { ...earlier, conversions: [{ ...earlier.conversions[0], local_iso: '2026-11-01T01:30:00-05:00', offset: '-05:00', abbreviation: 'EST', is_dst: false }] };
  const { slice, doc, ctx } = loadSlice({ fetchResponses: [jsonResponse({ zones: ['UTC'] }), jsonResponse({ detail: 'x' }, 422), jsonResponse(earlier), jsonResponse(later), jsonResponse(later)] });
  slice.syncOperation('timestamp_convert');
  doc.getElementById('developer-slice-ts-type').value = 'local_datetime';
  doc.getElementById('developer-slice-ts-source').value = 'America/New_York';
  doc.getElementById('developer-slice-ts-value').value = '2026-11-01T01:30';
  await slice.run('timestamp_convert', '2026-11-01T01:30');
  const host = doc.getElementById('developer-slice-result');
  const warning = collectElements(host).find(node => node.localName === 'div' && String(node.className).includes('ok-dev-alert-warn'));
  assert.match(textOf(warning), /01:30 happens twice in America\/New_York\. Choose which one you mean\./);
  const folds = collectElements(host).filter(node => String(node.className).includes('ok-segment'));
  assert.deepEqual(folds.map(textOf), ['Earlier (-04:00)', 'Later (-05:00)']);
  assert.equal(folds[0].getAttribute('aria-pressed'), 'true');
  folds[1].click();
  await settle();
  assert.equal(ctx.fetchCalls.length, 5);
  assert.deepEqual(ctx.fetchCalls.map(call => call.url), ['/api/developer/time-zones', ...Array(4).fill('/api/developer/timestamp-conversions')]);
  assert.deepEqual(ctx.fetchCalls.slice(1, 4).map(call => JSON.parse(call.init.body).fold), ['reject', 'earlier', 'later']);
  assert.deepEqual(JSON.parse(ctx.fetchCalls[4].init.body), { value: '2026-11-01T01:30', input_type: 'local_datetime', target_zones: ['UTC'], source_zone: 'America/New_York', fold: 'later' });
  assert.equal(doc.getElementById('developer-slice-result').hidden, false);
});

test('a local time in a DST gap keeps the value editable with field guidance and nothing is shifted', async () => {
  const { slice, doc, ctx } = loadSlice({ fetchResponses: [jsonResponse({ zones: ['UTC'] }), jsonResponse({ detail: 'x' }, 422), jsonResponse({ detail: 'x' }, 422), jsonResponse({ detail: 'x' }, 422)] });
  slice.syncOperation('timestamp_convert');
  doc.getElementById('developer-slice-ts-type').value = 'local_datetime';
  doc.getElementById('developer-slice-ts-source').value = 'America/New_York';
  await assert.rejects(() => slice.run('timestamp_convert', '2026-03-08T02:30'), { message: slice.MESSAGES.gap });
  assert.deepEqual(ctx.fetchCalls.map(call => call.url), ['/api/developer/time-zones', ...Array(3).fill('/api/developer/timestamp-conversions')]);
  assert.deepEqual(ctx.fetchCalls.slice(1).map(call => JSON.parse(call.init.body).fold), ['reject', 'earlier', 'later']);
  assert.equal(JSON.parse(ctx.fetchCalls[1].init.body).value, '2026-03-08T02:30');
  const value = doc.getElementById('developer-slice-ts-value');
  const guidance = doc.getElementById('developer-slice-ts-gap-guidance');
  assert.equal(value.getAttribute('aria-invalid'), 'true');
  assert.equal(value.getAttribute('aria-describedby'), 'developer-slice-ts-gap-guidance');
  assert.match(guidance.textContent, /does not exist in America\/New_York because clocks move forward/);
  assert.equal(guidance.hidden, false);
  assert.equal(guidance.getAttribute('data-officekit-no-bug-report'), 'true');
  assert.equal(doc.getElementById('developer-slice-result').hidden, true, 'a correctable gap is not shown as a result failure');
  value.value = '2026-03-08T03:30';
  value.input();
  assert.equal(value.getAttribute('aria-invalid'), null, 'editing clears invalid state');
  assert.equal(guidance.hidden, true, 'editing clears field guidance');
});

test('Clear on Text metrics empties the stat grid and hides the result (UX-18)', async () => {
  const { slice, doc, ctx } = loadSlice({ fetchResponses: [jsonResponse({ graphemes: 4, code_points: 4, utf8_bytes: 4, utf16_units: 4, words: 1, lines: 1, blank_lines: 0, whitespace: 0, longest_line_graphemes: 4 })] });
  slice.syncOperation('text_metrics');
  await slice.run('text_metrics', 'abcd');
  const host = doc.getElementById('developer-slice-result');
  assert.equal(host.hidden, false);
  assert.ok(collectElements(host).length > 0, 'the stat grid is drawn before Clear');
  assert.equal(ctx.fetchCalls.length, 1);
  assert.equal(ctx.fetchCalls[0].url, '/api/developer/text-analyses');
  assert.deepEqual(JSON.parse(ctx.fetchCalls[0].init.body), { text: 'abcd' });
  slice.clear();
  assert.equal(host.hidden, true);
  assert.equal(host.children.length, 0, 'no tile survives Clear');
});

test('Clear on Convert timestamp resets the value, the fold and the zones, and makes no request (UX-18)', async () => {
  const { slice, doc, ctx } = loadSlice({ fetchResponses: [jsonResponse({ zones: ['UTC'] }), jsonResponse(TIMESTAMP_TABLE_BODY)] });
  slice.syncOperation('timestamp_convert');
  const chipText = () => collectElements(doc.getElementById('developer-slice-ts-zones')).filter(node => String(node.className).includes('ok-chip')).map(textOf);
  const initialChips = chipText();
  doc.getElementById('developer-slice-ts-add').click();
  doc.getElementById('developer-slice-ts-zone-input').value = 'America/New_York';
  doc.getElementById('developer-slice-ts-zone-input').change();
  doc.getElementById('developer-slice-ts-type').value = 'unix_seconds';
  doc.getElementById('developer-slice-ts-value').value = '1700000000';
  await slice.run('timestamp_convert', '1700000000');
  assert.equal(doc.getElementById('developer-slice-result').hidden, false);
  assert.notDeepEqual(chipText(), initialChips, 'a zone was added before Clear');
  assert.equal(ctx.fetchCalls.length, 2);
  assert.deepEqual(ctx.fetchCalls.map(call => call.url), ['/api/developer/time-zones', '/api/developer/timestamp-conversions']);
  assert.deepEqual(JSON.parse(ctx.fetchCalls[1].init.body), { value: '1700000000', input_type: 'unix_seconds', target_zones: ['UTC', 'America/New_York'] });
  const callsBeforeClear = ctx.fetchCalls.length;
  slice.clear();
  assert.equal(doc.getElementById('developer-slice-result').hidden, true);
  assert.equal(doc.getElementById('developer-slice-ts-value').value, '');
  assert.deepEqual(chipText(), initialChips, 'the zone chips return to the defaults');
  assert.equal(ctx.fetchCalls.length, callsBeforeClear, 'Clear makes no request');
});

test('a failed run after a successful one leaves no stale result, and Run and Clear reset it in the page (UX-18)', async () => {
  const { slice, doc, ctx } = loadSlice({ fetchResponses: [jsonResponse({ graphemes: 4, code_points: 4, utf8_bytes: 4, utf16_units: 4, words: 1, lines: 1, blank_lines: 0, whitespace: 0, longest_line_graphemes: 4 }), jsonResponse({ detail: 'x' }, 422)] });
  slice.syncOperation('text_metrics');
  await slice.run('text_metrics', 'abcd');
  const host = doc.getElementById('developer-slice-result');
  assert.equal(host.hidden, false);
  slice.clearResult();
  await assert.rejects(() => slice.run('text_metrics', 'abcd'), { message: slice.MESSAGES.textInput });
  assert.equal(ctx.fetchCalls.length, 2);
  assert.deepEqual(ctx.fetchCalls.map(call => call.url), ['/api/developer/text-analyses', '/api/developer/text-analyses']);
  assert.deepEqual(ctx.fetchCalls.map(call => JSON.parse(call.init.body)), [{ text: 'abcd' }, { text: 'abcd' }]);
  assert.equal(host.hidden, true, 'the failed run shows no previous grid');
  assert.equal(host.children.length, 0);
  const runBody = indexHtml.slice(indexHtml.indexOf('async function runDeveloperTools'), indexHtml.indexOf('async function copyDeveloperToolsResult'));
  assert.match(runBody, /OfficeKitDeveloperSlice\?\.clearResult\(\)/, 'Run clears the previous slice result before it starts');
  const clearBody = indexHtml.slice(indexHtml.indexOf('function clearDeveloperTools'), indexHtml.indexOf('function updateDeveloperToolsMode'));
  assert.match(clearBody, /OfficeKitDeveloperSlice\?\.clear\(\)/, 'Clear resets the slice state');
});

test('after a Convert timestamp result the dock shows exactly Run locally and Copy result, with Download hidden (UX-20)', async () => {
  const { slice, doc, ctx } = loadSlice({ fetchResponses: [jsonResponse({ zones: ['UTC'] }), jsonResponse(TIMESTAMP_TABLE_BODY)] });
  slice.syncOperation('timestamp_convert');
  doc.getElementById('developer-slice-ts-type').value = 'unix_seconds';
  await slice.run('timestamp_convert', '1700000000');
  assert.equal(doc.getElementById('developer-slice-result').hidden, false, 'the timestamp table is shown');
  assert.equal(ctx.fetchCalls.length, 2);
  assert.deepEqual(ctx.fetchCalls.map(call => call.url), ['/api/developer/time-zones', '/api/developer/timestamp-conversions']);
  assert.deepEqual(JSON.parse(ctx.fetchCalls[1].init.body), { value: '1700000000', input_type: 'unix_seconds', target_zones: ['UTC'] });
  assert.equal(slice.offersDownload('timestamp_convert'), false, 'the timestamp result is not downloadable');
  assert.equal(slice.offersDownload('text_metrics'), true);
  assert.equal(slice.offersDownload('text_case'), true);
  const dock = indexHtml.match(/<footer id="developer-tools-action-dock"[\s\S]*?<\/footer>/)?.[0] ?? '';
  const dockButtons = [...dock.matchAll(/<button\b[^>]*\bid="([^"]+)"[^>]*>([^<]*)/g)].map(match => ({ id: match[1], label: match[2].trim() }));
  assert.deepEqual(dockButtons.map(button => button.id), ['developer-tools-run', 'developer-tools-copy', 'developer-tools-download']);
  const visible = dockButtons.filter(button => button.id !== 'developer-tools-download' || slice.offersDownload('timestamp_convert')).map(button => button.label);
  assert.deepEqual(visible, ['Run locally', 'Copy result'], 'the approved two-button frame');
  const modeBody = indexHtml.slice(indexHtml.indexOf('function updateDeveloperToolsMode'), indexHtml.indexOf('async function runDeveloperTools'));
  const runBody = indexHtml.slice(indexHtml.indexOf('async function runDeveloperTools'), indexHtml.indexOf('async function copyDeveloperToolsResult'));
  // Each function sets Download's hidden state exactly once, and that assignment is driven by !offersDownload,
  // so an added `.hidden = false` (un-hiding Download on timestamp) turns this red (QA-12).
  // A mode change and a failed run only ever hide Download; a successful run shows it only when !offersDownload is false.
  for (const [name, body] of [['updateDeveloperToolsMode', modeBody], ['runDeveloperTools', runBody]]) {
    assert.doesNotMatch(body, /developer-tools-download'\)\.hidden\s*=\s*false/, `${name} never un-hides Download unconditionally`);
  }
  assert.match(modeBody, /developer-tools-download'\)\.hidden\s*=\s*true;/, 'a mode change hides Download until a result exists');
  assert.equal(runBody.match(/developer-tools-download'\)\.hidden\s*=\s*!offersDownload;/g)?.length, 1, 'runDeveloperTools drives Download from !offersDownload exactly once');
});

test('change case shows the length hint and keeps the text result', () => {
  const { slice, doc } = loadSlice();
  slice.syncOperation('text_case');
  assert.equal(doc.getElementById('developer-tools-hint').textContent, 'Some characters change length, for example ß becomes SS.');
  assert.equal(doc.getElementById('developer-tools-output').hidden, false);
  assert.equal(doc.getElementById('developer-tools-output-label').hidden, false);
});

test('the client text limit counts UTF-8 bytes, so a paste the server would refuse is refused before any request (PM-6)', async () => {
  const { slice, ctx } = loadSlice();
  // 349,526 three-byte characters: 349,526 code points (under the code-point count) but 1,048,578 UTF-8 bytes.
  await assert.rejects(() => slice.run('text_case', '€'.repeat(349_526)), { message: slice.MESSAGES.textInput });
  assert.equal(ctx.fetchCalls.length, 0);
});

test('case conversion sends the selected style and locale', async () => {
  const { slice, ctx, doc } = loadSlice({ fetchResponses: [jsonResponse({ result: 'İSTANBUL', style: 'upper', locale: 'tr' })] });
  slice.syncOperation('text_case');
  doc.getElementById('developer-slice-case-style').value = 'upper';
  doc.getElementById('developer-slice-case-locale').value = 'tr';
  assert.equal(await slice.run('text_case', 'istanbul'), 'İSTANBUL');
  assert.equal(ctx.fetchCalls.length, 1);
  assert.equal(ctx.fetchCalls[0].url, '/api/developer/text-case-conversions');
  assert.deepEqual(JSON.parse(ctx.fetchCalls[0].init.body), { text: 'istanbul', style: 'upper', locale: 'tr' });
});





















// ---- escaping (P-011) --------------------------------------------------------

const MARKUP = '<img src=x onerror="alert(1)"><script>alert(2)</script>';

test('hostile markup in diff rows, highlights and JSON paths is rendered as text only', () => {
  const { slice } = loadSlice();
  const rows = [{ op: 'change', left_no: 1, right_no: 1, left: MARKUP, right: MARKUP, left_spans: [{ start: 0, end: 4 }], right_spans: null }];
  for (const layout of ['side', 'unified']) {
    const nodes = slice.textRowNodes(rows, layout);
    const elements = nodes.flatMap(node => collectElements(node));
    assert.equal(elements.some(node => node.localName === 'img' || node.localName === 'script'), false, `${layout} has no injected elements`);
    assert.ok(nodes.some(node => textOf(node).includes(MARKUP)), `${layout} shows the raw text`);
  }
  const changes = slice.jsonChangeNodes({ changes: [{ path: `/${MARKUP}`, kind: 'changed', before: MARKUP, after: MARKUP }] });
  assert.equal(collectElements(changes[0]).some(node => node.localName === 'img' || node.localName === 'script'), false);
  assert.ok(textOf(changes[0]).includes(`/${MARKUP}`));
});

test('span highlights split on code points and never create markup from the text', () => {
  const { slice } = loadSlice();
  const parts = slice.spanNodes('a👩‍👩‍👧b', [{ start: 1, end: 2 }], 'mark-class');
  assert.equal(parts[0], 'a');
  assert.equal(parts[1].localName, 'mark');
  assert.equal(parts[1].textContent, '👩');
  assert.equal(slice.spanNodes('plain', null, 'x').join(''), 'plain');
});

test('the slice module never builds markup from strings', () => {
  for (const pattern of [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /document\.write/]) {
    assert.equal(pattern.test(sliceSource), false, `${pattern} is not used`);
  }
});


// ---- button limit (AGENTS.md "Button Limit") ---------------------------------
// At most three visible buttons per screen. Tabs and segmented toggles (ok-segment), in-text links
// (ok-text-link) and row actions (ok-row-action) are not counted. Disabled buttons still count.

const BUTTON_LIMIT = 3;
const UNCOUNTED_BUTTON_CLASSES = ['ok-text-link', 'ok-segment', 'ok-row-action'];
const indexHtml = fs.readFileSync(path.join(repoRoot, 'index.html'), 'utf8');

function isUncounted(classes) {
  return UNCOUNTED_BUTTON_CLASSES.some(name => classes.includes(name));
}

function labelOf(button) {
  return textOf(button).trim() || button.getAttribute('aria-label') || '(unlabelled)';
}

function visibleButtons(root) {
  const hiddenWithin = node => {
    for (let current = node; current && current !== root.parentNode; current = current.parentNode) {
      if (current.hidden) return true;
    }
    return false;
  };
  return collectElements(root)
    .filter(node => node.localName === 'button' && !hiddenWithin(node) && !isUncounted(node.className.split(/\s+/)))
    .map(labelOf);
}

// The developer dock and panel are static markup in index.html, which the Node harness does not render.
// Their visible buttons are read from that markup. A shared result row mounted into the dock adds two
// buttons (copy and download) once a result exists, so each mount call is counted as those two.
function staticDeveloperButtons() {
  const panelStart = indexHtml.indexOf('<section id="developer-tools-panel"');
  const panel = indexHtml.slice(panelStart, indexHtml.indexOf('</section>', panelStart));
  const dockStart = indexHtml.indexOf('<footer id="developer-tools-action-dock"');
  const dock = indexHtml.slice(dockStart, indexHtml.indexOf('</footer>', dockStart));
  const labels = [];
  for (const match of `${panel}${dock}`.matchAll(/<button\b([^>]*)>([^<]*)/g)) {
    if (/\shidden(\s|=|$)/.test(match[1])) continue;
    const classes = (match[1].match(/class="([^"]*)"/)?.[1] ?? '').split(/\s+/);
    if (isUncounted(classes)) continue;
    labels.push(match[2].trim() || 'button');
  }
  return labels;
}

function assertWithinButtonLimit(labels, state) {
  assert.ok(labels.length <= BUTTON_LIMIT, `${state}: ${labels.length} visible buttons, limit ${BUTTON_LIMIT}: ${labels.join(' | ')}`);
}

const settle = () => new Promise(resolve => setImmediate(resolve));
const TIMESTAMP_BODY = {
  instant_utc: '2023-11-14T22:13:20Z',
  unix_seconds: '1700000000',
  unix_milliseconds: '1700000000000',
  unix_microseconds: '1700000000000000',
  conversions: [{ zone: 'UTC', local_iso: '2023-11-14T22:13:20+00:00', offset: '+00:00', abbreviation: 'UTC', is_dst: false, weekday: 'Tuesday' }],
  warnings: [],
};

test('developer utilities dock stays within three buttons in every operation and result state', async () => {
  const cases = [
    {
      operation: 'text_metrics',
      input: 'Café',
      responses: [jsonResponse({ graphemes: 4, code_points: 4, utf8_bytes: 5, utf16_units: 4, words: 1, lines: 1, blank_lines: 0, whitespace: 0, longest_line_graphemes: 4 })],
      urls: ['/api/developer/text-analyses'],
      bodies: [{ text: 'Café' }],
    },
    {
      operation: 'text_case',
      input: 'istanbul',
      responses: [jsonResponse({ result: 'İSTANBUL' })],
      setup: doc => {
        doc.getElementById('developer-slice-case-style').value = 'upper';
        doc.getElementById('developer-slice-case-locale').value = 'root';
      },
      urls: ['/api/developer/text-case-conversions'],
      bodies: [{ text: 'istanbul', style: 'upper', locale: 'root' }],
    },
    {
      operation: 'timestamp_convert',
      input: '1700000000000',
      responses: [jsonResponse({ zones: ['UTC'] }), jsonResponse(TIMESTAMP_BODY)],
      setup: doc => { doc.getElementById('developer-slice-ts-type').value = 'unix_milliseconds'; },
      urls: ['/api/developer/time-zones', '/api/developer/timestamp-conversions'],
      bodies: [{ value: '1700000000000', input_type: 'unix_milliseconds', target_zones: ['UTC'] }],
    },
  ];
  for (const scenario of cases) {
    const { slice, doc, ctx } = loadSlice({ fetchResponses: scenario.responses });
    slice.syncOperation(scenario.operation);
    scenario.setup?.(doc);
    const fields = doc.getElementById('developer-slice-fields');
    const resultArea = doc.getElementById('developer-slice-result');
    assertWithinButtonLimit([...staticDeveloperButtons(), ...visibleButtons(fields), ...visibleButtons(resultArea)], `${scenario.operation}, no result`);
    await slice.run(scenario.operation, scenario.input);
    assert.deepEqual(ctx.fetchCalls.map(call => call.url), scenario.urls, `${scenario.operation}: request URLs`);
    assert.deepEqual(ctx.fetchCalls.filter(call => call.init?.body).map(call => JSON.parse(call.init.body)), scenario.bodies, `${scenario.operation}: request bodies`);
    assertWithinButtonLimit([...staticDeveloperButtons(), ...visibleButtons(fields), ...visibleButtons(resultArea)], `${scenario.operation}, with result`);
  }
});

test('timestamp DST fold states (ambiguous warning and gap error) stay within three buttons', async () => {
  const ambiguous = loadSlice({ fetchResponses: [jsonResponse({ zones: ['UTC'] }), jsonResponse({ detail: 'x' }, 422), jsonResponse(TIMESTAMP_BODY), jsonResponse(TIMESTAMP_BODY)] });
  const gap = loadSlice({ fetchResponses: [jsonResponse({ zones: ['UTC'] }), jsonResponse({ detail: 'x' }, 422), jsonResponse({ detail: 'x' }, 422), jsonResponse({ detail: 'x' }, 422)] });
  for (const { slice, doc, ctx } of [ambiguous, gap]) {
    slice.syncOperation('timestamp_convert');
    doc.getElementById('developer-slice-ts-type').value = 'local_datetime';
    doc.getElementById('developer-slice-ts-source').value = 'America/New_York';
    await slice.run('timestamp_convert', '2026-11-01T01:30').catch(() => {});
    assert.deepEqual(ctx.fetchCalls.map(call => call.url), ['/api/developer/time-zones', ...Array(3).fill('/api/developer/timestamp-conversions')], 'DST probe: zones, then reject, earlier and later');
    assert.deepEqual(ctx.fetchCalls.slice(1).map(call => JSON.parse(call.init.body).fold), ['reject', 'earlier', 'later']);
    assertWithinButtonLimit([...staticDeveloperButtons(), ...visibleButtons(doc.getElementById('developer-slice-fields')), ...visibleButtons(doc.getElementById('developer-slice-result'))], 'timestamp DST fold');
  }
});




// ---- tokens, compact layout and touch targets (UX-5, UX-9, UX-10) -------------

const developerCss = fs.readFileSync(path.join(repoRoot, 'assets', 'officekit-slice-developer.css'), 'utf8');
const shellCss = fs.readFileSync(path.join(repoRoot, 'assets', 'officekit.input.css'), 'utf8');
const RAW_PALETTE = /\b(?:bg|text|border|divide|ring|from|to)-(?:white|black|slate|gray|zinc|neutral|indigo|rose|emerald|amber|red|green|sky|blue)(?:-\d{2,3})?\b|\btext-xl\b/;

function developerPanelMarkup() {
  const start = indexHtml.indexOf('<section id="developer-tools-panel"');
  const end = indexHtml.indexOf('</footer>', indexHtml.indexOf('<footer id="developer-tools-action-dock"'));
  return indexHtml.slice(start, end);
}

test('developer panels use the --ok-* tokens and no raw Tailwind palette classes', () => {
  assert.equal(RAW_PALETTE.test(sliceSource), false, `slice JS: ${sliceSource.match(RAW_PALETTE)?.[0]}`);
  assert.equal(RAW_PALETTE.test(developerPanelMarkup()), false, `index.html developer panel: ${developerPanelMarkup().match(RAW_PALETTE)?.[0]}`);
  assert.match(developerCss, /var\(--ok-accent\)/);
});

test('stat values and badges use the type scale tokens, not a pixel size outside it (UX-17)', () => {
  const statRule = developerCss.match(/\.ok-dev-stat b\s*\{([^}]*)\}/)?.[1] ?? '';
  const badgeRule = developerCss.match(/\.ok-dev-badge\s*\{([^}]*)\}/)?.[1] ?? '';
  assert.match(statRule, /font-size:\s*var\(--ok-text-lg\)/, '22px is not a scale step; the stat value uses --ok-text-lg (18px)');
  assert.match(badgeRule, /font-size:\s*var\(--ok-text-xs\)/, '11px is below the 12px floor; the badge uses --ok-text-xs');
  assert.doesNotMatch(statRule, /font-size:\s*\d+px/);
  assert.doesNotMatch(badgeRule, /font-size:\s*\d+px/);
});

test('panel titles sit on the 28px --ok-title token', () => {
  assert.match(developerCss, /\.ok-dev-title\s*\{[^}]*font-size:\s*var\(--ok-title\)/);
});

test('compact width (600px and below) shows unified results only, and the layout toggle is not offered', () => {
  const { slice } = loadSlice();
  assert.equal(slice.layoutFor(600, 'side'), 'unified');
  assert.equal(slice.layoutFor(320, 'side'), 'unified');
  assert.equal(slice.layoutFor(601, 'side'), 'side');
  assert.equal(slice.layoutFor(601, 'unified'), 'unified');
});

test('buttons, toggles and in-text links reach 44px at 900px and below', () => {
  const block = developerCss.match(/@media \(max-width:\s*900px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
  assert.match(block, /min-height:\s*44px/);
  for (const selector of ['.ok-dev-panel button', '.ok-segment', '.ok-text-link', '#developer-tools-action-dock button']) {
    assert.ok(block.includes(selector), `${selector} is sized in the 900px rule`);
  }
});

test('disabled shared-dock actions have a visible disabled treatment', () => {
  assert.match(shellCss, /\.ok-app\s+\[data-officekit-docked\]:disabled\s*\{\s*cursor:\s*not-allowed;\s*opacity:\s*\.48;\s*\}/);
});
