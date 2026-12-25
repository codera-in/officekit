// The PDF slice (assets/officekit-slice-pdf-tools.js) is bundled whole into the new window as OfficeKitEditorCode.pdf
// (scripts/build-app-ui.mjs), and ui/wire/pdf.js runs its requests, checks, selection rules, done lines and report text.
// These are the 1.0.190 cases for that code, unchanged. The cases for the old page's own drawing (option panels, dock,
// picker, stylesheet) are in docs/parity/test-migration/node-pdf-files-data.md; what the new window does instead is
// tested in tests/app-pdf-tools-parity.test.mjs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { sliceAssetPath } from '../scripts/tool-catalog.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(repoRoot, relative), 'utf8');
const sliceSource = read(sliceAssetPath('pdf_tools'));
const routes = read('officekit/routes/pdf_tools.py');

const NEW_OPERATIONS = {
  rotate: 'pdf_rotate_pages',
  'images-to-pdf': 'pdf_from_images',
  'metadata-view': 'pdf_metadata_view',
  watermark: 'pdf_watermark',
  'page-numbers': 'pdf_page_numbers',
  'resize-pages': 'pdf_resize_pages',
  grayscale: 'pdf_grayscale',
  flatten: 'pdf_flatten',
};
const ENDPOINTS = {
  rotate: '/api/pdf/page-rotations',
  'images-to-pdf': '/api/pdf/image-pdfs',
  'metadata-view': '/api/pdf/inspections',
  watermark: '/api/pdf/watermarks',
  'page-numbers': '/api/pdf/page-numbers',
  'resize-pages': '/api/pdf/page-sizes',
  grayscale: '/api/pdf/grayscale-conversions',
  flatten: '/api/pdf/flattenings',
};

// Minimal DOM: records text and attributes, never parses markup. Enough for the builders under test.
class FakeNode {
  constructor(tag = '') {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.className = '';
    this.textNodes = [];
    this.value = '';
    this._text = '';
  }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.children = []; }
  append(...nodes) { for (const node of nodes) this.children.push(typeof node === 'string' ? new FakeText(node) : node); }
  replaceChildren(...nodes) { this.children = []; this._text = ''; this.append(...nodes); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  get childElementCount() { return this.children.length; }
}
class FakeText { constructor(text) { this.textContent = text; } }

function fakeDocument() {
  const byId = {};
  return {
    byId,
    createElement: tag => new FakeNode(tag),
    createTextNode: text => new FakeText(text),
    getElementById: id => (byId[id] ||= new FakeNode('div')),
    querySelectorAll: () => [],
  };
}

function loadSlice() {
  const registrations = [];
  const document = fakeDocument();
  const window = {
    OfficeKitExtensions: { register: config => registrations.push(config) },
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  const context = {
    window, document, console,
    FormData, Blob, File, Response, Headers, TextDecoder, Uint8Array, URL, AbortController, Promise,
    setTimeout: () => 0,
    clearTimeout: () => {},
  };
  vm.runInNewContext(sliceSource, context, { filename: 'officekit-slice-pdf-tools.js' });
  return { slice: window.OfficeKitPdfSlice, registrations, document };
}

function pdfFile(name = 'board-pack.pdf', size = 64) {
  return new File([new Uint8Array(size)], name, { type: 'application/pdf' });
}

function imageFile(name = 'photo.png', type = 'image/png') {
  return new File([new Uint8Array(32)], name, { type });
}

function pdfBlob(text = '%PDF-1.7\n') {
  return new Blob([text], { type: 'application/pdf' });
}

function response(body, { status = 200, headers = {} } = {}) {
  return new Response(body, { status, headers });
}

function optionsOf(form) {
  return JSON.parse(form.get('options'));
}

const { slice } = loadSlice();

test('each operation calls only the route it declares, and that route exists', () => {
  const declared = [...routes.matchAll(/@router\.post\("([^"]+)"/g)].map(match => match[1]);
  for (const [pdfTool, endpoint] of Object.entries(ENDPOINTS)) {
    assert.ok(declared.includes(endpoint), `${pdfTool} -> ${endpoint} exists on the router`);
  }
  const requests = Object.keys(ENDPOINTS).map(pdfTool => slice.buildRequest(pdfTool, pdfTool === 'images-to-pdf' ? [imageFile()] : [pdfFile()]).endpoint);
  assert.deepEqual(requests, Object.keys(ENDPOINTS).map(key => ENDPOINTS[key]));
});

test('request building: rotate sends the angle and ranges, and names the output', () => {
  slice.reset('rotate');
  Object.assign(slice.state('rotate'), { angle: 270, pageRanges: '2, 4-5' });
  const request = slice.buildRequest('rotate', [pdfFile('scan.pdf')]);
  assert.equal(request.name, 'scan-rotated.pdf');
  assert.deepEqual(optionsOf(request.form), { angle: 270, page_ranges: '2, 4-5' });
  assert.equal(request.form.get('file').name, 'scan.pdf');
});

test('request building: images keep the ordered batch and send only the image options', () => {
  slice.reset('images-to-pdf');
  Object.assign(slice.state('images-to-pdf'), { pageSize: 'letter', orientation: 'landscape', fit: 'cover', marginMm: 0 });
  const images = [imageFile('b.png'), imageFile('a.jpg', 'image/jpeg'), imageFile('c.webp', 'image/webp')];
  const request = slice.buildRequest('images-to-pdf', images);
  assert.deepEqual(request.form.getAll('files').map(file => file.name), ['b.png', 'a.jpg', 'c.webp']);
  assert.equal(request.name, 'images.pdf');
  assert.deepEqual(optionsOf(request.form), { page_size: 'letter', orientation: 'landscape', fit: 'cover', margin_mm: 0 });
});

test('request building: metadata view sends the file only, with no options field', () => {
  const request = slice.buildRequest('metadata-view', [pdfFile()]);
  assert.equal(request.form.get('options'), null);
  assert.equal(request.result, 'json');
});

test('request building: watermark sends text or the image part, never both', () => {
  slice.reset('watermark');
  const text = slice.buildRequest('watermark', [pdfFile()]);
  assert.equal(optionsOf(text.form).text, 'CONFIDENTIAL');
  assert.equal(text.form.get('image'), null);
  assert.equal(text.name, 'board-pack-watermarked.pdf');
  const state = slice.state('watermark');
  Object.assign(state, { kind: 'image', imageFile: imageFile('logo.png') });
  const image = slice.buildRequest('watermark', [pdfFile()]);
  assert.equal(optionsOf(image.form).text, undefined);
  assert.equal(image.form.get('image').name, 'logo.png');
  slice.reset('watermark');
});

test('request building: page numbers send the template only for custom format', () => {
  slice.reset('page-numbers');
  assert.equal(optionsOf(slice.buildRequest('page-numbers', [pdfFile()]).form).template, undefined);
  Object.assign(slice.state('page-numbers'), { format: 'custom', template: 'Página {n} de {total}', countSkipped: true });
  const custom = optionsOf(slice.buildRequest('page-numbers', [pdfFile()]).form);
  assert.equal(custom.template, 'Página {n} de {total}');
  assert.equal(custom.count_skipped, true);
  slice.reset('page-numbers');
});

test('request building: resize sends custom size and anchor only where they apply', () => {
  slice.reset('resize-pages');
  assert.equal(optionsOf(slice.buildRequest('resize-pages', [pdfFile()]).form).anchor, undefined);
  Object.assign(slice.state('resize-pages'), { preset: 'custom', width: '210', height: '297.5', unit: 'mm', mode: 'canvas', anchor: 'center-left' });
  const custom = optionsOf(slice.buildRequest('resize-pages', [pdfFile()]).form);
  assert.deepEqual(
    { preset: custom.preset, width: custom.width, height: custom.height, unit: custom.unit, mode: custom.mode, anchor: custom.anchor },
    { preset: 'custom', width: '210', height: '297.5', unit: 'mm', mode: 'canvas', anchor: 'center-left' },
  );
  slice.reset('resize-pages');
});

test('request building: grayscale sends DPI only for rasterizing; flatten sends the acknowledgement', () => {
  slice.reset('grayscale');
  assert.equal(optionsOf(slice.buildRequest('grayscale', [pdfFile()]).form).dpi, undefined);
  Object.assign(slice.state('grayscale'), { method: 'raster', dpi: 300 });
  assert.deepEqual(optionsOf(slice.buildRequest('grayscale', [pdfFile()]).form), { method: 'raster', dpi: 300 });
  slice.reset('grayscale');
  Object.assign(slice.state('flatten'), { signed: true, acknowledge: true, scope: 'forms' });
  assert.deepEqual(optionsOf(slice.buildRequest('flatten', [pdfFile()]).form), { scope: 'forms', acknowledge_signature_loss: true });
  slice.reset('flatten');
});

test('validation: page ranges must be strict and ascending, never repaired', () => {
  for (const good of ['', '1', '1-3, 5', '2, 4-5']) assert.equal(slice.validPageRanges(good), true, good);
  for (const bad of ['5, 1-3', '3-1', '0', '1-3, 3', 'a', '1..3', '1-3;5']) assert.equal(slice.validPageRanges(bad), false, bad);
  assert.equal(slice.validPageRanges('1'.repeat(4100)), false);
});

test('validation: watermark text needs NFC, 1–200 characters and no control characters', () => {
  const base = slice.state('watermark');
  const message = (overrides, files = [pdfFile()]) => slice.validate('watermark', files, { ...base, ...overrides });
  assert.equal(message({ text: 'Résumé Ωμέγα Жизнь' }), null);
  assert.match(message({ text: '' }), /Enter 1–200 characters/);
  assert.match(message({ text: 'a'.repeat(201) }), /Enter 1–200 characters/);
  assert.match(message({ text: 'bad\u0007text' }), /Control characters/);
  assert.match(message({ text: 'é' }), /Enter 1–200 characters/, 'decomposed text is refused, not rewritten');
  assert.match(message({ kind: 'image', imageFile: null }), /Choose a PNG or JPEG image/);
  assert.match(message({ color: 'red' }), /#RRGGBB/);
  assert.match(message({ opacity: 4 }), /Opacity/);
  assert.match(message({ angle: 91 }), /Angle/);
});

test('validation: page numbers accept only {n} and {total}, and roman numerals stop at 3,999', () => {
  const base = slice.state('page-numbers');
  const message = overrides => slice.validate('page-numbers', [pdfFile()], { ...base, ...overrides });
  assert.equal(message({ format: 'custom', template: 'p.{n}/{total}' }), null);
  assert.match(message({ format: 'custom', template: 'p.{name}' }), /\{n\} and \{total\}/);
  assert.match(message({ format: 'custom', template: 'open { brace' }), /\{n\} and \{total\}/);
  assert.match(message({ format: 'custom', template: '' }), /\{n\} and \{total\}/);
  assert.match(message({ format: 'roman-lower', start: 0 }), /Roman numbers start at 1/);
  assert.match(message({ format: 'roman-upper', start: 4000 }), /3,999/);
  assert.match(message({ start: 10000 }), /0 to 9,999/);
});

test('validation: custom page size must convert to 72–14,400 pt and carry a unit', () => {
  const base = slice.state('resize-pages');
  const message = overrides => slice.validate('resize-pages', [pdfFile()], { ...base, ...overrides });
  assert.equal(message({ preset: 'a4' }), null);
  assert.equal(message({ preset: 'custom', width: '210', height: '297', unit: 'mm' }), null);
  assert.match(message({ preset: 'custom', width: '20', height: '297', unit: 'mm' }), /72 and 14,400/);
  assert.match(message({ preset: 'custom', width: '210.123', height: '297', unit: 'mm' }), /two decimal/);
  assert.match(message({ preset: 'custom', width: '1', height: '1', unit: 'px' }), /mm, in or pt/);
});

test('validation: images batch is 1–200 image files, and PDFs are one file', () => {
  assert.match(slice.validate('images-to-pdf', []), /Choose 1–200 images/);
  assert.match(slice.validate('images-to-pdf', [imageFile('notes.pdf', 'application/pdf')]), /Choose PNG, JPEG, WebP, TIFF, GIF or BMP/);
  assert.equal(slice.validate('images-to-pdf', Array.from({ length: 200 }, (_, index) => imageFile(`i${index}.png`))), null);
  assert.match(slice.validate('images-to-pdf', Array.from({ length: 201 }, (_, index) => imageFile(`i${index}.png`))), /Choose 1–200 images/);
  assert.match(slice.validate('rotate', [pdfFile(), pdfFile('b.pdf')]), /one PDF/);
  assert.match(slice.validate('rotate', [imageFile()]), /one PDF/);
});

test('validation: flatten needs the signature acknowledgement only when a signed field exists', () => {
  const base = slice.state('flatten');
  assert.equal(slice.validate('flatten', [pdfFile()], { ...base, signed: false, acknowledge: false }), null);
  assert.match(slice.validate('flatten', [pdfFile()], { ...base, signed: true, acknowledge: false }), /Confirm the signature warning/);
  assert.equal(slice.validate('flatten', [pdfFile()], { ...base, signed: true, acknowledge: true }), null);
});

test('error states: typed refusals keep their code, and untyped bodies never echo parser text', async () => {
  const typed = await slice.readRefusal(response(JSON.stringify({ detail: { code: 'grayscale_needs_raster', message: 'Rasterize to continue.' } }), { status: 422, headers: { 'content-type': 'application/json' } }));
  assert.equal(typed.code, 'grayscale_needs_raster');
  assert.equal(typed.message, 'Rasterize to continue.');
  const plain = await slice.readRefusal(response(JSON.stringify({ detail: 'The watermark text uses characters the bundled font can\'t draw.' }), { status: 422, headers: { 'content-type': 'application/json' } }));
  assert.equal(plain.code, '');
  assert.match(plain.message, /can't draw/);
  const opaque = await slice.readRefusal(response('<html>QPDF: /Root tampered</html>', { status: 500 }));
  assert.equal(opaque.code, '');
  assert.doesNotMatch(opaque.message, /QPDF|tampered|Root/);
});

test('error states: a 409 signature refusal surfaces the acknowledgement code to the caller', async () => {
  const fetchImpl = async () => response(JSON.stringify({ detail: { code: 'signature_ack_required', message: 'Confirm the signature warning.' } }), { status: 409, headers: { 'content-type': 'application/json' } });
  await assert.rejects(slice.run('flatten', [pdfFile()], fetchImpl), error => error.code === 'signature_ack_required' && error.status === 409);
});

test('response validation: wrong media type, non-PDF bytes and oversized outputs are rejected', async () => {
  const wrongType = async () => response('ok', { headers: { 'content-type': 'text/plain' } });
  await assert.rejects(slice.run('rotate', [pdfFile()], wrongType), /valid file/);
  const notPdf = async () => response(new Blob(['<html>not a pdf</html>'], { type: 'application/pdf' }), { headers: { 'content-type': 'application/pdf' } });
  await assert.rejects(slice.run('rotate', [pdfFile()], notPdf), /valid file/);
  const oversized = async () => response(pdfBlob(), { headers: { 'content-type': 'application/pdf', 'content-length': String(65 * 1024 * 1024) } });
  await assert.rejects(slice.run('rotate', [pdfFile()], oversized), /oversized/);
});

test('response validation: inspection must be a complete report with the expected shape', async () => {
  const valid = {
    pdf_version: '1.7', page_count: 2, docinfo: [], dates: {}, xmp: { present: false, entries: [] },
    page_sizes: [], other_count: 0, forms: { fields: 0, signature_fields: 0, signed: false, xfa: false }, annotations: 0, encrypted: false, truncated: false,
  };
  const ok = await slice.run('metadata-view', [pdfFile()], async () => response(JSON.stringify(valid), { headers: { 'content-type': 'application/json' } }));
  assert.equal(ok.kind, 'json');
  assert.equal(ok.report.page_count, 2);
  const broken = { ...valid, forms: { fields: 'many' } };
  await assert.rejects(
    slice.run('metadata-view', [pdfFile()], async () => response(JSON.stringify(broken), { headers: { 'content-type': 'application/json' } })),
    /valid report/,
  );
  const withoutEncrypted = { ...valid };
  delete withoutEncrypted.encrypted;
  await assert.rejects(
    slice.run('metadata-view', [pdfFile()], async () => response(JSON.stringify(withoutEncrypted), { headers: { 'content-type': 'application/json' } })),
    /valid report/,
  );
});

test('ARCH-5: image batches append up to the 200 cap and refuse the 201st with the operation copy', () => {
  const images = Array.from({ length: 200 }, (_, index) => imageFile(`scan-${index}.png`));
  const first = slice.acceptFiles('images-to-pdf', [], images);
  assert.equal(first.files.length, 200);
  // Results are created in the vm realm, so compare fields rather than whole objects.
  assert.equal(slice.acceptFiles('images-to-pdf', first.files, [imageFile('extra.png')]).error, 'Images to PDF accepts no more than 200 images.');
  const wrongType = 'Select non-empty PNG, JPEG, WebP, TIFF, GIF or BMP images only.';
  assert.equal(slice.acceptFiles('images-to-pdf', [], [pdfFile()]).error, wrongType);
  assert.equal(slice.acceptFiles('images-to-pdf', [], [new File([], 'empty.png', { type: 'image/png' })]).error, wrongType);
});

test('ARCH-5: PDF tasks replace the selection, accept one file and refuse the 64 MiB total', () => {
  const kept = slice.acceptFiles('rotate', [pdfFile('a.pdf')], [pdfFile('b.pdf')]);
  assert.deepEqual(Array.from(kept.files, file => file.name), ['b.pdf'], 'a new PDF replaces the old one');
  assert.equal(slice.acceptFiles('rotate', [], [pdfFile('a.pdf'), pdfFile('b.pdf')]).error, 'This task accepts one PDF. Choose a single file.');
  assert.equal(slice.acceptFiles('rotate', [], [pdfFile('scan.png', 8)]).error, 'Select non-empty PDF files only.');
  assert.equal(slice.acceptFiles('rotate', [], [{ name: 'huge.pdf', size: 67_108_865 }]).error, 'Selected PDF files exceed the 64 MB processing limit.');
});

const MiB64 = 64 * 1024 * 1024;

test('QA-13: exactly 64 MiB in total is accepted for a PDF and for an image batch, and one byte more is refused', () => {
  assert.equal(slice.acceptFiles('rotate', [], [{ name: 'exact.pdf', size: MiB64 }]).files.length, 1, 'a PDF at the limit is accepted');
  assert.equal(slice.acceptFiles('rotate', [], [{ name: 'over.pdf', size: MiB64 + 1 }]).error, 'Selected PDF files exceed the 64 MB processing limit.');
  const half = MiB64 / 2;
  const batch = [{ name: 'a.png', type: 'image/png', size: half }, { name: 'b.png', type: 'image/png', size: half }];
  assert.equal(slice.acceptFiles('images-to-pdf', [], batch).files.length, 2, 'two images totalling exactly 64 MiB are accepted');
  const over = [{ name: 'a.png', type: 'image/png', size: half }, { name: 'b.png', type: 'image/png', size: half + 1 }];
  assert.equal(slice.acceptFiles('images-to-pdf', [], over).error, 'Selected PDF files exceed the 64 MB processing limit.', 'one byte more is refused');
});

test('UX-20: the dock status uses the approved "Done" frames, with the count from the route headers', () => {
  const result = (name, headers = {}) => ({ name, headers });
  assert.equal(slice.doneLine('watermark', result('watermarked.pdf', { pageCount: 14 })), 'Done · watermarked.pdf · 14 pages');
  assert.equal(slice.doneLine('rotate', result('turned.pdf', { affectedPages: 3 })), 'Done · 3 pages turned');
  assert.equal(slice.doneLine('rotate', result('turned.pdf', { affectedPages: 1 })), 'Done · 1 page turned');
  assert.equal(slice.doneLine('rotate', result('turned.pdf')), 'Done · pages turned', 'a missing count does not show undefined');
  assert.equal(slice.doneLine('watermark', result('watermarked.pdf')), 'Done · watermarked.pdf', 'a missing count does not show undefined');
  assert.equal(slice.doneLine('resize-pages', result('resized.pdf')), 'Done · resized copy');
  // PM-9 / UX-21, owner answer 2026-10-22 "Match the mock (Recommended)": a bare "Done" for these three.
  assert.equal(slice.doneLine('images-to-pdf', result('images.pdf', { pageCount: 1 })), 'Done');
  assert.equal(slice.doneLine('grayscale', result('gray.pdf', { grayscaleMethod: 'raster' })), 'Done');
  assert.equal(slice.doneLine('flatten', result('flat.pdf', { flattenedFields: 2, flattenedAnnotations: 0 })), 'Done');
  assert.equal(slice.doneLine('page-numbers', result('numbered.pdf')), 'Done', 'no page count, no count shown');
});

test('PM-9: page numbers reads "Done · N of M pages numbered", N from the selection and M from the page count', () => {
  const result = (pageCount) => ({ name: 'numbered.pdf', headers: { pageCount } });
  assert.equal(slice.doneLine('page-numbers', result(14), { pageRanges: '' }), 'Done · 14 of 14 pages numbered', 'blank selects every page');
  assert.equal(slice.doneLine('page-numbers', result(14), { pageRanges: '3-14' }), 'Done · 12 of 14 pages numbered', 'pages 1 and 2 left out');
  assert.equal(slice.doneLine('page-numbers', result(14), { pageRanges: '5-7, 14' }), 'Done · 4 of 14 pages numbered', 'a range and a single page');
  assert.equal(slice.doneLine('page-numbers', result(14), { pageRanges: '13-20' }), 'Done · 2 of 14 pages numbered', 'pages past the end are clipped');
  assert.equal(slice.doneLine('page-numbers', result(1), { pageRanges: '' }), 'Done · 1 of 1 page numbered', 'singular page for a one-page file');
  assert.equal(slice.numberedPageCount('2-3, 3', 5), 2, 'an overlapping selection counts each page once');
});

test('ARCH-13 and CR-11: the slice counts the same labelled pages as the engine for every row of the shared table', () => {
  // tests/pdf_page_range_counts.json is also read by PageNumberCountParityTests (Python). Refused rows are the
  // selections the server never labels; their count is the slice's defensive clip and de-duplicate result.
  const rows = JSON.parse(fs.readFileSync(path.join(repoRoot, 'tests/pdf_page_range_counts.json'), 'utf8'));
  assert.ok(rows.length >= 6, 'the table has the blank, range, overlap and past-the-end rows');
  for (const row of rows) {
    assert.equal(slice.numberedPageCount(row.selection, row.total), row.labelled, `${JSON.stringify(row.selection)} of ${row.total}`);
  }
});

test('file facts and the report status are copy the workbench can show', () => {
  const { slice: local } = loadSlice();
  assert.equal(local.factsLine('flatten'), '', 'no facts before a file is read');
  const report = {
    pdf_version: '1.7', page_count: 1, encrypted: true,
    docinfo: [
      { key: 'Title', label: 'Title', standard: true, present: true, value: 'Board pack', truncated: false },
      { key: 'Author', label: 'Author', standard: true, present: false, value: null, truncated: false },
      { key: 'Custom', label: 'Custom', standard: false, present: true, value: 'x', truncated: false },
    ],
    dates: {}, xmp: { present: false, entries: [] }, page_sizes: [], other_count: 0,
    forms: { fields: 0, signature_fields: 0, signed: false, xfa: false }, annotations: 0, truncated: false,
  };
  assert.equal(local.reportStatus(report), '1 of 9 standard fields read · 8 not set');
  assert.match(local.reportText(report), /Encrypted: Yes/);
  assert.match(local.reportText(report), /Author: Not set/);
});

test('metadata copy contains the complete document, XMP and page-structure report', () => {
  const { slice: local } = loadSlice();
  const report = {
    pdf_version: '1.7', page_count: 3, encrypted: false,
    docinfo: [
      { key: 'Title', label: 'Title', standard: true, present: true, value: 'Quarterly report', truncated: false },
      { key: 'Author', label: 'Author', standard: true, present: false, value: null, truncated: false },
    ],
    dates: {},
    xmp: { present: true, entries: [
      { name: 'dc:title', value: 'Résumé', truncated: false },
      { name: 'dc:creator[0]', value: 'A. Author', truncated: true },
    ] },
    page_sizes: [
      { count: 2, width_pt: 612, height_pt: 792, rotate: 0 },
      { count: 1, width_pt: 792, height_pt: 612, rotate: 90 },
    ],
    other_count: 0,
    forms: { fields: 2, signature_fields: 1, signed: true, xfa: true },
    annotations: 3,
    truncated: true,
  };
  assert.equal(local.reportText(report), [
    'Document information',
    'PDF version: 1.7',
    'Pages: 3',
    'Encrypted: No',
    'Title: Quarterly report',
    'Author: Not set',
    'XMP metadata',
    'dc:title: Résumé',
    'dc:creator[0]: A. Author … (shortened)',
    'Pages and structure',
    'Page sizes: 2 × 216 × 279 mm · 1 × 279 × 216 mm (rotate 90)',
    'Form fields: 2 (signed)',
    'Signature fields: 1',
    'Annotations: 3',
    'XFA forms: Yes',
    'Some values were shortened to 2,000 characters.',
    'Nothing is changed or saved.',
  ].join('\n'));
});

test('response validation: success headers are read as bounded integers and summarized in copy', async () => {
  const headers = { 'content-type': 'application/pdf', 'x-officekit-flattened-fields': '6', 'x-officekit-flattened-annotations': '3', 'x-officekit-scale': '0.9700', 'x-officekit-overlap-pages': '6, 9', 'x-officekit-page-count': '14' };
  const result = await slice.run('flatten', [pdfFile()], async () => response(pdfBlob(), { headers }));
  assert.equal(result.headers.flattenedFields, 6);
  assert.equal(slice.doneLine('flatten', result), 'Done');
  const resized = await slice.run('resize-pages', [pdfFile()], async () => response(pdfBlob(), { headers }));
  assert.equal(slice.doneLine('resize-pages', resized), 'Done · resized copy');
  const hostile = await slice.run('rotate', [pdfFile()], async () => response(pdfBlob(), { headers: { 'content-type': 'application/pdf', 'x-officekit-affected-pages': '<img src=x>' } }));
  assert.equal(hostile.headers.affectedPages, null);
});

test('request building refuses invalid input before any network call', () => {
  assert.throws(() => slice.buildRequest('rotate', [pdfFile()], { angle: 45, pageRanges: '' }), /90°, 180° or 270°/);
  assert.throws(() => slice.buildRequest('rotate', []), /Choose one PDF/);
  assert.throws(() => slice.buildRequest('merge', [pdfFile()]), /unsupported/);
});
