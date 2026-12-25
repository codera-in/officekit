import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { privacyCodeSource } from '../scripts/build-app-ui.mjs';

// The "Find & mask personal information" tests of the 1.0.190 window (legacy/tests/pii-redaction-ui.mjs), brought to
// the new page, Hide personal details. The page's file half is ui/wire/privacy.js (HIDE.source: the review request and
// its check, the page picture, the copy request and its name); what is chosen is ui/look/hide.js (HIDE, hdTake, hdScan,
// hdSet, hdFlip, hdMake). Both run here as they ship, on a stand-in fetch; nothing is drawn. What a place reads in the
// preview is tests/app-hide-preview.test.mjs.
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const legacy = read('legacy/index.html'), hide = read('ui/look/hide.js'), wire = read('ui/wire/privacy.js');
const plain = x => JSON.parse(JSON.stringify(x));

// A top-level declaration of ui/look/hide.js, by name: a one-line const, or a function up to its closing brace.
const line = name => { const found = hide.split('\n').filter(l => l.startsWith(`const ${name}=`)); assert.equal(found.length, 1, `one "const ${name}=" in ui/look/hide.js`); return found[0]; };
function fn(name) {
  const at = new RegExp(`^(async )?function ${name}\\(`, 'm').exec(hide);
  assert.ok(at, `function ${name} in ui/look/hide.js`);
  let depth = 0;
  for (let i = hide.indexOf('{', at.index); i < hide.length; i += 1) {
    if (hide[i] === '{') depth += 1;
    else if (hide[i] === '}' && --depth === 0) return hide.slice(at.index, i + 1);
  }
  return assert.fail(`function ${name} has no end`);
}
const hideState = hide.slice(hide.indexOf('const HIDE={'), hide.indexOf('};', hide.indexOf('const HIDE={')) + 2);
// The page's file half: from its type list to the end of HIDE.source.
const fileHalf = wire.slice(wire.indexOf('const PII_TYPES='), wire.indexOf('/* ── open and leaving'));
assert.ok(hideState.startsWith('const HIDE={') && fileHalf.includes('HIDE.source={'), 'the page and its file half are where they were');

// One page: a fetch that answers from `answers` (a list of Responses or functions of the request) and keeps what was sent.
function page(answers = []) {
  const sent = [], opened = [], urls = [];
  const fetch = async (url, init) => { sent.push({ url, init, form: init.body instanceof FormData ? Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : v.name])) : null });
    const next = answers.shift(); if (!next) throw new Error('no answer'); return typeof next === 'function' ? next(url, init) : next; };
  const context = {
    window: { fetch }, OfficeKitApi: { url: p => p }, FormData, File, Blob, Uint8Array, atob, AbortController, decodeURIComponent,
    URL: { createObjectURL: b => { urls.push(b); return `blob:${urls.length}`; }, revokeObjectURL() {} },
    hdDraw() {}, hdPanel() {}, hdSync() {}, hdRedraw() {}, hdHere: () => true, toast() {}, st: {}, NB: {}, openToolNav: id => opened.push(id),
    resultSave: async (blob, name) => ({ state: 'saved', name }), resultCopy: async () => {},
  };
  context.PV = vm.runInNewContext(`${privacyCodeSource(legacy)}\n({readResponse:officekitReadApiResponse,outputName:officekitPiiOutputFilename,copyImage:officekitWriteScreenshotClipboardImage})`,
    { BigInt, Math, Number, Error, Object, URLSearchParams, JSON, Set, Array, String });
  const code = [hideState, line('HD_WHAT'), line('hdOn'), line('hdCount'), line('hdChanged'), line('hdSet'), fn('hdForget'), fn('hdTake'), fn('hdRows'), fn('hdFlip'), fn('hdScan'), fn('hdMake'), fileHalf,
    '({HIDE,hdTake,hdScan,hdMake,hdSet,hdFlip,hdCount,NB})'].join('\n');
  return { ...vm.runInNewContext(code, context), sent, opened, urls };
}
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const file = (name, type = '', text = 'Maya, maya@example.com, Acme Systems LLC') => new File([text], name, { type });
const id = c => c.repeat(24);
const find = (c, type, value, start, end, suggested = true) => ({ id: id(c), type, label: type, value, hidden: `${value[0]}•••`, suggested, block: 'text', start, end });
const textReport = (matches = [find('a', 'email', 'maya@example.com', 6, 22)]) => ({ filename: 'note.txt', format: 'TXT', matches, pages: null, blocks: [{ id: 'text', where: 'Text', text: 'Maya, maya@example.com, Acme Systems LLC' }], sheets: null, more: false });
const pageReport = (matches = [{ id: id('a'), type: 'card', label: 'card', value: '4111 1111 1111 1111', hidden: '•••• 1111', suggested: true, page: 2, box: [0.1, 0.2, 0.5, 0.25] }]) =>
  ({ filename: 'statement.pdf', format: 'PDF', matches, pages: [{ width: 612, height: 792 }, { width: 612, height: 792 }], blocks: null, sheets: null, more: false });

test('the tool is in Privacy & Security and takes the file kinds 1.0.190 took, and says why another kind is refused', () => {
  assert.match(read('officekit/engines/engine_comms.py'), /"id": "pii_redaction".*"category": "Privacy & Security"/);
  assert.equal(JSON.parse(read('ui/tools.json')).find(t => t.id === 'pii_redaction').c, 'Privacy & Security');
  const p = page();
  assert.deepEqual(plain(p.HIDE.accept), ['.txt', '.md', '.csv', '.pdf', '.png', '.jpg', '.jpeg', '.webp', '.tif', '.tiff', '.bmp', '.gif', '.docx', '.xlsx', '.pptx']);
  // 1.0.190's own accept list, read from its page.
  assert.equal(p.HIDE.accept.join(','), /id="pii-file-input"[^>]*accept="([^"]+)"/.exec(legacy)[1]);
  p.hdTake({ name: 'setup.exe', size: 10 });
  assert.equal(p.HIDE.file, null);
  assert.match(p.HIDE.err, /OfficeKit can’t read this kind of file here\. Use a PDF, Word, Excel or PowerPoint file, a picture or plain text\./);
  p.hdTake({ name: 'empty.txt', size: 0 });
  assert.equal(p.HIDE.err, 'This file is empty.');
  p.hdTake({ name: 'huge.pdf', size: 64 * 1024 * 1024 + 1 });
  assert.equal(p.HIDE.err, 'This file is over 64 MB. Choose a smaller one.');
  const ok = { name: 'Scan.JPEG', size: 10 };
  p.hdTake(ok);
  assert.equal(p.HIDE.file, ok);
  assert.equal(p.HIDE.err, '');
});

test('the review answer is checked before anything is shown: its shape, safe ids, known kinds, and every find inside the file', async () => {
  // Each answer is asked for with the file it names: an answer for another file is refused (tests/app-gaps-pdf-files.test.mjs).
  const review = async report => { const p = page([json(report)]); const got = await p.HIDE.source.review(file(report.filename)); return { got, sent: p.sent }; };
  const { got, sent } = await review(textReport());
  assert.equal(sent[0].url, '/api/privacy/pii/review');
  assert.equal(sent[0].init.method, 'POST');
  assert.deepEqual(sent[0].form, { file: 'note.txt' });
  assert.equal(got.matches[0].id, id('a'));
  assert.equal(got.format, 'TXT');
  for (const type of ['username', 'ip_address', 'organization']) assert.equal((await review(textReport([find('c', type, 'Acme Systems LLC', 24, 40, false)]))).got.matches[0].type, type);
  assert.equal((await review(pageReport())).got.pages.length, 2);
  const refused = /OfficeKit could not read its own answer\. Try the file again\./;
  const one = textReport().matches[0];
  await assert.rejects(review(textReport([{ ...one, id: 'unsafe' }])), refused);
  await assert.rejects(review(textReport([one, one])), refused, 'the same id twice');
  await assert.rejects(review(textReport([{ ...one, type: 'cloud' }])), refused);
  await assert.rejects(review(textReport([{ ...one, suggested: 'certain' }])), refused);
  await assert.rejects(review(textReport([{ ...one, value: '' }])), refused);
  await assert.rejects(review(textReport([{ ...one, end: 400 }])), refused, 'a find past the end of its text');
  await assert.rejects(review(textReport([{ ...one, block: 'other' }])), refused, 'a find in text the answer did not bring');
  await assert.rejects(review(pageReport([{ ...pageReport().matches[0], page: 3 }])), refused, 'a find on a page the file does not have');
  await assert.rejects(review(pageReport([{ ...pageReport().matches[0], box: [0.5, 0.2, 0.1, 0.25] }])), refused, 'a box turned inside out');
  await assert.rejects(review({ ...textReport(), pages: [{ width: 1, height: 1 }] }), refused, 'pages and text at once');
  await assert.rejects(review({ ...textReport(), matches: 'none' }), refused);
  // A refusal from the engine is said in its own words.
  await assert.rejects(page([json({ detail: 'This PDF is locked. Unlock it first.' }, 422)]).HIDE.source.review(file('a.pdf')), /This PDF is locked\. Unlock it first\./);
});

test('what the scan is sure of is hidden to begin with; what it is unsure of waits to be chosen', async () => {
  const sure = find('a', 'email', 'maya@example.com', 6, 22), unsure = find('b', 'organization', 'Acme Systems LLC', 24, 40, false);
  const p = page([json(textReport([sure, unsure]))]);
  p.hdTake(file('note.txt'));
  assert.equal(p.HIDE.how, 'mask', 'a hint is kept unless Black out is chosen');
  await p.hdScan();
  assert.equal(p.HIDE.stage, 'review');
  assert.deepEqual([...p.HIDE.on], [id('a')]);
  assert.deepEqual(plain(p.HIDE.items.map(r => [r.value, r.maybe])), [['maya@example.com', false], ['Acme Systems LLC', true]]);
  assert.equal(p.hdCount(), 1);
  // The unsure ones sit under their own heading, which says they are not hidden yet.
  assert.match(fn('hdSide'), /maybe\.length\?hdGroup\('Have a look at these',maybe,'They could be private, or not\. Click the ones to hide\.'\)/);
  assert.match(fn('hdBar'), /'Your original stays as it is\.'/);
});

test('hiding or showing a whole group changes every place in it and the count; one place can be changed alone', async () => {
  const twice = [find('b', 'organization', 'Acme Systems LLC', 24, 40, false), find('c', 'organization', 'Acme Systems LLC', 0, 4, false), find('d', 'username', 'maya', 6, 10, false)];
  const p = page([json(textReport([find('a', 'email', 'maya@example.com', 6, 22), ...twice]))]);
  p.hdTake(file('note.txt'));
  await p.hdScan();
  const maybe = p.HIDE.items.filter(r => r.maybe);
  assert.equal(maybe.length, 2);
  assert.equal(p.hdCount(), 1);
  p.hdSet(maybe, true);
  assert.equal(p.hdCount(), 4);
  assert.ok(maybe.every(r => r.hits.every(m => p.HIDE.on.has(m.id))));
  p.hdFlip(id('c'));
  assert.equal(p.hdCount(), 3);
  assert.deepEqual(plain(maybe[0].hits.map(m => p.HIDE.on.has(m.id))), [true, false], 'one of its two places');
  p.hdSet(maybe, false);
  assert.deepEqual([...p.HIDE.on], [id('a')]);
  assert.equal(p.HIDE.undo.length, 3, 'each change can be undone');
});

test('a file that cannot be read goes back to the start with the reason, and nothing of it is kept', async () => {
  const p = page([json({ detail: 'No readable text was found in this file.' }, 422)]);
  p.hdTake(file('blank.pdf'));
  await p.hdScan();
  assert.equal(p.HIDE.stage, 'start');
  assert.equal(p.HIDE.err, 'No readable text was found in this file.');
  assert.equal(p.HIDE.rep, null);
  assert.equal(p.HIDE.on.size, 0);
});

test('a PDF page is shown as a picture made on this Mac, and a picture file is shown as itself', async () => {
  const png = Buffer.from('page').toString('base64');
  const p = page([json({ page_count: 2, pages: [{ page_number: 2, data_base64: png }] })]);
  const pdf = file('statement.pdf', 'application/pdf');
  assert.equal(await p.HIDE.source.page(pdf, 2, 800), 'blob:1');
  assert.equal(p.sent[0].url, '/api/pdf/page-thumbnails');
  assert.deepEqual(p.sent[0].form, { file: 'statement.pdf', page_numbers: '2', max_edge: '800' });
  assert.equal(p.urls[0].type, 'image/png');
  assert.equal(await p.urls[0].text(), 'page');
  const photo = file('badge.jpeg', 'image/jpeg');
  assert.equal(await p.HIDE.source.page(photo, 1, 800), 'blob:2');
  assert.equal(p.urls[1], photo);
  assert.equal(p.sent.length, 1, 'no request for a picture');
  assert.doesNotMatch(hide + fileHalf, /iframe/);
});

test('a PDF page that cannot be drawn is refused, so the page marks it instead of showing a wrong one', async () => {
  const pdf = file('statement.pdf', 'application/pdf');
  await assert.rejects(page([json({ pages: [{ page_number: 1, data_base64: 'cGFnZQ==' }] })]).HIDE.source.page(pdf, 2, 800), /This page could not be shown\./);
  await assert.rejects(page([json({ pages: [] })]).HIDE.source.page(pdf, 1, 800), /This page could not be shown\./);
  await assert.rejects(page([json({ detail: 'The PDF page could not be rendered.' }, 422)]).HIDE.source.page(pdf, 1, 800), /The PDF page could not be rendered\./);
  assert.match(fn('hdPictures'), /catch\(_\)\{ if\(fig\.isConnected\) fig\.classList\.add\('miss'\); \}/);
  assert.match(read('ui/look/look.css'), /\.hd-pg\.miss::after\{content:"This page can’t be shown, but it was searched\."/);
});

test('the copy is asked for with only what is hidden, in the chosen way, and is a separate file named after the original', async () => {
  const copy = (name, type = 'text/plain') => new Response(new Blob(['Maya, m•••, Acme'], { type }), { headers: { 'Content-Disposition': `attachment; filename="${name}"` } });
  const sure = find('a', 'email', 'maya@example.com', 6, 22), unsure = find('b', 'organization', 'Acme Systems LLC', 24, 40, false);
  const p = page([json(textReport([sure, unsure])), copy('note-masked.txt'), copy('note-redacted.txt'), copy('note-redacted.txt')]);
  const original = file('note.txt', 'text/plain');
  p.hdTake(original);
  await p.hdScan();
  const first = await p.hdMake();
  assert.equal(p.sent[1].url, '/api/privacy/pii/redact');
  assert.equal(p.sent[1].init.method, 'POST');
  assert.deepEqual(p.sent[1].form, { file: 'note.txt', selected_ids: JSON.stringify([id('a')]), mode: 'mask' });
  assert.equal(first.name, 'note-masked.txt');
  assert.equal(await first.blob.text(), 'Maya, m•••, Acme');
  assert.notEqual(first.file, original);
  assert.equal(await original.text(), 'Maya, maya@example.com, Acme Systems LLC', 'the original is as it was');
  // Asked again with nothing changed, the same copy is used.
  assert.equal(await p.hdMake(), first);
  assert.equal(p.sent.length, 2);
  // Black out, then one more detail: each change makes the copy again.
  p.HIDE.how = 'redact';
  assert.equal((await p.hdMake()).name, 'note-redacted.txt');
  assert.equal(p.sent[2].form.mode, 'redact');
  p.hdFlip(id('b'));
  p.HIDE.own.push({ id: 'own1', own: true, block: 'text', start: 0, end: 4, value: 'Maya' });
  await p.hdMake();
  assert.deepEqual(JSON.parse(p.sent[3].form.selected_ids), [id('a'), id('b')]);
  assert.deepEqual(JSON.parse(p.sent[3].form.extra), [{ block: 'text', start: 0, end: 4 }]);
});

test('a copy that could not be made says why, and an empty one is never saved', async () => {
  const make = answer => page([answer]).HIDE.source.make(file('note.txt'), { ids: [id('a')], extra: [], mode: 'mask' });
  await assert.rejects(make(json({ detail: 'Choose at least one detail to hide.' }, 422)), /Choose at least one detail to hide\./);
  await assert.rejects(make(new Response(new Blob([]))), /The copy is too large to save safely\./);
});

test('the copy keeps its true extension when the answer names none or a wrong one', async () => {
  const made = async (source, said, type, mode) => (await page([new Response(new Blob(['x'], { type }), said ? { headers: { 'Content-Disposition': `attachment; filename="${said}"` } } : {})])
    .HIDE.source.make(file(source), { ids: [id('a')], extra: [], mode })).name;
  assert.equal(await made('records.csv', '', 'text/csv', 'mask'), 'records-masked.csv');
  assert.equal(await made('badge.jpeg', 'badge-masked.jpeg', 'image/png', 'mask'), 'badge-masked.png');
  assert.equal(await made('report.pdf', 'report-redacted.pdf', 'application/pdf', 'redact'), 'report-redacted.pdf');
  assert.equal(await made('notes.txt', '../../etc/passwd', 'text/plain', 'redact'), 'notes-redacted.txt');
  // The 1.0.190 function itself, as the build cuts it into the bundle.
  const outputName = vm.runInNewContext(`${privacyCodeSource(legacy)}\nofficekitPiiOutputFilename`, { BigInt, Math, Number, Error, Object, URLSearchParams, JSON, Set, Array, String });
  assert.equal(outputName({ name: 'records.csv' }, '', 'mask', 'text/csv'), 'records-masked.csv');
  assert.equal(outputName({ name: 'badge.jpeg' }, 'badge-masked.jpeg', 'mask', 'image/png'), 'badge-masked.png');
  assert.equal(outputName({ name: 'report.pdf' }, 'report-redacted.pdf', 'redact', 'application/pdf'), 'report-redacted.pdf');
});

test('a picture copy opens in the Image editor as the copy, and only a picture offers it', async () => {
  const p = page();
  const blob = new Blob(['png'], { type: 'image/png' });
  p.HIDE.source.edit({ blob, name: 'badge-masked.png' });
  assert.deepEqual(p.opened, ['screenshot_editor']);
  assert.equal(p.NB.editFile.file.name, 'badge-masked.png');
  assert.equal(p.NB.editFile.file.type, 'image/png');
  assert.equal(await p.NB.editFile.file.text(), 'png');
  assert.equal(p.NB.editFile.note, 'This is the copy with details hidden. Saving makes another picture.');
  assert.match(fn('hdSide'), /pic=HIDE\.out\.blob\.type\.startsWith\('image\/'\);[\s\S]*\$\{pic&&HIDE\.source\.edit\?'<a class="link" data-hdo="edit">Open it in the Image editor<\/a>':''\}/);
});

test('the Image editor offers the approved annotation tools: Text, Highlight, Circle and Rectangle', () => {
  const editor = read('ui/wire/screenshot.js');
  assert.match(editor, /const rail=\(tool,key,label,icon,id\)=>`<button type="button"\$\{id\?` id="screenshot-tool-\$\{id\}"`:''\} data-screenshot-tool="\$\{tool\}"/);
  for (const tool of ['text', 'highlight']) assert.match(editor, new RegExp(`\\$\\{rail\\('${tool}',`), tool);
  for (const tool of ['circle', 'rectangle']) assert.match(editor, new RegExp(`data-screenshot-tool="${tool}"`), tool);
});
