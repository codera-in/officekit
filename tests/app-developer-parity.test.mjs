import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// What the parked 1.0.190 developer tests asserted that no live test did: the rest of the devtools client's checks
// (ui/data/developer.js) and Compare › Text, which the new app runs from ui/wire/developer.js instead of
// assets/officekit-compare-text.js. The wiring runs here as written, on stand-ins for the page, with the real request
// builders (assets/officekit-slice-developer.js). Ledger: docs/parity/test-migration/node-calculators-developer.md.
const read = f => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const plain = x => JSON.parse(JSON.stringify(x));
const tick = () => new Promise(resolve => setImmediate(resolve));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const devWindow = { OfficeKitApi: { url: p => `http://api${p}` } };
vm.runInNewContext(read('ui/data/developer.js'), { window: devWindow, URL, TextEncoder, Object, JSON, Error, Number, Array, Set, Map, Promise, globalThis: {} });
const D = devWindow.OfficeKitDeveloper;
const reply = (status, body) => { const calls = []; const f = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: status < 300, status, json: async () => body }; }; f.calls = calls; return f; };
const fails = async p => { try { await p; } catch (e) { return e; } assert.fail('expected a refusal'); };

test('Format JSON sends the text as typed and gives back the formatted text; hashes go to their own route', async () => {
  const input = '{"name":"Ada","active":true}', formatted = '{\n  "name": "Ada",\n  "active": true\n}';
  const f = reply(200, { result: formatted });
  assert.equal(await D.process('format_json', input, f), formatted);
  assert.deepEqual(f.calls, [{ url: 'http://api/api/devtools/process', body: { operation: 'format_json', content: input } }]);
  const hashes = { md5: '0'.repeat(32), sha1: '1'.repeat(40), sha256: '2'.repeat(64), sha512: '3'.repeat(128), crc32: '4'.repeat(8), hmac_sha256: '5'.repeat(64) };
  const h = reply(200, hashes);
  assert.equal((await D.hashes('sample', 'transient-secret', h)).sha256.length, 64);
  assert.deepEqual(h.calls, [{ url: 'http://api/api/crypto/hashes', body: { text: 'sample', secret: 'transient-secret' } }]);
});

test('the devtools client refuses an unknown operation, broken Unicode and an answer with extra fields, and never repeats the API\'s own words', async () => {
  const f = reply(200, { result: 'ok' });
  assert.equal((await fails(D.process('unknown', 'x', f))).message, 'Choose a supported developer-tool operation.');
  assert.equal((await fails(D.hashes('\ud800', undefined, f))).message, 'Text and HMAC key must contain valid Unicode.');
  assert.equal((await fails(D.process('decode_jwt', 'x'.repeat(1_048_577), f))).message, 'Input must not exceed 1 MB UTF-8.');
  assert.equal(f.calls.length, 0);
  assert.equal((await fails(D.process('format_json', '{}', reply(200, { result: 'ok', extra: true })))).message, 'OfficeKit returned an invalid developer-tool response.');
  assert.equal((await fails(D.hashes('abc', undefined, reply(200, { md5: 'bad', sha1: '1'.repeat(40), sha256: '2'.repeat(64), sha512: '3'.repeat(128), crc32: '4'.repeat(8) })))).message,
    'OfficeKit returned an invalid hash response.');
  // A refusal is told in the app's own words for that operation; the API's detail is never shown.
  const jwt = await fails(D.process('decode_jwt', 'bad', reply(422, { detail: 'secret backend detail' })));
  assert.equal(jwt.message, 'Enter a three-part JWT in header.payload.signature form, then try again.');
  const other = await fails(D.process('json_to_yaml', '{}', reply(400, { detail: 'secret backend detail' })));
  assert.match(other.message, /locally/);
  assert.doesNotMatch(other.message, /secret backend detail/);
});

/* ── Compare › Text ── */
const wire = read('ui/wire/developer.js');
const line = name => { const m = new RegExp(`^  const ${name}=.*$`, 'm').exec(wire); assert.ok(m, `${name} is in the wiring`); return m[0]; };
const compareSource = (() => { const a = wire.indexOf('const CTX='), b = wire.indexOf('const cmptext_proto', a); assert.ok(a > 0 && b > a, 'Compare › Text is in the wiring'); return wire.slice(a, b); })();

// The Compare page with these two texts; `answers` maps a route to what the API gives back for it.
async function compare(a, b, { view = 'Changes', copyAs = 'Patch', answers = {} } = {}) {
  const calls = [], bars = [], out = { innerHTML: '' }, strip = { hidden: false }, changesTab = { textContent: 'Changes' };
  const slice = { console, TextEncoder, JSON, Date, Math, Number, Array, Object, String, Set, Map, Promise, Error, Intl, parseInt, setTimeout, clearTimeout, URL, Blob };
  slice.window = slice;
  slice.document = { addEventListener() {}, getElementById: () => null, createElement: () => ({}) };
  slice.OfficeKitExtensions = { register() {} };
  slice.officekitApiUrl = p => p;
  slice.fetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    const answer = answers[url];
    if (answer === undefined) return { ok: false, status: 500, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => answer };
  };
  vm.createContext(slice);
  vm.runInContext(read('assets/officekit-slice-developer.js'), slice);
  const nodes = { '#ct-out': out, '#ct-view': strip, '[data-ct-view="Changes"]': changesTab };
  const context = {
    CT: { a, b, view, copyAs }, DSL: slice.OfficeKitDeveloperSlice, OfficeKitDeveloper: D, TextEncoder, JSON, Promise, Number, String, Object,
    $: selector => nodes[selector] || null, esc, ico: () => '', dvCopied: () => {},
    ownBar: (status, buttons, tone) => bars.push({ status, tone: tone || '', buttons: Array.from(buttons, x => ({ label: x.l, off: !!x.dis })) }),
  };
  vm.runInNewContext(`${line('u8')}\n${line('errLine')}\n${line('ask')}\n${compareSource}\nthis.api={CTX,ctRun,ctRender,ctExport,ctCount,ctIsJson,ctChange};`, context);
  context.api.ctRun();
  await tick(); await tick();
  return { calls, bars, out, strip, changesTab, api: context.api, CT: context.CT, bar: () => bars.at(-1), routes: () => calls.map(c => c.url) };
}
const TEXT = '/api/developer/text-diffs', JSON_ROUTE = '/api/developer/json-diffs';
const textAnswer = (extra = {}) => ({ equal: false, rows: [{ op: 'change', left_no: 1, left: 'two', right_no: 1, right: '2' }], patch: '--- a\n+++ b\n@@\n-two\n+2\n', stats: { deleted: 1, changed: 0, inserted: 1 }, ...extra });
const CHANGES = [
  { path: '/beta', kind: 'removed', before: 'true', after: null },
  { path: '/tags/2', kind: 'added', before: null, after: '"fast"' },
  { path: '/version', kind: 'changed', before: '"1.0.151"', after: '"1.0.152"' },
  { path: '', kind: 'type_changed', before: '1', after: '"1"' },
];
const jsonAnswer = (changes = CHANGES) => ({ equal: false, truncated: false, changes, counts: {} });

test('Compare reads two texts as JSON only when both are there and both parse', async () => {
  const both = await compare('{"a":1}', '{"a":2}', { answers: { [TEXT]: textAnswer(), [JSON_ROUTE]: jsonAnswer([]) } });
  assert.deepEqual(both.routes().sort(), [JSON_ROUTE, TEXT]);
  assert.equal(both.api.CTX.jsonMode, true);
  for (const [a, b] of [['{"a":1}', 'plain text'], ['{"a":1}', ''], ['{"a":1', '{"a":2}'], ['   ', '{"a":2}']]) {
    const one = await compare(a, b, { answers: { [TEXT]: textAnswer() } });
    assert.deepEqual(one.routes(), [TEXT], JSON.stringify([a, b]));
    assert.equal(one.api.CTX.jsonMode, false);
  }
  const is = both.api.ctIsJson;
  assert.deepEqual(['{"a":1}', '[1,2]', '7', '', '   ', '{"a":1', undefined].map(is), [true, true, true, false, false, false, false]);
  const empty = await compare('', '');
  assert.deepEqual(empty.calls, []);
  assert.equal(empty.strip.hidden, true);
  assert.equal(empty.bar().buttons[0].off, true);
});

test('Compare takes up to 1 MB of UTF-8 on each side and sends nothing over that', async () => {
  const atLimit = await compare('a'.repeat(1048576), 'b', { answers: { [TEXT]: textAnswer() } });
  assert.deepEqual(atLimit.routes(), [TEXT]);
  for (const [a, b] of [['a'.repeat(1048577), 'b'], ['a', 'é'.repeat(524289)]]) {
    const over = await compare(a, b, { answers: { [TEXT]: textAnswer() } });
    assert.deepEqual(over.calls, []);
    assert.match(over.out.innerHTML, /Each side can be up to 1 MB of text\. Shorten it, or compare the files instead\./);
    assert.deepEqual(over.bar(), { status: 'Too large to compare here', tone: 'bad', buttons: [{ label: 'Copy changes', off: true }] });
  }
});

test('Compare describes each structural change and copies them as a patch or as Markdown', async () => {
  const answers = { [TEXT]: textAnswer(), [JSON_ROUTE]: jsonAnswer() };
  const patch = await compare('{"a":1}', '{"a":2}', { answers });
  assert.deepEqual(plain(CHANGES.map(patch.api.ctChange)), ['removed', 'added "fast"', '"1.0.151" → "1.0.152"', '1 → "1"']);
  assert.equal(patch.api.ctExport(), '/beta: removed\n/tags/2: added "fast"\n/version: "1.0.151" → "1.0.152"\n(root): 1 → "1"\n');
  assert.equal(patch.api.ctCount(), 4);
  assert.equal(patch.changesTab.textContent, 'Changes 4');
  assert.deepEqual(patch.bar(), { status: '4 changes · updates as you type', tone: '', buttons: [{ label: 'Copy changes', off: false }] });
  const markdown = await compare('{"a":1}', '{"a":2}', { answers, copyAs: 'Markdown' });
  assert.equal(markdown.api.ctExport(), '| Where | Change |\n| --- | --- |\n| /beta | removed |\n| /tags/2 | added "fast" |\n| /version | "1.0.151" → "1.0.152" |\n| (root) | 1 → "1" |\n');
  const none = await compare('{"a":1}', '{"a":2}', { answers: { [TEXT]: textAnswer(), [JSON_ROUTE]: jsonAnswer([]) } });
  assert.equal(none.api.ctExport(), '');
  assert.equal(none.bar().buttons[0].off, true); // nothing to copy
  // The line views of two JSON texts copy the line patch.
  const side = await compare('{"a":1}', '{"a":2}', { answers, view: 'Side by side' });
  assert.equal(side.api.ctExport(), textAnswer().patch);
});

test('Compare copies the line patch for plain text, fenced for Markdown with a fence longer than any backticks in it', async () => {
  const answers = { [TEXT]: textAnswer() };
  const patch = await compare('two', '2', { answers });
  assert.equal(patch.api.ctExport(), textAnswer().patch);
  assert.equal(patch.api.ctCount(), 2);
  const markdown = await compare('two', '2', { answers, copyAs: 'Markdown' });
  assert.equal(markdown.api.ctExport(), `\`\`\`diff\n${textAnswer().patch}\`\`\`\n`);
  const fenced = await compare('a', '```js', { copyAs: 'Markdown', answers: { [TEXT]: textAnswer({ patch: '+```js\n', stats: { deleted: 0, changed: 0, inserted: 1 } }) } });
  assert.ok(fenced.api.ctExport().startsWith('````diff\n'));
  const empty = await compare('a', 'b', { answers: { [TEXT]: textAnswer({ patch: '', stats: { deleted: 0, changed: 0, inserted: 0 } }) } });
  assert.equal(empty.api.ctExport(), '');
  const failed = await compare('a', 'b');
  assert.equal(failed.api.ctExport(), '');
  assert.equal(failed.bar().tone, 'bad');
  assert.equal(failed.bar().buttons[0].off, true);
});

test('Compare never lets compared text or a JSON path become markup', async () => {
  const hostile = '<img src=x onerror="alert(1)">';
  const rows = [{ op: 'change', left_no: 1, left: hostile, right_no: 1, right: `${hostile}!` }];
  for (const view of ['Changes', 'Side by side', 'As plain text']) {
    const text = await compare(hostile, `${hostile}!`, { view, answers: { [TEXT]: textAnswer({ rows, patch: `-${hostile}\n+${hostile}!\n` }) } });
    assert.ok(!text.out.innerHTML.includes('<img'), view);
    assert.ok(text.out.innerHTML.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'), view);
  }
  const json = await compare('{"a":1}', '{"a":2}', { answers: { [TEXT]: textAnswer(), [JSON_ROUTE]: jsonAnswer([{ path: hostile, kind: 'changed', before: hostile, after: '2' }]) } });
  assert.ok(!json.out.innerHTML.includes('<img'));
  assert.equal((json.out.innerHTML.match(/&lt;img/g) || []).length, 2);
});

test('favourites and recents kept under the old developer tool ids open the tool that replaced them', () => {
  const recWindow = {};
  vm.runInNewContext(read('ui/data/records.js'), { window: recWindow });
  const merged = { json_compare: 'folder_compare', text_diff: 'folder_compare', timestamp_converter: 'developer_utilities', uuid_generator: 'developer_utilities',
    text_metrics: 'developer_utilities', text_case: 'developer_utilities', devtools_format: 'developer_utilities', url_codec: 'developer_utilities', jwt_inspector: 'developer_utilities',
    crypto_hashes: 'developer_utilities', network_dns: 'network_diagnostics', network_ping: 'network_diagnostics', network_interfaces: 'network_diagnostics', qr_generator: 'qr_generator' };
  const read1 = state => {
    const data = { 'officekit.records.v1': JSON.stringify({ version: 1, favorites: [], recents: [], savedResults: [], ...state }) };
    const storage = { getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, removeItem: k => { delete data[k]; } };
    return plain(recWindow.OfficeKitRecords.create(storage, () => '00000000-0000-4000-8000-000000000001', () => '2026-12-24T09:00:00.000Z').read().state);
  };
  for (const [old, now] of Object.entries(merged)) assert.deepEqual(read1({ favorites: [old] }).favorites, [now], old);
  // Several old ids of one tool are one favourite and one recent, the newest.
  assert.deepEqual(read1({ favorites: ['url_codec', 'jwt_inspector', 'network_ping'] }).favorites, ['developer_utilities', 'network_diagnostics']);
  const recents = read1({ recents: [
    { id: '11111111-1111-4111-8111-111111111111', toolId: 'jwt_inspector', usedAt: '2026-12-02T10:00:00.000Z' },
    { id: '22222222-2222-4222-8222-222222222222', toolId: 'url_codec', usedAt: '2026-12-01T10:00:00.000Z' },
    { id: '33333333-3333-4333-8333-333333333333', toolId: 'text_diff', usedAt: '2026-11-30T10:00:00.000Z' }] }).recents;
  assert.deepEqual(recents.map(r => [r.toolId, r.usedAt]), [['developer_utilities', '2026-12-02T10:00:00.000Z'], ['folder_compare', '2026-11-30T10:00:00.000Z']]);
});
