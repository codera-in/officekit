import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { statementClientSource } from '../scripts/build-app-ui.mjs';

// Bank Statement Extractor (plan 2026-12-20-redesign-phase-d3b-editor-statements): the 1.0.190 statement client is cut out
// of legacy/index.html unchanged, and ui/data/statement.js keeps 1.0.190's labels, banner, row states and Copy text.
const window = {};
vm.runInNewContext(fs.readFileSync(new URL('../ui/data/statement.js', import.meta.url), 'utf8'), { window, Object, Number, String, Array, Error, JSON, Set });
const S = window.OfficeKitStatement;
const plain = x => JSON.parse(JSON.stringify(x));
const legacy = fs.readFileSync(new URL('../legacy/index.html', import.meta.url), 'utf8');
const client = () => vm.runInNewContext(`${statementClientSource(legacy)};({officekitStatementFormData,officekitStatementMappingJson,officekitBuildStatementCorrectionCsv,officekitStatementInputErrorMessage,officekitStatementMappingMatchesResponse})`,
  { TextEncoder, Error, Array, Number, Set, Map, Object, String, JSON, Symbol, FormData });

test('the 1.0.190 statement client is cut out whole, and the build stops by name when it moves', () => {
  const source = statementClientSource(legacy);
  assert.match(source, /function officekitStatementFormData\(file, numberLocale, dateOrder, FormDataClass = FormData, columnMapping = null\)/);
  assert.match(source, /Corrected statement data exceeds the 7 MiB safety limit\./);
  const named = /build-app-ui: the statement client could not be cut out of legacy\/index\.html/;
  assert.throws(() => statementClientSource(legacy.replace('/* STATEMENT LOCALE CLIENT END */', '')), named);
  assert.throws(() => statementClientSource(legacy.replace('function officekitStatementInputErrorMessage(status, detail, fileName) {', 'const officekitStatementInputErrorMessage = (status, detail, fileName) => {')), named);
  assert.throws(() => statementClientSource(legacy.replace('function officekitStatementMappingMatchesResponse(data, mapping) {', 'function mappingMatches(data, mapping) {')), named);
  assert.throws(() => statementClientSource(legacy.replace("throw new Error('Enter a debit or a credit for a transaction, not both.');", '')), named);
});

test('the cut client builds 1.0.190\'s form, refuses bad mappings and names its input errors', () => {
  const c = client();
  const form = c.officekitStatementFormData(new File(['a,b'], 's.csv'), S.locale('Germany · 1.234,56'), S.dateOrder('Day / Month / Year'));
  assert.deepEqual(plain([...form.entries()].map(([k, v]) => [k, typeof v === 'string' ? v : v.name])), [['file', 's.csv'], ['number_locale', 'de-DE'], ['date_order', 'DMY']]);
  assert.throws(() => c.officekitStatementFormData(null, 'auto', 'auto'), /Choose a statement file to extract\./);
  assert.throws(() => c.officekitStatementMappingJson({ date: 0, desc: 0, debit: null, credit: null, amount: null, balance: null }), /Each source column can be assigned to only one field\./);
  assert.equal(c.officekitStatementInputErrorMessage(422, 'The PDF could not be read. If it is password-protected, unlock it first.', 'locked.pdf'),
    'Couldn’t read locked.pdf. Choose a readable PDF. If it is password-protected, unlock it first.');
  assert.equal(c.officekitStatementInputErrorMessage(415, '', 'x.doc'), 'This file type is not supported. Choose a PDF, image, CSV, or TSV statement.');
  assert.equal(c.officekitStatementInputErrorMessage(500, '', 'x.pdf'), null);
});

test('labels map to 1.0.190 values; unknown labels pass through for 1.0.190 to refuse', () => {
  assert.equal(S.locale('Automatic'), 'auto');
  assert.equal(S.locale(undefined), 'auto');
  assert.equal(S.locale('India · 12,34,567.89'), 'en-IN');
  assert.equal(S.dateOrder('Year / Month / Year'), 'Year / Month / Year');
  assert.throws(() => client().officekitStatementFormData(new File(['x'], 'a.pdf'), 'auto', S.dateOrder('Nope')), /Choose a supported date order\./);
});

test('the reconciliation banner and done headline follow renderStatementResults', () => {
  const tx = n => Array.from({ length: n }, (_, i) => ({ id: i + 1 }));
  let r = S.reconciliation({ transactions: tx(8), reconciliation: { status: 'verified', checked_rows: 7, unverified_rows: 0, discrepancies_count: 0 } });
  assert.equal(r.headline, '8 transactions · balance check passed');
  assert.equal(r.title, 'All balance movements matched');
  assert.equal(r.message, '7 balance movements checked; no rows were left unchecked.');
  assert.equal(r.counts, '7 movements checked · 0 rows unchecked · 0 mismatches');
  r = S.reconciliation({ transactions: tx(1), reconciliation: { valid: false, discrepancies_count: 1, checked_rows: -3 } });
  assert.equal(r.state, 'discrepancy');
  assert.equal(r.headline, '1 transaction · balance check found differences');
  assert.equal(r.message, '1 checked movement does not match the reported running balance. Other unchecked rows are still shown below.');
  assert.equal(r.checked, 0);
  r = S.reconciliation({ transactions: tx(1200), reconciliation: { status: 'partial', checked_rows: 1, unverified_rows: 2 } });
  assert.equal(r.headline, '1,200 transactions · balance partly checked');
  assert.match(r.message, /^1 balance movement checked; 2 rows could not be checked\./);
  assert.equal(S.reconciliation(null).state, 'unverified');
});

test('row states, amounts and excluded rows', () => {
  assert.deepEqual(plain(S.rowState({ status: 'ok' })), { label: 'Balance matched', tone: 'ok' });
  assert.deepEqual(plain(S.rowState({ status: 'unverified', balance: 5, debit: null, credit: null })), { label: 'Amount not detected', tone: 'warn' });
  assert.deepEqual(plain(S.rowState({ status: 'unverified', balance: 5, debit: 1 })), { label: 'Not checked', tone: 'warn' });
  assert.deepEqual(plain(S.rowState({ status: 'weird' })), { label: 'Not checked', tone: 'n' });
  assert.equal(S.amount(2), '2.00');
  assert.equal(S.amount(null), '-');
  const raw = Array.from({ length: 25 }, (_, i) => [`0${i}/11 0${i + 1}/11`, `Row ${i}`]);
  const data = { raw_rows: raw, column_mapping: { date: 0, desc: 1 }, excluded_rows: [...raw.map((_, i) => ({ reason: 'multiple_dates', row_index: i })), { reason: 'multiple_dates', row_index: 99 }, { reason: 'other', row_index: 1 }] };
  const ex = S.excluded(data);
  assert.equal(ex.count, 25);
  assert.equal(ex.items.length, 20);
  assert.equal(ex.items[0], 'Dates: 00/11 01/11 · Description: Row 0');
  assert.equal(ex.title, '25 source rows were left out of the transaction list because the Date cell contains multiple dates.');
  assert.equal(ex.overflow, 'Showing 20 of 25 excluded rows.');
  assert.equal(S.excluded({ raw_rows: [], excluded_rows: [] }), null);
  assert.deepEqual(plain(S.excludedCards(data)[1]), { index: 1, date: '01/11 02/11', description: 'Row 1' });
});

test('the correction draft links rows to their source and the cut CSV builder accepts it', () => {
  const data = { transactions: [{ date: '01/11', description: 'Pay', debit: 2.5, credit: null, balance: 10, raw: ['01/11', 'Pay', '2.50', '', '10.00'] }, { date: '', description: 'x', debit: null, credit: 1, balance: null }],
    raw_rows: [['Date', 'Desc', 'Debit', 'Credit', 'Balance'], ['01/11', 'Pay', '2.50', '', '10.00']], column_mapping: { date: 0, desc: 1, debit: 2, credit: 3, balance: 4 }, excluded_rows: [] };
  const d = S.draft(data);
  assert.deepEqual(plain(d[0]), { date: '01/11', description: 'Pay', debit: '2.5', credit: '', balance: '10', sourceRowIndex: 1 });
  assert.equal(d[1].sourceRowIndex, null);
  assert.equal(client().officekitBuildStatementCorrectionCsv(data, d, new Set()), 'Date,Description,Debit,Credit,Balance\r\n01/11,Pay,2.5,,10\r\n,x,,1,\r\n');
  assert.ok(S.headersOk({ headers: ['a', 'b'] }));
  assert.ok(!S.headersOk({ headers: ['a'] }));
});

test('Copy\'s text is officekit-results.js snapshotText for the statement snapshot', () => {
  const page = { navigator: {}, document: {} };
  page.window = page;
  vm.runInNewContext(fs.readFileSync(new URL('../assets/officekit-results.js', import.meta.url), 'utf8'), page);
  const data = { reconciliation: { status: 'partial' }, transactions: [{ id: 1, date: '01/11', description: 'Tab\there', debit: null, credit: 5, balance: 5, status: 'ok', raw: ['a'] }] };
  const rows = JSON.parse(JSON.stringify(data.transactions));
  assert.equal(S.copyText(data), page.officekitResultSnapshotText({ title: 'Bank statement extraction', inputs: { reconciliation_status: 'partial' }, result: { transactions: rows } }));
  assert.equal(S.FORMATS.find(f => f.id === 'json').text(data), JSON.stringify(rows, null, 2));
  assert.deepEqual(plain(S.FORMATS.map(f => f.ext)), ['csv', 'xlsx', 'xls', 'txt', 'json']);
});
