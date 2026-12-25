import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { statementClientSource } from '../scripts/build-app-ui.mjs';

// The Bank Statement Extractor tests of the 1.0.190 window (legacy/tests/statement-column-mapping-ui.mjs,
// statement-corrections-ui.mjs, statement-locale-controls-ui.mjs), brought to the new window. The statement client is
// the one the build cuts out of legacy/index.html into the bundle (OfficeKitStatementCode); the page is
// ui/wire/statement.js with the labels of ui/data/statement.js and the spec in ui/specs/specs-misc.js.
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const legacy = read('legacy/index.html');
const wire = read('ui/wire/statement.js');
const client = () => vm.runInNewContext(`${statementClientSource(legacy)};({officekitStatementFormData,officekitStatementMappingJson,officekitBuildStatementCorrectionCsv,officekitStatementInputErrorMessage,officekitStatementMappingMatchesResponse})`,
  { TextEncoder, Error, Array, Number, Set, Map, Object, String, JSON, Symbol, FormData });
const window = {};
vm.runInNewContext(read('ui/data/statement.js'), { window, Object, Number, String, Array, Error, JSON, Set });
const S = window.OfficeKitStatement;
const SPECS = {};
vm.runInNewContext(read('ui/specs/specs-misc.js'), { SPEC: s => { SPECS[s.id] = s; } });
const SPEC = SPECS.bank_statement;
// One function of the page, by name, up to the next line that starts a sibling.
const part = (from, to) => { const a = wire.indexOf(from), b = wire.indexOf(to, a + 1); assert.ok(a >= 0 && b > a, `${from} … ${to}`); return wire.slice(a, b); };

const sourceResult = {
  raw_rows: [
    ['Date', 'Description', 'Debit', 'Credit', 'Balance'],
    ['2026-01-01 2026-01-02', 'Merged "transfer", reference', '', '50.00', '1050.00'],
  ],
  column_mapping: { date: 0, desc: 1, debit: 2, credit: 3, balance: 4 },
  excluded_rows: [{ row_index: 1, reason: 'multiple_dates' }],
};

/* ── design mocks (still in design/mocks) ── */
test('column mapping mock compares the current guess with the local re-read flow', () => {
  const mock = read('design/mocks/bank-statement-column-mapping.html');
  for (const text of ['Current', 'Proposed', 'Value date', 'Transaction Date', 'Re-read &amp; recalculate', 'original local file']) assert.ok(mock.includes(text), text);
  assert.doesNotMatch(mock, /fetch\s*\(|XMLHttpRequest|https?:\/\//);
});

test('statement locale mock shows safe, explicit locale/date choices', () => {
  const mock = read('design/mocks/statement-locale-controls.html');
  for (const text of ['Number format', 'Date order', 'Automatic', 'United States', 'India', 'Germany', 'France', '03/04/2026', '1,234']) assert.ok(mock.includes(text), text);
  assert.match(mock, /review the extracted rows/i);
  assert.doesNotMatch(mock, /fetch\s*\(|XMLHttpRequest|https?:\/\//);
});

test('copy-scope mock records the old and proposed text without external dependencies', () => {
  const mock = read('design/mocks/bank-statement-copy-scope.html');
  for (const text of ['Current', 'Proposed', 'invoice', 'supported bank statement layouts', 'Layout coverage varies', 'review every extracted row']) assert.ok(mock.toLowerCase().includes(text.toLowerCase()), text);
  assert.doesNotMatch(mock, /fetch\s*\(|XMLHttpRequest|https?:\/\//);
});

/* ── the statement client the bundle carries ── */
test('column mapping request helper serializes valid mapping and rejects unsafe combinations', () => {
  const c = client();
  const file = new Blob(['statement'], { type: 'text/csv' });
  const mapping = { date: 1, desc: 2, debit: 4, credit: 5, amount: null, balance: 6 };
  const form = c.officekitStatementFormData(file, 'en-IN', 'DMY', FormData, mapping);
  assert.deepEqual(JSON.parse(form.get('column_mapping')), mapping);
  assert.equal(form.get('number_locale'), 'en-IN');
  assert.equal(form.get('date_order'), 'DMY');
  assert.equal(c.officekitStatementFormData(file, 'auto', 'auto').has('column_mapping'), false);
  assert.throws(() => c.officekitStatementMappingJson({ ...mapping, desc: 1 }), /only one field/);
  assert.throws(() => c.officekitStatementMappingJson({ ...mapping, date: null }), /Date and Description/);
  assert.throws(() => c.officekitStatementMappingJson({ ...mapping, amount: 3 }), /combined amount or separate/);
  assert.throws(() => c.officekitStatementMappingJson({ ...mapping, credit: -1 }), /valid source columns/);
  assert.throws(() => c.officekitStatementMappingJson({ date: 0, desc: 1 }), /incomplete/);
});

test('column mapping result validation refuses mismatched backend selections', () => {
  const c = client();
  const mapping = { date: 1, desc: 2, debit: 4, credit: null, amount: null, balance: 6 };
  const valid = { transactions: [], column_mapping: { date: 1, desc: 2, debit: 4, balance: 6 } };
  assert.equal(c.officekitStatementMappingMatchesResponse(valid, mapping), true);
  assert.equal(c.officekitStatementMappingMatchesResponse({ ...valid, column_mapping: { ...valid.column_mapping, date: 0 } }, mapping), false);
  assert.equal(c.officekitStatementMappingMatchesResponse({ transactions: [], column_mapping: {} }, mapping), false);
});

test('upload request carries the exact locale/date choices and rejects unsupported values', () => {
  const c = client();
  const file = new Blob(['statement'], { type: 'text/csv' });
  Object.defineProperty(file, 'name', { value: 'statement.csv' });
  const form = c.officekitStatementFormData(file, 'en-IN', 'DMY');
  assert.equal(form.get('file').size, 9);
  assert.equal(form.get('number_locale'), 'en-IN');
  assert.equal(form.get('date_order'), 'DMY');
  const automatic = c.officekitStatementFormData(file, 'auto', 'auto');
  assert.equal(automatic.get('number_locale'), 'auto');
  assert.equal(automatic.get('date_order'), 'auto');
  assert.throws(() => c.officekitStatementFormData(file, 'xx-YY', 'DMY'), /supported number format/);
  assert.throws(() => c.officekitStatementFormData(file, 'en-US', 'YDM'), /supported date order/);
  assert.throws(() => c.officekitStatementFormData(null, 'auto', 'auto'), /Choose a statement file/);
});

test('unreadable statement files get their own message, and an unexpected failure gets none', () => {
  const message = client().officekitStatementInputErrorMessage;
  assert.equal(message(422, 'The PDF could not be read. If it is password-protected, unlock it first.', 'broken.pdf'), 'Couldn’t read broken.pdf. Choose a readable PDF. If it is password-protected, unlock it first.');
  assert.match(message(422, 'No extractable text or tables found in document.', 'blank.pdf'), /Couldn’t find transaction rows in blank\.pdf/);
  assert.match(message(413, '', 'large.csv'), /64 MiB limit/);
  assert.match(message(400, '', 'notes.txt'), /file type is not supported/);
  assert.equal(message(500, 'Internal server error', 'statement.pdf'), null, 'unexpected service failures remain reportable');
});

test('statement correction serializes bounded edited rows and escapes CSV cells', () => {
  const csv = client().officekitBuildStatementCorrectionCsv(sourceResult, [{
    date: '2026-01-03', description: 'Cafe, "North"', debit: '12.50', credit: '', balance: '1037.50', sourceRowIndex: null,
  }], new Set());
  assert.equal(csv, 'Date,Description,Debit,Credit,Balance\r\n2026-01-03,"Cafe, ""North""",12.50,,1037.50\r\n2026-01-01 2026-01-02,"Merged ""transfer"", reference",,50.00,1050.00\r\n');
});

test('statement correction keeps unresolved source rows and omits only explicitly reviewed exclusions', () => {
  const buildCsv = client().officekitBuildStatementCorrectionCsv;
  const draft = [{ date: '2026-01-02', description: 'Corrected transfer', debit: '', credit: '50', balance: '1050', sourceRowIndex: 1 }];
  const unresolved = buildCsv(sourceResult, [], new Set());
  assert.match(unresolved, /2026-01-01 2026-01-02,"Merged ""transfer"", reference",,50\.00,1050\.00/);
  const resolved = buildCsv(sourceResult, draft, new Set([1]));
  assert.doesNotMatch(resolved, /Merged/);
  assert.match(resolved, /2026-01-02,Corrected transfer,,50,1050/);
});

test('statement correction rejects malformed rows, amounts, resolution indexes and oversized exports', () => {
  const buildCsv = client().officekitBuildStatementCorrectionCsv;
  const valid = [{ date: '2026-01-03', description: 'Cafe', debit: '10.00', credit: '', balance: '990.00', sourceRowIndex: null }];
  assert.throws(() => buildCsv({}, valid, new Set()), /source rows/);
  assert.throws(() => buildCsv(sourceResult, [{ ...valid[0], debit: 'NaN' }], new Set()), /amount/);
  assert.throws(() => buildCsv(sourceResult, [{ ...valid[0], debit: '-1' }], new Set()), /amount/);
  assert.throws(() => buildCsv(sourceResult, [{ ...valid[0], debit: '1', credit: '1' }], new Set()), /debit or a credit/);
  assert.throws(() => buildCsv(sourceResult, [{ ...valid[0], sourceRowIndex: 99 }], new Set()), /source row/);
  assert.throws(() => buildCsv(sourceResult, valid, new Set([99])), /source row/);
  assert.throws(() => buildCsv(sourceResult, [{ ...valid[0], description: 'x'.repeat(10_001) }], new Set()), /description/);
  assert.throws(() => buildCsv(sourceResult, Array.from({ length: 10_001 }, () => valid[0]), new Set()), /source rows/);
  assert.throws(() => buildCsv(sourceResult, Array.from({ length: 800 }, () => ({ ...valid[0], description: 'x'.repeat(10_000) })), new Set()), /7 MiB/);
});

/* ── the new page ── */
test('the page offers every number format and date order the service supports, and sends the value the service knows', () => {
  const field = id => SPEC.fields.find(f => f.id === id);
  assert.deepEqual([...field('number_locale').options.map(S.locale)].sort(), ['auto', 'de-DE', 'en-IN', 'en-US', 'fr-FR']);
  assert.deepEqual([...field('date_order').options.map(S.dateOrder)].sort(), ['DMY', 'MDY', 'YMD', 'auto']);
  assert.equal(field('number_locale').default, 'Automatic');
  assert.equal(field('date_order').default, 'Automatic');
  // Every offered pair passes the client's own check.
  const c = client(), file = new Blob(['x']);
  for (const n of field('number_locale').options) for (const d of field('date_order').options) {
    const form = c.officekitStatementFormData(file, S.locale(n), S.dateOrder(d));
    assert.equal(form.get('number_locale'), S.locale(n));
    assert.equal(form.get('date_order'), S.dateOrder(d));
  }
  // The page reads both fields into the request.
  assert.match(part('async function upload(file){', 'const pickFile='), /X\.locale=SD\.locale\(ts\.values\.number_locale\); X\.order=SD\.dateOrder\(ts\.values\.date_order\);[\s\S]*SC\.formData\(file,X\.locale,X\.order\)/);
});

test('the page promises only supported statement layouts and asks for the rows to be checked', () => {
  const tool = JSON.parse(read('ui/tools.json')).find(t => t.id === 'bank_statement');
  const said = [SPEC.lede, SPEC.input.zone, SPEC.input.hint, tool.d, part('const guidance=', 'const top=')].join('\n');
  assert.match(said, /supported (bank )?(PDF & image )?statement/i);
  assert.match(said, /Some banks’ layouts may not work/);
  assert.match(said, /Check the rows before you save/);
  assert.doesNotMatch(said, /invoice/i, 'no invoice extraction is claimed');
  assert.doesNotMatch(said, /any PDF|every transaction/i, 'no promise that every statement or row works');
  assert.match(SPEC.lede, /Balances are checked when the statement shows them/);
});

test('the tool is named as the catalogue names it', () => {
  const tool = JSON.parse(read('ui/tools.json')).find(t => t.id === 'bank_statement');
  assert.equal(tool.n, 'Bank Statement Extractor');
  assert.match(read('officekit/engines/engine_comms.py'), /"id": "bank_statement", "name": "Bank Statement Extractor"/);
  // Its notices and the paid gate take the name from the catalogue entry.
  assert.match(part('async function upload(file){', 'const pickFile='), /const ts=tstate\(SPEC\), t=BYID\.bank_statement;[\s\S]*title:`\$\{t\.n\} finished`/);
});

test('a result shows three actions; choosing another statement is a link beside the count, and choosing a file is in the drop zone', () => {
  const draw = part('function draw(){', '/* ── Copy and Download');
  const bar = /ownBar\(`[^`]*`,\[(.*?)\],'ok'\);/.exec(draw);
  assert.ok(bar, 'the result has its own action bar');
  assert.deepEqual([...bar[1].matchAll(/\{l:'([^']+)'/g)].map(m => m[1]), ['Review & correct', 'Copy', 'Download']);
  assert.match(draw, /<div class="rhead">.*<b>\$\{esc\(R\.headline\)\}<\/b><\/div><a class="link" data-mfpick="again">Choose another statement<\/a><\/div>/);
  // Before a result there is no bar at all: the drop zone holds the one Choose button, renamed after a refused file.
  const empty = draw.slice(draw.indexOf('if(!X.data){'), draw.indexOf('const d=X.data'));
  assert.match(empty, /mfZone\('money',SPEC\.input\.zone,SPEC\.input\.hint,\[\['file',X\.again\?'Choose another statement…':'Choose statement file…'\]\]\)/);
  assert.match(empty, /noBar\(\);/);
  assert.doesNotMatch(draw, /\{l:'Choose/);
});

test('a refused statement leaves no result, stays on the page without a bug report, and offers another file', () => {
  const upload = part('async function upload(file){', 'const pickFile=');
  assert.match(upload, /X\.data=null; X\.err='';/, 'the earlier result is dropped before the request');
  assert.match(upload, /const input=SC\.inputError\(r\.status,data\.detail,file\.name\); X\.err=input\|\|[^;]*; X\.bug=!input&&r\.status!==403; X\.again=true;/);
  // Only a failure that is not the file's opens "This operation didn't finish".
  assert.match(upload, /if\(X\.err&&X\.bug&&here\(\)&&window\.OfficeKitOpError\) window\.OfficeKitOpError\(X\.err,X\.trace\);/);
  const empty = part('if(!X.data){', 'const d=X.data');
  assert.match(empty, /X\.err\?`<div class="errline" role="\$\{X\.bug\?'alert':'status'\}">/);
});

test('column mapping sits inside Review & correct with named controls and says a re-read clears row edits', () => {
  const review = part('function review(){', 'const sheetMsg=');
  assert.match(review, /<h2>Correct extracted transactions<\/h2>[\s\S]*<details class="mf-disc" id="stc-map"><summary>Map source columns<\/summary>[\s\S]*id="stc-rows"/);
  assert.match(review, /aria-label="Statement column mapping"/);
  assert.match(review, /Re-reading clears unsaved row edits\./);
  assert.match(review, /id="stc-reread" role="button">Re-read &amp; recalculate<\/a> <span class="faint" id="stc-mapmsg" role="status" aria-live="polite">/);
  assert.match(part('function mapFields(){', 'function rowsEditor(){'), /<label for="stc-map-\$\{k\}">.*<select id="stc-map-\$\{k\}" aria-label="\$\{esc\(l\)\} source column">/);
  // The re-read sends the original file with the mapping, and refuses an answer that used other columns.
  const reread = part('async function reread(){', 'async function apply(){');
  assert.match(reread, /SC\.formData\(X\.file,X\.locale,X\.order,FormData,mapping\)/);
  assert.match(reread, /if\(!SC\.mappingMatches\(data,mapping\)\) throw Error\('The statement service returned a different column mapping\.'\);/);
  assert.match(reread, /X\.data=data; X\.draft=\[\]; X\.resolved=new Set\(\);/);
});

test('a re-read and a recheck say they are working, say when they are done, and keep a correctable error beside the control', () => {
  const reread = part('async function reread(){', 'async function apply(){'), apply = part('async function apply(){', '/* ── events');
  assert.match(reread, /sheetMsg\('stc-mapmsg','Re-reading the selected file with these column choices…'\);/);
  assert.match(reread, /X\.resultMsg='Column mapping updated\. Review the recalculated rows before exporting\.';\s*closeSheet\(\); draw\(\);/);
  assert.match(apply, /sheetMsg\('stc-msg','Rechecking corrected transactions…'\);/);
  assert.match(apply, /X\.resultMsg='Corrections applied\. Review the recalculated balance checks below\.';\s*closeSheet\(\); draw\(\);/);
  // The done line is drawn fresh with the result, so no working or error text is left behind.
  assert.match(part('function draw(){', '/* ── Copy and Download'), /X\.resultMsg\?`<div class="rnote" role="status"/);
  // Mapping and correction errors are shown in the sheet and never open the bug-report dialog.
  for (const fn of [reread, apply]) { assert.match(fn, /catch\(e\)\{ sheetMsg\('stc-(map)?msg',[^;]*,true\); \}/); assert.doesNotMatch(fn, /OfficeKitOpError/); }
  // While the mapping is open, Add transaction is out of the way.
  assert.match(part('function review(){', 'const sheetMsg='), /\$\('#stc-map'\)\.ontoggle=e=>\{ \$\('#stc-add'\)\.hidden=e\.currentTarget\.open; \};/);
});
