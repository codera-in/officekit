// Tools batch 1, PDF workbench UI (approved UI research 2026-12-08 §1): the regrouped picker, the eight new
// slice operations, the folded options on Split, Delete, Reorder and Protect, Inspect tabs and launcher presets.
// The slice runs against a small fake DOM; index.html pieces are read by name. No browser is started.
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
const html = read('index.html');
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

// Every visible BUTTON counts except in-text links and tabs (AGENTS.md Button Limit).
function bodyButtons(node, found = []) {
  for (const child of node.children || []) {
    if (child.tagName === 'BUTTON' && !String(child.className).split(' ').includes('pdf-slice-link') && child.attributes?.role !== 'tab') found.push(child);
    bodyButtons(child, found);
  }
  return found;
}
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children || []) {
    const hit = find(child, predicate);
    if (hit) return hit;
  }
  return null;
}
const byText = (node, tag, text) => find(node, child => child.tagName === tag && child.textContent === text);

// ----------------------------------------------------------------------------------------------- picker

test('the PDF picker lists 28 entries in the six approved groups, in the approved order', () => {
  const nav = html.slice(html.indexOf('<div class="pdf-nav-wide space-y-2">'), html.indexOf('<div class="pdf-compact-wrap">'));
  const groups = [...nav.matchAll(/<details class="pdf-grp" data-pdf-group="([a-z]+)"[^>]*>\s*<summary>([^<]+)<span class="pdf-grp-count">(\d+)<\/span><\/summary>([\s\S]*?)<\/details>/g)]
    .map(([, id, title, count, body]) => ({ id, title, count: Number(count), tools: [...body.matchAll(/data-pdf-tool="([^"]+)"/g)].map(match => match[1]) }));
  assert.deepEqual(groups.map(group => group.title), ['Combine &amp; split', 'Pages', 'Stamps', 'Edit &amp; optimize', 'Convert &amp; extract', 'Compare, security &amp; info']);
  assert.deepEqual(groups.map(group => group.tools), [
    ['merge', 'split', 'interleave', 'images-to-pdf'],
    ['delete-pages', 'reorder-pages', 'rotate', 'resize-pages', 'crop-margins', 'n-up', 'booklet'],
    ['page-numbers', 'header-footer', 'bates', 'watermark'],
    ['grayscale', 'flatten', 'compress'],
    ['documents', 'images', 'text', 'tables', 'statement'],
    ['compare', 'protect', 'unlock', 'metadata-view', 'metadata'],
  ]);
  for (const group of groups) assert.equal(group.count, group.tools.length, `${group.id} count badge`);
  assert.equal(groups.flatMap(group => group.tools).length, 28);
  assert.match(nav, /data-pdf-tool="metadata-view"[^>]*>.*Inspect PDF<\/button>/, 'Inspect PDF keeps the pdf_metadata_view tool');
  assert.match(nav, /data-pdf-tool="documents"[^>]*>.*Documents to PDF<\/button>/);
  // The compact menu clones every group of the wide picker, so it lists the same six groups.
  assert.match(html, /for \(const group of document\.querySelectorAll\('\.pdf-nav-wide details\.pdf-grp'\)\)/);
});

test('every picker entry has a copy entry, and Inspect PDF keeps its ID with the new title', () => {
  const nav = html.slice(html.indexOf('<div class="pdf-nav-wide space-y-2">'), html.indexOf('<div class="pdf-compact-wrap">'));
  for (const [, tool] of nav.matchAll(/data-pdf-tool="([^"]+)"/g)) {
    assert.match(html, new RegExp(`\\n\\s+['"]?${tool.replace('-', '\\-')}['"]?: \\{ id: '`), `${tool} has a PDF_TOOL_COPY entry`);
  }
  assert.match(html, /'metadata-view': \{ id: 'pdf_metadata_view', title: 'Inspect PDF'/);
  for (const [pdfTool, [toolId]] of Object.entries(NEW_OPERATIONS)) {
    assert.match(html, new RegExp(`['"]?${pdfTool}['"]?: \\{ id: '${toolId}'`), `${pdfTool} copy entry`);
  }
});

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

test('Compare Visual: a newer page image request aborts the previous one, which never shows', async () => {
  const { slice } = loadSlice();
  const files = [pdfFile('old.pdf'), pdfFile('new.pdf')];
  const signals = [];
  const pending = [];
  const fetchImpl = (url, init) => new Promise((resolve, reject) => {
    signals.push(init.signal);
    init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    pending.push(resolve);
  });
  const host = new FakeNode('div');
  const first = slice.loadPageImage(files, 1, 1, host, fetchImpl);
  const second = slice.loadPageImage(files, 2, 2, host, fetchImpl);
  assert.equal(signals[0].aborted, true, 'the first request is aborted');
  assert.equal(signals[1].aborted, false);
  await first;
  assert.match(host.textContent, /Rendering the pages/, 'the aborted request changes nothing on screen');
  pending[1]({ ok: true, headers: { get: () => 'image/png' }, blob: async () => new Blob([new Uint8Array([137, 80, 78, 71])]) });
  await second;
  assert.match(host.textContent, /Old page 2 · new page 2/);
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

test('typed refusals keep their code and fixed copy, and batch 1 input refusals file no bug report', async () => {
  const { slice, document } = loadSlice();
  const refusal = response(JSON.stringify({ detail: { code: 'crop_empty', message: 'The crop would leave less than half an inch of the page. Use smaller margins.' } }), { 'content-type': 'application/json' }, 422);
  const statuses = [];
  const shell = {
    tool: 'crop-margins', files: [pdfFile()], fetch: async () => refusal, url: value => value,
    busy() {}, clearOutput() {}, refresh() {}, rerender() {}, status: (text, isError, reportBug) => statuses.push({ text, isError, reportBug }),
  };
  await slice.runWorkbench(shell);
  assert.equal(statuses.at(-1).text, 'The crop would leave less than half an inch of the page. Use smaller margins.');
  assert.equal(statuses.at(-1).reportBug, false);
  assert.equal(document.byId['pdf-slice-message'].children[0].attributes['data-officekit-no-bug-report'], '');
});

test('compare: the comparison is validated, rendered with tabs and page links, and copied as plain text', async () => {
  const { slice } = loadSlice();
  const report = {
    equal: false, old_pages: 2, new_pages: 3, spans_omitted: false,
    stats: { changed_pages: 1, lines_added: 1, lines_removed: 1 },
    pages: [
      { old_page: 1, new_page: 1, status: 'same', rows: [] },
      { old_page: 2, new_page: 2, status: 'changed', rows: [{ op: 'equal', left: 'Intro', right: 'Intro' }, { op: 'change', left: 'Total 10', right: 'Total 12' }] },
      { old_page: null, new_page: 3, status: 'added', rows: [] },
    ],
  };
  const host = new FakeNode('div');
  slice.renderJsonReport(slice.parseComparison(report), host, {});
  assert.match(host.textContent, /1 page changed · 1 lines added · 1 lines removed/);
  assert.ok(byText(host, 'BUTTON', 'Text changes'), 'Text changes tab');
  assert.ok(byText(host, 'BUTTON', 'Visual'), 'Visual tab');
  assert.match(host.textContent, /− Total 10/);
  assert.match(host.textContent, /\+ Total 12/);
  assert.equal(bodyButtons(host).length, 0, 'tabs and page links are not counted buttons');
  byText(host, 'BUTTON', 'Page 3').click();
  assert.match(host.textContent, /This page is only in the new PDF/);
  assert.throws(() => slice.parseComparison({ ...report, pages: [{ status: 'moved', rows: [] }] }), /valid comparison/);
  let copied = '';
  await slice.copyReport(report, { writeText: async text => { copied = text; } });
  assert.match(copied, /Page 2 changed\n- Total 10\n\+ Total 12/);
  assert.match(copied, /New page 3 added/);
  assert.deepEqual(Array.from(slice.dockFor('compare', 'result')), ['copy', 'download']);
});

test('compare run: the JSON drives the report view and the highlighted PDF becomes the download', async () => {
  const { slice, document } = loadSlice();
  const report = { equal: true, old_pages: 1, new_pages: 1, spans_omitted: false, stats: { changed_pages: 0, lines_added: 0, lines_removed: 0 }, pages: [{ old_page: 1, new_page: 1, status: 'same', rows: [] }] };
  const calls = [];
  const log = { output: null, phases: [], status: [] };
  const shell = {
    tool: 'compare', files: [pdfFile('v1.pdf'), pdfFile('v2.pdf')], url: value => value,
    fetch: async url => {
      calls.push(url);
      return url.endsWith('/comparisons') ? response(JSON.stringify(report), { 'content-type': 'application/json' }) : response(new Blob(['%PDF-1.7']), { 'content-type': 'application/pdf' });
    },
    busy() {}, clearOutput() {}, refresh() {}, rerender() {}, report() {},
    status: text => log.status.push(text), phase: value => log.phases.push(value), setOutput: (blob, name) => { log.output = name; },
  };
  await slice.runWorkbench(shell);
  assert.deepEqual(calls, ['/api/pdf/comparisons', '/api/pdf/comparison-reports']);
  assert.equal(log.output, 'comparison-report.pdf');
  assert.equal(log.status.at(-1), 'Done · no text changes');
  assert.match(document.byId['pdf-slice-report'].textContent, /No text changes between the two PDFs/);
});

// ----------------------------------------------------------------------------------------------- previews and plans

test('interleave order, booklet padding and N-up cells follow the engine rules', () => {
  const { slice } = loadSlice();
  assert.deepEqual(Array.from(slice.interleaveOrder(3, 2, false, 'append')), ['A1', 'B1', 'A2', 'B2', 'A3']);
  assert.deepEqual(Array.from(slice.interleaveOrder(3, 2, true, 'stop')), ['A1', 'B2', 'A2', 'B1']);
  const plan = slice.bookletPlan(5, 'left');
  assert.equal(plan.blanks, 3);
  assert.deepEqual(Array.from(plan.sheets[0].front), [null, 1]);
  assert.deepEqual(Array.from(plan.sheets[0].back), [2, null]);
  assert.deepEqual(Array.from(slice.bookletPlan(4, 'right').sheets[0].front), [1, 4]);
  assert.deepEqual(Array.from(slice.nupSheets(4, 4, 'across')[0].cells), [1, 2, 3, 4]);
  assert.deepEqual(Array.from(slice.nupSheets(6, 6, 'down')[0].cells), [1, 3, 5, 2, 4, 6]);
});

test('the booklet and interleave screens state the padding and the output order once the counts are known', async () => {
  const { slice } = loadSlice();
  const file = pdfFile('zine.pdf');
  await slice.loadPageCounts([file], async () => inspection(10));
  const booklet = new FakeNode('div');
  slice.renderOptions('booklet', booklet, { notify: () => {}, files: () => [file] });
  assert.match(booklet.textContent, /10 pages → 3 sheets, printed on both sides · 2 blank pages added to make a multiple of 4/);
  const [a, b] = [pdfFile('a.pdf', 10), pdfFile('b.pdf', 11)];
  await slice.loadPageCounts([a, b], async (url, init) => inspection(init.body.get('file').name === 'a.pdf' ? 2 : 3));
  const interleave = new FakeNode('div');
  slice.state('interleave').reverseB = true;
  slice.renderOptions('interleave', interleave, { notify: () => {}, files: () => [a, b] });
  assert.match(interleave.textContent, /Output order: A1, B3, A2, B2, B1 · 5 pages/);
});

test('crop margins says hidden content stays in the file and shows the detected area', () => {
  const { slice } = loadSlice();
  const file = pdfFile('scan.pdf');
  Object.assign(slice.state('crop-margins'), { boxesKey: `${file.name}:${file.size}:${file.lastModified}`, boxes: { pages: [], union_box: { x0: 0, y0: 0, x1: 144, y1: 72 } } });
  const container = new FakeNode('div');
  slice.renderOptions('crop-margins', container, { notify: () => {}, files: () => [file] });
  assert.match(container.textContent, /hidden content stays in the file\. To remove content, use Redact in the PDF editor/);
  assert.match(container.textContent, /Content found: 51 × 25 mm/);
});

// ----------------------------------------------------------------------------------------------- button limit

test('button limit: every new screen shows at most 3 buttons, idle and after a result', () => {
  for (const key of Object.keys(NEW_OPERATIONS)) {
    const { slice } = loadSlice();
    const container = new FakeNode('div');
    slice.renderOptions(key, container, { notify: () => {}, files: () => [pdfFile('a.pdf'), pdfFile('b.pdf')] });
    for (const phase of ['idle', 'result']) {
      const count = bodyButtons(container).length + slice.dockFor(key, phase).length;
      assert.ok(count <= 3, `${key} ${phase}: ${count} buttons`);
    }
  }
});

test('button limit: the folded Split, Delete, Reorder and Protect controls add no counted buttons', () => {
  const { slice } = loadSlice();
  const split = new FakeNode('div');
  slice.renderSplitParity(split, {});
  assert.deepEqual(split.children[0].children.map(tab => tab.textContent), ['Page ranges', 'Odd pages', 'Even pages']);
  const remove = new FakeNode('div');
  Object.assign(slice.coreState('delete-pages'), { mode: 'blank', found: [2, 5, 9], ticked: new Set([2, 5, 9]) });
  slice.renderDeleteMode(remove, {});
  assert.match(remove.textContent, /3 blank pages found\. Untick a page to keep it/);
  const reorder = new FakeNode('div');
  slice.renderReorderLinks(reorder, {});
  const protect = new FakeNode('div');
  slice.coreState('protect').mode = 'restrict';
  slice.renderProtectMode(protect, {});
  slice.renderProtectRestrictions(protect, {});
  for (const [name, node] of [['split', split], ['delete', remove], ['reorder', reorder], ['protect', protect]]) {
    assert.equal(bodyButtons(node).length, 0, `${name} adds no counted button`);
  }
  assert.match(protect.textContent, /Restrictions alone are not strong protection/);
  assert.ok(['Printing', 'Copying text', 'Editing', 'Comments & forms'].every(label => protect.textContent.includes(label)));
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

test('a blank-page report that marks every page blank keeps the last one', async () => {
  const { slice } = loadSlice();
  slice.coreState('delete-pages').mode = 'blank';
  await slice.loadBlankPages(pdfFile('empty.pdf'), async () => response(JSON.stringify({ page_count: 2, blank_pages: [{ page: 1, ink_ratio: 0 }, { page: 2, ink_ratio: 0 }] }), { 'content-type': 'application/json' }));
  assert.deepEqual(Array.from(slice.blankSelection()), [1]);
});

test('protect: each mode names its first problem without echoing passwords', () => {
  const { slice } = loadSlice();
  assert.equal(slice.protectProblem({ mode: 'restrict' }), 'Enter an owner password.');
  assert.equal(slice.protectProblem({ mode: 'restrict', owner: 'own-1', ownerConfirm: 'own-2' }), 'Owner passwords do not match.');
  assert.equal(slice.protectProblem({ mode: 'restrict', owner: 'own-1', ownerConfirm: 'own-1' }), '');
  assert.equal(slice.protectProblem({ mode: 'both', owner: 'same', ownerConfirm: 'same', password: 'same', confirm: 'same' }), 'Use a different owner password from the password to open.');
  assert.equal(slice.protectProblem({ mode: 'open' }), '');
  assert.deepEqual(Array.from(slice.protectPermissions()), ['print'], 'printing is allowed by default');
});

// ----------------------------------------------------------------------------------------------- presets

test('launcher presets reach the slice through the tool-preset event and set only the keys it knows', () => {
  const { slice, dispatch, listeners, registrations } = loadSlice({ withEvents: true });
  assert.equal(listeners['officekit:tool-preset'].length, 1, 'the slice listens once');
  const applied = [];
  slice.onPresetApplied(tool => applied.push(tool));
  const destinations = registrations[0].destinations;
  const fire = id => dispatch('officekit:tool-preset', { toolId: id, slice: 'pdf_tools', pdfTool: destinations[id].pdfTool, preset: destinations[id].preset });
  fire('pdf_odd_even_pages');
  assert.equal(slice.coreState('split').parity, 'odd');
  fire('pdf_delete_blank_pages');
  assert.equal(slice.coreState('delete-pages').mode, 'blank');
  fire('pdf_reverse_pages');
  assert.equal(slice.takeReverseOnLoad(), true);
  assert.equal(slice.takeReverseOnLoad(), false, 'the reverse applies to one load only');
  fire('pdf_date_stamp');
  assert.equal(slice.state('header-footer').header.right, '{date}');
  assert.equal(slice.state('header-footer').band, 'header');
  fire('pdf_restrict_permissions');
  assert.equal(slice.coreState('protect').mode, 'restrict');
  assert.deepEqual(applied, ['split', 'delete-pages', 'reorder-pages', 'header-footer', 'protect']);
  dispatch('officekit:tool-preset', { toolId: 'pdf_split', slice: 'pdf_tools', pdfTool: 'split', preset: { parity: 'prime', tab: 'pdf' } });
  dispatch('officekit:tool-preset', { toolId: 'image_rotate', slice: 'image', preset: { parity: 'even' } });
  dispatch('officekit:tool-preset', { toolId: 'pdf_like_core_id', preset: { parity: 'even' } });
  assert.equal(slice.coreState('split').parity, 'odd', 'unknown values and other slices are ignored');
  assert.equal(applied.length, 5);
});

test('index.html redraws the open PDF screen when a preset lands, and reverses the first page load once', () => {
  assert.match(html, /window\.OfficeKitPdfSlice\?\.onPresetApplied\(tool => \{\s*if \(tool !== activePdfTool\) return;\s*pdfFoldedChanged\(\);\s*\}\);/, 'the host only redraws');
  // A preset and a click on the Delete pages mode share one path: the selection restarts and blank mode rescans.
  assert.match(html, /renderDeleteMode\(container, \{ onChange: pdfFoldedChanged,/);
  assert.match(html, /function pdfFoldedChanged\(\) \{\s*if \(activePdfTool === 'delete-pages'\) \{ pdfDeletedPages = new Set\(\); syncPdfBlankSelection\(\); \}[\s\S]*?void loadPdfBlankPages\(\);\s*\}/);
  assert.match(html, /if \(activePdfTool === 'reorder-pages' && window\.OfficeKitPdfSlice\?\.takeReverseOnLoad\(\)\) pdfPageOrder\.reverse\(\);/);
});

// ----------------------------------------------------------------------------------------------- inspect

test('Inspect PDF shows Document, Pages, Fonts, Attachments and Security tabs; attachments are never opened', () => {
  const { slice } = loadSlice();
  const report = {
    pdf_version: '1.7', page_count: 2, encrypted: true, truncated: false, annotations: 0, other_count: 0, dates: {},
    docinfo: [{ key: 'Title', label: 'Title', standard: true, present: true, value: 'Board pack', truncated: false }],
    xmp: { present: false, entries: [] }, page_sizes: [],
    forms: { fields: 0, signature_fields: 0, signed: false, xfa: false },
    fonts: [{ name: 'ABCDEF+NotoSans', subtype: 'TrueType', embedded: true, subset: true, pages: '1-2' }], fonts_truncated: false,
    attachments: [{ name: 'invoice.xlsx', size: 2048 }], javascript: true,
    permissions: { print: true, copy: false, edit: false, annotate: true },
  };
  slice.parseInspection(report);
  const host = new FakeNode('div');
  slice.renderJsonReport(report, host, {});
  const labels = ['Document', 'Pages', 'Fonts', 'Attachments', 'Security'];
  for (const label of labels) assert.ok(byText(host, 'BUTTON', label), `${label} tab`);
  assert.match(host.textContent, /Board pack/);
  byText(host, 'BUTTON', 'Fonts').click();
  assert.match(host.textContent, /ABCDEF\+NotoSans.*embedded subset · pages 1-2/);
  byText(host, 'BUTTON', 'Attachments').click();
  assert.match(host.textContent, /invoice\.xlsx2 KB/);
  assert.match(host.textContent, /never opens them/);
  byText(host, 'BUTTON', 'Security').click();
  assert.match(host.textContent, /Copying text.*not allowed/);
  assert.match(host.textContent, /JavaScript presentYes/);
  assert.equal(bodyButtons(host).length, 0, 'tabs are not counted buttons');
  const text = slice.reportText(report);
  assert.match(text, /Fonts\nABCDEF\+NotoSans · TrueType · embedded subset · pages 1-2/);
  assert.match(text, /Attachments\ninvoice\.xlsx · 2 KB/);
  assert.match(text, /JavaScript present: Yes/);
  assert.throws(() => slice.parseInspection({ ...report, attachments: [{ name: 1 }] }), /valid report/);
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

// UX-8: in Both a password to open is already set, so the warning is for Restrict only, and the confirmation says what it confirms.
test('protect copy follows the mode: the weak-protection warning is Restrict only and Both confirms the password to open', () => {
  const { slice } = loadSlice();
  for (const [mode, warned] of [['restrict', true], ['both', false]]) {
    const node = new FakeNode('div');
    slice.coreState('protect').mode = mode;
    slice.renderProtectRestrictions(node, {});
    assert.equal(/Restrictions alone are not strong protection/.test(node.textContent), warned, mode);
    assert.match(node.textContent, /Confirm owner password/);
  }
  assert.match(html, /pdfOptionField\(pdfProtectMode\(\) === 'both' \? 'Confirm password to open' : 'Confirm new PDF password', 'pdf-new-password-confirm', 'password'\)/);
});

// UX-9: only tokens that exist.
test('every radius token the PDF tools use is defined', () => {
  const tokens = read('design/officekit-tokens.css');
  const used = [...read('assets/officekit-slice-pdf-tools.css').matchAll(/var\((--ok-radius-[a-z-]+)\)/g)].map(match => match[1]);
  assert.ok(used.length > 0);
  for (const name of used) assert.ok(tokens.includes(`${name}:`), name);
});
