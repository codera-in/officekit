import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { csvToTsvSource, pdfClientSource } from '../scripts/build-app-ui.mjs';

// PDF tools (plan 2026-12-20-redesign-phase-d3-pdf): the 1.0.190 PDF client is cut out of legacy/index.html unchanged,
// and ui/data/pdf.js turns the prototype's field values into the options 1.0.190 sent, with its rules, names and copy.
const window = {};
vm.runInNewContext(fs.readFileSync(new URL('../ui/data/pdf.js', import.meta.url), 'utf8'), { window, Object, Number, String, Array, Error, parseInt, Math });
const P = window.OfficeKitPdf;
const plain = x => JSON.parse(JSON.stringify(x));
const legacy = fs.readFileSync(new URL('../legacy/index.html', import.meta.url), 'utf8');

test('the 1.0.190 PDF client is cut out whole, and the build stops by name when it moves', () => {
  const source = pdfClientSource(legacy);
  assert.match(source, /async function officekitRunPdfTask\(task, files, options = \{\}, fetchImpl = fetch\)/);
  assert.match(source, /'Select between 2 and 20 PDF files to merge\.'/);
  const named = /build-app-ui: the PDF API client could not be cut out of legacy\/index\.html/;
  assert.throws(() => pdfClientSource(legacy.replace('/* PDF API CLIENT END */', '')), named);
  assert.throws(() => pdfClientSource(legacy.replace('async function officekitReadApiResponse(response) {', 'const officekitReadApiResponse = async response => {')), named);
  assert.throws(() => pdfClientSource(legacy.replace('function compactPdfPageNumbers(pages) {', 'function compactPages(pages) {')), named);
  assert.throws(() => pdfClientSource(legacy.replace("return 'PDF passwords must be at most 127 normalized UTF-8 bytes.';", "return '';")), named);
});

test('Copy table uses 1.0.190 csvToTsv, cut out whole, and the build stops by name when it moves', () => {
  const results = fs.readFileSync(new URL('../assets/officekit-results.js', import.meta.url), 'utf8');
  const toTsv = vm.runInNewContext(`${csvToTsvSource(results)};csvToTsv`);
  assert.equal(toTsv('a,"b,c"\n=1,2\n'), "a\tb,c\n'=1\t2");
  const named = /build-app-ui: csvToTsv could not be cut out of assets\/officekit-results\.js/;
  assert.throws(() => csvToTsvSource(results.replace('function csvToTsv(csv) {', 'const csvToTsv = csv => {')), named);
  assert.throws(() => csvToTsvSource(results.replace("if (typeof csv !== 'string'", 'if (undefinedName(csv) || typeof csv !== \'string\'')), named);
});

test('the cut client sends what 1.0.190 sent and keeps its bounds', async () => {
  const calls = [];
  const api = vm.runInNewContext(`${pdfClientSource(legacy)};({officekitRunPdfTask})`, {
    officekitApiUrl: p => p, fetch: () => { throw Error('no network'); }, TextEncoder, TextDecoder, Error, Array, Number, Set, Object, BigInt, String, Blob, FormData, Uint8Array, JSON,
  });
  const pdf = name => new File(['%PDF-1.4 x'], name, { type: 'application/pdf' });
  await assert.rejects(api.officekitRunPdfTask('merge', [pdf('a.pdf')]), /Select between 2 and 20 PDF files to merge\./);
  await assert.rejects(api.officekitRunPdfTask('unlock', [pdf('a.pdf')], { password: 'é'.repeat(64) }), /at most 127 normalized UTF-8 bytes/);
  await assert.rejects(api.officekitRunPdfTask('protect', [pdf('a.pdf')], { mode: 'both', password: 'same', ownerPassword: 'same', permissions: [] }), /Use a different owner password/);
  const fetchImpl = async (url, init) => { calls.push([url, [...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : v.name])]);
    return new Response(new Blob(['%PDF-1.7 merged']), { headers: { 'content-type': 'application/pdf' } }); };
  const out = await api.officekitRunPdfTask('merge', [pdf('a.pdf'), pdf('b.pdf')], {}, fetchImpl);
  assert.equal(out.contentType, 'application/pdf');
  assert.deepEqual(calls[0], ['/api/pdf/merge', [['files', 'a.pdf'], ['files', 'b.pdf']]]);
});

test('every PDF tool runs a 1.0.190 core task or a slice operation', () => {
  assert.equal(P.kindOf('pdf_merge'), 'core');
  assert.equal(P.kindOf('pdf_watermark'), 'slice');
  assert.equal(P.kindOf('pdf_inspect'), 'slice');
  assert.equal(P.kindOf('pdf_editor'), '');
  assert.equal(P.kindOf('bank_statement'), '');
});

test('slice options: the prototype labels become the values the slice validates', () => {
  assert.deepEqual(plain(P.sliceOptions('pdf_rotate_pages', { angle: '90° left', pages: '1-3' })), { angle: 270, pageRanges: '1-3' });
  assert.deepEqual(plain(P.sliceOptions('pdf_page_numbers', { format: 'Page 1 of N', template: 'Page {n} of {total}', start: '1', position: 'Bottom right', pages: '', margin: '10', fontSize: '10', countSkipped: false })),
    { format: 'page-of-total', template: 'Page {n} of {total}', start: 1, position: 'bottom-right', pageRanges: '', marginMm: 10, fontSize: 10, countSkipped: false });
  assert.deepEqual(plain(P.sliceOptions('pdf_resize_pages', { preset: 'Custom', orientation: 'Portrait', mode: 'Change canvas only', width: ' 100 ', height: '200', unit: 'mm', anchor: 'center left', pages: '' })),
    { preset: 'custom', orientation: 'portrait', mode: 'canvas', width: '100', height: '200', unit: 'mm', anchor: 'center-left', pageRanges: '' });
  assert.equal(P.sliceOptions('pdf_resize_pages', { anchor: 'center' }).anchor, 'center');
  assert.deepEqual(plain(P.sliceOptions('pdf_booklet', { binding: 'Right', sheet: 'Letter landscape', printing: 'Fronts, then backs (two PDFs in a ZIP)' })), { binding: 'right', sheet: 'letter', printing: 'fronts_then_backs' });
  assert.deepEqual(plain(P.sliceOptions('pdf_interleave', { orderB: 'Reversed (scanned back to front)', uneven: 'Stop at the shorter file' })), { reverseB: true, uneven: 'stop' });
  const hf = P.sliceOptions('pdf_date_stamp', { band: 'Header', hLeft: '', hCentre: '', hRight: '{date}', fLeft: '', fCentre: '', fRight: '', dateFormat: '2026-12-08', range: 'All pages, skip page 1', pages: '', fontSize: '10', color: '#000000', margin: '10' });
  assert.equal(hf.header.right, '{date}'); assert.equal(hf.dateFormat, 'iso'); assert.equal(hf.range, 'skip-first');
  assert.equal(P.sliceOptions('pdf_bates', { position: 'Top centre', digits: '6', start: '1', fontSize: '9', margin: '8', prefix: 'DOC-', suffix: '' }).position, 'top_centre');
  // An empty number stays NaN, so the slice refuses it with its own message instead of sending 0.
  assert.ok(Number.isNaN(P.sliceOptions('pdf_n_up', { perSheet: '4', gap: '' }).gapMm));
  // A label the slice doesn't know passes through, and the slice's check refuses it.
  assert.equal(P.sliceOptions('pdf_grayscale', { method: 'Sepia', dpi: '150 DPI' }).method, 'Sepia');
});

test('core requests: the options runPdfWorkbenchTask built', () => {
  assert.deepEqual(plain(P.coreRequest('pdf_compress', { preset: 'Maximum' })), { task: 'compress', options: { preset: 'maximum' } });
  assert.deepEqual(plain(P.coreRequest('pdf_to_images', { format: 'JPEG', dpi: '150 DPI', quality: '80' })), { task: 'images', options: { targetFormat: 'jpeg', dpi: 150, quality: 80 } });
  assert.deepEqual(plain(P.coreRequest('pdf_odd_even_pages', { parity: 'Odd pages' })), { task: 'split', options: { parity: 'odd', pageRanges: '' } });
  assert.deepEqual(plain(P.coreRequest('pdf_split', { parity: 'Page ranges' }, { groups: [{ name: 'cover.pdf', pageRanges: '1' }, { name: 'rest.pdf', pageRanges: '2-4' }] })),
    { task: 'split-groups', options: { groups: [{ name: 'cover.pdf', page_ranges: '1' }, { name: 'rest.pdf', page_ranges: '2-4' }] } });
  assert.deepEqual(plain(P.coreRequest('pdf_text_extract', { pages: '2', format: 'Markdown (.md)' })), { task: 'text', options: { pageRanges: '2', format: 'md' } });
  assert.deepEqual(plain(P.coreRequest('pdf_delete_pages', {}, { pageCount: 6, deleted: [5, 1, 2] })), { task: 'delete-pages', options: { pageCount: 6, pageRanges: '1-2,5' } });
  assert.deepEqual(plain(P.coreRequest('pdf_reverse_pages', {}, { pageCount: 3, order: [3, 2, 1] })), { task: 'reorder-pages', options: { pageCount: 3, pageOrder: [3, 2, 1] } });
});

test('protect: modes, passwords and permissions from either spec, and 1.0.190\'s confirm checks', () => {
  assert.deepEqual(plain(P.coreRequest('pdf_protect', { mode: 'Password to open', password: 'pw', confirm: 'pw' })), { task: 'protect', options: { mode: 'open', password: 'pw' } });
  assert.deepEqual(plain(P.coreRequest('pdf_protect', { mode: 'Both', passwordBoth: 'a', ownerBoth: 'b', allowPrint: true, allowCopy: false, allowEdit: true, allowAnnotate: false })),
    { task: 'protect', options: { mode: 'both', password: 'a', ownerPassword: 'b', permissions: ['print', 'edit'] } });
  assert.deepEqual(plain(P.coreRequest('pdf_restrict_permissions', { protection: 'Restrict only', owner: 'o', owner_confirm: 'o', allow_print: true })),
    { task: 'protect', options: { mode: 'restrict', password: '', ownerPassword: 'o', permissions: ['print'] } });
  assert.equal(P.protectProblem({ mode: 'Password to open', password: '', confirm: '' }), 'Enter and confirm a password for the protected PDF copy.');
  assert.equal(P.protectProblem({ mode: 'Password to open', password: '', confirm: 'x' }), 'Enter a new password above to match this confirmation.');
  assert.equal(P.protectProblem({ mode: 'Password to open', password: 'x', confirm: '' }), 'Enter the password again to confirm.');
  assert.equal(P.protectProblem({ mode: 'Password to open', password: 'x', confirm: 'y' }), 'Passwords do not match.');
  assert.equal(P.protectProblem({ mode: 'Restrict only', owner: 'o', ownerConfirm: 'p' }), 'Owner passwords do not match.');
  assert.equal(P.protectProblem({ mode: 'Both', passwordBoth: 'a', confirmBoth: 'a', ownerBoth: 'a', ownerConfirmBoth: 'a' }), 'Use a different owner password from the password to open.');
  assert.equal(P.protectProblem({ mode: 'Both', passwordBoth: 'a', confirmBoth: 'a', ownerBoth: 'b', ownerConfirmBoth: 'b' }), '');
});

test('core selection: 1.0.190\'s rules and copy (2–20 for merge, one otherwise, PDFs only, 64 MB)', () => {
  const f = (name, size = 10) => ({ name, size });
  assert.equal(P.acceptCore('pdf_merge', [], [f('a.txt')]).error, 'Select non-empty PDF files only.');
  assert.equal(P.acceptCore('pdf_merge', [], [f('a.pdf', 0)]).error, 'Select non-empty PDF files only.');
  assert.equal(P.acceptCore('pdf_compress', [], [f('a.pdf'), f('b.pdf')]).error, 'This task accepts one PDF. Choose a single file.');
  assert.equal(P.acceptCore('pdf_merge', Array.from({ length: 19 }, (_, i) => f(`${i}.pdf`)), [f('x.pdf'), f('y.pdf')]).error, 'Merge accepts no more than 20 PDF files.');
  assert.equal(P.acceptCore('pdf_merge', [f('a.pdf', 40 * 1024 * 1024)], [f('b.pdf', 30 * 1024 * 1024)]).error, 'Selected PDF files exceed the 64 MB processing limit.');
  assert.deepEqual(plain(P.acceptCore('pdf_merge', [f('a.pdf')], [f('b.PDF')]).files.map(x => x.name)), ['a.pdf', 'b.PDF']);
  assert.deepEqual(plain(P.acceptCore('pdf_compress', [f('a.pdf')], [f('b.pdf')]).files.map(x => x.name)), ['b.pdf']);
});

test('output names and done copy are 1.0.190\'s', () => {
  const files = [{ name: 'Q3 report.pdf', size: 2000 }];
  assert.equal(P.outputName('compress', files), 'Q3_report_compressed.pdf');
  assert.equal(P.outputName('split-groups', files), 'Q3_report_split-pages.zip');
  assert.equal(P.outputName('split', files, { parity: 'even' }), 'Q3_report_even-pages.pdf');
  assert.equal(P.outputName('images', files), 'Q3_report_pages.zip');
  assert.equal(P.outputName('text', files, { format: 'md' }), 'Q3_report_text.md');
  assert.equal(P.outputName('metadata', [{ name: `${'x'.repeat(200)}.pdf` }]).length, 120);
  assert.equal(P.tableName({ name: 'Bank Mar.pdf' }, 2, 1, 'xlsx'), 'Bank_Mar_page_02_table_01.xlsx');
  assert.deepEqual(plain(P.done('pdf_compress', { files, blob: { size: 1000 } })), { headline: 'PDF compressed', detail: '2.0 KB → 1,000 bytes, 50% smaller.' });
  assert.equal(P.noSmaller('Fast', 2000, 1999), null);
  assert.match(P.noSmaller('Fast', 2000, 2000).more, /Smallest file/); // a harder try is still open
  assert.equal(P.noSmaller('Maximum', 2000, 2400).bad, 'This PDF is already as small as it gets.');
  assert.equal(P.done('pdf_date_stamp', { files, blob: { size: 9 }, stamped: 3, line: 'Done' }).headline, 'Date added to 3 pages');
  assert.equal(P.done('pdf_header_footer', { files, blob: { size: 9 }, line: 'Done' }).headline, 'Header & footer added');
  assert.equal(P.done('pdf_merge', { files: [files[0], files[0]] }).headline, '2 PDFs merged into 1');
  assert.equal(P.done('pdf_to_images', { files, result: { pageCount: 3 }, options: { targetFormat: 'png', dpi: 150 } }).detail, 'PNG · 150 DPI · in one ZIP file.');
  assert.equal(P.done('pdf_protect', { protectMode: 'restrict' }).detail, 'It opens without a password; changing the limits needs the owner password.');
  assert.deepEqual(plain(P.done('pdf_rotate_pages', { line: 'Done · 2 pages turned' })), { headline: 'Pages rotated', detail: '2 pages turned.' });
  assert.deepEqual(plain(P.done('pdf_watermark', { line: 'Done · Report-watermarked.pdf · 24 pages' })), { headline: 'Watermark added', detail: 'On 24 pages.' });
  assert.deepEqual(plain(P.done('pdf_resize_pages', { line: 'Done · resized copy' })), { headline: 'Pages resized', detail: '' });
  assert.equal(P.working('pdf_unlock'), 'Unlocking…');
});

test('what a PDF holds about who made it: real values once, in plain words, and nothing when there is nothing', () => {
  const v = (label, value, present = true) => ({ label, present, value });
  const none = { docinfo: [v('Title', null, false), v('Trapped', '/False')], dates: {}, xmp: { present: false, entries: [] } };
  assert.deepEqual(plain(P.hiddenDetails(none)), []);
  const rep = { docinfo: [v('Title', 'Lease'), v('Author', ' Asha '), v('Subject', ''), v('Producer', 'Word'), v('CreationDate', "D:20260317093000+00'00'"), v('Company', 'Acme')],
    dates: { CreationDate: '2026-03-17T09:30:00+00:00' },
    xmp: { present: true, entries: [{ name: 'dc:title', value: 'Lease' }, { name: 'dc:creator', value: 'Ben' }, { name: 'xmpMM:DocumentID', value: 'uuid:1' }] } };
  const got = plain(P.hiddenDetails(rep));
  assert.deepEqual(got.filter(([l]) => l !== 'Created'), [['Title', 'Lease'], ['Author', 'Asha'], ['Saved by', 'Word'], ['Company', 'Acme'], ['Author', 'Ben'], ['More details', '1 more note from the app that made it']]);
  assert.match(got.find(([l]) => l === 'Created')[1], /17 March 2026/);
  assert.equal(P.hiddenDetails({ ...none, xmp: { present: true, entries: [] } }).length, 1); // there, but not readable
});

test('a protected copy says what it blocks and allows', () => {
  assert.deepEqual(plain(P.lockSays('open')), { title: 'Opens only with your password', blocked: [], allowed: [] });
  assert.deepEqual(plain(P.lockSays('restrict', ['edit'])), { title: 'Opens without a password', blocked: ['Printing', 'Copying text', 'Comments and forms'], allowed: ['Editing'] });
});
