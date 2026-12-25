// Tools batch 1 (approved UI research 2026-12-08 §1): the eight newer slice operations and the core client's split and
// protect options. Both ship in the new window: the slice whole as OfficeKitEditorCode.pdf, the client cut out of
// legacy/index.html as OfficeKitPdfCode (scripts/build-app-ui.mjs pdfClientSource). These are the 1.0.190 cases for that
// code, unchanged. The cases for the old page's picker, folded option panels and presets are in
// docs/parity/test-migration/node-pdf-files-data.md; the new window's own are in tests/app-pdf-tools-parity.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { loadToolCatalog, sliceAssetPath } from '../scripts/tool-catalog.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(repoRoot, relative), 'utf8');
const sliceSource = read(sliceAssetPath('pdf_tools'));
const html = read('legacy/index.html');
const layoutRoutes = read('officekit/routes/pdf_layout.py');

const NEW_OPERATIONS = {
  'n-up': ['pdf_n_up', '/api/pdf/n-up-layouts'],
  booklet: ['pdf_booklet', '/api/pdf/booklets'],
  'crop-margins': ['pdf_crop_margins', '/api/pdf/margin-crops'],
  interleave: ['pdf_interleave', '/api/pdf/interleavings'],
  'header-footer': ['pdf_header_footer', '/api/pdf/headers-footers'],
  bates: ['pdf_bates', '/api/pdf/bates-numberings'],
  compare: ['pdf_compare', '/api/pdf/comparisons'],
  documents: ['pdf_from_documents', '/api/pdf/document-pdfs'],
};
const SEARCH_ONLY = ['pdf_odd_even_pages', 'pdf_even_pages', 'pdf_delete_blank_pages', 'pdf_reverse_pages', 'pdf_date_stamp', 'pdf_restrict_permissions', 'pdf_inspect'];

class FakeNode {
  constructor(tag = '') {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.className = '';
    this.value = '';
    this.style = {};
    this._text = '';
  }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.children = []; }
  append(...nodes) { for (const node of nodes) this.children.push(typeof node === 'string' ? new FakeText(node) : node); }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  click() { (this.listeners.click || []).forEach(listener => listener()); }
}
class FakeText { constructor(text) { this.textContent = text; this.children = []; } }

function loadSlice({ withEvents = false } = {}) {
  const registrations = [];
  const listeners = {};
  const byId = {};
  const document = {
    byId,
    createElement: tag => new FakeNode(tag),
    createTextNode: text => new FakeText(text),
    getElementById: id => (byId[id] ||= new FakeNode('div')),
  };
  const window = {
    OfficeKitExtensions: { register: config => registrations.push(config) },
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  if (withEvents) window.addEventListener = (type, listener) => { (listeners[type] ||= []).push(listener); };
  const context = {
    window, document, console, FormData, Blob, File, Response, Headers, TextDecoder, TextEncoder, Uint8Array, URL, AbortController, Promise,
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  vm.runInNewContext(sliceSource, context, { filename: 'officekit-slice-pdf-tools.js' });
  const dispatch = (type, detail) => (listeners[type] || []).forEach(listener => listener({ type, detail }));
  return { slice: window.OfficeKitPdfSlice, registrations, document, dispatch, listeners };
}

const pdfFile = (name = 'report.pdf', size = 64) => new File([new Uint8Array(size)], name, { type: 'application/pdf', lastModified: 1 });
const optionsOf = form => JSON.parse(form.get('options'));
const response = (body, headers = {}, status = 200) => new Response(body, { status, headers });
const inspection = pages => response(JSON.stringify({ page_count: pages }), { 'content-type': 'application/json' });

function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children || []) {
    const hit = find(child, predicate);
    if (hit) return hit;
  }
  return null;
}

// ----------------------------------------------------------------------------------------------- catalogue

test('search-only IDs are in the catalogue but not browsed; the eight new tools are browsed', () => {
  const tools = new Map(loadToolCatalog().tools.map(tool => [tool.id, tool]));
  for (const id of SEARCH_ONLY) {
    assert.ok(tools.has(id), `${id} is searchable`);
    assert.equal(tools.get(id).search_only, true, `${id} is search-only`);
  }
  for (const [, [id]] of Object.entries(NEW_OPERATIONS)) {
    assert.ok(tools.has(id), `${id} is in the catalogue`);
    assert.equal(tools.get(id).search_only, undefined, `${id} is browsable`);
  }
});

test('each new operation calls its declared route, and every PDF route but Documents lives in pdf_layout.py', () => {
  const { slice } = loadSlice();
  const declared = [...layoutRoutes.matchAll(/@router\.post\("([^"]+)"/g)].map(match => match[1]);
  for (const [pdfTool, [toolId, endpoint]] of Object.entries(NEW_OPERATIONS)) {
    assert.equal(slice.isOperation(pdfTool), true);
    assert.equal(slice.toolId(pdfTool), toolId);
    if (pdfTool !== 'documents') assert.ok(declared.includes(endpoint), `${endpoint} is routed`);
  }
  assert.equal(declared.includes('/api/pdf/document-pdfs'), false, 'Documents to PDF is served by its own slice');
});

// ----------------------------------------------------------------------------------------------- requests

test('N-up, booklet and crop send the contract options', () => {
  const { slice } = loadSlice();
  const nup = slice.buildRequest('n-up', [pdfFile()]);
  assert.equal(nup.endpoint, '/api/pdf/n-up-layouts');
  assert.deepEqual({ ...optionsOf(nup.form) }, { per_sheet: 4, order: 'across', sheet: 'a4', orientation: 'auto', gap_mm: 5, borders: false, page_ranges: '' });
  assert.equal(nup.name, 'report-n-up.pdf');
  assert.deepEqual({ ...optionsOf(slice.buildRequest('booklet', [pdfFile()]).form) }, { binding: 'left', sheet: 'a4', printing: 'duplex' });
  const crop = slice.state('crop-margins');
  assert.equal(optionsOf(slice.buildRequest('crop-margins', [pdfFile()]).form).fixed_mm, undefined, 'detect mode sends no fixed margins');
  Object.assign(crop, { mode: 'fixed', top: 5, right: 6, bottom: 7, left: 8 });
  assert.deepEqual({ ...optionsOf(slice.buildRequest('crop-margins', [pdfFile()]).form).fixed_mm }, { top: 5, right: 6, bottom: 7, left: 8 });
  Object.assign(crop, { top: 201 });
  assert.throws(() => slice.buildRequest('crop-margins', [pdfFile()]), /0 to 200 mm/);
  slice.state('n-up').perSheet = 3;
  assert.throws(() => slice.buildRequest('n-up', [pdfFile()]), /2, 4, 6 or 9/);
});

test('interleave and compare send two named parts in the chosen order; compare also builds the report and page image', () => {
  const { slice } = loadSlice();
  const a = pdfFile('fronts.pdf'), b = pdfFile('backs.pdf');
  const interleave = slice.buildRequest('interleave', [a, b]);
  assert.equal(interleave.form.get('file_a').name, 'fronts.pdf');
  assert.equal(interleave.form.get('file_b').name, 'backs.pdf');
  assert.equal(interleave.name, 'interleaved.pdf');
  assert.throws(() => slice.buildRequest('interleave', [a]), /two PDFs: A, then B/);
  const compare = slice.buildRequest('compare', [a, b]);
  assert.equal(compare.form.get('old').name, 'fronts.pdf');
  assert.equal(compare.form.get('new').name, 'backs.pdf');
  assert.deepEqual({ ...optionsOf(compare.form) }, { whitespace: 'exact' });
  const report = slice.buildCompareReportRequest([a, b]);
  assert.equal(report.endpoint, '/api/pdf/comparison-reports');
  assert.equal(report.name, 'comparison-report.pdf');
  const image = slice.buildPageImageRequest([a, b], 2, 3);
  assert.equal(image.endpoint, '/api/pdf/comparisons/page-images');
  assert.deepEqual({ ...optionsOf(image.form) }, { old_page: 2, new_page: 3, dpi: 100 });
  assert.throws(() => slice.buildPageImageRequest([a, b], 0, 1), /1 to 2,000/);
});

test('two-file tasks keep the first file as Old/A, and a third file starts the pair over', () => {
  const { slice } = loadSlice();
  const first = slice.acceptFiles('compare', [], [pdfFile('old.pdf')]);
  const second = slice.acceptFiles('compare', first.files, [pdfFile('new.pdf')]);
  assert.deepEqual(Array.from(second.files, file => file.name), ['old.pdf', 'new.pdf']);
  const restart = slice.acceptFiles('compare', second.files, [pdfFile('again.pdf')]);
  assert.deepEqual(Array.from(restart.files, file => file.name), ['again.pdf']);
  assert.equal(slice.acceptFiles('interleave', [], [pdfFile('scan.png')]).error, 'Select non-empty PDF files only.');
  assert.equal(slice.acceptsBatch('compare'), true);
  assert.equal(slice.acceptsBatch('n-up'), false);
  assert.equal(slice.reordersRows('bates'), true, 'Bates files can be reordered');
  const many = Array.from({ length: 50 }, (_, index) => pdfFile(`part-${index}.pdf`));
  assert.equal(slice.acceptFiles('bates', [], many).files.length, 50);
  assert.equal(slice.acceptFiles('bates', many, [pdfFile('extra.pdf')]).error, 'Bates numbering accepts no more than 50 PDFs.');
});

test('header & footer: tokens are checked, "skip page 1" uses the page count, and the date stamp preset fills the header', async () => {
  const { slice } = loadSlice();
  const file = pdfFile('minutes.pdf');
  const options = slice.state('header-footer');
  assert.deepEqual({ ...optionsOf(slice.buildRequest('header-footer', [file]).form).footer }, { left: '', centre: 'Page {n} of {total}', right: '' });
  assert.equal(optionsOf(slice.buildRequest('header-footer', [file]).form).header, undefined, 'an empty band is left out');
  options.footer.left = 'Draft {version}';
  assert.throws(() => slice.buildRequest('header-footer', [file]), /tokens \{n\}, \{total\}, \{date\} and \{file\} only/);
  options.footer.left = '{file} · {date}';
  options.range = 'skip-first';
  assert.throws(() => slice.buildRequest('header-footer', [file]), /Reading the page count/);
  assert.equal(await slice.loadPageCounts([file], async () => inspection(12)), true);
  assert.equal(optionsOf(slice.buildRequest('header-footer', [file]).form).page_ranges, '2-12');
  assert.equal(slice.validSlot('x'.repeat(129)), false);
  assert.equal(slice.validSlot('{n}/{total}'), true);
});

test('Bates: each file shows its range in order, and the last number must fit the digits', async () => {
  const { slice } = loadSlice();
  const files = [pdfFile('a.pdf'), pdfFile('b.pdf', 65)];
  const counts = { 'a.pdf': 3, 'b.pdf': 4 };
  await slice.loadPageCounts(files, async (url, init) => inspection(counts[init.body.get('file').name]));
  const options = slice.state('bates');
  Object.assign(options, { prefix: 'X-', start: 8, digits: 2 });
  const ranges = slice.batesRanges(files, options);
  assert.deepEqual(Array.from(ranges, range => [range.first, range.last]), [[8, 10], [11, 14]]);
  assert.equal(slice.batesLabel(options, 8), 'X-08');
  const request = slice.buildRequest('bates', files);
  assert.equal(request.form.getAll('files').length, 2);
  assert.equal(request.name, 'bates-numbered.zip');
  options.digits = 1;
  assert.throws(() => slice.buildRequest('bates', files), /more digits/);
  const container = new FakeNode('div');
  options.digits = 2;
  slice.renderOptions('bates', container, { notify: () => {}, files: () => files });
  assert.match(container.textContent, /1\. a\.pdf · X-08 – X-10/);
  assert.match(container.textContent, /2\. b\.pdf · X-11 – X-14/);
});

test('Documents to PDF sends either the file or the pasted text with its format', () => {
  const { slice } = loadSlice();
  const markdown = new File(['# Hi'], 'notes.md', { type: 'text/markdown' });
  const fromFile = slice.buildRequest('documents', [markdown]);
  assert.equal(fromFile.endpoint, '/api/pdf/document-pdfs');
  assert.equal(fromFile.form.get('file').name, 'notes.md');
  assert.equal(fromFile.form.get('text'), null);
  assert.equal(fromFile.name, 'notes.pdf');
  assert.deepEqual({ ...optionsOf(fromFile.form) }, { page: 'a4', margin_mm: 20, font_size: 11, page_numbers: true, toc: false });
  assert.throws(() => slice.buildRequest('documents', []), /or paste text/);
  Object.assign(slice.state('documents'), { text: '<h1>Hi</h1>', sourceFormat: 'html' });
  const pasted = slice.buildRequest('documents', []);
  assert.equal(pasted.form.get('text'), '<h1>Hi</h1>');
  assert.equal(pasted.form.get('source_format'), 'html');
  assert.equal(pasted.name, 'document.pdf');
  assert.equal(optionsOf(pasted.form).title, undefined, 'the screen sends no title');
  // The Markdown view reuses this request with its download name as the title.
  const titled = slice.buildRequest('documents', [], { ...slice.state('documents'), text: '# Hi', sourceFormat: 'markdown', title: 'Notes' });
  assert.equal(optionsOf(titled.form).title, 'Notes');
  assert.equal(slice.acceptFiles('documents', [], [pdfFile('x.pdf')]).error, 'Choose a non-empty .md, .markdown, .txt, .html or .htm file.');
  assert.match(slice.acceptFor('documents'), /\.markdown/);
  const preview = slice.buildPreviewRequest('documents', [], slice.state('documents'), 1);
  assert.equal(preview.endpoint, '/api/pdf/document-pdfs/previews');
  assert.equal(optionsOf(preview.form).preview_page, 1);
});

// ----------------------------------------------------------------------------------------------- responses

test('booklet accepts a PDF or a ZIP, Bates only a ZIP, and the names follow the media type', async () => {
  const { slice } = loadSlice();
  const zip = new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2])]);
  const booklet = await slice.run('booklet', [pdfFile()], async () => response(zip, { 'content-type': 'application/zip', 'x-officekit-blank-pages-added': '2' }));
  assert.equal(booklet.kind, 'zip');
  assert.equal(booklet.name, 'report-booklet.zip');
  assert.equal(slice.doneLine('booklet', booklet), 'Done · fronts and backs in one ZIP · 2 blank pages added');
  assert.equal(slice.downloadLabel('booklet', booklet.name), 'Download ZIP');
  const bates = await slice.run('bates', [pdfFile()], async () => response(zip, { 'content-type': 'application/zip', 'x-officekit-last-number': '42' }));
  assert.equal(slice.doneLine('bates', bates, { ...slice.state('bates') }), 'Done · last number DOC-000042');
  await assert.rejects(slice.run('bates', [pdfFile()], async () => response(new Blob(['%PDF-1.7']), { 'content-type': 'application/pdf' })), /valid file/);
  await assert.rejects(slice.run('bates', [pdfFile()], async () => response(new Blob(['not a zip']), { 'content-type': 'application/zip' })), /valid file/);
  const sheets = await slice.run('n-up', [pdfFile()], async () => response(new Blob(['%PDF-1.7']), { 'content-type': 'application/pdf', 'x-officekit-sheet-count': '3' }));
  assert.equal(slice.doneLine('n-up', sheets), 'Done · 3 sheets');
  assert.equal(slice.downloadLabel('compare', 'comparison-report.pdf'), 'Download report');
});

// ----------------------------------------------------------------------------------------------- folded options

test('delete blank pages: found pages start ticked, unticking keeps a page, and the run button names the count', async () => {
  const { slice } = loadSlice();
  slice.coreState('delete-pages').mode = 'blank';
  const file = pdfFile('scan.pdf');
  const changed = await slice.loadBlankPages(file, async (url, init) => {
    assert.equal(url, '/api/pdf/blank-page-reports');
    assert.deepEqual({ ...optionsOf(init.body) }, { blank: 'near_white' });
    return response(JSON.stringify({ page_count: 6, blank_pages: [{ page: 2, ink_ratio: 0 }, { page: 5, ink_ratio: 0.001 }] }), { 'content-type': 'application/json' });
  });
  assert.equal(changed, true);
  assert.deepEqual(Array.from(slice.blankSelection()), [2, 5]);
  const container = new FakeNode('div');
  slice.renderDeleteMode(container, {});
  const chip = find(container, node => node.tagName === 'LABEL' && node.textContent === 'Page 5');
  const box = chip.children.find(child => child.tagName === 'INPUT');
  box.checked = false;
  box.listeners.change[0]();
  assert.deepEqual(Array.from(slice.blankSelection()), [2]);
  assert.equal(slice.deleteRunLabel(1), 'Delete 1 page');
  assert.equal(slice.deleteRunLabel(3), 'Delete 3 pages');
  assert.equal(await slice.loadBlankPages(file, async () => { throw new Error('not called'); }), false, 'the same file is read once');
});

// ----------------------------------------------------------------------------------------------- core client

const client = html.match(/\/\* PDF API CLIENT START \*\/([\s\S]*?)\/\* PDF API CLIENT END \*\//)?.[1];

function loadClient(fetchImpl) {
  const context = {
    Blob, FormData, TextEncoder, TextDecoder, atob, fetch: fetchImpl,
    officekitApiUrl: value => value,
    officekitReadApiResponse: async () => { throw new Error('refused'); },
  };
  vm.runInNewContext(client, context);
  return context;
}

function pdfBlobFile(name = 'report.pdf') {
  const value = new Blob(['%PDF'], { type: 'application/pdf' });
  Object.defineProperty(value, 'name', { value: name });
  return value;
}

test('core client: split sends parity only when odd or even, and old split callers are unchanged', async () => {
  const calls = [];
  const context = loadClient(async (url, init) => {
    calls.push(init.body);
    return { ok: true, headers: { get: name => ({ 'content-type': 'application/pdf' })[name] }, blob: async () => new Blob(['%PDF-1.7']) };
  });
  await context.officekitRunPdfTask('split', [pdfBlobFile()], { pageRanges: '', parity: 'even' });
  assert.equal(calls.at(-1).get('parity'), 'even');
  assert.equal(calls.at(-1).get('page_ranges'), '');
  await context.officekitRunPdfTask('split', [pdfBlobFile()], { pageRanges: '1-2' });
  assert.equal(calls.at(-1).get('parity'), null, 'an old caller sends no parity field');
  await assert.rejects(context.officekitRunPdfTask('split', [pdfBlobFile()], { pageRanges: '' }), /page ranges/);
  await assert.rejects(context.officekitRunPdfTask('split', [pdfBlobFile()], { pageRanges: '', parity: 'prime' }), /odd pages or even pages/);
});

test('core client: protect sends mode, owner password and permissions only for restrict and both', async () => {
  const calls = [];
  const context = loadClient(async (url, init) => {
    calls.push(init.body);
    return { ok: true, headers: { get: name => ({ 'content-type': 'application/pdf' })[name] }, blob: async () => new Blob(['%PDF-1.7']) };
  });
  await context.officekitRunPdfTask('protect', [pdfBlobFile()], { password: 'open-me' });
  assert.deepEqual([...calls.at(-1).keys()].sort(), ['file', 'password'], 'open mode is the old request');
  await context.officekitRunPdfTask('protect', [pdfBlobFile()], { mode: 'restrict', ownerPassword: 'owner-1', permissions: ['copy', 'print'] });
  assert.equal(calls.at(-1).get('password'), null);
  assert.equal(calls.at(-1).get('mode'), 'restrict');
  assert.equal(calls.at(-1).get('owner_password'), 'owner-1');
  assert.equal(calls.at(-1).get('permissions'), '["print","copy"]');
  await context.officekitRunPdfTask('protect', [pdfBlobFile()], { mode: 'both', password: 'open-me', ownerPassword: 'owner-1', permissions: [] });
  assert.equal(calls.at(-1).get('password'), 'open-me');
  await assert.rejects(context.officekitRunPdfTask('protect', [pdfBlobFile()], { mode: 'both', password: 'same', ownerPassword: 'same' }), /different owner password/);
  await assert.rejects(context.officekitRunPdfTask('protect', [pdfBlobFile()], { mode: 'restrict', ownerPassword: '' }), /owner password/);
  await assert.rejects(context.officekitRunPdfTask('protect', [pdfBlobFile()], { mode: 'restrict', ownerPassword: 'o', permissions: ['fly'] }), /Choose what readers may do/);
});

test('the new code writes no markup', () => {
  assert.doesNotMatch(sliceSource, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
});
