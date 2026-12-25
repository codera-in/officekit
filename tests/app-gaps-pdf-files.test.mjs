import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The gaps recorded for PDF, files and data while the 1.0.190 tests were migrated (docs/parity/test-migration/
// node-pdf-files-data.md, browser-calculators-data-files.md and browser-pdf-images-screenshots.md, "Gaps"), closed:
// the pure half of each fix runs here as it ships. What a person sees is ui-tests/gaps-pdf-files.spec.mjs.
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const plain = x => JSON.parse(JSON.stringify(x));

const pdfWindow = {};
vm.runInNewContext(read('ui/data/pdf.js'), { window: pdfWindow, Object, Number, String, Array, Error, parseInt, Math, TextEncoder });
const P = pdfWindow.OfficeKitPdf;

test('a failed PDF tool offers Report bug for a failure of the app, and not for a mistake the person fixes', () => {
  // 1.0.190 pdfFailureShouldReport (legacy/tests/pdf-workbench-ui.mjs, pdf-unlock-bundle.mjs).
  assert.equal(P.failureReports('unlock', 'Incorrect password. Please try again.', 422), false);
  assert.equal(P.failureReports('unlock', 'PDF processing failed.', 500), true);
  assert.equal(P.failureReports('protect', 'Incorrect password.', 500), true);
  // The request itself failed, or an answer that is no PDF: the app's failure.
  assert.equal(P.failureReports('compress', 'Load failed', -1), true);
  assert.equal(P.failureReports('compress', 'The PDF response was invalid.', 200), true);
  assert.equal(P.failureReports('compress', 'OfficeKit request failed (503)', 503), true);
  // Refused before any request, or refused by the local API as input (DESIGN_SYSTEM.md, Input mistake, 2026-12-01).
  assert.equal(P.failureReports('merge', 'Select between 2 and 20 PDF files to merge.', 0), false);
  for (const status of [400, 403, 409, 413, 415, 422]) assert.equal(P.failureReports('compress', 'The PDF could not be read. Choose another PDF.', status), false, `status ${status}`);
});

test('a PDF password over 127 bytes is refused in bytes, counted as the 1.0.190 client counts it', async () => {
  const { pdfClientSource } = await import('../scripts/build-app-ui.mjs');
  const client = vm.runInNewContext(`${pdfClientSource(read('legacy/index.html'))};officekitPdfPasswordValidationMessage`, { TextEncoder, Array, String, Error, Object, Number, JSON, Set, Math });
  assert.equal(P.passwordTooLong(''), '');
  assert.equal(P.passwordTooLong('x'.repeat(127)), '');
  assert.equal(P.passwordTooLong('x'.repeat(128)), 'That password is too long for a PDF (127 bytes at most; this one is 128).');
  // Well under 127 characters, and still too long: the limit is bytes.
  assert.equal(P.passwordTooLong('é'.repeat(63)), '');
  assert.equal(P.passwordTooLong('é'.repeat(64)), 'That password is too long for a PDF (127 bytes at most; this one is 128).');
  assert.equal(P.passwordTooLong('😀'.repeat(32)), 'That password is too long for a PDF (127 bytes at most; this one is 128).');
  // 16 characters that grow when normalized (legacy/tests/pdf-workbench-ui.mjs).
  assert.match(P.passwordTooLong('ﷺ'.repeat(16)), /this one is \d{3,}\)\.$/);
  for (const value of ['', 'correct horse battery', 'x'.repeat(127), 'x'.repeat(128), 'é'.repeat(63), 'é'.repeat(64), '😀'.repeat(31), '😀'.repeat(32), 'ﷺ'.repeat(16), 'ﷺ'.repeat(3)])
    assert.equal(!!P.passwordTooLong(value), /127/.test(client(value)), `agrees with the client for ${value.slice(0, 4)}… × ${value.length}`);
  // The wrong unit is gone from the page code.
  assert.doesNotMatch(read('ui/proto/parity-fix-pdfcalc.js'), /127 characters/);
});

test('Protect marks the boxes to fix as 1.0.190 did: the password when it is too long, the confirmation whenever the pair is not right', () => {
  // legacy/ui-tests/pdf-protect.spec.mjs › validation marks the fields and keeps the action disabled.
  const open = (password, confirm) => plain(P.protectInvalid({ mode: 'Password to open', password, confirm }));
  assert.deepEqual(open('', ''), []);
  assert.deepEqual(open('correct horse battery', 'correct horse battery'), []);
  assert.deepEqual(open('correct horse battery', ''), ['confirm']);
  assert.deepEqual(open('', 'correct horse battery'), ['confirm']);
  assert.deepEqual(open('correct horse battery', 'correct horse battery staple'), ['confirm']);
  assert.deepEqual(open('😀'.repeat(32), '😀'.repeat(32)), ['password', 'confirm']);
  // The owner pair, and each mode's own boxes; a box of a mode that is not on screen is never named.
  assert.deepEqual(plain(P.protectInvalid({ mode: 'Restrict only', password: 'left over', confirm: '', owner: 'owner-secret', ownerConfirm: 'owner-secrex' })), ['ownerConfirm']);
  assert.deepEqual(plain(P.protectInvalid({ mode: 'Restrict only', owner: 'x'.repeat(128), ownerConfirm: 'x'.repeat(128) })), ['owner', 'ownerConfirm']);
  assert.deepEqual(plain(P.protectInvalid({ mode: 'Both', passwordBoth: 'open-secret-1', confirmBoth: 'open-secret-2', ownerBoth: 'owner-secret', ownerConfirmBoth: 'owner-secret' })), ['confirmBoth']);
  assert.deepEqual(plain(P.protectInvalid({ mode: 'Both', passwordBoth: 'open-secret-1', confirmBoth: 'open-secret-1', ownerBoth: 'owner-secret', ownerConfirmBoth: '' })), ['ownerConfirmBoth']);
  // The answer names boxes only: no password is in it.
  assert.doesNotMatch(JSON.stringify(P.protectInvalid({ mode: 'Both', passwordBoth: 'open-secret-1', confirmBoth: 'open-secret-2', ownerBoth: 'owner-secret', ownerConfirmBoth: '' })), /secret/);
});

test('Delete pages says again what 1.0.190 said, that the deleted pages are still in the original and its copies, in plain words', () => {
  // legacy/tests/pdf-workbench-ui.mjs asserted /not secure redaction/ on the page. The page of 2026-12-23 says nothing of
  // "redaction" on purpose (ui-tests/pdf-before-after.spec.mjs › Page tools keep their shortcuts folded away…), so the
  // warning is back without that word.
  const old = /note\.textContent = '(Deleting pages creates a new PDF\. It is not secure redaction;[^']+)'/.exec(read('legacy/index.html'))[1];
  assert.equal(old, 'Deleting pages creates a new PDF. It is not secure redaction; removed information may still exist in other copies or files.');
  const wire = read('ui/wire/pdf.js');
  // The real page's own markup (BESPOKE['pdf-pages']), on the delete tools only.
  const page = wire.slice(wire.indexOf("BESPOKE['pdf-pages']="));
  const says = 'Deleting pages makes a new PDF. The pages you delete stay in the original file and in any copy of it.';
  assert.ok(page.includes(`<div class="pcx-note warn pb-warn">${says}</div>`), 'the sentence is in the page the app draws');
  assert.doesNotMatch(says, /redact/i);
  assert.match(page, /\$\{del\?`<div class="pb-mode">[^\n]*pb-warn/);
});

// A one-line top-level `const name=` of a wire file's step, by name, with the lines that continue it (indented further).
function wireConst(file, name) {
  const lines = read(file).split('\n'), at = lines.findIndex(l => l.startsWith(`  const ${name}=`));
  assert.ok(at >= 0, `${file} has const ${name}`);
  let end = at + 1; while (end < lines.length && /^ {4}\S/.test(lines[end])) end += 1;
  return lines.slice(at, end).join('\n');
}

test('the CSV/TSV null marker is sent as 1.0.190 sent it: only when ticked, only for a CSV or TSV source or output, and never a marker a spreadsheet would run', () => {
  // legacy/index.html 13089–13116 (legacy/tests/file-converter-matrix-ui.mjs asserted formData.append('null_token', nullMarker)).
  const nullToken = vm.runInNewContext(`${wireConst('ui/wire/editors.js', 'nullToken')}\nnullToken`);
  const N = '\\N';
  assert.deepEqual(plain(nullToken(false, N, 'csv', 'json')), { token: '' });
  assert.deepEqual(plain(nullToken(true, N, 'csv', 'json')), { token: N });
  assert.deepEqual(plain(nullToken(true, N, 'tsv', 'xlsx')), { token: N });
  assert.deepEqual(plain(nullToken(true, N, 'json', 'csv')), { token: N });
  assert.deepEqual(plain(nullToken(true, N, 'xlsx', 'tsv')), { token: N });
  assert.deepEqual(plain(nullToken(true, N, 'json', 'yaml')), { token: '' });
  assert.deepEqual(plain(nullToken(true, '-', 'csv', 'json')), { token: '-' });
  const size = 'Enter a non-empty null marker of at most 64 characters, without line breaks or control characters.';
  for (const marker of ['', 'x'.repeat(65), 'a\nb', 'a\u0000b', 'a\u007fb']) assert.deepEqual(plain(nullToken(true, marker, 'csv', 'json')), { error: size });
  assert.deepEqual(plain(nullToken(true, 'x'.repeat(64), 'csv', 'json')), { token: 'x'.repeat(64) });
  const formula = 'Choose a null marker that does not begin with =, +, -, or @, even after whitespace.';
  for (const marker of ['=NULL', '+1', '-1', '@x', '  =NULL', '\u200b=NULL']) assert.deepEqual(plain(nullToken(true, marker, 'csv', 'json')), { error: formula });
  // A marker that is refused is refused even when it would not be sent, as 1.0.190 checked it first.
  assert.deepEqual(plain(nullToken(true, '=NULL', 'json', 'yaml')), { error: formula });
  // The request carries it under the API's own name.
  assert.match(read('ui/wire/editors.js'), /body\.append\('null_token',/);
  assert.match(read('app.py'), /null_token: Optional\[str\] = Form\(default=None, max_length=64\)/);
});

test('a worksheet list is used only when it is one 1.0.190 would have used; anything else is a failed lookup', () => {
  // legacy/index.html loadXlsxSheetNames: 1 to 256 names, each a non-empty string of at most 128 characters without
  // control characters, no name twice.
  const sheetNames = vm.runInNewContext(`${wireConst('ui/wire/editors.js', 'sheetNames')}\nsheetNames`);
  assert.deepEqual(plain(sheetNames({ sheets: ['Transactions', 'Summary', '<img onerror=1>'] })), ['Transactions', 'Summary', '<img onerror=1>']);
  assert.equal(sheetNames({ sheets: Array.from({ length: 256 }, (_, i) => `S${i}`) }).length, 256);
  for (const bad of [null, undefined, {}, { detail: 'unavailable' }, { sheets: 'Transactions' }, { sheets: [] }, { sheets: Array.from({ length: 257 }, (_, i) => `S${i}`) },
    { sheets: ['A', ''] }, { sheets: ['A', 7] }, { sheets: ['A', 'A'] }, { sheets: ['x'.repeat(129)] }, { sheets: ['a\nb'] }]) assert.equal(sheetNames(bad), null, String(JSON.stringify(bad)).slice(0, 60));
  const wire = read('ui/wire/editors.js');
  assert.ok(wire.includes("const SHEET_FAIL='Could not read worksheet names. Retry or select the workbook again.';"), '1.0.190\'s words');
  assert.doesNotMatch(wire, /one sheet is used/); // the failure is no longer swallowed
});

test('Hide personal details refuses a review answer that is for another file than the one chosen', async () => {
  // legacy/tests/pii-redaction-ui.mjs › PII scan contract…: officekitPiiValidateScan(report, file) threw when
  // report.filename differed from the chosen file's name. The page's file half runs here as it ships.
  const wire = read('ui/wire/privacy.js'), half = wire.slice(wire.indexOf('const PII_TYPES='), wire.indexOf('/* ── open and leaving'));
  const answers = [];
  const context = { window: { fetch: async () => new Response(JSON.stringify(answers.shift()), { headers: { 'content-type': 'application/json' } }) }, OfficeKitApi: { url: p => p },
    FormData, File, Blob, Uint8Array, atob, URL, HD_WHAT: { email: 1 }, HIDE: {}, PV: { readResponse: r => r.json() } };
  const { HIDE } = vm.runInNewContext(`${half}\n({HIDE})`, context);
  const report = filename => ({ filename, format: 'TXT', pages: null, sheets: null, more: false, blocks: [{ id: 'text', where: 'Text', text: 'Maya, maya@example.com' }],
    matches: [{ id: 'a'.repeat(24), type: 'email', label: 'email', value: 'maya@example.com', hidden: 'm•••', suggested: true, block: 'text', start: 6, end: 22 }] });
  const ask = (answer, name) => { answers.push(answer); return HIDE.source.review(new File(['Maya, maya@example.com'], name)); };
  assert.equal((await ask(report('note.txt'), 'note.txt')).matches.length, 1);
  const refused = /OfficeKit could not read its own answer\. Try the file again\./;
  await assert.rejects(ask(report('other.txt'), 'note.txt'), refused);
  await assert.rejects(ask(report('Note.txt'), 'note.txt'), refused);
  await assert.rejects(ask({ ...report('note.txt'), filename: undefined }, 'note.txt'), refused);
  await assert.rejects(ask({ ...report('note.txt'), filename: ['note.txt'] }, 'note.txt'), refused);
  // The engine answers with what follows the last slash or backslash of the name it was sent (PiiRedactionEngine._display_name).
  assert.equal((await ask(report('b.txt'), 'a\\b.txt')).matches.length, 1);
  assert.match(read('officekit/engines/engine_pii_redaction.py'), /return PurePosixPath\(filename\.replace\("\\\\", "\/"\)\)\.name/);
});

test('meeting notes that cannot be saved say why: the store\'s own reason, as 1.0.190 showed it', () => {
  // legacy/tests/local-records.mjs › linking a coach note in a nearly full store…: the failure code is storage-full,
  // and 1.0.190 passed it to showRecordStoreError. The real saveMeetingNotes runs here on the real record store.
  const audio = read('ui/wire/audio.js'), from = audio.indexOf('  function saveMeetingNotes(r){');
  const save = audio.slice(from, audio.indexOf('\n  }\n', from) + 4);
  assert.ok(from > 0 && save.includes('REC.saveResultSnapshot('), 'saveMeetingNotes is where it was');
  const recWindow = {}; vm.runInNewContext(read('ui/data/records.js'), { window: recWindow });
  const data = {}; let n = 0, failWrites = false;
  const storage = { getItem: k => (k in data ? data[k] : null), setItem: (k, v) => { if (failWrites) throw new Error('quota'); data[k] = String(v); }, removeItem: k => { delete data[k]; } };
  const REC = recWindow.OfficeKitRecords.create(storage, () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, () => new Date(Date.UTC(2026, 11, 25, 9, 0, n)).toISOString());
  const reasons = [], said = [];
  // recFail is the app's own (ui/wire/catalogue.js): the corner note with 1.0.190's sentence.
  const recFail = vm.runInNewContext(`${read('ui/wire/catalogue.js').split('\n').find(l => l.startsWith('const recFail='))}\nrecFail`, { okCornerNote: text => reasons.push(text) });
  const saveMeetingNotes = vm.runInNewContext(`${save}\nsaveMeetingNotes`, { REC, recFail, say: (...a) => said.push(a), A: {}, meetingTitle: () => 'Meeting notes', Date });
  for (let i = 0; i < 7; i += 1) assert.ok(saveMeetingNotes({ notes: `${i}`.padEnd(262_144, 'x') }), `meeting ${i + 1} fits`);
  assert.deepEqual(reasons, []);
  assert.equal(saveMeetingNotes({ notes: '8'.padEnd(262_144, 'x') }), null, 'an eighth does not fit');
  assert.deepEqual(reasons, ['Could not save this preference on this device (storage-full). The tool is still available.']);
  assert.deepEqual(said, [['meeting', 'Could not save these notes. Your edited notes are unchanged.', 'bad']]);
  assert.equal(REC.read().state.savedResults.length, 7, 'what was saved is still there');
  // A store that cannot be written at all says that instead.
  failWrites = true;
  assert.equal(saveMeetingNotes({ notes: 'short notes' }), null);
  assert.equal(reasons[1], 'Could not save this preference on this device (storage-unavailable). The tool is still available.');
  // A store that cannot be read: its own code, or storage-unavailable when it gives none (1.0.190: loaded?.code || 'storage-unavailable').
  data['officekit.records.v1'] = '{not json';
  assert.equal(saveMeetingNotes({ notes: 'short notes' }), null);
  assert.equal(reasons[2], 'Could not save this preference on this device (corrupt). The tool is still available.');
  // No reason holds what the notes said.
  assert.doesNotMatch(reasons.join('\n'), /short notes|xxxx/);
});

test('the files on the tool choice are let go when another page opens, and kept while the choice or its tool is on screen', () => {
  // 1.0.190 file-intake-capabilities.js leave() and dropReturnable(); legacy/ui-tests/file-intake.spec.mjs › "Moving on
  // to another page releases the selection". intakeLeft runs here as it is written in ui/wire/intake.js.
  const wire = read('ui/wire/intake.js'), from = wire.indexOf('  function intakeLeft(){');
  assert.ok(from > 0, 'intakeLeft is where this test expects it');
  const body = wire.slice(from, wire.indexOf('\n  }\n', from) + 4);
  const copies = wire.split('\n').find(l => l.startsWith('  const COPIES='));
  assert.ok(copies, 'the tools that read the files once are named');
  const page = (st, hist = []) => {
    const released = [], ctx = { st, hist, released, release: id => released.push(id), backBtn() { ctx.backs = (ctx.backs || 0) + 1; }, Set,
      route: () => ({ view: st.view, tool: st.tool && st.tool.id }), sameRoute: (a, b) => a.view === b.view && (a.view !== 'tool' || a.tool === b.tool) };
    vm.runInNewContext(`${copies}\n  const kept=new Set();\n${body}\nglobalThis.intakeLeft=intakeLeft;`, ctx);
    return ctx;
  };
  const set = extra => ({ selection: 'sel-1', files: [{ name: 'a.pdf', on: true }], ...extra });

  // On the tool choice, and on the tool it opened (Back leads to the choice again): the files stay.
  let p = page({ view: 'intake', intake: set() }); p.intakeLeft();
  assert.deepEqual(p.released, []);
  p = page({ view: 'tool', tool: { id: 'pdf_text_extract' }, fromIntake: 'pdf_text_extract', intake: set() }, [{ view: 'start' }, { view: 'intake' }]); p.intakeLeft();
  assert.deepEqual(p.released, []);
  assert.equal(p.hist.length, 2);

  // Any other page: the files are let go, and Back no longer leads to a choice that has none.
  for (const st of [{ view: 'start' }, { view: 'tools' }, { view: 'settings' }, { view: 'tool', tool: { id: 'json_format' } }, { view: 'tool', tool: { id: 'json_format' }, fromIntake: 'pdf_text_extract' }]) {
    p = page({ ...st, intake: set() }, [{ view: 'start' }, { view: 'intake' }, { view: 'tool', tool: 'pdf_text_extract' }, { view: 'intake' }]);
    p.intakeLeft();
    assert.deepEqual(p.released, ['sel-1'], JSON.stringify(st));
    assert.equal(p.st.intake, null);
    assert.equal(p.st.fromIntake, null);
    assert.ok(!p.hist.some(r => r.view === 'intake'), 'no way back to the released files');
    p.intakeLeft();
    assert.deepEqual(p.released, ['sel-1'], 'once');
  }
  // Home, then the choice, then Home again: Back does not lead to the page already on screen.
  p = page({ view: 'start', intake: set() }, [{ view: 'tools' }, { view: 'start' }, { view: 'intake' }]); p.intakeLeft();
  assert.deepEqual(plain(p.hist), [{ view: 'tools' }]);

  // A tool that works on the selection itself keeps it (1.0.190 released only what upload tools had read);
  // the two that set the mark but read the file's content once do not.
  for (const id of ['image_batch', 'zip_create', 'media_toolkit', 'dictate_stt']) {
    p = page({ view: 'start', intake: set({ _takenBy: id }) }); p.intakeLeft();
    assert.deepEqual(p.released, [], id);
    assert.equal(p.st.intake, null);
  }
  for (const id of ['pii_redaction', 'screenshot_editor']) { p = page({ view: 'start', intake: set({ _takenBy: id }) }); p.intakeLeft(); assert.deepEqual(p.released, ['sel-1'], id); }
  // …also when a later pick of another tool cleared the mark (each pick hands the files over again).
  p = page({ view: 'intake', intake: set({ _takenBy: 'image_batch' }) }); p.intakeLeft();
  p.st.intake = { ...p.st.intake, _takenBy: undefined }; p.st.view = 'start'; p.intakeLeft();
  assert.deepEqual(p.released, []);

  // The prototype's sample files have no selection: nothing is asked of the API.
  p = page({ view: 'start', intake: { files: [] } }); p.intakeLeft();
  assert.deepEqual(p.released, []);
  // Every page change goes through it.
  assert.match(wire, /goRoute=function\(\)\{ const r=goRoute_intake\.apply\(this,arguments\); intakeLeft\(\); return r; \};/);
});

test('a file under 1 KB is given its size in bytes, not rounded up to "1 KB"', () => {
  // 1.0.190 wrote every size on the tool choice in bytes (assets/file-intake-capabilities.js: "PDF · 3 bytes").
  const line = read('ui/proto/core.js').split('\n').find(l => l.startsWith('const fmtBytes='));
  assert.ok(line, 'fmtBytes is where this test expects it');
  const fmtBytes = vm.runInNewContext(`${line}\nfmtBytes`, { Math });
  assert.equal(fmtBytes(3), '3 bytes');
  assert.equal(fmtBytes(1), '1 byte');
  assert.equal(fmtBytes(0), '0 bytes');
  assert.equal(fmtBytes(999), '999 bytes');
  // From 1 KB up it is as it was.
  assert.equal(fmtBytes(1000), '1 KB');
  assert.equal(fmtBytes(1499), '1 KB');
  assert.equal(fmtBytes(482_000), '482 KB');
  assert.equal(fmtBytes(1_000_000), '1.0 MB');
  assert.equal(fmtBytes(2_340_000), '2.3 MB');
  // A size that is not a number never reaches the page as "NaN".
  for (const odd of [undefined, null, NaN, 'x']) assert.equal(fmtBytes(odd), '0 bytes', String(odd));
});

test('Image to text: a Download .txt that fails no longer leaves the earlier "Saved" in the bar', async () => {
  // The Download handler as it is written in ui/wire/images.js, with the save stood in for.
  const wire = read('ui/wire/images.js');
  const handler = /\{l:'Download \.txt',dis:!ok,fn:paidOr\(t,t\.n,(async\(\)=>\{[\s\S]*?bar\(\); \})\)\}/.exec(wire);
  assert.ok(handler, 'the Download .txt handler is where this test expects it');
  const RT = { text: 'Invoice 2041', file: { name: 'scan.png' }, saved: null, line: '' };
  let next = () => ({ state: 'saved', name: 'scan-text.txt' }), bars = 0;
  const download = vm.runInNewContext(`(${handler[1]})`, { RT, Blob, base: f => f.name.replace(/\.[^.]+$/, ''), bar: () => { bars += 1; }, saveBlob: async () => next() });
  // What the bar says: a saved file first, then the line (the order the status expression reads them in).
  assert.match(wire, /RT\.busy\?'<span class="spin"><\/span>Reading text…':RT\.saved\?savedLine\(RT\.saved\):RT\.line\?esc\(RT\.line\):/);
  const says = () => (RT.saved ? `Saved ${RT.saved.name}.` : RT.line);

  await download();
  assert.equal(says(), 'Saved scan-text.txt.');
  next = () => { throw new Error('The result could not be saved. Try another destination.'); };
  await download();
  assert.equal(says(), 'The result could not be saved. Try another destination.');
  assert.equal(RT.saved, null);
  // A cancelled save after a saved one says so too, and a save that works again says Saved again.
  next = () => ({ state: 'saved', name: 'scan-text.txt' }); await download();
  next = () => ({ state: 'cancelled', name: 'scan-text.txt' }); await download();
  assert.equal(says(), 'Save cancelled.');
  next = () => ({ state: 'saved', name: 'scan-text.txt' }); await download();
  assert.equal(says(), 'Saved scan-text.txt.');
  assert.equal(RT.line, '');
  assert.equal(bars, 5, 'the bar is drawn again after every try');
});
