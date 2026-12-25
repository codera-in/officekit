import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { writeAppBundle } from '../scripts/build-app-ui.mjs';
import os from 'node:os';
import path from 'node:path';

// Editors (plan 2026-12-20-redesign-phase-d2b-editors): the 1.0.190 editor code is bundled unchanged in a private scope,
// and the Clipboard & Snippets client moved into ui/data/clipboard.js sends the queries and bodies 1.0.190 sent.
const window = { OfficeKitApi: { url: p => `http://api${p}` } };
vm.runInNewContext(fs.readFileSync(new URL('../ui/data/clipboard.js', import.meta.url), 'utf8'),
  { window, URLSearchParams, Object, JSON, Error, Set, Date, Math, parseInt, String, Array, RegExp });
const C = window.OfficeKitClipboard;
const plain = x => JSON.parse(JSON.stringify(x));
const eq = (a, b) => assert.deepEqual(plain(a), b);

test('history and snippet queries: the 1.0.190 parameters, in its order, limit 100', () => {
  assert.equal(C.historyPath({}), '/api/clipboard/history?limit=100');
  assert.equal(C.historyPath({ board: 'Pinned Items', search: ' invoice ' }), '/api/clipboard/history?search=invoice&pinned_only=true&limit=100');
  assert.equal(C.historyPath({ board: 'Code & JSON' }), '/api/clipboard/history?category=code&limit=100');
  assert.equal(C.historyPath({ board: 'Links & URLs' }), '/api/clipboard/history?category=link&limit=100');
  assert.equal(C.historyPath({ board: 'Images' }), '/api/clipboard/history?category=image&limit=100');
  assert.equal(C.snippetsPath({}), '/api/clipboard/snippets?');
  assert.equal(C.snippetsPath({ folderId: 'f1', search: 'sig' }), '/api/clipboard/snippets?folder_id=f1&search=sig');
});

test('snippet body: title and content required; keyword and number optional', () => {
  assert.throws(() => C.snippetBody({ title: ' ', content: 'x' }), /Title and content are required/);
  assert.throws(() => C.snippetBody({ title: 'A', content: '' }), /Title and content are required/);
  eq(C.snippetBody({ title: ' Sig ', content: 'Best,\nMe', folderId: 'work', trigger: ' ;sig ', shortcut: '3', id: 's1' }),
    { title: 'Sig', content: 'Best,\nMe', folder_id: 'work', trigger_key: ';sig', shortcut_number: 3, snippet_id: 's1' });
  eq(C.snippetBody({ title: 'A', content: 'b' }), { title: 'A', content: 'b', folder_id: 'default', trigger_key: null, shortcut_number: null, snippet_id: null });
});

test('templates: the variables a person fills; date, time, clipboard and uuid are the API\'s', () => {
  assert.equal(C.hasTemplate('Hi {{name}}'), true);
  assert.equal(C.hasTemplate('Hi {name}'), false);
  assert.deepEqual([...C.templateVars('{{name}} {{date}} {{time:short}} {{clipboard}} {{uuid}} {{name}} {{order-id}}')], ['name', 'order-id']);
  eq(C.renderBody('t', { a: '1' }), { template: 't', values: { a: '1' }, current_clipboard: '' });
});

test('Quick paste items, stats, times and the export name', () => {
  const clips = [{ id: 1, text_content: 'Line one\nline two', content_type: 'text', pinned: 1 }, { id: 2, text_content: 'https://x.test', content_type: 'link', pinned: 0 }];
  const snips = [{ id: 's', title: 'Sig', content: 'Best' }];
  eq(C.paletteItems(false, clips, snips, 'LINE').map(x => [x.id, x.title, x.pinned]), [[1, 'Line one line two', true]]);
  eq(C.paletteItems(true, clips, snips, 'be').map(x => x.id), ['s']);
  assert.equal(C.stats('a b\nc'), '5 chars · 3 words · 2 lines');
  assert.equal(C.relativeTime(100, 130), 'Just now');
  assert.equal(C.relativeTime(100, 100 + 7200), '2h ago');
  assert.equal(C.exportName(new Date('2026-12-20T10:00:00Z')), 'officekit-snippets-2026-12-20.json');
  assert.equal(C.list({ clips: [{ id: 1 }, null, 'x'] }, 'clips').length, 1);
  assert.equal(C.list({}, 'clips'), null);
});

test('call: one JSON request; a refusal keeps its detail; an unreachable API reads as status 0', async () => {
  const calls = [];
  const ok = await C.call('POST', '/api/clipboard/clear', { keep_pinned: true }, async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ deleted_count: 2 }) }; });
  eq(ok, { ok: true, status: 200, data: { deleted_count: 2 }, detail: '' });
  assert.equal(calls[0].url, 'http://api/api/clipboard/clear');
  assert.equal(calls[0].init.body, '{"keep_pinned":true}');
  const no = await C.call('POST', '/api/clipboard/snippets', {}, async () => ({ ok: false, status: 409, json: async () => ({ detail: 'That keyword is already used.' }) }));
  assert.equal(no.detail, 'That keyword is already used.');
  assert.equal((await C.call('GET', '/x', undefined, async () => { throw new Error('down'); })).status, 0);
});

test('the bundle holds the 1.0.190 Markdown, PDF and data workbench code in a private scope', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ok-editors-'));
  await writeAppBundle({ root: new URL('..', import.meta.url).pathname, outDir: out });
  const js = fs.readFileSync(path.join(out, 'officekit-app.js'), 'utf8');
  fs.rmSync(out, { recursive: true, force: true });
  const scope = js.slice(js.indexOf('const OfficeKitDevCode=(()=>{'), js.indexOf('\nconst TOOLS='));
  const fake = { createElement: tag => ({ tag, className: '', dataset: {}, children: [], append(...n) { this.children.push(...n); }, setAttribute(k, v) { this[k] = v; } }), createTextNode: t => ({ text: t }) };
  const g = { document: fake, OfficeKitApi: { url: p => p }, fetch: async () => ({}), URL, Blob, FormData, TextEncoder, TextDecoder, setTimeout, clearTimeout };
  const E = vm.runInNewContext(`${scope};OfficeKitEditorCode`, { globalThis: g, ...g, Object, JSON, Error, Number, Array, Set, Map, Promise, Math, String, RegExp, Symbol, Date, Intl, BigInt, Uint8Array, encodeURIComponent, decodeURIComponent, isNaN, parseInt, parseFloat, console });
  eq(E.markdown.renderRequest('# A'), { path: '/api/developer/markdown-renderings', body: { markdown: '# A' } });
  eq(E.markdown.tocRequest('x', 0, '2-3'), { path: '/api/developer/markdown-tocs', body: { markdown: 'x', cursor: 0, levels: '2-3' } });
  assert.equal(E.markdown.baseName('notes.md'), 'notes');
  assert.equal(E.markdown.safeLink('javascript:alert(1)'), null);
  assert.throws(() => E.markdown.expectRender({ html: '', outline: [], words: 0, reading_minutes: 0, blocks: [{ type: 'script' }] }), /invalid/);
  const nodes = E.markdown.blockNodes([{ type: 'paragraph', spans: [{ type: 'text', text: '<b>x</b>' }] }]);
  assert.equal(nodes[0].children[0].text, '<b>x</b>');
  assert.equal(E.data.parseFilter('city = London and amount > 10', ['city', 'amount']).conditions.length, 2);
  assert.equal(E.data.toDelimited([['=1+1', 'a']]), "'=1+1,a\n");
  assert.equal(E.data.MESSAGES.tooManySteps, 'A table can have up to 50 steps. Remove one to add another.');
  const req = E.pdf.buildRequest('documents', [], { ...E.markdown.pdfOptions({ title: 'Notes' }), text: '# A', sourceFormat: 'markdown' });
  assert.equal(req.endpoint, '/api/pdf/document-pdfs');
  eq(JSON.parse(req.form.get('options')), { page: 'a4', margin_mm: 20, font_size: 11, page_numbers: true, toc: false, title: 'Notes' });
});

test('the build cuts csvFormulaGuard out of officekit-results.js, and fails by name when its shape changes', async () => {
  const { csvFormulaGuardSource } = await import('../scripts/build-app-ui.mjs');
  const real = fs.readFileSync(new URL('../assets/officekit-results.js', import.meta.url), 'utf8');
  const guard = vm.runInNewContext(`${csvFormulaGuardSource(real)};csvFormulaGuard`);
  assert.equal(guard('=1+1'), "'=1+1");
  assert.equal(guard('-'), '-');
  assert.equal(guard('plain'), 'plain');
  const moved = /csvFormulaGuard.*officekit-results\.js/s;
  assert.throws(() => csvFormulaGuardSource(real.replace('function csvFormulaGuard(value) {', 'const csvFormulaGuard = value => {')), moved);
  assert.throws(() => csvFormulaGuardSource(real.replace(/function csvFormulaGuard\(value\) \{[\s\S]*?\n  \}/, 'function csvFormulaGuard(value) { return value; }')), moved);
  assert.throws(() => csvFormulaGuardSource(real.replace(/(function csvFormulaGuard\(value\) \{)/, '$1\n  }')), moved);
});
