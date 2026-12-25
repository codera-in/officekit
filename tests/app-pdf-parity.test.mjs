import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// What the 1.0.190 PDF workbench tests (legacy/tests/pdf-*.mjs) asserted about the old page, asked of the new one:
// ui/data/pdf.js (sizes, done cards, names), the PDF slice it runs (assets/officekit-slice-pdf-tools.js, whole in the
// bundle), the tool specs, and the parts of ui/wire/pdf.js that decide without drawing (choosing files, row order, the
// result card). Those parts are cut out of the wire file by name and run here with the page around them stubbed.
// The ledger is docs/parity/test-migration/node-pdf-files-data.md.
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const plain = x => JSON.parse(JSON.stringify(x));

const window = { OfficeKitExtensions: { register() {} } };
const page = vm.createContext({ window, console, Blob, URL, FormData, TextEncoder, TextDecoder });
vm.runInContext(read('assets/officekit-slice-pdf-tools.js'), page);
vm.runInContext(read('ui/data/pdf.js'), page);
const P = window.OfficeKitPdf, SL = window.OfficeKitPdfSlice;

const SPECS = {};
for (const file of fs.readdirSync(new URL('../ui/specs/', import.meta.url)).filter(f => f.endsWith('.js')).sort()) {
  vm.runInNewContext(read(`ui/specs/${file}`), { SPECS, SPEC: s => { SPECS[s.id] = s; } });
}
const TOOLS = JSON.parse(read('ui/tools.json'));
const PDF_TOOLS = [...Object.keys(P.CORE), ...Object.keys(P.SLICE)];

// One named function, or one statement that starts with `head`, out of a source file.
function cut(source, head, label = head) {
  const start = source.indexOf(head);
  assert.ok(start >= 0, `the source still has ${label}`);
  let depth = 0;
  for (let i = source.indexOf('{', start); i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}' && --depth === 0) return source.slice(start, i + 1);
  }
  throw new Error(`${label} has no end`);
}
const lineOf = (source, re) => { const m = re.exec(source); assert.ok(m, `the source still has ${re}`); return m[0]; };

const wire = read('ui/wire/pdf.js');
const WIRE_PARTS = [
  lineOf(wire, /^ {2}const real=.*$/m), lineOf(wire, /^ {2}const rowOf=.*$/m), lineOf(wire, /^ {2}const filesOf=.*$/m),
  lineOf(wire, /^ {2}const sliceKey=.*$/m), lineOf(wire, /^ {2}const batch=.*$/m),
  cut(wire, 'function accept(spec,incoming)'), cut(wire, 'function move(spec,i,d)'), cut(wire, 'function resultFor(spec,ts,d)'),
  `${cut(wire, "document.addEventListener('keydown',e=>{ const spec=st.spec; if(!isPdf(spec)||st.view!=='tool'||!batch(spec.id)) return;", 'the row-order key handler')});`,
].join('\n');

// The wire's choosing, ordering and result code on one tool page: `ts` is that page's state, as tstate(spec) gives it.
function wirePage(id, files = []) {
  const spec = { id }, drawn = { bar: 0, input: 0 }, keys = [];
  const ts = { files: [], values: {}, pdfMsg: '', stopNote: '', done: false, result: null, error: null, out: null, unlockWrong: false };
  const context = {
    Blob, PD: P, SL, st: { view: 'tool', spec }, tstate: () => ts, isPdf: s => P.isTool(s.id), here: () => true, pagesTool: () => false,
    bar() { drawn.bar += 1; }, redrawInput() { drawn.input += 1; }, afterSelect() {}, $$: () => [], compareLines: () => [], tableResult: () => ({ kind: 'table' }),
    document: { addEventListener: (type, listener) => { if (type === 'keydown') keys.push(listener); } },
  };
  vm.runInNewContext(`${WIRE_PARTS}\nglobalThis.api={accept,move,resultFor,rowOf,batch};`, context);
  if (files.length) assert.equal(context.api.accept(spec, files), true);
  const press = (key, altKey, row = 0) => {
    let prevented = 0;
    for (const listener of keys) listener({ key, altKey, preventDefault() { prevented += 1; }, target: { closest: sel => (sel === '#tinput .frow[data-i]' ? { dataset: { i: String(row) } } : null) } });
    return prevented;
  };
  return { spec, ts, drawn, press, names: () => Array.from(ts.files, r => r.name),...context.api };
}
const file = (name, size = 10) => new File(['x'.repeat(size)], name, { type: name.endsWith('.pdf') ? 'application/pdf' : 'image/png' });

test('a chosen PDF and the copy made from it say their size in readable units, down to one byte', () => {
  // 1.0.190 wrote these with OfficeKitFormatters.fileSize ("3.1 KiB"); the new pages use the done card's units (KB).
  const sizes = [[0, '0 bytes'], [1, '1 byte'], [626, '626 bytes'], [692, '692 bytes'], [780, '780 bytes'], [999, '999 bytes'], [1000, '1.0 KB'], [1234, '1.2 KB'],
    [1360, '1.4 KB'], [3174, '3.2 KB'], [14735, '14.7 KB'], [1024 * 1024, '1.0 MB'], [64 * 1024 * 1024, '67.1 MB'], [2e9, '2.00 GB']];
  for (const [bytes, text] of sizes) assert.equal(P.size(bytes), text, `${bytes} bytes`);
  for (const bad of [-1, 1.5, NaN, undefined, '12']) assert.equal(P.size(bad), '', `${bad} is no size`);
  // The row of a chosen file, and the card of a finished one, are written with it for every tool.
  const merge = wirePage('pdf_merge', [file('a.pdf', 626), file('b.pdf', 1234)]);
  assert.deepEqual(plain(merge.ts.files.map(r => [r.name, r.meta])), [['a.pdf', '626 bytes'], ['b.pdf', '1.2 KB']]);
  for (const id of ['pdf_unlock', 'pdf_protect', 'pdf_merge', 'pdf_split', 'pdf_to_images', 'pdf_delete_pages', 'pdf_reorder_pages', 'pdf_metadata_strip']) {
    const made = wirePage(id);
    made.ts.out = { name: 'out.pdf', blob: { size: 692 } };
    assert.match(made.resultFor(made.spec, made.ts, { headline: 'Done', detail: '' }).meta, / · 692 bytes$/, id);
  }
  assert.equal(P.done('pdf_compress', { files: [{ name: 'a.pdf', size: 3174 }], blob: { size: 2969 } }).detail, '3.2 KB → 3.0 KB, 6% smaller.');
});

test('every PDF tool ends on a done card with a headline of its own', () => {
  const ctx = { files: [{ name: 'a.pdf', size: 2000 }, { name: 'b.pdf', size: 2000 }], blob: { size: 1000 }, task: 'split-groups', options: { groups: [{}, {}], parity: 'odd', targetFormat: 'png', dpi: 150 },
    result: { pageCount: 3, selectedPages: [1, 2] }, text: 'two words', line: 'Done · 2 pages', deleted: 1, pageCount: 3, tables: 1, protectMode: 'open' };
  for (const id of PDF_TOOLS) {
    const card = P.done(id, ctx);
    assert.ok(card && typeof card.headline === 'string' && card.headline.trim(), `${id} has a done headline`);
    assert.equal(typeof card.detail, 'string', `${id} has a detail line`);
    assert.notEqual(P.working(id), 'Working…', `${id} says what it is doing while it runs`);
  }
  // The twelve cards 1.0.190 had, by their words.
  const said = id => P.done(id, ctx).headline;
  assert.deepEqual(['pdf_unlock', 'pdf_protect', 'pdf_compress', 'pdf_merge', 'pdf_split', 'pdf_to_images', 'pdf_delete_pages', 'pdf_reorder_pages', 'pdf_metadata_strip', 'pdf_text_extract', 'pdf_table_extractor', 'pdf_from_images'].map(said),
    ['PDF unlocked', 'PDF protected', 'PDF compressed', '2 PDFs merged into 1', '2 PDFs created', '3 pages saved as images', 'Page deleted', 'Pages reordered', 'Hidden details removed', 'Text extracted', '1 table found', '2 images combined into 1 PDF']);
});

test('a made file offers Download and never Copy, and Show in Finder only once it is saved; text and reports can be copied', () => {
  const made = wirePage('pdf_merge');
  made.ts.out = { name: 'a_merged.pdf', blob: { size: 2000 } };
  assert.deepEqual(plain(made.resultFor(made.spec, made.ts, { headline: '2 PDFs merged into 1', detail: 'In the order shown.' })),
    { kind: 'file', title: 'a_merged.pdf', meta: '2 PDFs merged into 1 · In the order shown · 2.0 KB', copy: false, download: true, reveal: false });
  made.ts.saved = true;
  assert.equal(made.resultFor(made.spec, made.ts, { headline: 'x', detail: '' }).reveal, true);
  const text = wirePage('pdf_text_extract');
  text.ts.out = { name: 'a_text.txt', blob: { size: 9 }, preview: 'Hello', line: '5 characters' };
  assert.deepEqual(plain(text.resultFor(text.spec, text.ts, { headline: 'Text extracted', detail: 'a.pdf · 1 page · 1 word.' })),
    { kind: 'text', title: 'Text extracted', meta: 'a.pdf · 1 page · 1 word · 5 characters', text: 'Hello', copy: true, download: true });
});

test('once a PDF is made the run button gives way to Download as the one filled button; before that the run button is there', () => {
  const part = () => ({ hidden: false, disabled: false, className: '', innerHTML: '', textContent: '', classList: { add() {}, remove() {}, toggle() {} } });
  const parts = { '#abar': part(), '#b-act': part(), '#b-copy': part(), '#b-dl': part(), '#status': part() };
  const render = read('ui/proto/render.js');
  const made = wirePage('pdf_metadata_strip');
  const context = { $: sel => parts[sel] || null, tstate: () => made.ts, BYID: { pdf_metadata_strip: { id: 'pdf_metadata_strip', n: 'Remove details' } }, BESPOKE: {}, st: {},
    ico: () => '', canRun: () => true, needsKey: () => false, hydrate() {}, countButtons() {} };
  vm.runInNewContext([lineOf(read('ui/proto/core.js'), /^const esc=.*$/m), cut(render, 'function bar(spec)'), cut(render, 'function busyLabel(label)'), 'globalThis.bar=bar;'].join('\n'), context);
  const spec = SPECS.pdf_metadata_strip, shown = () => ['#b-act', '#b-copy', '#b-dl'].filter(id => !parts[id].hidden);
  made.ts.files = [made.rowOf(file('lease.pdf'))];
  context.bar(spec);
  assert.deepEqual(shown(), ['#b-act']);
  assert.equal(parts['#b-act'].disabled, false);
  assert.ok(parts['#b-act'].innerHTML.includes(spec.action));
  // A file was made: the same result the PDF pages build (resultFor).
  made.ts.out = { name: 'lease_metadata-removed.pdf', blob: { size: 2000 } };
  Object.assign(made.ts, { done: true, result: made.resultFor(made.spec, made.ts, P.done('pdf_metadata_strip')) });
  context.bar(spec);
  assert.deepEqual(shown(), ['#b-dl']);
  assert.equal(parts['#b-dl'].className, 'btn primary');
  // Text can be copied too, and Download stays the filled one.
  Object.assign(made.ts, { result: { kind: 'text', copy: true, download: true } });
  context.bar(spec);
  assert.deepEqual(shown(), ['#b-copy', '#b-dl']);
  assert.equal(parts['#b-dl'].className, 'btn primary');
  assert.notEqual(parts['#b-copy'].className, 'btn primary');
});

test('Extract pages ends as one ZIP of the named PDFs, and odd or even pages as one PDF', () => {
  const files = [{ name: 'Annual report.pdf', size: 5000 }];
  const groups = P.coreRequest('pdf_split', { parity: 'Page ranges' }, { groups: [{ name: 'cover.pdf', pageRanges: '1' }, { name: 'appendix.pdf', pageRanges: '2-4' }, { name: 'rest.pdf', pageRanges: '5' }] });
  assert.equal(groups.task, 'split-groups');
  assert.deepEqual(plain(P.done('pdf_split', { files, ...groups })), { headline: '3 PDFs created', detail: 'They are saved together in one ZIP file.' });
  assert.equal(P.outputName(groups.task, files, groups.options), 'Annual_report_split-pages.zip');
  for (const [label, parity, headline] of [['Odd pages', 'odd', 'Odd pages saved'], ['Even pages', 'even', 'Even pages saved']]) {
    const one = P.coreRequest('pdf_odd_even_pages', { parity: label });
    assert.deepEqual(plain(one), { task: 'split', options: { parity, pageRanges: '' } });
    assert.deepEqual(plain(P.done('pdf_odd_even_pages', { files, ...one })), { headline, detail: 'In one new PDF, in page order.' });
    assert.equal(P.outputName(one.task, files, one.options), `Annual_report_${parity}-pages.pdf`);
  }
  // The Download button is named after what is saved (ui/proto/parity-fix-pdfcalc.js pdfAfter reads the result's name).
  assert.match(read('ui/proto/parity-fix-pdfcalc.js'), /\/\\\.zip\$\/i\.test\(title\)\?'Download ZIP':'Download PDF'/);
});

test('Extract pages cannot run until every new PDF has its pages, and says so', () => {
  const calc = read('ui/proto/parity-fix-pdfcalc.js');
  const rule = `${lineOf(calc, /^const groups=.*$/m)}\n${lineOf(calc, /^ {2}if\(spec\.id==='pdf_split'&&v\.parity==='Page ranges'&&!ts\.done\)\{.*$/m)}`;
  const spec = SPECS.pdf_split;
  const after = (v, { files = [{ name: 'a.pdf' }], done = false } = {}) => {
    const act = { disabled: false }, s = { textContent: 'ready' };
    vm.runInNewContext(rule, { spec, v, ts: { done }, files, act, s, t: {}, canRun: () => true });
    return [act.disabled, s.textContent];
  };
  const ranges = (g1pages, g2pages) => ({ parity: 'Page ranges', g1name: 'part-1.pdf', g1pages, g2name: 'part-2.pdf', g2pages });
  assert.deepEqual(after(ranges('1-3', '')), [true, 'Choose the pages for each new PDF to continue.']);
  assert.deepEqual(after(ranges('1-3', '   ')), [true, 'Choose the pages for each new PDF to continue.']);
  assert.deepEqual(after(ranges('1-3', '4')), [false, 'ready']); // the last range typed: nothing else has to happen
  assert.deepEqual(after({ parity: 'Odd pages', g1pages: '', g2pages: '' }), [false, 'ready']); // odd or even pages need no ranges
  assert.deepEqual(after(ranges('', ''), { files: [] }), [false, 'ready']); // with no file the bar already asks for one
  // The page asks for the ranges in these words, and starts with none typed in.
  for (const id of ['g1pages', 'g2pages']) {
    const field = spec.fields.find(f => f.id === id);
    assert.equal(field.placeholder, 'For example: 1-3, 5');
    assert.equal(field.default ?? '', '');
  }
});

test('every task of the 1.0.190 PDF workbench still has a tool with a page of its own', () => {
  const ids = new Set(TOOLS.map(t => t.id));
  const tasks = new Set(Object.values(P.CORE));
  for (const task of ['merge', 'split', 'compress', 'images', 'delete-pages', 'reorder-pages', 'tables', 'text', 'unlock', 'protect', 'metadata']) assert.ok(tasks.has(task), `${task} runs from a tool`);
  for (const id of [...PDF_TOOLS, 'bank_statement']) {
    assert.ok(ids.has(id), `${id} is in the catalogue`);
    assert.ok(SPECS[id], `${id} has a page`);
  }
  assert.equal(P.CORE.pdf_table_extractor, 'tables');
  assert.equal(P.CORE.pdf_text_extract, 'text');
  // What the old page said beside those tasks is still said.
  assert.match(SPECS.pdf_unlock.fields.find(f => f.id === 'password').help, /OfficeKit never guesses passwords\./);
  assert.match(SPECS.pdf_table_extractor.input.hint, /Only tables with lines around every cell can be read, and not scanned pages\./);
  assert.match(SPECS.pdf_text_extract.fields.find(f => f.id === 'pages').help, /Scanned pages have no text to copy\./);
  assert.match(SPECS.pdf_delete_pages.input.hint, /at least one page must remain/);
});

test('images are checked by the slice (200 at most) and PDFs by the core rules, each in its own words', () => {
  const images = wirePage('pdf_from_images', Array.from({ length: 200 }, (_, i) => file(`scan-${i}.png`)));
  assert.equal(images.ts.files.length, 200);
  assert.equal(images.accept(images.spec, [file('extra.png')]), false);
  assert.equal(images.ts.files.length, 200);
  assert.equal(images.ts.pdfMsg, 'Images to PDF accepts no more than 200 images.');
  const merge = wirePage('pdf_merge');
  assert.equal(merge.accept(merge.spec, Array.from({ length: 21 }, (_, i) => file(`part-${i}.pdf`))), false);
  assert.equal(merge.ts.pdfMsg, 'Merge accepts no more than 20 PDF files.');
  assert.equal(merge.ts.files.length, 0);
  const one = wirePage('pdf_compress');
  assert.equal(one.accept(one.spec, [file('notes.png')]), false);
  assert.equal(one.ts.pdfMsg, 'Select non-empty PDF files only.');
  assert.equal(one.accept(one.spec, [file('a.pdf'), file('b.pdf')]), false);
  assert.equal(one.ts.pdfMsg, 'This task accepts one PDF. Choose a single file.');
});

test('the images limit the page shows is the slice\'s own limit', () => {
  const spec = SPECS.pdf_from_images.input;
  assert.equal(spec.hint, SL.limitFor('images-to-pdf').replace(' MiB', ' MB'));
  const full = Array.from({ length: spec.max }, (_, i) => ({ name: `s${i}.png`, size: 10, type: 'image/png' }));
  assert.equal(SL.acceptFiles('images-to-pdf', full.slice(1), [full[0]]).files.length, spec.max);
  assert.match(SL.acceptFiles('images-to-pdf', full, [full[0]]).error, new RegExp(`no more than ${spec.max} images`));
  assert.equal(SPECS.pdf_merge.input.max, 20);
  assert.equal(SPECS.pdf_merge.input.min, 2);
});

test('rows of a tool that takes several files move with ⌥↑ and ⌥↓; a plain arrow, and a one-file tool, move nothing', () => {
  for (const [id, names] of [['pdf_from_images', ['a.png', 'b.png', 'c.png']], ['pdf_merge', ['a.pdf', 'b.pdf', 'c.pdf']]]) {
    const p = wirePage(id, names.map(n => file(n)));
    assert.equal(p.press('ArrowDown', false), 0, 'a plain arrow is left to the page');
    assert.deepEqual(p.names(), names);
    assert.equal(p.press('ArrowDown', true), 1, '⌥↓ is taken');
    assert.deepEqual(p.names(), [names[1], names[0], names[2]]);
    assert.equal(p.press('ArrowUp', true, 2), 1);
    assert.deepEqual(p.names(), [names[1], names[2], names[0]]);
    p.press('ArrowUp', true, 0); p.press('ArrowDown', true, 2); // the ends stay where they are
    assert.deepEqual(p.names(), [names[1], names[2], names[0]]);
    assert.equal(p.press('ArrowLeft', true), 0);
  }
  const single = wirePage('pdf_compress', [file('a.pdf')]);
  assert.ok(!single.batch('pdf_compress'));
  assert.equal(single.press('ArrowDown', true), 0);
});

test('a new file, or a new order, drops the result made from the old one', () => {
  const p = wirePage('pdf_merge', [file('a.pdf'), file('b.pdf')]);
  const finish = () => Object.assign(p.ts, { done: true, result: { kind: 'file', title: 'a_merged.pdf' }, out: { name: 'a_merged.pdf', blob: { size: 9 } }, unlockWrong: true, pdfMsg: 'old', stopNote: 'old', error: 'old' });
  finish();
  assert.equal(p.accept(p.spec, [file('c.pdf')]), true);
  assert.deepEqual(p.names(), ['a.pdf', 'b.pdf', 'c.pdf']);
  assert.deepEqual(plain([p.ts.done, p.ts.result, p.ts.out, p.ts.unlockWrong, p.ts.pdfMsg, p.ts.stopNote, p.ts.error]), [false, null, null, false, '', '', null]);
  finish();
  p.move(p.spec, 0, 1);
  assert.deepEqual(p.names(), ['b.pdf', 'a.pdf', 'c.pdf']);
  assert.deepEqual(plain([p.ts.done, p.ts.result, p.ts.out]), [false, null, null]);
  // A refused file leaves what was made alone and says why.
  finish();
  assert.equal(p.accept(p.spec, [file('notes.png')]), false);
  assert.equal(p.ts.done, true);
  assert.equal(p.ts.pdfMsg, 'Select non-empty PDF files only.');
});

test('a file name is written on the page as text, whatever it holds', () => {
  const render = read('ui/proto/render.js');
  const context = { ico: () => '' };
  vm.runInNewContext([lineOf(read('ui/proto/core.js'), /^const esc=.*$/m), lineOf(render, /^const ext=.*$/m), lineOf(render, /^const ftype=.*$/m), cut(render, 'function inputHTML(spec,ts)'), 'globalThis.inputHTML=inputHTML;'].join('\n'), context);
  const name = '"><img src=x onerror=alert(1)>.pdf', meta = '<b>1 KB</b>';
  for (const input of [{ kind: 'files', multiple: true, reorder: true }, { kind: 'two-files' }]) {
    const html = context.inputHTML({ input }, { files: [{ name, meta }], files2: [{ name, meta }] });
    assert.ok(html.includes('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;.pdf'), 'the name is there, escaped');
    assert.ok(!/<img|<b>1 KB/.test(html), 'and no markup of its own');
  }
  // The PDF pages' own markup: every name written into it goes through esc().
  const raw = [...wire.matchAll(/(.)(\$\{[^{}]*\b(?:name|title)\b[^{}]*\})(.)/g)].filter(([, before, , after]) => /[>"]/.test(before) || /[<"]/.test(after))
    .map(([, , written]) => written).filter(written => !written.includes('esc('));
  assert.deepEqual(raw, []);
});
