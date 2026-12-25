import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Home's "Pick up where you left off" from this Mac's own records (owner, 2026-12-20): saved results and this session's runs.
const window = {};
vm.runInNewContext(fs.readFileSync(new URL('../ui/data/home.js', import.meta.url), 'utf8'), { window, Intl, Date });
const rows = (input, now = new Date(2026, 11, 20, 12, 0)) => JSON.parse(JSON.stringify(window.OfficeKitHome.rows({ saved: [], runs: [], known: () => true, summary: () => [], ...input }, now)));
const at = (d, h, m) => new Date(2026, 11, d, h, m).toISOString();
const run = extra => ({ id: 'r', tool: 'pdf_merge', title: 'Merge PDFs', state: 'done', started: at(20, 10, 0), finished: at(20, 10, 40), output: 'report.pdf', error: '', ...extra });
const saved = extra => ({ id: 's', toolId: 'calculator.loan-emi', title: 'Loan EMI calculation', savedAt: at(19, 15, 40), ...extra });

test('finished runs show the file they made, newest first with saved results', () => {
  assert.deepEqual(rows({ runs: [run()], saved: [saved()], summary: () => [['Monthly payment', '$1,200.00'], ['Total', '$9']] }), [
    { id: 'pdf_merge', t: 'report.pdf', m: '', w: 'Today 10:40' },
    { id: 'loan_emi', t: 'Loan EMI calculation', m: 'Monthly payment $1,200.00', w: 'Yesterday 15:40', hist: 's' },
  ]);
});

test('a running job comes first; a failed one asks for a look and says why', () => {
  const r = rows({ runs: [run({ state: 'failed', output: '', error: 'The file is damaged.' }), run({ state: 'running', started: at(20, 9, 0), finished: null, output: '' })] });
  assert.deepEqual(r, [
    { id: 'pdf_merge', t: 'Merge PDFs', m: 'Running', w: '' },
    { id: 'pdf_merge', t: 'Merge PDFs', m: 'The file is damaged.', w: 'Today 10:40', warn: 1 },
  ]);
});

test('every calculator id from 1.0.190 maps to its tool', () => {
  const ids = ['calculator.loan-emi', 'calculator.compound-interest', 'calculator.vat-sales-tax', 'calculator.freelance-rate', 'roi'];
  assert.deepEqual(rows({ saved: ids.map(toolId => saved({ toolId })) }).map(r => r.id), ['loan_emi', 'compound_interest', 'vat_salestax', 'freelance_rate']);
});

test('older dates, tools this build does not list, bad dates and a summary that throws', () => {
  assert.equal(rows({ saved: [saved({ savedAt: at(2, 9, 5) })] })[0].w, '2 Dec');
  assert.deepEqual(rows({ saved: [saved()], known: () => false }), []);
  assert.deepEqual(rows({ saved: [saved({ savedAt: 'nope' })], runs: [run({ finished: null, started: 'x' })] }), []);
  assert.equal(rows({ saved: [saved()], summary: () => { throw new Error('x'); } })[0].m, '');
});

test('at most four', () => assert.equal(rows({ runs: Array.from({ length: 9 }, () => run()) }).length, 4));
