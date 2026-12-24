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

// The request builders, response checks and the POST helper of assets/officekit-slice-developer.js. The new app bundles
// the file whole (scripts/build-app-ui.mjs: OfficeKitDevCode.slice) and ui/wire/developer.js, editors.js and images.js
// call these functions; the file's own page half (the old developer workbench: syncOperation, run, clear, its nodes) is
// never called there, so its cases are gone or were moved (docs/parity/test-migration/node-calculators-developer.md).
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sliceSource = fs.readFileSync(path.join(repoRoot, 'assets', 'officekit-slice-developer.js'), 'utf8');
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

// ---- the POST helper and the routes (what ui/wire/developer.js sends through) ----

test('the new wiring sends through these builders and this POST helper', () => {
  const wire = fs.readFileSync(path.join(repoRoot, 'ui', 'wire', 'developer.js'), 'utf8');
  for (const name of ['jsonDiffRequest', 'textDiffRequest', 'textCaseRequest', 'textAnalysisRequest', 'timestampRequest', 'uuidRequest', 'parseJsonDiffResponse',
    'parseTextDiffResponse', 'parseUuidResponse', 'uuidExport', 'postJson', 'analysisLines']) assert.match(wire, new RegExp(`\\bDSL\\.${name}\\b`), name);
  const images = fs.readFileSync(path.join(repoRoot, 'ui', 'wire', 'images.js'), 'utf8');
  for (const name of ['qrRequest', 'parseQrResponse', 'postJson']) assert.match(images, new RegExp(`\\bDS\\.${name}\\b`), name);
});

test('text counts ask the analysis route, and the copied counts are the stat lines', async () => {
  const { slice, ctx } = loadSlice({
    fetchResponses: [jsonResponse({ graphemes: 4, code_points: 5, utf8_bytes: 6, utf16_units: 5, words: 2, lines: 2, blank_lines: 0, whitespace: 2, longest_line_graphemes: 3 })],
  });
  const request = slice.textAnalysisRequest('é👩‍👩‍👧 x\nab');
  assert.equal(request.path, '/api/developer/text-analyses');
  const output = slice.analysisLines(await slice.postJson(request.path, request.body, slice.MESSAGES.textInput));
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
  const post = () => slice.postJson('/api/developer/text-analyses', { text: 'abc' }, slice.MESSAGES.textInput);
  await assert.rejects(post, error => error.message === slice.MESSAGES.textInput && !error.message.includes('ZZ-ECHO'));
  await assert.rejects(post, { message: slice.MESSAGES.tooLarge });
  await assert.rejects(post, { message: slice.MESSAGES.invalidResponse });
});

test('a failed network call reports the local-service message', async () => {
  const { slice } = loadSlice({ fetchResponses: [new TypeError('connection refused')] });
  await assert.rejects(() => slice.postJson('/api/developer/text-case-conversions', { text: 'abc', style: 'upper', locale: 'root' }, slice.MESSAGES.textInput), { message: slice.MESSAGES.network });
});

test('the client text limit counts UTF-8 bytes, so a paste the server would refuse is refused before any request (PM-6)', () => {
  const { slice, ctx } = loadSlice();
  // 349,526 three-byte characters: 349,526 code points (under the code-point count) but 1,048,578 UTF-8 bytes.
  assert.throws(() => slice.textCaseRequest({ text: '€'.repeat(349_526), style: 'upper' }), { message: slice.MESSAGES.textInput });
  assert.throws(() => slice.textAnalysisRequest('€'.repeat(349_526)), { message: slice.MESSAGES.textInput });
  assert.equal(ctx.fetchCalls.length, 0);
});

test('case conversion sends the selected style and locale', async () => {
  const { slice, ctx } = loadSlice({ fetchResponses: [jsonResponse({ result: 'İSTANBUL', style: 'upper', locale: 'tr' })] });
  const request = slice.textCaseRequest({ text: 'istanbul', style: 'upper', locale: 'tr' });
  assert.equal(slice.expectObject(await slice.postJson(request.path, request.body, slice.MESSAGES.textInput)).result, 'İSTANBUL');
  assert.equal(ctx.fetchCalls.length, 1);
  assert.equal(ctx.fetchCalls[0].url, '/api/developer/text-case-conversions');
  assert.deepEqual(JSON.parse(ctx.fetchCalls[0].init.body), { text: 'istanbul', style: 'upper', locale: 'tr' });
});

// ---- escaping (P-011) --------------------------------------------------------

test('the slice module never builds markup from strings', () => {
  for (const pattern of [/innerHTML/, /outerHTML/, /insertAdjacentHTML/, /document\.write/]) {
    assert.equal(pattern.test(sliceSource), false, `${pattern} is not used`);
  }
});
