import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { writeAppBundle } from '../scripts/build-app-ui.mjs';
import { loadToolCatalog } from '../scripts/tool-catalog.mjs';

// The PDF tools of the new window, where the old page's tests (legacy/tests/pdf-tools-ui.mjs and
// pdf-tools-batch1-ui.mjs) checked the old page's own drawing: what the new window does in its place. The page code
// here is the real one: ui/wire/pdf.js runs whole on a stand-in page, over the bundle's own 1.0.190 PDF slice and
// client (OfficeKitEditorCode.pdf, OfficeKitPdfCode), ui/data/pdf.js, the real specs and the prototype's own tstate
// and result drawing. Only the page around it (elements, the board, the save window) is a stand-in.
const root = new URL('..', import.meta.url).pathname;
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const out = await mkdtemp(path.join(os.tmpdir(), 'officekit-pdf-parity-'));
await writeAppBundle({ root, outDir: out });
const bundle = await readFile(path.join(out, 'officekit-app.js'), 'utf8');
await rm(out, { recursive: true, force: true });
// The 1.0.190 code the bundle carries in private scopes, as tests/app-editors.test.mjs takes it.
const oldCode = bundle.slice(bundle.indexOf('const OfficeKitDevCode=(()=>{'), bundle.indexOf('\nconst TOOLS='));
assert.ok(oldCode.includes('const OfficeKitPdfCode=(()=>{') && oldCode.includes('const OfficeKitEditorCode=(()=>{'));

// A named top-level function of a prototype file, whole (they end at the first closing brace in column one).
function lift(file, name) {
  const source = read(file), at = source.indexOf(`\nfunction ${name}(`);
  assert.ok(at >= 0, `${file} has function ${name}`);
  return source.slice(at + 1, source.indexOf('\n}', at) + 2);
}
const line = (file, start) => { const found = read(file).split('\n').find(text => text.startsWith(start)); assert.ok(found, `${file} has ${start}`); return found; };

const PNG = 'iVBORw0KGgo=';
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const pdfAnswer = (headers = {}) => new Response(new Blob(['%PDF-1.7\n']), { headers: { 'content-type': 'application/pdf', ...headers } });
const pdfFile = (name = 'report.pdf', size = 64) => new File([new Uint8Array(size)], name, { type: 'application/pdf', lastModified: 1 });
const settle = async () => { for (let i = 0; i < 40; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const plain = value => JSON.parse(JSON.stringify(value));

class El {
  constructor() {
    Object.assign(this, { className: '', innerHTML: '', textContent: '', hidden: false, disabled: false, dataset: {}, style: {}, added: [], attrs: {}, kids: [], isConnected: true });
    this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
  }
  insertAdjacentHTML(where, html) { this.added.push(html); }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  removeAttribute(name) { delete this.attrs[name]; }
  replaceChildren(...nodes) { this.kids = nodes; }
  closest() { return this; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  getAnimations() { return []; }
  get firstElementChild() { return (this.first ||= new El()); }
  focus() {} select() {} remove() {} append() {} before() {} click() {} setSelectionRange() {}
}

// The page: the real PDF wiring over stand-ins. answer(url, init) is the local API.
function pdfPage(answer) {
  const els = new Map(), listeners = {}, calls = [], notes = [], saved = [], bars = [], boards = [], timers = [];
  const $ = selector => { if (!els.has(selector)) els.set(selector, new El()); return els.get(selector); };
  const page = {
    console, URL, Blob, File, FormData, Response, Headers, TextEncoder, TextDecoder, Event, AbortController, atob, btoa, crypto: globalThis.crypto, performance, structuredClone,
    setTimeout: fn => timers.push(fn), clearTimeout: id => { timers[id - 1] = null; }, requestAnimationFrame: () => 0, getComputedStyle: () => ({}), ResizeObserver: class { observe() {} disconnect() {} },
    fetch: async (url, init) => { calls.push({ url, init }); return answer(url, init, calls.length); },
    OfficeKitApi: { url: p => p }, OfficeKitData: { source: 'real' },
    document: { addEventListener: (type, listener) => { (listeners[type] ||= []).push(listener); }, createElement: () => new El(), createTextNode: text => ({ text }), getElementById: () => null, activeElement: null },
    SPECS: {}, TS: {}, OfficeKitLook: { page: () => '' }, filePic: () => '', BESPOKE: {}, FENCE: { runs: [] }, PB: {}, RM: { matches: true }, EW_UNITS: {}, PB_LEFT: '', PB_RIGHT: '', SPLIT_EVERY: 'Every few pages',
    st: { view: 'tool', spec: null, tool: null, intake: null, fromIntake: null, running: null },
    $, $$: () => [], ico: () => '', hydrate() {}, toast: text => notes.push(['toast', text]), notify: note => notes.push(['notify', note]),
    canRun: () => true, needsKey: () => false, isFree: () => true, gate: () => true, toolIcon: () => '', callOf: tool => tool.n, lockLine: () => '', paidOr: (tool, name, fn) => fn, activate() {},
    redrawInput: spec => page.bar(spec), redrawFields() {}, busyLabel: label => label, resetTool() {}, show() {}, barClick() {}, runAction() {}, deskNow() {}, desk() {}, countButtons() {},
    workRunClear: () => null, workRunDraw() {}, wkSettle() {}, splitEvery: () => [], pageWay: () => '', pageList: () => new Set(), pageText: () => '', pageCount: () => 0,
    ownBar: (text, buttons, tone) => bars.push({ text, buttons, tone }),
    resultSave: async (blob, name) => { saved.push(name); return { state: 'saved', name }; }, resultCopy: async text => { saved.push(text); },
    engineWork: () => ({ fetch: (url, init) => page.fetch(url, init), stop() { this.stopped = true; }, end() {}, now: () => null, shown: false, stopped: false, stopping: false }),
    // The page board (ui/look/board.js): which pages go, and whether the order was reversed.
    pageBoard: options => {
      const board = { options, gone: new Set(), reversed: 0, el: new El(), live: new El(), known() {}, end() {}, draw() {}, selected: () => [], canUndo: () => false, first: () => [], order: () => [],
        state: () => ({ gone: board.gone, turn: {} }), changes: () => ({ gone: board.gone.size, any: board.gone.size > 0 || board.reversed % 2 === 1, moved: 0, turned: 0 }),
        act: { set: pages => { board.gone = new Set(pages); }, reverse: () => { board.reversed += 1; }, undo() {}, reset() {}, turn() {}, out() {} } };
      boards.push(board); return board;
    },
  };
  page.window = page;
  vm.createContext(page);
  vm.runInContext(oldCode, page);
  vm.runInContext(`${line('ui/proto/core.js', 'const esc=')}\n${line('ui/proto/render.js', 'const fmtCell=')}\n${lift('ui/proto/render.js', 'tstate')}\n${lift('ui/look/plain.js', 'plainResult')}\n${lift('ui/proto/render.js', 'resultHTML')}\n${lift('ui/proto/render.js', 'bar')}
function SPEC(s){ SPECS[s.id]=s; }\n${fs.readdirSync(path.join(root, 'ui/specs')).filter(f => f.endsWith('.js')).sort().map(f => read(`ui/specs/${f}`)).join('\n')}
// Which tools are the page board, as the prototype sets them at start.
${line('ui/proto/bespoke.js', 'const CUSTOM_OVERRIDE=')}\n${line('ui/proto/main.js', 'Object.entries(CUSTOM_OVERRIDE).forEach(')}\n${line('ui/proto/parity-fix-pdfcalc.js', 'if(SPECS.pdf_delete_blank_pages) SPECS.pdf_delete_blank_pages.custom=')}
const BYID=Object.fromEntries(Object.keys(SPECS).map(id=>[id,{id,n:id}]));
function openTool(id){ st.spec=SPECS[id]; st.tool=BYID[id]; }\n${lift('ui/proto/render.js', 'paintResult')}
// Inspect PDF (the search-only way in) opens on Fonts, as the prototype sets it at start.
${line('ui/proto/parity-fix-miscfiles.js', '  tstate(SPECS.pdf_inspect||')}`, page);
  vm.runInContext(read('ui/data/pdf.js'), page);
  vm.runInContext(read('ui/wire/pdf.js'), page, { filename: 'ui/wire/pdf.js' });
  // What the page put off (a read or the new pages a moment after the file is chosen) happens now.
  const tick = async () => { for (const fn of timers.splice(0)) if (fn) fn(); await settle(); };
  // Choosing files the way the picker and a drop do.
  const choose = async (id, files) => { const ok = page.accept(page.SPECS[id], files); await settle(); return ok; };
  const open = id => { page.openTool(id); return vm.runInContext(`tstate(SPECS[${JSON.stringify(id)}])`, page); };
  const fire = (type, event) => (listeners[type] || []).forEach(listener => listener(event));
  // A click on what matches one of the page's own selectors, as the page's listeners ask for it.
  const click = attribute => fire('click', { target: { closest: selector => (selector.includes(attribute) ? new El() : null) }, preventDefault() {}, stopImmediatePropagation() {} });
  return { page, $, calls, notes, saved, bars, boards, open, fire, click, tick, choose, slice: vm.runInContext('OfficeKitEditorCode.pdf', page), PD: page.OfficeKitPdf, SPECS: page.SPECS };
}
const optionsSent = call => JSON.parse(call.init.body.get('options'));

test('every PDF tool that runs a slice operation names one the bundled slice has, and the catalogue lists it', () => {
  const { slice, PD } = pdfPage(() => { throw new Error('no network'); });
  const catalogue = new Set(loadToolCatalog().tools.map(tool => tool.id));
  const ALIAS = { pdf_inspect: 'pdf_metadata_view', pdf_date_stamp: 'pdf_header_footer' }; // a second way into the same operation
  for (const [id, key] of Object.entries(PD.SLICE)) {
    assert.ok(slice.isOperation(key), `${id} → ${key}`);
    assert.equal(slice.toolId(key), ALIAS[id] || id);
    assert.ok(catalogue.has(id), `${id} is in the catalogue`);
  }
  assert.deepEqual([...slice.operations()].sort(), [...new Set(Object.values(PD.SLICE))].sort(), 'no slice operation is left without a tool');
  for (const id of Object.keys(PD.CORE)) { assert.equal(slice.isOperation(PD.CORE[id]), false, `${id} runs the core client`); assert.ok(catalogue.has(id), id); }
});

test('Add page numbers: the result says how many of the pages were numbered, from the pages chosen and the file\'s count', async () => {
  const p = pdfPage(() => pdfAnswer({ 'x-officekit-page-count': '14' }));
  const ts = p.open('pdf_page_numbers');
  ts.files = [{ name: 'report.pdf', meta: '', file: pdfFile() }];
  ts.values.pages = '3-14';
  p.page.runAction(); await settle();
  assert.equal(ts.error, null);
  assert.equal(p.calls[0].url, '/api/pdf/page-numbers');
  assert.equal(optionsSent(p.calls[0]).page_ranges, '3-14');
  assert.equal(ts.result.title, 'report-numbered.pdf');
  assert.match(ts.result.meta, /^Page numbers added · 12 of 14 pages numbered · /);
  assert.deepEqual(p.notes.at(-1)[1].title, 'pdf_page_numbers finished');
});

test('Flatten: a signed PDF is refused until the warning is accepted, and accepting it sends the acknowledgement', async () => {
  const refusal = { detail: { code: 'signature_ack_required', message: 'Confirm the signature warning to flatten this PDF.' } };
  const p = pdfPage((url, init) => (url !== '/api/pdf/flattenings' ? json({}, 404) : optionsSent({ init }).acknowledge_signature_loss ? pdfAnswer() : json(refusal, 409)));
  const sent = () => p.calls.filter(call => call.url === '/api/pdf/flattenings').map(optionsSent);
  const ts = p.open('pdf_flatten');
  ts.files = [{ name: 'signed.pdf', meta: '', file: pdfFile('signed.pdf') }];
  p.page.runAction(); await settle();
  assert.deepEqual(sent(), [{ scope: 'all', acknowledge_signature_loss: false }], 'nothing is acknowledged for the person');
  assert.equal(ts.done, false);
  assert.equal(ts.error, 'Confirm the signature warning to flatten this PDF.');
  assert.match(p.$('.errline span').added.join(''), /data-pdf-ack>I understand the signature will no longer be valid</);
  p.click('[data-pdf-ack]'); await settle();
  assert.deepEqual(sent().at(-1), { scope: 'all', acknowledge_signature_loss: true });
  assert.equal(ts.done, true);
  assert.equal(ts.result.title, 'signed-flattened.pdf');
  // The spec says before the run that it can't be undone.
  assert.match(p.SPECS.pdf_flatten.fields.map(f => f.help || '').join(' '), /can’t be undone/);
});

test('Grayscale: a PDF that can only be rasterized offers "Rasterize instead", which switches the method', async () => {
  const p = pdfPage(() => json({ detail: { code: 'grayscale_needs_raster', message: 'Rasterize to continue.' } }, 422));
  const ts = p.open('pdf_grayscale');
  ts.files = [{ name: 'scan.pdf', meta: '', file: pdfFile('scan.pdf') }];
  p.page.runAction(); await settle();
  assert.equal(ts.error, 'Rasterize to continue.');
  assert.match(p.$('.errline span').added.join(''), /data-pdf-raster>Rasterize instead</);
  p.click('[data-pdf-raster]');
  assert.equal(ts.values.method, 'Rasterize pages');
  assert.equal(ts.error, null);
  // A refusal with no such way out gets no link.
  const q = pdfPage(() => json({ detail: { code: 'pdf_refused', message: 'The PDF could not be processed.' } }, 422));
  const other = q.open('pdf_rotate_pages');
  other.files = [{ name: 'a.pdf', meta: '', file: pdfFile('a.pdf') }];
  q.page.runAction(); await settle();
  assert.equal(other.error, 'The PDF could not be processed.');
  assert.equal(q.$('.errline span').added.length, 0);
  // The refusal is drawn in the server's own words, as text. It is a plain line, not an alert: "Report bug" is added
  // beside alerts only (ui/proto/parity-fix-app.js), so a refusal the person can correct offers none.
  assert.match(q.$('#tresult').innerHTML, /^<div class="errline"><span>The PDF could not be processed\.<\/span><\/div>$/);
});

const REPORT = {
  pdf_version: '1.7', page_count: 2, encrypted: true, truncated: false, annotations: 0, other_count: 0, dates: {},
  docinfo: [{ key: 'Title', label: 'Title', standard: true, present: true, value: 'Board pack', truncated: false }, { key: 'Subject', label: 'Subject', standard: true, present: false, value: null, truncated: false }],
  xmp: { present: false, entries: [] }, page_sizes: [{ count: 2, width_pt: 612, height_pt: 792, rotate: 0 }],
  forms: { fields: 0, signature_fields: 0, signed: false, xfa: false },
  fonts: [{ name: 'ABCDEF+NotoSans', subtype: 'TrueType', embedded: true, subset: true, pages: '1-2' }], fonts_truncated: false,
  attachments: [{ name: 'invoice.xlsx', size: 2048 }], javascript: true,
  permissions: { print: true, copy: false, edit: false, annotate: true },
};

test('Inspect PDF: Document, Pages, Fonts, Attachments and Security each show the report\'s own values; what is absent says so', async () => {
  const p = pdfPage(() => json(REPORT));
  const ts = p.open('pdf_metadata_view');
  await p.choose('pdf_metadata_view', [pdfFile('pack.pdf')]);
  assert.equal(p.calls.length, 0);
  await p.tick(); // it is read without a press of the button
  assert.equal(p.calls[0].url, '/api/pdf/inspections');
  assert.equal(ts.done, true);
  const tab = name => { ts.tab = name; return plain(p.SPECS.pdf_metadata_view.compute()); };
  const doc = tab('Document');
  assert.deepEqual(doc.sections[0].items, [['Title', 'Board pack'], ['Subject', 'Not set']]);
  assert.deepEqual(doc.sections[1].items, [['', 'None.']], 'no XMP packet is said, not hidden');
  assert.deepEqual(tab('Pages').sections[0].items.slice(0, 3), [['Pages', '2'], ['PDF version', '1.7'], ['Page sizes', '2 × 216 × 279 mm']]);
  assert.deepEqual(tab('Fonts').sections[0].items, [['ABCDEF+NotoSans', 'TrueType · embedded subset · pages 1-2']]);
  const files = tab('Attachments');
  assert.deepEqual(files.sections[0].items, [['invoice.xlsx', '2.0 KB']]);
  assert.match(files.note, /listed by name and size only\. OfficeKit never opens them\./);
  assert.deepEqual(tab('Security').sections[0].items, [['Encrypted', 'Yes'], ['Printing', 'allowed'], ['Copying text', 'not allowed'], ['Editing', 'not allowed'], ['Comments & forms', 'allowed'], ['JavaScript present', 'Yes']]);
  // Copy takes the slice's plain-text report, every section at once.
  assert.match(ts.out.copy, /Fonts\nABCDEF\+NotoSans · TrueType · embedded subset · pages 1-2/);
  assert.match(ts.out.copy, /Attachments\ninvoice\.xlsx · 2 KB/);
  // A report with the wrong shape is refused, not drawn.
  const bad = pdfPage(() => json({ ...REPORT, attachments: [{ name: 1 }] }));
  const refused = bad.open('pdf_inspect');
  await bad.choose('pdf_inspect', [pdfFile('pack.pdf')]); await bad.tick();
  assert.equal(refused.done, false);
  assert.match(refused.error, /valid report/);
});

test('Inspect PDF: Copy puts the plain-text report on the clipboard, and says so when the clipboard refuses', async () => {
  const p = pdfPage(() => json(REPORT));
  p.open('pdf_metadata_view');
  await p.choose('pdf_metadata_view', [pdfFile('pack.pdf')]); await p.tick();
  await p.page.barClick('b-copy');
  assert.match(p.saved.at(-1), /^[^<]*Title: Board pack[^<]*$/, 'plain text, with the report in it');
  assert.equal(p.saved.at(-1), p.slice.reportText(REPORT));
  assert.deepEqual([p.$('#status').className, p.$('#status').innerHTML], ['status ok', 'Report copied.']);
  assert.deepEqual(p.notes.at(-1), ['toast', 'Copied']);
  const copied = p.saved.length, told = p.notes.length;
  p.page.resultCopy = async () => { throw new Error('Clipboard access failed. Select the report text to copy it.'); };
  await p.page.barClick('b-copy');
  assert.deepEqual([p.$('#status').className, p.$('#status').innerHTML], ['status bad', 'Clipboard access failed. Select the report text to copy it.']);
  assert.deepEqual([p.saved.length, p.notes.length], [copied, told], 'nothing is said to be copied');
});

test('Inspect PDF: a hostile title or XMP value is drawn as text, never as markup', async () => {
  const hostile = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const report = { ...REPORT, docinfo: [{ key: 'Title', label: 'Title', standard: true, present: true, value: hostile, truncated: false }], xmp: { present: true, entries: [{ name: 'dc:title', value: hostile, truncated: false }] },
    fonts: [{ name: hostile, subtype: 'TrueType', embedded: false, subset: false, pages: '1' }], attachments: [{ name: hostile, size: 1 }] };
  const p = pdfPage(() => json(report));
  const ts = p.open('pdf_metadata_view');
  await p.choose('pdf_metadata_view', [pdfFile('pack.pdf')]); await p.tick();
  assert.equal(ts.done, true);
  for (const name of ['Document', 'Fonts', 'Attachments']) {
    ts.tab = name; ts.result = p.SPECS.pdf_metadata_view.compute(); p.page.paintResult(p.SPECS.pdf_metadata_view);
    const html = p.$('#tresult').innerHTML;
    assert.ok(html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&lt;script&gt;alert(2)&lt;/script&gt;'), `${name} shows it as text`);
    assert.doesNotMatch(html, /<img|<script/, `${name} draws no element from it`);
  }
});

const COMPARISON = {
  equal: false, old_pages: 2, new_pages: 3, spans_omitted: false, stats: { changed_pages: 2, lines_added: 1, lines_removed: 1 },
  pages: [
    { old_page: 1, new_page: 1, status: 'same', rows: [] },
    { old_page: 2, new_page: 2, status: 'changed', rows: [{ op: 'equal', left: 'Intro', right: 'Intro' }, { op: 'change', left: 'Total 10', right: 'Total 12' }] },
    { old_page: null, new_page: 3, status: 'added', rows: [] },
  ],
};

test('Compare PDFs: the comparison draws the changed lines, Copy takes the plain-text report and Download the highlighted PDF', async () => {
  const p = pdfPage(url => (url.endsWith('/comparisons') ? json(COMPARISON) : pdfAnswer()));
  const ts = p.open('pdf_compare');
  const pair = [pdfFile('v1.pdf'), pdfFile('v2.pdf', 65)];
  await p.choose('pdf_compare', pair); await p.tick();
  assert.deepEqual(p.calls.slice(0, 2).map(call => call.url), ['/api/pdf/comparisons', '/api/pdf/comparison-reports']);
  assert.equal(p.calls[0].init.body.get('old').name, 'v1.pdf');
  assert.equal(p.calls[0].init.body.get('new').name, 'v2.pdf');
  assert.equal(ts.out.name, 'comparison-report.pdf');
  assert.equal(ts.result.kind, 'diff');
  assert.equal(ts.result.title, '1 page changed · 1 page added · 1 line added · 1 line removed');
  assert.deepEqual(plain(ts.result.lines), [[' ', 'Page 2 changed'], ['-', 'Total 10'], ['+', 'Total 12'], [' ', 'New page 3 added']]);
  assert.match(ts.out.copy, /Page 2 changed\n- Total 10\n\+ Total 12/);
  assert.match(ts.out.copy, /New page 3 added/);
  assert.deepEqual([ts.result.copy, ts.result.download], [true, true]);

  const same = pdfPage(url => (url.endsWith('/comparisons') ? json({ ...COMPARISON, equal: true, stats: { changed_pages: 0, lines_added: 0, lines_removed: 0 }, pages: [COMPARISON.pages[0]] }) : pdfAnswer()));
  const equal = same.open('pdf_compare');
  await same.choose('pdf_compare', pair); await same.tick();
  assert.equal(equal.result.title, 'No text changes');
  assert.deepEqual(plain(equal.result.lines), []);

  const wrong = pdfPage(() => json({ ...COMPARISON, pages: [{ status: 'moved', rows: [] }] }));
  const refused = wrong.open('pdf_compare');
  await wrong.choose('pdf_compare', pair); await wrong.tick();
  assert.equal(refused.done, false);
  assert.match(refused.error, /valid comparison/);
  assert.equal(wrong.calls.length, 1, 'no report is asked for a comparison that was refused');
});

test('Compare PDFs › Visual: the answer for an earlier pair of pages never replaces the pair asked for last', async () => {
  const waiting = [];
  const p = pdfPage(() => new Promise(resolve => waiting.push(resolve)));
  const ts = p.open('pdf_compare');
  ts.files = [{ name: 'old.pdf', meta: '', file: pdfFile('old.pdf') }, { name: 'new.pdf', meta: '', file: pdfFile('new.pdf', 65) }];
  const host = p.$('.pdf-vis');
  ts.tab = 'Visual';
  const image = () => new Response(new Blob([new Uint8Array([137, 80, 78, 71])]), { headers: { 'content-type': 'image/png' } });
  Object.assign(ts, { pcOld: 1, pcNew: 1 });
  p.page.bar(p.SPECS.pdf_compare);
  Object.assign(ts, { pcOld: 2, pcNew: 2 });
  p.page.bar(p.SPECS.pdf_compare);
  await settle();
  assert.deepEqual(p.calls.map(call => [call.url, optionsSent(call)]), [['/api/pdf/comparisons/page-images', { old_page: 1, new_page: 1, dpi: 100 }], ['/api/pdf/comparisons/page-images', { old_page: 2, new_page: 2, dpi: 100 }]]);
  waiting[1](image()); await settle();
  assert.equal(host.kids[0].alt, 'Old page 2 · new page 2');
  waiting[0](image()); await settle();
  assert.equal(host.kids.length, 1);
  assert.equal(host.kids[0].alt, 'Old page 2 · new page 2', 'the late answer for pages 1 and 1 is dropped');
});

test('files in order: ⌥↑ and ⌥↓ move a row of a tool that takes several files, and only with ⌥', () => {
  const p = pdfPage(() => { throw new Error('no network'); });
  const ts = p.open('pdf_from_images');
  const names = () => ts.files.map(row => row.name);
  ts.files = ['a.png', 'b.png', 'c.png'].map(name => ({ name, meta: '', file: new File([new Uint8Array(8)], name, { type: 'image/png' }) }));
  let prevented = 0;
  const press = (key, row, altKey = true) => p.fire('keydown', { key, altKey, preventDefault: () => { prevented += 1; }, target: { closest: () => ({ dataset: { i: String(row) } }) } });
  press('ArrowDown', 0);
  assert.deepEqual(names(), ['b.png', 'a.png', 'c.png']);
  assert.equal(prevented, 1, 'the arrow key does not also scroll the page');
  press('ArrowDown', 0, false);
  press('Enter', 0);
  assert.deepEqual(names(), ['b.png', 'a.png', 'c.png'], 'no ⌥, no move');
  press('ArrowUp', 0);
  press('ArrowDown', 2);
  assert.deepEqual(names(), ['b.png', 'a.png', 'c.png'], 'the first row cannot move up, nor the last down');
  press('ArrowUp', 2);
  assert.deepEqual(names(), ['b.png', 'c.png', 'a.png']);
  // Merge, Interleave, Compare and Bates take several files too; a one-file tool has no rows to move.
  for (const id of ['pdf_merge', 'pdf_interleave', 'pdf_compare', 'pdf_bates']) {
    const other = p.open(id);
    other.files = [{ name: 'x.pdf' }, { name: 'y.pdf' }];
    press('ArrowDown', 0);
    assert.deepEqual(other.files.map(row => row.name), ['y.pdf', 'x.pdf'], id);
  }
  const one = p.open('pdf_rotate_pages');
  one.files = [{ name: 'x.pdf' }, { name: 'y.pdf' }];
  press('ArrowDown', 0);
  assert.deepEqual(one.files.map(row => row.name), ['x.pdf', 'y.pdf']);
});

test('the search-only PDF tools open the shared page already set: odd, even, the date, restrict only', () => {
  const p = pdfPage(() => { throw new Error('no network'); });
  const values = id => p.open(id).values;
  assert.deepEqual(plain(p.PD.coreRequest('pdf_odd_even_pages', values('pdf_odd_even_pages'))), { task: 'split', options: { parity: 'odd', pageRanges: '' } });
  assert.deepEqual(plain(p.PD.coreRequest('pdf_even_pages', values('pdf_even_pages'))), { task: 'split', options: { parity: 'even', pageRanges: '' } });
  const stamp = p.PD.sliceOptions('pdf_date_stamp', values('pdf_date_stamp'));
  assert.equal(stamp.band, 'header');
  assert.equal(stamp.header.right, '{date}');
  assert.deepEqual(plain(p.PD.sliceOptions('pdf_header_footer', values('pdf_header_footer')).header), { left: '', centre: '', right: '' }, 'Header & footer itself starts without the date');
  // Restrict permissions is Protect opened on Restrict only: its own fields, the owner password and printing not yet allowed.
  const restrict = values('pdf_restrict_permissions');
  assert.equal(restrict.mode, 'Restrict only');
  assert.equal(p.PD.protectProblem(restrict), 'Enter an owner password.');
  assert.deepEqual(plain(p.PD.coreRequest('pdf_restrict_permissions', { ...restrict, owner: 'own-1', ownerConfirm: 'own-1' })), { task: 'protect', options: { mode: 'restrict', password: '', ownerPassword: 'own-1', permissions: [] } });
  assert.equal(values('pdf_protect').mode, 'Password to open');
  // Inspect PDF opens on its fonts; the same report opened as "What this PDF says about itself" starts on the document.
  assert.equal(p.open('pdf_inspect').tab, 'Fonts');
  assert.equal(p.open('pdf_metadata_view').tab, 'Document');
  assert.deepEqual(plain(p.PD.protectValues({ ...values('pdf_protect'), mode: 'Restrict only' }).permissions), ['print'], 'Protect allows printing until told otherwise');
});

test('Protect: restricting asks for an owner password of its own, says that limits alone are weak, and Both confirms the password to open', () => {
  const { SPECS, PD } = pdfPage(() => { throw new Error('no network'); });
  const field = id => SPECS.pdf_protect.fields.find(f => f.id === id);
  assert.equal(field('confirm').label, 'Confirm new PDF password');
  assert.equal(field('confirmBoth').label, 'Confirm password to open');
  assert.deepEqual(plain(field('confirmBoth').showIf), { field: 'mode', is: 'Both' });
  const limits = SPECS.pdf_protect.fields.filter(f => /^allow/.test(f.id));
  assert.deepEqual(plain(limits.map(f => f.label)), ['Allow: Printing', 'Allow: Copying text', 'Allow: Editing', 'Allow: Comments & forms']);
  assert.match(limits.map(f => f.help || '').join(' '), /Restrictions alone are not strong protection/);
  for (const f of limits) assert.equal([].concat(f.showIf.is).includes('Password to open'), false, `${f.id} is not asked for a password to open`);
  // Each mode names its first problem, and no message carries a password.
  const secret = 'own-1-secret';
  const problems = [
    PD.protectProblem({ mode: 'Restrict only' }),
    PD.protectProblem({ mode: 'Restrict only', owner: secret, ownerConfirm: 'other' }),
    PD.protectProblem({ mode: 'Both', passwordBoth: secret, confirmBoth: secret, ownerBoth: secret, ownerConfirmBoth: secret }),
  ];
  assert.deepEqual(problems, ['Enter an owner password.', 'Owner passwords do not match.', 'Use a different owner password from the password to open.']);
  for (const text of problems) assert.equal(text.includes(secret), false);
  assert.equal(PD.protectProblem({ mode: 'Restrict only', owner: secret, ownerConfirm: secret }), '');
});

const thumbnails = count => (url, init) => {
  if (url === '/api/pdf/page-thumbnails') return json({ page_count: count, pages: init.body.get('page_numbers').split(',').map(n => ({ page_number: +n, width_points: 595, height_points: 842, data_base64: PNG })) });
  throw new Error(`unexpected ${url}`);
};

test('Reverse pages opens a PDF with its pages already in reverse; Reorder pages leaves them as they are', async () => {
  for (const [id, reversed] of [['pdf_reverse_pages', 1], ['pdf_reorder_pages', 0]]) {
    const p = pdfPage(thumbnails(3));
    p.open(id);
    assert.equal(p.page.accept(p.SPECS[id], [pdfFile('scan.pdf')]), true);
    await settle();
    assert.equal(p.boards.length, 1, id);
    assert.equal(p.boards[0].options.mode, 'arrange');
    assert.equal(p.boards[0].reversed, reversed, id);
  }
});

test('Delete blank pages: the blank pages found are marked to go, the button counts them, and a PDF of only blank pages keeps its pages', async () => {
  const report = blank => (url, init) => (url === '/api/pdf/blank-page-reports' ? json({ page_count: 6, blank_pages: blank.map(page => ({ page, ink_ratio: 0 })) }) : thumbnails(6)(url, init));
  const p = pdfPage(report([2, 5]));
  p.open('pdf_delete_blank_pages');
  p.page.BESPOKE['pdf-pages'](p.SPECS.pdf_delete_blank_pages, new El(), { id: 'pdf_delete_blank_pages', n: 'Delete blank pages' });
  p.page.accept(p.SPECS.pdf_delete_blank_pages, [pdfFile('scan.pdf')]);
  await settle();
  const sent = p.calls.find(call => call.url === '/api/pdf/blank-page-reports');
  assert.deepEqual(optionsSent(sent), { blank: 'near_white' });
  assert.deepEqual([...p.boards[0].gone], [2, 5]);
  assert.equal(p.boards[0].options.mode, 'mark');
  assert.deepEqual([p.bars.at(-1).text, p.bars.at(-1).buttons[0].l, !!p.bars.at(-1).buttons[0].dis], ['4 pages will stay.', 'Delete 2 pages', false]);
  assert.match(p.$('#v-tool .pb-line').innerHTML, /^2 blank pages found: .*Press a page to keep it\.$/);

  // Delete pages itself starts on the pages the person chooses: nothing is looked for, nothing is marked.
  const byHand = pdfPage(report([2, 5]));
  byHand.open('pdf_delete_pages');
  byHand.page.BESPOKE['pdf-pages'](byHand.SPECS.pdf_delete_pages, new El(), { id: 'pdf_delete_pages', n: 'Delete pages' });
  byHand.page.accept(byHand.SPECS.pdf_delete_pages, [pdfFile('scan.pdf')]);
  await settle();
  assert.equal(byHand.calls.some(call => call.url === '/api/pdf/blank-page-reports'), false);
  assert.equal(byHand.boards[0].gone.size, 0);

  // Every page blank: none can be deleted until one is kept.
  const all = pdfPage(report([1, 2, 3, 4, 5, 6]));
  all.open('pdf_delete_blank_pages');
  all.page.BESPOKE['pdf-pages'](all.SPECS.pdf_delete_blank_pages, new El(), { id: 'pdf_delete_blank_pages', n: 'Delete blank pages' });
  all.page.accept(all.SPECS.pdf_delete_blank_pages, [pdfFile('empty.pdf')]);
  await settle();
  assert.deepEqual([all.bars.at(-1).text, !!all.bars.at(-1).buttons[0].dis], ['Keep at least one page.', true]);
});

test('Bates numbering: each file\'s first and last number is listed in order, and a last number too long for the digits is said', async () => {
  const counts = { 'a.pdf': 3, 'b.pdf': 4 };
  const p = pdfPage((url, init) => json({ ...REPORT, page_count: counts[init.body.get('file').name] }));
  const ts = p.open('pdf_bates');
  assert.equal(p.page.accept(p.SPECS.pdf_bates, [pdfFile('a.pdf'), pdfFile('b.pdf', 65)]), true);
  await settle();
  assert.deepEqual(plain(ts.files.map(row => row.meta)), ['3 pages · 64 bytes', '4 pages · 65 bytes'], 'the page counts come from the files themselves');
  Object.assign(ts.values, { prefix: 'X-', start: '8', digits: '2' });
  vm.runInContext(`const ftype=()=>'pdf';\n${line('ui/proto/parity-fix-pdfcalc.js', 'const pagesOf=')}\n${lift('ui/proto/parity-fix-pdfcalc.js', 'previewHTML')}`, p.page);
  const text = html => html.replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
  const list = text(p.page.previewHTML(p.SPECS.pdf_bates, ts));
  assert.ok(list.includes('|1. a.pdf|X-08 – X-10|'), list);
  assert.ok(list.includes('|2. b.pdf|X-11 – X-14|'), list);
  assert.doesNotMatch(list, /more digits/);
  ts.values.digits = '1';
  assert.match(text(p.page.previewHTML(p.SPECS.pdf_bates, ts)), /The last number needs more digits than chosen\. Increase the digits\./);
  // …and the run is refused with the slice's own words before anything is sent.
  const before = p.calls.length;
  p.page.runAction(); await settle();
  assert.match(ts.pdfMsg, /more digits/);
  assert.equal(p.calls.length, before);
});

test('Crop margins says before the run that the hidden content stays in the file', () => {
  const { SPECS } = pdfPage(() => { throw new Error('no network'); });
  assert.match(SPECS.pdf_crop_margins.fields.map(f => f.help || '').join(' '), /the hidden content stays in the file\. To remove content, use Redact in the PDF editor\./);
});
