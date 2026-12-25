import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// The gaps recorded for the calculators and developer tools (docs/parity/test-migration/node-calculators-developer.md
// and browser-calculators-data-files.md, "Gaps"), closed: what 1.0.190 did, asked of the code in ui/ itself. What a
// person sees or hears is in ui-tests/gaps-calculators.spec.mjs.
const read = f => fs.readFileSync(new URL(`../ui/${f}`, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(read('data/results.js') + read('data/calculators.js'), { window, Intl, Number, Object, String, RegExp, JSON, Math, Date, Error, Array, Set });
const K = window.OfficeKitCalculators;
const plain = x => JSON.parse(JSON.stringify(x));
const message = (id, v) => { try { K.request(id, v); } catch (e) { return e.message; } return null; };
const fault = (id, v) => plain(K.fault(id, message(id, v)));

test('a calculator message names the field it is about, as 1.0.190 marked it', () => {
  const field = (id, v) => (fault(id, v) || {}).field;
  assert.equal(field('vat_salestax', { amount: 2e12, rate: 20 }), 'amount');
  assert.equal(field('vat_salestax', { amount: 10, rate: 1001 }), 'rate');
  assert.equal(field('freelance_rate', { target: 80000, hours: 0, vacation: 4, tax: 25, expenses: 0 }), 'hours');
  assert.equal(field('break_even', { fixed: -1, price: 50, cost: 20 }), 'fixed');
  assert.equal(field('break_even', { fixed: 1000, price: 2e12, cost: 20 }), 'price');
  assert.equal(field('break_even', { fixed: 1000, price: 50, cost: -1 }), 'cost');
  assert.equal(field('break_even', { fixed: 1000, price: 20, cost: 20 }), 'price');
  assert.equal(field('simple_interest', { principal: -5, rate: 10, time: 2, unit: 'Years' }), 'principal');
  assert.equal(field('depreciation', { cost: 1000, salvage: 2000, life: 3 }), 'salvage');
  assert.equal(field('everyday_percentages', { mode: 'Percentage change', original: 0, newValue: 100 }), 'original');
  assert.equal(field('roi', { invested: 0, returned: 10, fees: '' }), 'invested');
  assert.equal(field('cagr', { start: 1, end: 2, years: 0 }), 'years');
  assert.equal(field('weighted_average', { values: '1\n2\n3', weights: '1\n2' }), 'weights');
  assert.equal(field('business_days', { start: '2026-03-02', end: '2026-03-31', holidays: '2026-02-30' }), 'holidays');
});

test('the caret went to the weights, the holidays and the time, and to no other field', () => {
  assert.equal(fault('weighted_average', { values: '1\n2\n3', weights: '1\n2' }).focus, true);
  assert.equal(fault('business_days', { start: '2026-03-02', end: '2026-03-31', holidays: 'someday' }).focus, true);
  const gone = K.readError('time_zone_converter', 422, { detail: 'NONEXISTENT_TIME: 02:30 on 2026-03-08' }, { date: '2026-03-08', time: '02:30' });
  assert.deepEqual(plain(K.fault('time_zone_converter', gone)), { field: 'time', row: null, focus: true, polite: false });
  assert.equal(fault('roi', { invested: 0, returned: 10, fees: '' }).focus, false);
  assert.equal(fault('vat_salestax', { amount: 2e12, rate: 20 }).focus, false);
});

test('a shift message names its row, and a refused expression is said politely', () => {
  assert.deepEqual(fault('work_hours', { rows: '09:00 17:00\n09:00 5pm', zone: '' }), { field: 'rows', row: 2, focus: false, polite: false });
  const long = K.readError('work_hours', 422, { detail: 'row 3: break must be shorter than the shift' }, {});
  assert.equal(long, 'Shift 3: Break must be shorter than the shift');
  assert.deepEqual(plain(K.fault('work_hours', long)), { field: 'rows', row: 3, focus: false, polite: false });
  const refused = K.readError('math_eval', 400, { detail: 'unexpected token' }, { expr: '2 +' });
  assert.deepEqual(plain(K.fault('math_eval', refused)), { field: 'expr', row: null, focus: false, polite: true });
});

test('a message about no one field marks none', () => {
  assert.equal(K.fault('loan_emi', K.HINT), null);
  assert.equal(K.fault('roi', K.OPERATION), null);
  assert.equal(K.fault('roi', 'Amount invested must be a number.'), null);
  assert.equal(K.fault('math_eval', 'Enter an expression to calculate.'), null);
  assert.equal(K.fault('time_zone_converter', K.readError('time_zone_converter', 422, { detail: 'AMBIGUOUS_TIME: 01:30' }, { date: '2026-11-01', time: '01:30' })), null);
  assert.equal(K.fault('units_convert', 'anything'), null);
  assert.equal(K.fault('no_such_tool', 'Enter an amount from 0'), null);
  assert.equal(K.fault('roi', null), null);
});
