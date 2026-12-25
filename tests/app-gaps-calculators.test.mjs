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

/* ── developer fields are marked while their value is refused (browser ledger Gap 6) ── */
test('a refused developer field is marked and tied to its message, and only its own marking is taken off again', () => {
  const source = /^function dvBad\(el,bad,msgId\)\{.*\}$/m.exec(read('proto/parity-fix-dev.js'));
  assert.ok(source, 'dvBad is in the developer pages');
  const dvBad = vm.runInNewContext(`${source[0]};dvBad`);
  const field = (attrs = {}) => ({ attrs: { ...attrs }, setAttribute(k, v) { this.attrs[k] = String(v); }, getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }, removeAttribute(k) { delete this.attrs[k]; } });
  const input = field();
  dvBad(input, true, 'dvj-err');
  assert.deepEqual(input.attrs, { 'aria-invalid': 'true', 'aria-describedby': 'dvj-err' });
  dvBad(input, false, 'dvj-err');
  assert.deepEqual(input.attrs, {});
  // Two messages can name one field: clearing one leaves the other's marking alone.
  const shared = field();
  dvBad(shared, true, 'first-err');
  dvBad(shared, false, 'second-err');
  assert.deepEqual(shared.attrs, { 'aria-invalid': 'true', 'aria-describedby': 'first-err' });
  // A field that was never marked keeps what it had; a field that is not on the page is left alone.
  const plainField = field({ 'aria-describedby': 'hint' });
  dvBad(plainField, false, 'dvj-err');
  assert.deepEqual(plainField.attrs, { 'aria-describedby': 'hint' });
  assert.doesNotThrow(() => dvBad(null, true, 'dvj-err'));
  // Each page marks its own field against its own message.
  const dev = read('proto/parity-fix-dev.js');
  for (const call of ["dvBad(inp,!!(r.big||r.err||r.yerr),'dvj-err')", "dvBad($('#dvb-key'),!!(S.err&&S.errKey),'dvb-err')", "dvBad($('#dvu-enc'),!!S.err&&S.last!=='plain','dvu-err')",
    "dvBad($('#dvu-plain'),!!S.err&&S.last==='plain','dvu-err')", "dvBad($('#dvw-in'),!!(d&&d.err),'dvw-err')"]) assert.ok(dev.includes(call), call);
});

/* ── thirteen calculators offer Save result and Download… again (browser ledger Gap 1) ── */
// Each calculator's field values and an answer in the API's shape (officekit/routes/calculators.py).
const SLICE = {
  roi: [{ invested: 1000, returned: 1250, fees: 25 }, { net_gain: 225, roi_percent: 21.95, total_cost: 1025 }],
  cagr: [{ start: 10000, end: 16000, years: 5 }, { cagr_percent: 9.86, growth_multiple: 1.6 }],
  weighted_average: [{ values: '12\n15\n9', weights: '1\n2\n3', missing: 'Reject the list' }, { mean: 11.5, count_used: 3, count_skipped: 0, weight_total: 6, weighted: true }],
  fractions_ratios: [{ op: 'Add', ln: 1, ld: 2, rn: 1, rd: 3 }, { numerator: '5', denominator: '6', mixed: { whole: '0', numerator: '5', denominator: '6' }, decimal: '0.8333333333', is_integer: false }],
  gcd_lcm: [{ ints: '12\n18' }, { gcd: '6', lcm: '36', count: 2 }],
  descriptive_statistics: [{ values: '2\n4\n4', kind: 'Sample' }, { count: 3, sum: 10, mean: 3.33, median: 4, modes: [4], modes_truncated: false, no_mode: false, minimum: 2, maximum: 4, range: 2, variance: 1.33, std_dev: 1.15 }],
  date_difference: [{ start: '2026-01-01', end: '2026-03-01', inclusive: false }, { days: 59, direction: 'forward', years: 0, months: 2, rem_days: 0, weeks: 8, week_days: 3 }],
  age_calculator: [{ birth: '2000-01-01', asOf: '2026-01-01' }, { years: 26, months: 0, days: 0, total_days: 9497, next_birthday: '2027-01-01', days_to_next_birthday: 365 }],
  business_days: [{ start: '2026-03-02', end: '2026-03-31', inclusive: true, weekend: 'Saturday and Sunday', holidays: '2026-03-17' },
    { business_days: 21, calendar_days: 30, weekend_days: 8, holidays_excluded: 1, holidays_on_weekend: 0, holidays_outside_range: 0, duplicate_holidays: 0 }],
  work_hours: [{ rows: '2026-03-02 09:00 17:30 30', zone: '' }, { rows: [{ minutes: 480 }], total_minutes: 480, total_hours: 8, weeks: [{ iso_week: '2026-W10', total_minutes: 480 }] }],
  time_zone_converter: [{ date: '2026-03-02', time: '09:00', from: 'America/New_York', to: 'Europe/London', fold: null },
    { utc: '2026-03-02T14:00:00Z', source: { local: '2026-03-02T09:00', abbreviation: 'EST', offset: '-05:00' }, targets: [{ zone: 'Europe/London', local: '2026-03-02T14:00', abbreviation: 'GMT', offset: '+00:00', day_shift: 0 }] }],
  quadratic_solver: [{ a: 1, b: -3, c: 2 }, { kind: 'two_real', discriminant: 1, roots: [{ real: 2, imaginary: 0 }, { real: 1, imaginary: 0 }], max_residual: 0 }],
  geometry: [{ shape: 'Circle', unit: 'm', d1: 2 }, { shape: 'circle', unit: 'm', measures: [{ name: 'area', value: 12.57, unit_power: 2, formula: 'pi * r^2' }] }],
};
const R = window.OfficeKitResults;

test('the thirteen newer calculators offer Save result and Download…, as 1.0.190 did; the one-answer calculators still offer Copy alone', () => {
  assert.deepEqual(Object.keys(SLICE).sort(), ['age_calculator', 'business_days', 'cagr', 'date_difference', 'descriptive_statistics', 'fractions_ratios', 'gcd_lcm', 'geometry', 'quadratic_solver',
    'roi', 'time_zone_converter', 'weighted_average', 'work_hours']);
  for (const [id, [values, data]] of Object.entries(SLICE)) {
    const view = K.answer(id, K.request(id, values), plain(data), values);
    assert.equal(view.download, true, id);
    assert.equal(view.copy, true, id);
    assert.equal(K.answerOnly(id), false, id);
  }
  // Unchanged: Loan and the scientific calculator already did; a single answer has no file to save; units copy by row.
  assert.equal(K.answer('math_eval', K.request('math_eval', { expr: '2+2', angle: 'Degrees' }), { result: 4, expression: '2+2', angle_mode: 'degrees' }, {}).download, true);
  for (const id of ['compound_interest', 'vat_salestax', 'freelance_rate', 'margin_markup', 'break_even', 'simple_interest', 'depreciation', 'everyday_percentages']) assert.equal(K.answerOnly(id), true, id);
  const vat = { amount: 1000, rate: 20, inclusive: false };
  const vatData = { net_amount: 1000, tax_amount: 200, gross_amount: 1200, tax_rate_percent: 20, is_inclusive: false, assumptions: { rate_source: 'user_supplied', jurisdiction: 'not_specified', currency_precision: '0.01', rounding: 'half_up' } };
  assert.notEqual(K.answer('vat_salestax', K.request('vat_salestax', vat), vatData, vat).download, true);
});

test('what they save is the record 1.0.190 saved: the tool, its title, the request as sent and the answer as received', () => {
  const TITLES = { roi: 'Return on investment', cagr: 'Compound annual growth rate', weighted_average: 'Average and weighted average', fractions_ratios: 'Fractions and ratios', gcd_lcm: 'GCD and LCM',
    descriptive_statistics: 'Descriptive statistics', date_difference: 'Date difference', age_calculator: 'Age', business_days: 'Business days', work_hours: 'Work hours', time_zone_converter: 'Time zones',
    quadratic_solver: 'Quadratic equation', geometry: 'Geometry' };
  for (const [id, [values, data]] of Object.entries(SLICE)) {
    const request = K.request(id, values), at = '2026-12-25T10:00:00.000Z';
    const snap = plain(K.snapshot(id, request, data, at));
    assert.deepEqual(snap, { toolId: id, title: TITLES[id], createdAt: at, savedAt: at, inputs: plain(request.body), result: plain(data) }, id);
    // The record can be exported (POST /api/export/result) and its inputs put back into the form (Reuse inputs).
    const sent = R.exportRequest(snap, 'csv', false);
    assert.equal(sent.tool_id, id);
    assert.equal(sent.title, TITLES[id]);
    assert.equal(R.exportFileName(id, 'csv'), `${id}-result.csv`);
    const back = plain(K.restore(snap));
    assert.equal(back.id, id);
    assert.deepEqual(plain(K.request(id, back.values).body), plain(request.body), id);
  }
});

/* ── Compare › Text marks the changed characters of a changed line (node ledger Gap 3) ── */
const devWindow = { OfficeKitApi: { url: p => `http://api${p}` } };
vm.runInNewContext(read('data/developer.js'), { window: devWindow, URL, TextEncoder, Object, JSON, Error, Number, Array, Set, Map, Promise, String, Math, globalThis: {} });
const D = devWindow.OfficeKitDeveloper;
const pieces = (text, spans) => plain(D.diffPieces(text, spans));
const tick = () => new Promise(resolve => setImmediate(resolve));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wire = read('wire/developer.js');
const wireLine = name => { const m = new RegExp(`^  const ${name}=.*$`, 'm').exec(wire); assert.ok(m, `${name} is in the wiring`); return m[0]; };
const compareSource = (() => { const a = wire.indexOf('const CTX='), b = wire.indexOf('const cmptext_proto', a); assert.ok(a > 0 && b > a, 'Compare › Text is in the wiring'); return wire.slice(a, b); })();
// The Compare page (ui/wire/developer.js, as written) on stand-ins for the page, with the API answering `rows`.
async function compared(rows, view) {
  const out = { innerHTML: '' }, slice = { console, TextEncoder, JSON, Date, Math, Number, Array, Object, String, Set, Map, Promise, Error, Intl, parseInt, setTimeout, clearTimeout, URL, Blob };
  slice.window = slice;
  slice.document = { addEventListener() {}, getElementById: () => null, createElement: () => ({}) };
  slice.OfficeKitExtensions = { register() {} };
  slice.officekitApiUrl = p => p;
  slice.fetch = async () => ({ ok: true, status: 200, json: async () => ({ equal: false, rows, patch: '--- a\n+++ b\n', stats: { deleted: 0, changed: 1, inserted: 0 } }) });
  vm.createContext(slice);
  vm.runInContext(fs.readFileSync(new URL('../assets/officekit-slice-developer.js', import.meta.url), 'utf8'), slice);
  const nodes = { '#ct-out': out, '#ct-view': { hidden: false }, '[data-ct-view="Changes"]': { textContent: '' } };
  const context = { CT: { a: 'left', b: 'right', view, copyAs: 'Patch' }, DSL: slice.OfficeKitDeveloperSlice, OfficeKitDeveloper: D, TextEncoder, JSON, Promise, Number, String, Object,
    $: selector => nodes[selector] || null, esc, ico: () => '', dvCopied() {}, ownBar() {} };
  vm.runInNewContext(`${wireLine('u8')}\n${wireLine('errLine')}\n${wireLine('ask')}\n${compareSource}\nthis.api={ctRun};`, context);
  context.api.ctRun();
  await tick(); await tick();
  return out.innerHTML;
}

test('a changed line is cut into its unchanged and changed pieces on code points', () => {
  assert.deepEqual(pieces('Bring the Q3 figures.', [{ start: 12, end: 12 }]), [['Bring the Q3', false], [' figures.', false]]); // an empty span marks nothing
  assert.deepEqual(pieces('Bring the Q3 and Q4 figures.', [{ start: 12, end: 19 }]), [['Bring the Q3', false], [' and Q4', true], [' figures.', false]]);
  // 1.0.190's own case: a family emoji is several code points; a span of one takes one whole code point, never half.
  assert.deepEqual(pieces('a👩‍👩‍👧b', [{ start: 1, end: 2 }]), [['a', false], ['👩', true], ['\u200d👩\u200d👧b', false]]);
  assert.deepEqual(pieces('plain', null), [['plain', false]]);
  assert.deepEqual(pieces('plain', []), [['plain', false]]);
  assert.deepEqual(pieces('', [{ start: 0, end: 3 }]), []);
  assert.deepEqual(pieces(null, null), []);
  assert.deepEqual(pieces('abcdef', [{ start: 0, end: 2 }, { start: 4, end: 6 }]), [['ab', true], ['cd', false], ['ef', true]]);
});

test('spans that overlap, run backwards, pass the end or are not whole numbers never lose or repeat a character', () => {
  const whole = (text, spans) => D.diffPieces(text, spans).map(p => p[0]).join('');
  for (const spans of [[{ start: 2, end: 99 }], [{ start: 3, end: 1 }], [{ start: 0, end: 4 }, { start: 2, end: 5 }], [{ start: -5, end: 2 }], [{ start: '1', end: 3 }], [null, { start: 1.5, end: 2 }], [{ start: 99, end: 100 }], [{}]]) {
    assert.equal(whole('héllo 👋 wörld', spans), 'héllo 👋 wörld', JSON.stringify(spans));
  }
  assert.deepEqual(pieces('abcdef', [{ start: 0, end: 4 }, { start: 2, end: 5 }]), [['abcd', true], ['e', true], ['f', false]]);
  assert.deepEqual(pieces('abc', [{ start: '0', end: 2 }, null, {}]), [['abc', false]]);
  assert.deepEqual(pieces('abc', [{ start: 2, end: 99 }]), [['ab', false], ['c', true]]);
});

test('Compare › Side by side marks the changed characters on each side, and Changes stays whole lines as in 1.0.190', async () => {
  const rows = [
    { op: 'equal', left_no: 1, left: 'Meeting moved to Thursday.', right_no: 1, right: 'Meeting moved to Thursday.' },
    { op: 'change', left_no: 2, left: 'Bring the Q3 figures.', right_no: 2, right: 'Bring the Q3 and Q4 figures.', left_spans: [], right_spans: [{ start: 12, end: 19 }] },
    { op: 'change', left_no: 3, left: 'Room 4B', right_no: 3, right: 'Room 5C', left_spans: [{ start: 5, end: 7 }], right_spans: [{ start: 5, end: 7 }] },
    { op: 'change', left_no: 4, left: 'no spans sent', right_no: 4, right: 'for this row' },
    { op: 'insert', right_no: 5, right: 'Video link to follow.' },
  ];
  const side = await compared(rows, 'Side by side');
  assert.ok(side.includes('<td class="ct-a">Bring the Q3<mark class="ct-mi"> and Q4</mark> figures.</td>'), side);
  assert.ok(side.includes('<td class="ct-d">Bring the Q3 figures.</td>'));
  assert.ok(side.includes('<td class="ct-d">Room <mark class="ct-md">4B</mark></td>'));
  assert.ok(side.includes('<td class="ct-a">Room <mark class="ct-mi">5C</mark></td>'));
  assert.ok(side.includes('<td class="ct-d">no spans sent</td>') && side.includes('<td class="ct-a">for this row</td>'));
  assert.ok(side.includes('<td class="ct-s">Meeting moved to Thursday.</td>') && side.includes('<td class="ct-a">Video link to follow.</td>'));
  assert.equal((side.match(/<mark /g) || []).length, 3);
  // 1.0.190 marked characters in Side by side only: the unified list showed whole lines.
  const changes = await compared(rows, 'Changes');
  assert.ok(!changes.includes('<mark'));
  assert.ok(changes.includes('<div class="a">Bring the Q3 and Q4 figures.</div>'));
});

test('a mark never lets compared text become markup, whichever piece it falls in', async () => {
  const hostile = '<img src=x onerror="alert(1)">';
  const rows = [{ op: 'change', left_no: 1, left: `${hostile}a`, right_no: 1, right: `b${hostile}`, left_spans: [{ start: 0, end: 5 }, { start: hostile.length, end: hostile.length + 1 }], right_spans: [{ start: 0, end: 1 }, { start: 5, end: 12 }] }];
  const side = await compared(rows, 'Side by side');
  assert.ok(!side.includes('<img'), side);
  assert.ok(side.includes('<mark class="ct-md">&lt;img </mark>src=x onerror=&quot;alert(1)&quot;&gt;<mark class="ct-md">a</mark>'), side);
  assert.ok(side.includes('<mark class="ct-mi">b</mark>&lt;img<mark class="ct-mi"> src=x </mark>onerror=&quot;alert(1)&quot;&gt;'), side);
  assert.equal((side.match(/<mark class="ct-m[di]">/g) || []).length, 4);
});
