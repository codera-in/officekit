import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Calculators and Unit converters (plan 2026-12-20-redesign-phase-d1-calculators): the request each 1.0.190 form sent,
// its client checks, the answer checks and the answer as the prototype draws it, from the prototype's field values.
const read = f => fs.readFileSync(new URL(`../ui/data/${f}`, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(read('results.js') + read('calculators.js'), { window, Intl, Number, Object, String, RegExp, JSON, Math, Date, Error, Array, Set });
const K = window.OfficeKitCalculators, R = window.OfficeKitResults;
const body = (id, v) => JSON.parse(JSON.stringify(K.request(id, v)));
const plain = x => JSON.parse(JSON.stringify(x));
const message = (id, v) => { try { K.request(id, v); } catch (e) { return e.message; } return null; };

test('each 1.0.190 calculator posts the body its old form sent', () => {
  assert.deepEqual(body('loan_emi', { principal: '50000', rate: '7.5', years: 5 }), { path: '/api/calculator/loan-emi', body: { principal: 50000, annual_interest_rate: 7.5, tenure_years: 5 } });
  assert.deepEqual(body('compound_interest', { principal: 10000, rate: 10, years: 10, monthly: 200, freq: 'Quarterly' }).body, { principal: 10000, annual_rate: 10, years: 10, monthly_contribution: 200, compound_freq: 4 });
  assert.deepEqual(body('vat_salestax', { amount: 1000, rate: 20, inclusive: true }).body, { amount: 1000, tax_rate_percent: 20, is_inclusive: true });
  assert.deepEqual(body('freelance_rate', { target: 80000, hours: 25, vacation: 4, tax: 25, expenses: 5000 }).body,
    { target_annual_take_home: 80000, billable_hours_per_week: 25, vacation_weeks: 4, business_expenses_annual: 5000, tax_rate_percent: 25 });
  assert.deepEqual(body('simple_interest', { principal: 1000, rate: 10, time: 18, unit: 'Months' }).body, { principal: 1000, annual_rate_percent: 10, time_value: 18, time_unit: 'months' });
  assert.deepEqual(body('everyday_percentages', { mode: 'Percent of a value', percent: 15, value: 240 }), { path: '/api/calculator/percent-of', body: { percent: 15, value: 240 }, operation: 'percent_of' });
  assert.deepEqual(body('everyday_percentages', { mode: 'Percentage change', original: 80, newValue: 100 }).path, '/api/calculator/percentage-change');
  assert.deepEqual(body('everyday_percentages', { mode: 'Discount and sale price', price: 100, discount: 20 }).body, { price: 100, discount_percent: 20 });
  assert.equal(body('math_eval', { expr: '√2 × 20 − 6 ÷ π + √(4)²', angle: 'Degrees' }).body.expression, 'sqrt(2) * 20 - 6 / pi + sqrt(4)^2');
  assert.deepEqual(body('math_eval', { expr: ' sqrt(2) * 20', angle: 'Degrees' }).body, { expression: ' sqrt(2) * 20', angle_mode: 'degrees' });
  assert.deepEqual(body('units_convert', { query: '5 km' }), { path: '/api/units/conversions', body: { query: '5 km' } });
});

test('the newer calculators post the slice\'s bodies', () => {
  assert.deepEqual(body('weighted_average', { values: '12\n\n9', weights: '1,2,3', missing: 'Skip them' }).body, { values: [12, null, 9], weights: [1, 2, 3], missing: 'skip' });
  assert.deepEqual(body('fractions_ratios', { op: 'Simplify', ln: 2, ld: 4, rn: '', rd: '' }).body, { operation: 'simplify', left: { numerator: 2, denominator: 4 } });
  assert.deepEqual(body('business_days', { start: '2026-03-02', end: '2026-03-31', inclusive: true, weekend: 'Friday and Saturday', holidays: '2026-03-17\n' }).body,
    { start_date: '2026-03-02', end_date: '2026-03-31', inclusive: true, weekend: [4, 5], holidays: ['2026-03-17'] });
  assert.deepEqual(body('work_hours', { rows: '2026-03-02 09:00 17:30 30\n22:00 06:00', zone: '' }).body,
    { rows: [{ date: '2026-03-02', start: '09:00', end: '17:30', break_minutes: 30 }, { date: null, start: '22:00', end: '06:00', break_minutes: 0 }], time_zone: null });
  assert.deepEqual(body('time_zone_converter', { date: '2026-11-01', time: '01:30', from: 'America/New_York', to: 'Europe/London, Asia/Tokyo', fold: 'Later' }).body,
    { date: '2026-11-01', time: '01:30', from_zone: 'America/New_York', to_zones: ['Europe/London', 'Asia/Tokyo'], fold: 'later' });
  assert.deepEqual(body('geometry', { shape: 'Cone', unit: 'cm', d1: 2, d2: 3, d3: 9 }).body, { shape: 'cone', unit: 'cm', radius: 2, height: 3 });
  assert.deepEqual(body('descriptive_statistics', { values: '2, 4', kind: 'Whole population' }).body, { values: [2, 4], kind: 'population' });
  assert.deepEqual(body('roi', { invested: 1000, returned: 1250, fees: '' }).body, { invested: 1000, returned: 1250, fees: 0 });
});

test('client checks show the 1.0.190 messages before anything is sent', () => {
  assert.equal(message('loan_emi', { principal: '', rate: 7, years: 5 }), K.HINT);
  assert.equal(message('vat_salestax', { amount: 2e12, rate: 20 }), 'Enter an amount from 0 to 1,000,000,000,000.');
  assert.equal(message('vat_salestax', { amount: 10, rate: 1001 }), 'Enter a rate from 0% to 1,000%.');
  assert.equal(message('freelance_rate', { target: 1, hours: 0.5, vacation: 4, tax: 25, expenses: 0 }), 'Enter at least 1 billable hour per week.');
  assert.equal(message('compound_interest', { principal: 1, rate: -100, years: 1, monthly: 0 }), 'Rate must be greater than −100%.');
  assert.equal(message('break_even', { fixed: 1000, price: 20, cost: 20 }), 'Enter a price per unit greater than the variable cost per unit.');
  assert.equal(message('break_even', { fixed: -1, price: 20, cost: 2 }), 'Enter fixed costs from 0 to 1,000,000,000,000.');
  assert.equal(message('depreciation', { cost: 10000, salvage: 20000, life: 3 }), `Salvage value must be less than or equal to asset cost (${(10000).toLocaleString()}).`);
  assert.equal(message('depreciation', { cost: 10000, salvage: 1, life: 2.5 }), 'Enter a valid useful life years within the supported range.');
  assert.equal(message('simple_interest', { principal: 1, rate: 1, time: 101, unit: 'Years' }), 'Enter a valid time value within the supported range.');
  assert.equal(message('everyday_percentages', { mode: 'Percentage change', original: 0, newValue: 5 }), 'Enter an original value greater than zero to calculate percentage change.');
  assert.equal(message('math_eval', { expr: '  ', angle: 'Radians' }), 'Enter an expression to calculate.');
  assert.equal(message('roi', { invested: 0, returned: 5, fees: '' }), 'Initial investment must be greater than $0.');
  assert.equal(message('cagr', { start: 1, end: 2, years: 0 }), 'Enter a number of years greater than zero.');
  assert.equal(message('age_calculator', { birth: '2020-01-02', asOf: '2020-01-01' }), 'Choose a date on or after the date of birth.');
  assert.equal(message('weighted_average', { values: '1,2', weights: '1', missing: 'Reject the list' }), 'Add one weight for each value, or clear Weights to use a simple average.');
  assert.equal(message('business_days', { start: '2026-03-02', end: '2026-03-31', holidays: '2026-02-30' }), 'Enter real dates as YYYY-MM-DD between 1600-01-01 and 2400-12-31.');
  assert.equal(message('work_hours', { rows: '9:00 17:00' }), 'Shift 1 times use the form HH:MM.');
  assert.equal(message('fractions_ratios', { op: 'Add', ln: 1.5, ld: 2, rn: 1, rd: 3 }), 'Numerator must be a whole number.');
  assert.equal(message('time_zone_converter', { date: '2026-03-08', time: '1:30', from: 'UTC', to: 'Asia/Tokyo' }), 'Time needs the form HH:MM.');
  // Hidden operands are not required (fractions simplify), optional fields may stay empty (ROI fees, work-hours zone).
  assert.equal(message('fractions_ratios', { op: 'Simplify', ln: 1, ld: 2, rn: '', rd: '' }), null);
});

// A loan the old page would accept: 1,200 at 0% over a year, twelve payments of 100.
const loan = () => {
  const schedule = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, payment: 100, principal_paid: 100, interest_paid: 0, remaining_balance: 1200 - 100 * (i + 1) }));
  return { monthly_emi: 100, total_interest: 0, total_payment: 1200, tenure_months: 12, preview_schedule: schedule.slice(0, 12), schedule,
    assumptions: { rate_basis: 'nominal_annual', payment_frequency: 'monthly', currency_precision: '0.01', fees_and_extra_payments: 'excluded', final_payment: 'adjusted_to_zero_balance' } };
};

test('the loan answer is checked against its schedule and drawn with every month', () => {
  const req = K.request('loan_emi', { principal: 1200, rate: 0, years: 1 });
  const r = K.answer('loan_emi', req, loan(), {});
  assert.equal(r.kind, 'kv');
  assert.deepEqual(plain(r.items.map(x => x[0])), ['Monthly EMI', 'Total interest', 'Total payment']);
  assert.match(r.items[0][1], /100\.00/);
  assert.equal(r.table.rows.length, 12);
  assert.equal(r.table.caption, 'Monthly repayment schedule · 12 payments');
  assert.equal(r.download, true);
  const bad = loan(); bad.total_interest = 5;
  assert.throws(() => K.answer('loan_emi', req, bad, {}), /invalid loan schedule|do not reconcile/);
  const snap = K.snapshot('loan_emi', req, loan(), '2026-12-20T10:00:00.000Z');
  assert.equal(snap.toolId, 'calculator.loan-emi');
  assert.equal(snap.title, 'Loan EMI calculation');
  assert.deepEqual(plain(snap.inputs), { principal: 1200, annual_interest_rate: 0, tenure_years: 1 });
});

test('percentages, VAT and units draw the API\'s numbers in the old formats', () => {
  const pct = K.request('everyday_percentages', { mode: 'Percentage change', original: 80, newValue: 100 });
  const assumptions = { rounding: 'half_up', precision: '0.01', currency: 'not_inferred', taxes: 'excluded' };
  const r = K.answer('everyday_percentages', pct, { original_value: 80, new_value: 100, change_value: 20, change_percent: 25, direction: 'increase', assumptions }, {});
  assert.deepEqual(plain(r.items), [['Percentage change', '+25%'], ['Change', '20'], ['Direction', 'increase']]);
  assert.equal(K.snapshot('everyday_percentages', pct, {}, '2026-12-20T10:00:00.000Z').inputs.operation, 'percentage_change');
  assert.throws(() => K.answer('everyday_percentages', pct, { original_value: 80, new_value: 100, change_value: 21, change_percent: 25, direction: 'increase', assumptions }, {}), /inconsistent percentage/);
  // A whole answer stays whole, and only a rounded one says so.
  const of = (percent, value, result) => { const q = K.request('everyday_percentages', { mode: 'Percent of a value', percent, value }); return K.answer('everyday_percentages', q, { percent, value, result, assumptions }, {}); };
  assert.deepEqual(plain(of(15, 240, 36).items), [['15% of 240', '36']]); assert.equal(of(15, 240, 36).note, '');
  assert.deepEqual(plain(of(12.5, 1.1, 0.14).items), [['12.5% of 1.1', '0.14']]); assert.match(of(12.5, 1.1, 0.14).note, /Rounded/);
  const gain = K.answer('roi', K.request('roi', { invested: 1000, returned: 1250, fees: 25 }), { net_gain: 225, roi_percent: 21.95, total_cost: 1025 }, {});
  assert.equal(gain.items[0][0], 'Return on investment'); assert.match(gain.items[0][1], /21\.95/);
  const vat = K.request('vat_salestax', { amount: 1000, rate: 20, inclusive: false });
  const v = K.answer('vat_salestax', vat, { net_amount: 1000, tax_amount: 200, gross_amount: 1200, tax_rate_percent: 20, is_inclusive: false,
    assumptions: { rate_source: 'user_supplied', jurisdiction: 'not_specified', currency_precision: '0.01', rounding: 'half_up' } }, {});
  assert.equal(v.items[0][0], 'Tax (20%)');
  assert.equal(K.answerOnly('vat_salestax'), true);
  const u = K.answer('units_convert', K.request('units_convert', { query: '5 km' }), { value: 5, category: 'length', category_label: 'Length', unit: 'kilometer', unit_label: 'kilometer', symbol: 'km',
    results: [{ unit: 'inch', label: 'inch', symbol: 'in', value: 196850.39370078742 }, { unit: 'meter', label: 'meter', symbol: 'm', value: 5000 }, { unit: 'nautical_mile', label: 'Nautical Mile', symbol: 'nautical mile', value: 2.6997840172786174 }] }, {});
  assert.equal(u.title, '✓ Length · kilometer');
  assert.deepEqual(plain(u.items), [{ t: '196850.3937 in', s: 'inch', u: 'inch' }, { t: '5000 m', s: 'meter', u: 'meter' }, { t: '2.699784017 nautical mile', s: '', u: 'nautical_mile' }]);
  assert.equal(K.snapshot('units_convert', {}, {}, ''), null);
});

test('API errors read as the old page showed them', () => {
  const v = { date: '2026-11-01', time: '01:30' };
  assert.equal(K.readError('loan_emi', 0, null, {}), K.OPERATION);
  assert.equal(K.readError('loan_emi', 500, { detail: 'boom' }, {}), K.OPERATION);
  assert.equal(K.readError('loan_emi', 422, { detail: 'Loan tenure must resolve to a whole number of months' }, {}), 'Loan tenure must resolve to a whole number of months');
  assert.equal(K.readError('loan_emi', 422, { detail: [{ loc: 'x' }] }, {}), 'This calculation could not be completed. Check the inputs and try again.');
  assert.equal(K.readError('time_zone_converter', 422, { detail: 'AMBIGUOUS_TIME: choose the earlier or later occurrence' }, v), '01:30 happens twice on 2026-11-01 in this zone because clocks go back. Choose which one you mean.');
  assert.equal(K.readError('time_zone_converter', 422, { detail: 'NONEXISTENT_TIME: no' }, v), '01:30 does not exist on this date in this zone because clocks go forward. Choose another time.');
  assert.equal(K.readError('geometry', 422, { detail: 'SOME_CODE: x' }, {}), 'Check the inputs and try again.');
  assert.equal(K.readError('math_eval', 422, { detail: "Invalid or unsafe mathematical expression: '(' was never closed" }, {}), 'Check the expression syntax, for example: sqrt(256) * 4 + 1.');
  assert.equal(K.readError('work_hours', 422, { detail: 'row 2: break must be shorter than the shift' }, {}), 'Shift 2: Break must be shorter than the shift');
  assert.equal(K.readError('units_convert', 422, { detail: '"xyz" isn\'t a unit this converter knows.' }, {}), '"xyz" isn\'t a unit this converter knows.');
});

test('a slice answer missing a field is an invalid result, not a number', () => {
  assert.throws(() => K.answer('gcd_lcm', K.request('gcd_lcm', { ints: '4,6' }), { gcd: '2', count: 2 }, {}), /invalid calculator result/);
  const r = K.answer('gcd_lcm', K.request('gcd_lcm', { ints: '4,6' }), { gcd: '2', lcm: '12', count: 2 }, {});
  assert.deepEqual(plain(r.items), [['Greatest common divisor', '2'], ['Least common multiple', '12'], ['Numbers', '2']]);
});

test('Copy text and the export request are the 1.0.190 ones', () => {
  const snap = K.snapshot('loan_emi', K.request('loan_emi', { principal: 1200, rate: 0, years: 1 }), loan(), '2026-12-20T10:00:00.000Z');
  const text = R.snapshotText(snap);
  assert.match(text, /^Loan EMI calculation\n\nInputs\nPrincipal: 1200 \$\nAnnual interest rate: 0 %\nTenure years: 1 years\n\nResults\nMonthly emi: 100 \$/);
  assert.match(text, /\nSchedule\nMonth\tPayment \(\$\)\tPrincipal paid \(\$\)/);
  const req = R.exportRequest(snap, 'xlsx', true);
  assert.equal(req.tool_id, 'calculator.loan-emi');
  assert.deepEqual(plain(req.tables.map(t => t.title)), ['schedule']); // the preview is the schedule's first rows, so it is skipped
  assert.equal(req.tables[0].rows.length, 12);
  assert.ok(req.assumptions.includes('rate_basis: nominal_annual'));
  assert.deepEqual(plain(req.inputs[0]), { name: 'principal', value: 1200, unit: '$' });
  assert.throws(() => R.exportRequest(snap, 'docx', false), /supported export format/);
  assert.equal(R.exportFileName('calculator.loan-emi', 'markdown'), 'calculator.loan-emi-result.md');
  assert.deepEqual(plain(R.summary(snap).map(x => x[0])), ['Monthly payment', 'Total interest', 'Total paid']);
  assert.equal(R.tableRows(snap), 24);
});

test('a saved result keeps the currency it was saved in, whatever is chosen later', () => {
  const made = K.snapshot('loan_emi', K.request('loan_emi', { principal: 1200, rate: 0, years: 1 }), loan(), '2026-12-22T10:00:00.000Z');
  R.setCurrency('INR');
  const kept = { ...R.withCurrency(made), id: 'saved' };
  R.setCurrency('EUR');
  assert.equal(kept.inputs.currency, 'INR');
  assert.match(R.summary(kept)[0][1], /₹/);
  assert.match(R.snapshotText(kept), /Principal: 1200 ₹/);
  assert.equal(R.exportRequest(kept, 'xlsx', false).inputs[0].unit, '₹');
  assert.match(R.summary(made)[0][1], /€/); // not saved: the one chosen now
  assert.match(R.summary({ ...made, id: 'older' })[0][1], /\$/); // saved before the currency was kept
  assert.deepEqual(plain(K.restore(kept).values), plain(K.restore(made).values)); // Reuse inputs is unchanged
  const plainSum = { toolId: 'gcd_lcm', inputs: { integers: [4, 6] }, result: { gcd: '2' } };
  assert.equal(R.withCurrency(plainSum), plainSum); // no money in it, nothing added
  R.setCurrency('USD');
});
