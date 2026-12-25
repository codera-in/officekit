import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// What the parked 1.0.190 calculator tests asserted that no live test did, run against the new adapter
// (ui/data/calculators.js): the route each calculator posts to, the answer checks each old client made, and the way
// the newer calculators read lists, dates and shifts. Ledger: docs/parity/test-migration/node-calculators-developer.md.
const read = f => fs.readFileSync(new URL(`../ui/data/${f}`, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(read('results.js') + read('calculators.js'), { window, Intl, Number, Object, String, RegExp, JSON, Math, Date, Error, Array, Set });
const K = window.OfficeKitCalculators;
const plain = x => JSON.parse(JSON.stringify(x));
const body = (id, v) => plain(K.request(id, v).body);
const message = (id, v) => { try { K.request(id, v); } catch (e) { return e.message; } return null; };
const answer = (id, v, data) => plain(K.answer(id, K.request(id, v), plain(data), v));
const refused = (id, v, data) => { try { K.answer(id, K.request(id, v), data, v); } catch (e) { return e.message; } return null; };
const row = (view, label) => (view.items.find(item => item[0] === label) || [])[1];

test('every calculator posts to its own route', () => {
  const routes = {
    loan_emi: [{ principal: 1, rate: 1, years: 1 }, '/api/calculator/loan-emi'],
    compound_interest: [{ principal: 1, rate: 1, years: 1, monthly: 0 }, '/api/calculator/compound-interest'],
    vat_salestax: [{ amount: 1, rate: 1 }, '/api/calculator/vat-sales-tax'],
    freelance_rate: [{ target: 1, hours: 1, vacation: 1, tax: 1, expenses: 1 }, '/api/calculator/freelance-rate'],
    margin_markup: [{ cost: 80, revenue: 100 }, '/api/calculator/margin-markup'],
    break_even: [{ fixed: 1000, price: 50, cost: 20 }, '/api/calculator/break-even'],
    simple_interest: [{ principal: 1000, rate: 10, time: 2, unit: 'Years' }, '/api/calculator/simple-interest'],
    depreciation: [{ cost: 10000, salvage: 1000, life: 3 }, '/api/calculator/depreciation'],
    math_eval: [{ expr: '2', angle: 'Radians' }, '/api/math/eval'],
    units_convert: [{ query: '5 km' }, '/api/units/conversions'],
    roi: [{ invested: 1, returned: 2, fees: '' }, '/api/calculator/roi'],
    cagr: [{ start: 1, end: 2, years: 1 }, '/api/calculator/cagr'],
    weighted_average: [{ values: '1', weights: '' }, '/api/calculator/averages'],
    fractions_ratios: [{ op: 'Simplify', ln: 1, ld: 2 }, '/api/calculator/fractions'],
    gcd_lcm: [{ ints: '4,6' }, '/api/calculator/gcd-lcm'],
    descriptive_statistics: [{ values: '1,2' }, '/api/calculator/statistics'],
    date_difference: [{ start: '2026-01-01', end: '2026-02-01' }, '/api/calculator/date-differences'],
    age_calculator: [{ birth: '2000-01-01', asOf: '2026-01-01' }, '/api/calculator/ages'],
    business_days: [{ start: '2026-01-01', end: '2026-02-01', holidays: '' }, '/api/calculator/business-days'],
    work_hours: [{ rows: '09:00 17:00', zone: '' }, '/api/calculator/work-hours'],
    time_zone_converter: [{ date: '2026-01-01', time: '09:00', from: 'UTC', to: 'Asia/Tokyo' }, '/api/calculator/time-zone-conversions'],
    quadratic_solver: [{ a: 1, b: 2, c: 1 }, '/api/calculator/quadratics'],
    geometry: [{ shape: 'Circle', unit: 'm', d1: 1 }, '/api/calculator/geometry'],
  };
  for (const [id, [values, path]] of Object.entries(routes)) assert.equal(K.request(id, values).path, path, id);
  // Everyday percentages is one tool with three routes.
  assert.equal(K.request('everyday_percentages', { mode: 'Percent of a value', percent: 15, value: 240 }).path, '/api/calculator/percent-of');
  assert.equal(K.request('everyday_percentages', { mode: 'Percentage change', original: 80, newValue: 100 }).path, '/api/calculator/percentage-change');
  assert.equal(K.request('everyday_percentages', { mode: 'Discount and sale price', price: 100, discount: 20 }).path, '/api/calculator/discount');
  assert.deepEqual([...K.ids].filter(id => !routes[id]), ['everyday_percentages']);
});

test('a scientific answer must repeat the expression and angle mode and be a finite number', () => {
  const v = { expr: 'sqrt(2) * 20', angle: 'Radians' };
  assert.deepEqual(body('math_eval', v), { expression: 'sqrt(2) * 20', angle_mode: 'radians' });
  assert.deepEqual(answer('math_eval', v, { result: 28.284271247461902, expression: 'sqrt(2) * 20', angle_mode: 'radians' }),
    { kind: 'text', text: 'sqrt(2) * 20 = 28.284271247461902', copy: true, download: true });
  assert.equal(message('math_eval', { expr: 'x'.repeat(513), angle: 'Radians' }), 'Expressions must be 512 characters or fewer.');
  assert.equal(message('math_eval', { expr: '1'.repeat(512), angle: 'Radians' }), null);
  const invalid = 'OfficeKit did not return a valid scientific result. Retry the calculation.';
  const two = { expr: '2', angle: 'Radians' };
  assert.equal(refused('math_eval', two, { result: 1, expression: '2', angle_mode: 'degrees' }), invalid);
  assert.equal(refused('math_eval', two, { result: 1, expression: '3', angle_mode: 'radians' }), invalid);
  assert.equal(refused('math_eval', two, { result: Infinity, expression: '2', angle_mode: 'radians' }), invalid);
  assert.equal(refused('math_eval', two, { result: '2', expression: '2', angle_mode: 'radians' }), invalid);
  assert.equal(refused('math_eval', two, { result: 2, expression: '2', angle_mode: 'radians', note: 'x' }), invalid);
  assert.equal(refused('math_eval', two, { result: 2, expression: '2', angle_mode: 'radians' }), null);
});

test('a unit answer is checked before it is listed, and a query over 64 characters is not sent', () => {
  const v = { query: '5 km' };
  const payload = { value: 5, category: 'length', category_label: 'Length', unit: 'kilometer', unit_label: 'kilometer', symbol: 'km',
    results: [{ unit: 'mile', label: 'mile', symbol: 'mi', value: 3.1068559611866697 }] };
  assert.deepEqual(answer('units_convert', v, payload).items, [{ t: '3.106855961 mi', s: 'mile', u: 'mile' }]);
  const invalid = 'OfficeKit did not return a valid unit conversion. Try again.';
  for (const broken of [
    { ...payload, results: [] },
    { ...payload, category: 'colour' },
    { ...payload, results: [{ ...payload.results[0], value: Infinity }] },
    { ...payload, results: [{ ...payload.results[0], extra: 1 }] },
    { ...payload, results: Array.from({ length: 65 }, () => payload.results[0]) },
    { ...payload, symbol: ' ' },
    { ...payload, extra: true },
  ]) assert.equal(refused('units_convert', v, broken), invalid);
  assert.equal(message('units_convert', { query: `5 ${'k'.repeat(63)}` }), 'Type a number and a unit, like 5 km or 72°F.');
  assert.equal(message('units_convert', { query: `5 ${'k'.repeat(62)}` }), null);
});

const PCT = { rounding: 'half_up', precision: '0.01', currency: 'not_inferred', taxes: 'excluded' };
const PERCENT = {
  of: [{ mode: 'Percent of a value', percent: 15, value: 240 }, { percent: 15, value: 240, result: 36, assumptions: PCT }],
  change: [{ mode: 'Percentage change', original: 80, newValue: 100 }, { original_value: 80, new_value: 100, change_value: 20, change_percent: 25, direction: 'increase', assumptions: PCT }],
  discount: [{ mode: 'Discount and sale price', price: 100, discount: 20 }, { price: 100, discount_percent: 20, savings: 20, discounted_price: 80, assumptions: PCT }],
};

test('everyday percentages: the three answers are checked against what was asked, key by key', () => {
  assert.deepEqual(body('everyday_percentages', PERCENT.of[0]), { percent: 15, value: 240 });
  assert.deepEqual(body('everyday_percentages', PERCENT.change[0]), { original_value: 80, new_value: 100 });
  assert.deepEqual(body('everyday_percentages', PERCENT.discount[0]), { price: 100, discount_percent: 20 });
  for (const [values, response] of Object.values(PERCENT)) assert.equal(refused('everyday_percentages', values, response), null);
  assert.deepEqual(answer('everyday_percentages', ...PERCENT.discount).items, [['Price after discount', '80.00'], ['Savings', '20.00']]);
  assert.equal(message('everyday_percentages', { mode: 'Discount and sale price', price: 100, discount: 100.1 }), 'Enter a valid discount percent within the supported range.');
  assert.equal(message('everyday_percentages', { mode: 'Percent of a value', percent: -1, value: 240 }), 'Enter a valid percent within the supported range.');
  assert.equal(message('everyday_percentages', { mode: 'Percent of a value', percent: 'abc', value: 240 }), 'Enter a valid percent within the supported range.');
  const inconsistent = 'OfficeKit returned an inconsistent percentage result.';
  assert.equal(refused('everyday_percentages', PERCENT.of[0], { ...PERCENT.of[1], result: 37 }), inconsistent);
  assert.equal(refused('everyday_percentages', PERCENT.discount[0], { ...PERCENT.discount[1], note: 'unexpected' }), inconsistent);
  assert.equal(refused('everyday_percentages', PERCENT.change[0], { ...PERCENT.change[1], assumptions: { ...PCT, taxes: 'included' } }), inconsistent);
  assert.equal(refused('everyday_percentages', PERCENT.change[0], { ...PERCENT.change[1], direction: 'decrease' }), inconsistent);
});

const MONEY = {
  margin_markup: [{ cost: 80, revenue: 100 }, { cost: 80, revenue: 100 },
    { profit: 20, gross_margin_percent: 20, markup_percent: 25, cost: 80, revenue: 100, assumptions: { margin_denominator: 'revenue', markup_denominator: 'cost' } }],
  break_even: [{ fixed: 1000, price: 50, cost: 20 }, { fixed_costs: 1000, price_per_unit: 50, cost_per_unit: 20 },
    { break_even_units: 34, break_even_revenue: 1700, contribution_margin: 30 }],
  simple_interest: [{ principal: 1000, rate: 10, time: 2, unit: 'Years' }, { principal: 1000, annual_rate_percent: 10, time_value: 2, time_unit: 'years' },
    { principal: 1000, annual_rate_percent: 10, time_value: 2, time_unit: 'years', time_in_years: 2, interest_amount: 200, total_amount: 1200,
      assumptions: { method: 'simple_interest', rate_basis: 'nominal_annual', currency_precision: '0.01', rounding: 'half_up', compounding: 'none' } }],
  depreciation: [{ cost: 10000, salvage: 1000, life: 3 }, { asset_cost: 10000, salvage_value: 1000, useful_life_years: 3 },
    { annual_depreciation: 3000, total_depreciable: 9000,
      schedule: [{ year: 1, depreciation: 3000, book_value: 7000 }, { year: 2, depreciation: 3000, book_value: 4000 }, { year: 3, depreciation: 3000, book_value: 1000 }],
      assumptions: { method: 'straight_line', currency_precision: '0.01', rounding: 'half_up', final_period: 'adjusted_to_salvage_value' } }],
};

test('margin, break-even, simple interest and depreciation: the body sent and an answer that adds up', () => {
  for (const [id, [values, sent, response]] of Object.entries(MONEY)) {
    assert.deepEqual(body(id, values), sent, id);
    assert.equal(refused(id, values, response), null, id);
  }
  assert.equal(row(answer('break_even', MONEY.break_even[0], MONEY.break_even[2]), 'Whole units required'), (34).toLocaleString());
  assert.equal(answer('depreciation', MONEY.depreciation[0], MONEY.depreciation[2]).table.rows.length, 3);
});

test('margin, break-even, simple interest and depreciation: a bad input is not sent and an answer that does not add up is refused', () => {
  assert.equal(message('margin_markup', { cost: 'abc', revenue: 10 }), 'Enter a valid cost within the supported range.');
  assert.equal(message('margin_markup', { cost: -1, revenue: 10 }), 'Enter a valid cost within the supported range.');
  assert.equal(message('break_even', { fixed: 0, price: 10, cost: 10 }), 'Enter a price per unit greater than the variable cost per unit.');
  assert.equal(message('break_even', { fixed: 900, price: 50, cost: 1e12 + 1 }), 'Enter variable cost per unit from 0 to 1,000,000,000,000.');
  assert.equal(message('simple_interest', { principal: 10, rate: 3, time: 0, unit: 'Years' }), 'Enter a valid time value within the supported range.');
  assert.equal(message('simple_interest', { principal: -1, rate: 3, time: 1, unit: 'Years' }), 'Enter a principal within the supported range (0 to 1,000,000,000,000).');
  assert.match(message('depreciation', { cost: 100, salvage: 110, life: 2 }), /^Salvage value must be less than or equal to asset cost \(100\)\.$/);
  const [margin, , marginAnswer] = MONEY.margin_markup;
  assert.equal(refused('margin_markup', margin, { ...marginAnswer, gross_margin_percent: 99 }), 'OfficeKit returned an inconsistent margin or markup result.');
  const [dep, , depAnswer] = MONEY.depreciation;
  assert.equal(refused('depreciation', dep, { ...depAnswer, schedule: depAnswer.schedule.map((item, i) => (i === 2 ? { ...item, book_value: 1010 } : item)) }),
    'OfficeKit returned an inconsistent depreciation schedule.');
  const [even, , evenAnswer] = MONEY.break_even;
  assert.equal(refused('break_even', even, { ...evenAnswer, extra: 1 }), 'OfficeKit returned an inconsistent break-even result.');
  assert.equal(refused('break_even', even, { ...evenAnswer, break_even_units: 33 }), 'OfficeKit returned an inconsistent break-even result.');
  const [simple, , simpleAnswer] = MONEY.simple_interest;
  assert.equal(refused('simple_interest', simple, { ...simpleAnswer, interest_amount: 201 }), 'OfficeKit returned an inconsistent simple-interest result.');
});

test('margin and markup: a zero denominator reads Undefined, and a negative half-cent tie is accepted', () => {
  const assumptions = { margin_denominator: 'revenue', markup_denominator: 'cost' };
  const zero = answer('margin_markup', { cost: 0, revenue: 0 }, { profit: 0, gross_margin_percent: null, markup_percent: null, cost: 0, revenue: 0, assumptions });
  assert.equal(row(zero, 'Gross margin (profit ÷ revenue)'), 'Undefined (zero denominator)');
  assert.equal(row(zero, 'Markup (profit ÷ cost)'), 'Undefined (zero denominator)');
  // A number where the denominator is zero is not an answer.
  assert.equal(refused('margin_markup', { cost: 0, revenue: 0 }, { profit: 0, gross_margin_percent: 0, markup_percent: 0, cost: 0, revenue: 0, assumptions }),
    'OfficeKit returned an inconsistent margin or markup result.');
  assert.equal(refused('margin_markup', { cost: 1.25, revenue: 1.125 }, { profit: -0.13, gross_margin_percent: -11.11, markup_percent: -10, cost: 1.25, revenue: 1.125, assumptions }), null);
});

test('freelance rate: the answer is checked against the inputs and the three fixed assumptions', () => {
  const v = { target: 80000, hours: 25, vacation: 4, tax: 25, expenses: 5000 };
  const valid = { recommended_hourly_rate: 93.06, recommended_day_rate: 465.28, gross_annual_revenue_needed: 111666.67, total_annual_billable_hours: 1200,
    assumptions: { tax_treatment: 'gross_up_target_then_add_expenses', working_days_per_week: 5, jurisdiction: 'not_specified' } };
  assert.equal(refused('freelance_rate', v, valid), null);
  const inconsistent = 'OfficeKit received an inconsistent freelance-rate calculation.';
  assert.equal(refused('freelance_rate', v, { ...valid, recommended_hourly_rate: 1 }), inconsistent);
  assert.equal(refused('freelance_rate', v, { ...valid, assumptions: { ...valid.assumptions, jurisdiction: 'US' } }), inconsistent);
  assert.equal(refused('freelance_rate', v, { ...valid, unexpected: true }), inconsistent);
  const range = 'Enter valid freelance-rate inputs within the supported ranges.';
  assert.equal(refused('freelance_rate', { ...v, vacation: 52 }, valid), range);
  assert.equal(refused('freelance_rate', { ...v, tax: 100 }, valid), range);
});

const LOAN_ASSUMPTIONS = { rate_basis: 'nominal_annual', payment_frequency: 'monthly', currency_precision: '0.01', fees_and_extra_payments: 'excluded', final_payment: 'adjusted_to_zero_balance' };
// 2,400 at 0% over two years: twenty-four payments of 100.
function loan() {
  const schedule = Array.from({ length: 24 }, (_, index) => ({ month: index + 1, payment: 100, principal_paid: 100, interest_paid: 0, remaining_balance: 2300 - index * 100 }));
  return { monthly_emi: 100, total_interest: 0, total_payment: 2400, tenure_months: 24, preview_schedule: schedule.slice(0, 12).map(month => ({ ...month })), schedule, assumptions: { ...LOAN_ASSUMPTIONS } };
}
const LOAN = { principal: 2400, rate: 0, years: 2 };

test('loan: a schedule with rounded interest and an adjusted last payment is accepted', () => {
  assert.equal(refused('loan_emi', LOAN, loan()), null);
  const schedule = [
    [9462, 1200, 110538], [9557, 1105, 100981], [9652, 1010, 91329], [9749, 913, 81580], [9846, 816, 71734], [9945, 717, 61789],
    [10044, 618, 51745], [10145, 517, 41600], [10246, 416, 31354], [10348, 314, 21006], [10452, 210, 10554], [10554, 106, 0],
  ].map(([principalCents, interestCents, remainingCents], index) => ({ month: index + 1, payment: (principalCents + interestCents) / 100,
    principal_paid: principalCents / 100, interest_paid: interestCents / 100, remaining_balance: remainingCents / 100 }));
  const result = { monthly_emi: 106.62, total_interest: 79.42, total_payment: 1279.42, tenure_months: 12, preview_schedule: schedule, schedule, assumptions: LOAN_ASSUMPTIONS };
  const view = answer('loan_emi', { principal: 1200, rate: 12, years: 1 }, result);
  assert.equal(view.table.rows.length, 12);
  assert.match(view.table.rows[11][1], /106\.60/); // the last payment differs by two cents
});

test('loan: a schedule that is short, out of order, has extra fields or does not reconcile is refused', () => {
  const broken = {
    'a month is missing': r => { r.schedule.pop(); },
    'months out of order': r => { r.schedule[1].month = 3; },
    'an extra field in a row': r => { r.schedule[0].debug = 'unexpected'; },
    'payment is not principal plus interest': r => { r.schedule[0].payment = 99; },
    'balance does not follow': r => { r.schedule[0].remaining_balance = 2200; },
    'total does not match the rows': r => { r.total_payment = 2300; },
    'preview differs from the schedule': r => { r.preview_schedule[0].remaining_balance = 2200; },
    'a different assumption': r => { r.assumptions.payment_frequency = 'weekly'; },
    'a fraction of a cent': r => { r.schedule[0].payment = 99.999; },
    'balance does not start from the principal': r => { r.schedule[0].remaining_balance = 2299; },
    'interest that the rate does not give': r => { r.schedule[0].interest_paid = 1; r.schedule[0].payment = 101; },
  };
  for (const [name, change] of Object.entries(broken)) {
    const result = loan(); change(result);
    assert.match(refused('loan_emi', LOAN, result) || 'accepted', /^OfficeKit returned (an invalid|an inconsistent|loan totals|a loan preview)/, name);
  }
});

test('the newer calculators read numbers, lists and dates strictly', () => {
  assert.equal(body('roi', { invested: ' 12.5 ', returned: 20, fees: '' }).invested, 12.5);
  assert.equal(message('roi', { invested: '12 apples', returned: 20, fees: '' }), 'Amount invested must be a number.');
  assert.equal(message('roi', { invested: '0x10', returned: 20, fees: '' }), 'Amount invested must be a number.');
  assert.equal(message('roi', { invested: '1e400', returned: 20, fees: '' }), 'Amount invested must be a number.');
  assert.equal(message('roi', { invested: 10, returned: 20, fees: 'free' }), 'Fees must be a number.');
  assert.deepEqual(body('descriptive_statistics', { values: '1, 2\n3' }).values, [1, 2, 3]);
  assert.equal(message('descriptive_statistics', { values: '5\n\n7' }), 'Values item 2 is blank.');
  assert.equal(message('descriptive_statistics', { values: '5, six' }), 'Values item 2 must be a number.');
  assert.equal(message('gcd_lcm', { ints: '2.5' }), 'Whole numbers must be whole numbers.');
  assert.equal(message('gcd_lcm', { ints: '   ' }), K.HINT);
  assert.equal(message('date_difference', { start: '2026-2-1', end: '2026-03-01' }), 'Start date needs a calendar date.');
  assert.equal(message('age_calculator', { birth: '01/02/2000', asOf: '2026-01-01' }), 'Date of birth needs a calendar date.');
  assert.deepEqual(body('business_days', { start: '2026-01-01', end: '2026-12-31', holidays: '2026-01-01\n\n2026-12-25' }).holidays, ['2026-01-01', '2026-12-25']);
  assert.deepEqual(body('business_days', { start: '2024-01-01', end: '2024-12-31', holidays: '2024-02-29' }).holidays, ['2024-02-29']);
  const holiday = 'Enter real dates as YYYY-MM-DD between 1600-01-01 and 2400-12-31.';
  assert.equal(message('business_days', { start: '2026-01-01', end: '2026-12-31', holidays: '01/01/2026' }), holiday);
  assert.equal(message('business_days', { start: '2026-01-01', end: '2026-12-31', holidays: '2023-02-29' }), holiday);
  assert.equal(message('business_days', { start: '2026-01-01', end: '2026-12-31', holidays: '1599-12-31' }), holiday);
});

test('work-hour lines need a start and an end, whole break minutes and at least one shift', () => {
  assert.equal(message('work_hours', { rows: '09:00' }), 'Shift 1 needs a start time, an end time and optional break minutes.');
  assert.equal(message('work_hours', { rows: '09:00 17:00\n09:00 17:00 30 extra' }), 'Shift 2 needs a start time, an end time and optional break minutes.');
  assert.equal(message('work_hours', { rows: '09:00 17:00 1.5' }), 'Shift 1 break must be whole minutes.');
  assert.equal(message('work_hours', { rows: '9am 17:00' }), 'Shift 1 times use the form HH:MM.');
  assert.equal(message('work_hours', { rows: ' \n ' }), K.HINT);
  assert.deepEqual(body('work_hours', { rows: '2024-01-01 09:00 17:30 30', zone: ' Europe/London ' }),
    { rows: [{ date: '2024-01-01', start: '09:00', end: '17:30', break_minutes: 30 }], time_zone: 'Europe/London' });
});

test('an answer from a newer calculator needs every documented field with its type', () => {
  const v = { invested: 1000, returned: 1250, fees: 25 };
  const invalid = 'OfficeKit returned an invalid calculator result.';
  assert.equal(refused('roi', v, { net_gain: 250, roi_percent: 25, total_cost: 1025 }), null);
  assert.equal(refused('roi', v, { net_gain: 250, roi_percent: 25 }), invalid);
  assert.equal(refused('roi', v, { net_gain: '250', roi_percent: 25, total_cost: 1025 }), invalid);
  assert.equal(refused('roi', v, { net_gain: Number.NaN, roi_percent: 25, total_cost: 1025 }), invalid);
  assert.equal(refused('roi', v, ['not', 'an', 'object']), invalid);
  assert.equal(refused('roi', v, null), invalid);
  assert.equal(refused('descriptive_statistics', { values: '4' }, { count: 1 }), invalid);
  assert.equal(refused('weighted_average', { values: '1,2', weights: '' }, { mean: 1.5, count_used: 2, count_skipped: 0, weight_total: 2, weighted: 'no' }), invalid);
});

test('a quadratic shows its discriminant only when it has one, and writes complex roots as a ± bi', () => {
  const v = { a: 0, b: 2, c: -4 };
  const linear = answer('quadratic_solver', v, { kind: 'linear', discriminant: null, roots: [{ real: 2, imaginary: 0 }], max_residual: 0 });
  assert.deepEqual(linear.items.map(item => item[0]), ['Type', 'Roots', 'Largest residual check']);
  assert.equal(row(linear, 'Type'), 'Linear (a = 0)');
  assert.equal(row(linear, 'Roots'), '2');
  const pair = answer('quadratic_solver', { a: 1, b: -2, c: 5 }, { kind: 'complex_pair', discriminant: -16, roots: [{ real: 1, imaginary: -2 }, { real: 1, imaginary: 2 }], max_residual: 0 });
  assert.equal(row(pair, 'Discriminant'), '-16');
  assert.equal(row(pair, 'Roots'), '1 - 2i and 1 + 2i');
  assert.equal(row(answer('quadratic_solver', v, { kind: 'no_solution', discriminant: null, roots: [], max_residual: 0 }), 'Roots'), 'None');
  assert.equal(refused('quadratic_solver', v, { kind: 'linear', discriminant: 'x', roots: [], max_residual: 0 }), 'OfficeKit returned an invalid calculator result.');
});

test('statistics say No mode and why the variance is missing; a fraction is written as a mixed number', () => {
  const stats = answer('descriptive_statistics', { values: '4' }, { count: 1, sum: 4, mean: 4, median: 4, modes: [], modes_truncated: false, no_mode: true, minimum: 4, maximum: 4, range: 0,
    variance: null, std_dev: null, variance_unavailable_reason: 'need two or more values' });
  assert.equal(row(stats, 'Mode'), 'No mode');
  assert.equal(row(stats, 'Variance'), 'Not available (need two or more values)');
  assert.equal(row(stats, 'Standard deviation'), 'Not available');
  const many = answer('descriptive_statistics', { values: '1,1,2,2' }, { count: 4, sum: 6, mean: 1.5, median: 1.5, modes: [1, 2], modes_truncated: true, no_mode: false, minimum: 1, maximum: 2, range: 1, variance: 0.25, std_dev: 0.5 });
  assert.equal(row(many, 'Mode'), '1, 2 (first 20 shown)');
  const mixed = m => row(answer('fractions_ratios', { op: 'Simplify', ln: 1, ld: 2 }, { numerator: '3', denominator: '2', mixed: m, decimal: '1.5', is_integer: false }), 'Mixed number');
  assert.equal(mixed({ whole: '1', numerator: '1', denominator: '2' }), '1 1/2');
  assert.equal(mixed({ whole: '2', numerator: '0', denominator: '1' }), '2');
  assert.equal(mixed({ whole: '0', numerator: '-1', denominator: '2' }), '-1/2');
  assert.equal(mixed({ whole: '0', numerator: '1', denominator: '2' }), '1/2');
  assert.equal(mixed({ whole: '-3', numerator: '1', denominator: '2' }), '-3 1/2');
});

test('the average result is headed Latest result and lists the total weight only when weights were given', () => {
  const weighted = answer('weighted_average', { values: '10\n20\n30', weights: '1\n2\n3', missing: 'Reject the list' }, { mean: 23.3333333333, count_used: 3, count_skipped: 0, weight_total: 6, weighted: true });
  assert.equal(weighted.title, 'Latest result');
  assert.deepEqual(weighted.items, [['Mean', '23.3333333333'], ['Values used', '3'], ['Blank values skipped', '0'], ['Total weight', '6']]);
  const simple = answer('weighted_average', { values: '10\n20', weights: '' }, { mean: 15, count_used: 2, count_skipped: 0, weight_total: 2, weighted: false });
  assert.deepEqual(simple.items.map(item => item[0]), ['Mean', 'Values used', 'Blank values skipped']);
});

test('a result is saved under the tool id 1.0.190 saved it under, and the unit converter saves nothing', () => {
  const at = '2026-12-24T10:00:00.000Z';
  const snap = (id, v) => K.snapshot(id, K.request(id, v), {}, at);
  assert.equal(snap('compound_interest', { principal: 1, rate: 1, years: 1, monthly: 0 }).toolId, 'calculator.compound-interest');
  assert.equal(snap('vat_salestax', { amount: 1, rate: 1 }).toolId, 'calculator.vat-sales-tax');
  assert.equal(snap('freelance_rate', { target: 1, hours: 1, vacation: 1, tax: 1, expenses: 1 }).toolId, 'calculator.freelance-rate');
  for (const id of ['margin_markup', 'break_even', 'simple_interest', 'depreciation']) assert.equal(snap(id, MONEY[id][0]).toolId, id);
  const pct = snap('everyday_percentages', PERCENT.discount[0]);
  assert.equal(pct.toolId, 'everyday_percentages');
  assert.equal(pct.title, 'Discount calculation');
  assert.deepEqual(plain(pct.inputs), { price: 100, discount_percent: 20, operation: 'discount' });
  assert.equal(snap('math_eval', { expr: '2', angle: 'Degrees' }).title, 'Scientific calculation');
  assert.equal(snap('roi', { invested: 1, returned: 2, fees: '' }).toolId, 'roi');
  assert.equal(snap('units_convert', { query: '5 km' }), null);
});

test('Include both dates is off for a date difference and on for business days until it is changed', () => {
  const dates = { start: '2026-03-02', end: '2026-03-31' };
  assert.equal(body('date_difference', dates).inclusive, false);
  assert.equal(body('date_difference', { ...dates, inclusive: true }).inclusive, true);
  assert.equal(body('business_days', { ...dates, holidays: '' }).inclusive, true);
  assert.equal(body('business_days', { ...dates, holidays: '', inclusive: false }).inclusive, false);
  assert.deepEqual(body('business_days', { ...dates, holidays: '' }).weekend, [5, 6]);
});

/* ── the page's wiring (ui/wire/calculators.js, ui/proto/parity-fix-pdfcalc.js), run as written on stand-ins ── */
const wire = fs.readFileSync(new URL('../ui/wire/calculators.js', import.meta.url), 'utf8');
const proto = fs.readFileSync(new URL('../ui/proto/parity-fix-pdfcalc.js', import.meta.url), 'utf8');
const cut = (source, from, to) => { const a = source.indexOf(from), b = source.indexOf(to, a); assert.ok(a >= 0 && b > a, `${from} is in the wiring`); return source.slice(a, b + to.length); };

// One calculator page: its state, what was posted, and the timers an edit starts.
function calculatorPage(id, values, replies = []) {
  const spec = { id, fields: [{ id: 'fold', hidden: true }] }, ts = { values, result: null, snap: null, error: null };
  const seen = { posts: [], timers: [], bars: [], redrawn: 0 };
  const context = {
    st: { spec, view: 'tool' }, BYID: { [id]: {} }, SPECS: { [id]: spec }, tstate: () => ts, canRun: () => true, OfficeKitCalculators: K, Date, JSON, Error, String,
    paintResult: () => {}, hydrate: () => {}, $: () => null, bar: () => seen.bars.push({ pending: ts.calcPending === true }),
    resultPost: async (path, sent) => { seen.posts.push({ path, body: plain(sent) }); return replies.shift(); },
    setTimeout: (fn, ms) => { seen.timers.push({ fn, ms }); return seen.timers.length; }, clearTimeout: n => { if (n) seen.timers[n - 1] = null; },
    coerce: (_spec, v) => ({ ...v }), here: () => true, redrawFields: () => { seen.redrawn += 1; }, recompute_calc: () => 'the prototype',
  };
  const compute = /v=>\{ if\(CALC\.twice&&CALC\.twice===tzKey\(v\)\) throw new Error\('happens twice'\); return tstate\(s\)\.result; \}/.exec(wire);
  assert.ok(compute, 'the repeated-hour check is in the wiring');
  vm.runInNewContext(`${wire.slice(0, wire.indexOf('/* Download…'))}
let rcT, foldSync, recompute;
${cut(wire, 'recompute=function(spec,now){', '\n  };')}
${cut(proto, 'foldSync=function(spec,ts){', '\n};')}
{ const s=st.spec; s.compute=${compute[0]}; }
this.api={recompute,foldSync:()=>foldSync(st.spec,tstate(st.spec)),run:()=>calcRun(st.spec)};`, context);
  return { spec, ts, seen, api: context.api, fold: spec.fields[0] };
}

test('an edit is worked out 300 ms after the last key, with Copy and Download off meanwhile; an unusable input takes the old answer away at once', async () => {
  const vat = { net_amount: 1000, tax_amount: 200, gross_amount: 1200, tax_rate_percent: 20, is_inclusive: false,
    assumptions: { rate_source: 'user_supplied', jurisdiction: 'not_specified', currency_precision: '0.01', rounding: 'half_up' } };
  const page = calculatorPage('vat_salestax', { amount: 1000, rate: 20, inclusive: false }, [{ status: 200, body: vat }]);
  page.api.recompute(page.spec);
  assert.deepEqual(page.seen.posts, []); // nothing is sent while the person is still typing
  assert.deepEqual(page.seen.timers.map(t => t.ms), [300]);
  assert.equal(page.ts.calcPending, true);
  assert.deepEqual(page.seen.bars.at(-1), { pending: true });
  page.api.recompute(page.spec); // another key: the first wait is dropped
  assert.deepEqual(page.seen.timers.map(t => t && t.ms), [null, 300]);
  await page.seen.timers[1].fn();
  assert.equal(page.seen.posts.length, 1);
  assert.equal(page.ts.calcPending, false);
  assert.equal(page.ts.result.items[0][0], 'Tax (20%)');
  // Now a rate that cannot be used: no wait, no request, and the answer is gone.
  page.ts.values.rate = 1001;
  await page.api.recompute(page.spec);
  assert.equal(page.seen.timers.length, 2);
  assert.equal(page.seen.posts.length, 1);
  assert.deepEqual([page.ts.result, page.ts.snap, page.ts.error], [null, null, 'Enter a rate from 0% to 1,000%.']);
  // An empty field shows the hint, not an error.
  page.ts.values.rate = '';
  await page.api.recompute(page.spec);
  assert.equal(page.ts.error, K.HINT);
});

test('the earlier-or-later choice appears only when the API says the time happens twice, and goes when the time changes', async () => {
  const values = { date: '2026-11-01', time: '01:30', from: 'America/New_York', to: 'Europe/London', fold: null };
  const page = calculatorPage('time_zone_converter', values, [{ status: 422, body: { detail: 'AMBIGUOUS_TIME: choose the earlier or later occurrence' } }]);
  page.api.foldSync();
  assert.equal(page.fold.hidden, true);
  await page.api.run();
  assert.equal(page.ts.error, '01:30 happens twice on 2026-11-01 in this zone because clocks go back. Choose which one you mean.');
  assert.doesNotMatch(page.ts.error, /AMBIGUOUS_TIME/);
  page.api.foldSync();
  assert.equal(page.fold.hidden, false);
  assert.equal(page.fold.label, 'Which 01:30');
  // The choice is sent as asked.
  assert.equal(body('time_zone_converter', { ...values, fold: 'Later' }).fold, 'later');
  assert.equal(body('time_zone_converter', { ...values, fold: 'Earlier (before clocks go back)' }).fold, 'earlier');
  assert.equal('fold' in body('time_zone_converter', values), false);
  // Another time: the question goes away and the old choice with it.
  page.ts.values.time = '03:30'; page.ts.values.fold = 'Later';
  page.api.foldSync();
  assert.equal(page.fold.hidden, true);
  assert.equal(page.ts.values.fold, null);
});
