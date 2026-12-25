import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Activity, History and Home's shared sources (plan 2026-12-20-redesign-phase-e-activity-history, Task E-1).
const read = f => fs.readFileSync(new URL(`../ui/data/${f}`, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(['results.js', 'calculators.js', 'home.js', 'activity.js', 'history.js'].map(read).join('\n'),
  { window, Intl, Number, Object, String, RegExp, JSON, Math, Date, Error, Array, Set, crypto: globalThis.crypto });
const { OfficeKitTasks: T, OfficeKitHistory: H, OfficeKitCalculators: C, OfficeKitHome } = window;
const plain = x => JSON.parse(JSON.stringify(x));
// Values made in the vm context are compared as plain JSON.
const same = (actual, expected, msg) => assert.deepEqual(plain(actual), plain(expected), msg);

const NOW = Date.parse('2026-12-20T12:00:00.000Z');
const iso = minutesAgo => new Date(NOW - minutesAgo * 60000).toISOString();
const run = (id, extra = {}) => ({ id, tool: 'pdf_merge', title: 'Merge PDFs', state: 'done', started: iso(5), finished: iso(4), output: '', error: '', ...extra });
const src = list => ({ list: () => list });

test('runs: every tool list, running first, finished ones for 30 minutes and at most 20', () => {
  const win = {
    OfficeKitPdfRuns: src([run('old', { finished: iso(31) }), run('p1', { finished: iso(1) })]),
    OfficeKitFileRuns: src([run('f1', { state: 'running', started: iso(2), finished: null })]),
    OfficeKitMediaRuns: src(Array.from({ length: 25 }, (_, i) => run(`m${i}`, { finished: iso(2 + i / 10) }))),
    OfficeKitImageRuns: { list() { throw new Error('broken'); } },
    OfficeKitAudioRuns: src([run('bad', { started: 'nope' }), null]),
  };
  const { running, recent } = T.runs(win, NOW);
  same(running.map(r => r.id), ['f1']);
  assert.equal(recent.length, 20);
  assert.equal(recent[0].id, 'p1');
  assert.ok(!recent.some(r => r.id === 'old' || r.id === 'bad'));
  same(T.runs({}, NOW), { running: [], recent: [] });
});

test('card: the phase, the count while it runs and the outcome, never NaN', () => {
  const live = T.card(run('a', { state: 'running', done: 12, total: 48, unit: 'photos', title: 'Resize, convert & compress', tool: 'image_batch', cancel() {} }), 'Resize, convert & compress');
  same(plain(live), { name: 'Resize, convert & compress', phase: 'Working', pct: 25, count: '12 of 48 photos · 36 remaining', sum: '', meta: '', cancel: true });
  const unknown = T.card(run('b', { state: 'running' }), 'Merge PDFs');
  assert.equal(unknown.pct, null); assert.equal(unknown.count, ''); assert.equal(unknown.cancel, false);
  assert.equal(T.card(run('c', { state: 'running', done: 7 }), 'X').count, '7 items processed');
  assert.equal(T.card(run('d', { state: 'running', cancel() {} }), 'X', true).phase, 'Stopping…');
  assert.equal(T.card(run('d', { state: 'running', cancel() {} }), 'X', true).cancel, false);
  const done = T.card(run('e', { output: 'first_merged.pdf' }), 'Merge PDFs');
  same([done.name, done.phase, done.sum, done.meta], ['Merge PDFs', 'Complete', 'The result is ready in this tool.', 'first_merged.pdf']);
  same([T.card(run('f', { state: 'failed', error: 'The file is damaged.' }), 'X').phase, T.card(run('f', { state: 'failed', error: 'The file is damaged.' }), 'X').sum], ['Could not complete', 'The file is damaged.']);
  assert.equal(T.card(run('g', { state: 'cancelled' }), 'X').phase, 'Cancelled');
  assert.equal(T.card(run('h', { title: 'Searching' }), 'Find files').name, 'Find files · Searching');
  assert.ok(!JSON.stringify(plain(T.card(run('i', { state: 'running', done: 5, total: 0 }), 'X'))).includes('NaN'));
});

test('recorder: copies, the last 50, end clears Cancel, drop forgets a run', () => {
  const r = T.recorder();
  const first = r.start('image_batch', 'Resize', { cancel() {} });
  assert.equal(first.state, 'running');
  for (let i = 0; i < 55; i++) r.start('image_batch', `n${i}`);
  assert.equal(r.list().length, 50);
  const one = r.list()[0]; one.state = 'changed';
  assert.notEqual(r.list()[0].state, 'changed');
  const x = r.start('media_toolkit', 'Convert', { cancel() {} });
  r.end(x, 'done', { output: 'a.mp4' });
  const listed = r.list().find(y => y.id === x.id);
  assert.equal(listed.state, 'done'); assert.equal(listed.output, 'a.mp4'); assert.equal(typeof listed.cancel, 'undefined'); assert.ok(Number.isFinite(Date.parse(listed.finished)));
  r.drop(x);
  assert.ok(!r.list().some(y => y.id === x.id));
});

const snap = extra => ({ id: 's1', toolId: 'calculator.loan-emi', title: 'Loan EMI calculation', savedAt: new Date(2026, 11, 20, 10, 12).toISOString(), createdAt: new Date(2026, 11, 20, 10, 11).toISOString(),
  inputs: { principal: 1000, annual_interest_rate: 12, tenure_years: 1 },
  result: { monthly_emi: 88.85, total_interest: 66.19, total_payment: 1066.19, tenure_months: 12,
    schedule: Array.from({ length: 60 }, (_, i) => ({ month: i + 1, payment: 88.85, principal_paid: 80, interest_paid: 8.85, remaining_balance: 10 })),
    preview_schedule: [{ month: 1 }], assumptions: { rate_basis: 'nominal_annual' } }, ...extra });

test('History: a calculator result as saved, with its inputs, tables (first 50 rows) and assumptions', () => {
  const r = H.record(snap(), new Date(2026, 11, 20, 12, 0));
  assert.equal(r.tool, 'loan_emi'); assert.equal(r.notes, false); assert.equal(r.title, 'Loan EMI calculation');
  assert.match(r.meta, /^Monthly payment \$88\.85$/);
  assert.match(r.saved, /^Today \d\d:\d\d$/);
  same(r.sum.map(x => x[0]), ['Monthly payment', 'Total interest', 'Total paid', 'Term']);
  same(r.inputs.map(x => x[0]), ['Loan amount', 'Annual interest rate', 'Term']);
  assert.equal(r.inputs[0][1], '$1,000.00');
  assert.equal(r.tables.length, 1);
  assert.equal(r.tables[0].total, 60); assert.equal(r.tables[0].rows.length, 50);
  same(r.tables[0].columns, ['Month', 'Payment', 'Principal paid', 'Interest paid', 'Remaining balance']);
  same(r.assume, [['Rate basis', 'nominal annual']]);
});

test('History: meeting notes keep their Markdown; odd values never throw', () => {
  const r = H.record({ id: 'n1', kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Team sync', savedAt: new Date(2026, 11, 19, 15, 40).toISOString(), createdAt: '2026-12-19T15:40:00.000Z', inputs: {}, result: { markdown: '# Notes\n- a' } }, new Date(2026, 11, 20, 12, 0));
  assert.equal(r.tool, 'meeting_notes'); assert.equal(r.notes, true); assert.equal(r.markdown, '# Notes\n- a'); assert.match(r.saved, /^Yesterday/);
  assert.equal(r.file, 'officekit-meeting-notes-2026-12-19.md');
  const odd = H.record({ id: 'o', toolId: 'roi', title: 'x'.repeat(120), savedAt: '2026-12-01T00:00:00.000Z', inputs: { nested: { a: 1 }, list: [1, 2] }, result: {} }, new Date('2026-12-20T12:00:00.000Z'));
  assert.equal(odd.meta, ''); same(odd.sum, []); same(odd.tables, []);
});

// The inputs a calculator saves for these values (what History's Reuse inputs must give back).
const saved = (id, values) => { const req = C.request(id, values); return { ...req.body, ...(req.operation ? { operation: req.operation } : {}) }; };
const SAVED_TOOL = { loan_emi: 'calculator.loan-emi', compound_interest: 'calculator.compound-interest', vat_salestax: 'calculator.vat-sales-tax', freelance_rate: 'calculator.freelance-rate' };
const CASES = {
  loan_emi: { principal: '250000', rate: '8.5', years: '20' },
  compound_interest: { principal: '10000', rate: '7', years: '10', monthly: '200', freq: 'Quarterly' },
  vat_salestax: { amount: '1000', rate: '20', inclusive: true },
  freelance_rate: { target: '80000', hours: '25', vacation: '4', tax: '25', expenses: '5000' },
  margin_markup: { cost: '80', revenue: '100' }, break_even: { fixed: '1000', price: '50', cost: '20' },
  simple_interest: { principal: '1000', rate: '10', time: '18', unit: 'Months' }, depreciation: { cost: '10000', salvage: '1000', life: '3' },
  everyday_percentages: { mode: 'Percentage change', original: '80', newValue: '100' },
  math_eval: { expr: 'sqrt(2) * 20', angle: 'Degrees' }, units_convert: { query: '5 km' },
  roi: { invested: '1000', returned: '1250', fees: '25' }, cagr: { start: '10000', end: '16000', years: '5' },
  weighted_average: { values: '12\n\n9', weights: '1\n2\n3', missing: 'Skip them' },
  fractions_ratios: { op: 'Divide', ln: '1', ld: '2', rn: '3', rd: '4' }, gcd_lcm: { ints: '48\n180' },
  descriptive_statistics: { values: '2\n4\n4', kind: 'Whole population' },
  date_difference: { start: '2024-01-15', end: '2026-10-22', inclusive: true }, age_calculator: { birth: '1990-06-15', asOf: '2026-12-20' },
  business_days: { start: '2026-03-02', end: '2026-03-31', inclusive: false, weekend: 'Friday and Saturday', holidays: '2026-03-17' },
  work_hours: { rows: '2026-03-02 09:00 17:30 30\n22:00 06:00 0', zone: 'Europe/London' },
  time_zone_converter: { date: '2026-11-01', time: '01:30', from: 'America/New_York', to: 'Europe/London\nAsia/Tokyo', fold: 'Later' },
  quadratic_solver: { a: '1', b: '-3', c: '2' }, geometry: { shape: 'Cuboid', unit: 'cm', d1: '2', d2: '3', d3: '4' },
};

test('Reuse inputs: every calculator 1.0.190 saved gets back the inputs it saved', () => {
  for (const [id, values] of Object.entries(CASES)) {
    const inputs = saved(id, values);
    const back = C.restore({ toolId: SAVED_TOOL[id] || id, inputs });
    assert.ok(back, id);
    assert.equal(back.id, id);
    same(saved(id, back.values), inputs, id);
  }
});

test('Reuse inputs: 1.0.190\'s older unit saves, unknown tools and bad inputs', () => {
  same(plain(C.restore({ toolId: 'units_convert', inputs: { value: 5.6, from_unit: 'kilometer' } })), { id: 'units_convert', values: { query: '5.6 kilometer' } });
  assert.equal(C.restore({ toolId: 'dictate_stt', inputs: {} }), null);
  assert.equal(C.restore({ toolId: 'calculator.loan-emi', inputs: null }), null);
  assert.equal(C.restore({ toolId: 'everyday_percentages', inputs: { operation: 'nope' } }), null);
  assert.equal(C.restore({ toolId: 'geometry', inputs: { shape: 'blob' } }), null);
  assert.equal(C.restore(null), null);
});

test('Home: a saved result opens in History, and saved meeting notes are listed too', () => {
  const rows = OfficeKitHome.rows({ saved: [{ id: 's1', toolId: 'calculator.loan-emi', title: 'Loan', savedAt: '2026-12-20T10:00:00.000Z' },
    { id: 'n1', kind: 'meeting-notes', toolId: 'dictate_stt', title: 'Team sync', savedAt: '2026-12-20T09:00:00.000Z', result: { markdown: 'secret notes' } }],
  runs: [], known: () => true, summary: () => [['Markdown', 'secret notes']] }, new Date(2026, 11, 20, 12, 0));
  same(rows.map(r => [r.id, r.hist]), [['loan_emi', 's1'], ['meeting_notes', 'n1']]);
  assert.equal(rows[1].m, '');
});
