import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// What the parked 1.0.190 result tests asserted that no live test did: the Download request of a saved result, its
// units, how a value reads, the export's own checks (ui/wire/calculators.js calcExport), a calculation that fails
// (calcRun) and History's markup (ui/wire/history.js). The wiring functions run here as written, on stand-ins for the
// page. Ledger: docs/parity/test-migration/node-calculators-developer.md.
const file = f => fs.readFileSync(new URL(`../ui/${f}`, import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(['results.js', 'calculators.js', 'home.js', 'history.js'].map(f => file(`data/${f}`)).join('\n'),
  { window, Intl, Number, Object, String, RegExp, JSON, Math, Date, Error, Array, Set, crypto: globalThis.crypto });
const { OfficeKitResults: R, OfficeKitCalculators: K, OfficeKitHistory: H } = window;
const plain = x => JSON.parse(JSON.stringify(x));
const AT = '2026-10-06T12:00:00.000Z';
// A saved result (it has an id), so money reads in dollars whatever currency this Mac prefers.
const saved = (toolId, inputs, result, extra = {}) => ({ id: '00000000-0000-4000-8000-000000000001', toolId, title: 'Result', savedAt: AT, inputs, result, ...extra });

function workHours() {
  return saved('work_hours', {}, {
    total_minutes: 1200, total_hours: 20,
    rows: [{ index: 1, worked_minutes: 480, overnight: false, dst_adjusted_minutes: 0 }, { index: 2, worked_minutes: 480, overnight: true, dst_adjusted_minutes: 0 },
      { index: 3, worked_minutes: 240, overnight: false, dst_adjusted_minutes: 0 }],
    weeks: [{ iso_week: '2026-W10', total_minutes: 960 }, { iso_week: '2026-W11', total_minutes: 240 }],
    assumptions: { dst: 'not_applied', overnight: 'end_before_start' },
  }, { title: 'Work hours', createdAt: '2026-10-22T09:00:00+00:00' });
}

test('a work-hours Download carries the rows and weeks tables in order, the totals as results and the assumptions as notes', () => {
  const body = plain(R.exportRequest(workHours(), 'csv', true));
  assert.equal(body.format, 'csv');
  assert.equal(body.tool_id, 'work_hours');
  assert.equal(body.title, 'Work hours');
  assert.equal(body.created_at, '2026-10-22T09:00:00+00:00');
  assert.deepEqual(body.tables, [
    { title: 'rows', columns: ['index', 'worked_minutes', 'overnight', 'dst_adjusted_minutes'], rows: [[1, 480, false, 0], [2, 480, true, 0], [3, 240, false, 0]] },
    { title: 'weeks', columns: ['iso_week', 'total_minutes'], rows: [['2026-W10', 960], ['2026-W11', 240]] },
  ]);
  assert.deepEqual(body.results, [{ name: 'total_minutes', value: 1200, unit: 'minutes' }, { name: 'total_hours', value: 20, unit: 'hours' }]);
  assert.deepEqual(body.assumptions, ['dst: not_applied', 'overnight: end_before_start']);
  assert.equal(body.include_attribution, true);
  assert.equal(R.exportRequest(workHours(), 'csv', false).include_attribution, false);
});

test('a loan Download keeps every input, result, assumption and schedule row, with units, and skips the preview', () => {
  const snapshot = saved('calculator.loan-emi', { principal: 50000, annual_interest_rate: 7.5, tenure_years: 5 }, {
    monthly_emi: 1001.9, total_interest: 10113.9, assumptions: { rounding: 'half_up', term_months: 60 },
    preview_schedule: [{ month: 1, payment: 1001.9, remaining_balance: 49310.6 }],
    schedule: [{ month: 1, payment: 1001.9, remaining_balance: 49310.6 }, { month: 2, payment: 1001.9, remaining_balance: 48554.79 }],
  }, { title: 'April home loan' });
  const before = JSON.stringify(snapshot);
  assert.deepEqual(plain(R.exportRequest(snapshot, 'xlsx', true)), {
    format: 'xlsx', tool_id: 'calculator.loan-emi', title: 'April home loan', created_at: AT,
    inputs: [{ name: 'principal', value: 50000, unit: '$' }, { name: 'annual_interest_rate', value: 7.5, unit: '%' }, { name: 'tenure_years', value: 5, unit: 'years' }],
    results: [{ name: 'monthly_emi', value: 1001.9, unit: '$' }, { name: 'total_interest', value: 10113.9, unit: '$' }],
    assumptions: ['rounding: half_up', 'term_months: 60'],
    tables: [{ title: 'schedule', columns: ['month', 'payment', 'remaining_balance'], rows: [[1, 1001.9, 49310.6], [2, 1001.9, 48554.79]] }],
    include_attribution: true,
  });
  assert.equal(JSON.stringify(snapshot), before); // the saved result is not changed by exporting it
});

test('a result that cannot be exported is refused before a request is built', () => {
  const valid = saved('calculator.x', { amount: 12 }, { total: 13 });
  const refusal = (snapshot, format = 'pdf') => { try { R.exportRequest(snapshot, format, false); } catch (e) { return e.message; } return null; };
  assert.equal(refusal(valid), null);
  assert.equal(refusal(valid, 'exe'), 'Choose a supported export format.');
  assert.equal(refusal({ ...valid, title: '' }), 'This saved result is invalid or incomplete.');
  assert.equal(refusal({ ...valid, title: '   ' }), 'This saved result is invalid or incomplete.');
  assert.equal(refusal({ ...valid, toolId: 'Has Spaces' }), 'This saved result is invalid or incomplete.');
  assert.equal(refusal({ ...valid, savedAt: 'yesterday' }), 'This saved result is invalid or incomplete.');
  assert.equal(refusal({ ...valid, inputs: [1] }), 'This saved result is invalid or incomplete.');
  assert.equal(refusal({ ...valid, result: { schedule: Array.from({ length: 10_001 }, () => ({ month: 1 })) } }), 'A result table exceeds the export row or column limit.');
  assert.equal(refusal({ ...valid, result: { schedule: Array.from({ length: 10_000 }, () => ({ month: 1 })) } }), null);
  assert.equal(refusal({ ...valid, result: { total: 'x'.repeat(10_001) } }), 'Result text exceeds the export limit.');
  assert.equal(refusal({ ...valid, inputs: {}, result: {} }), 'This result has no exportable values.');
});

test('units in an export: money and rates for the dollar calculators, none invented for the others', () => {
  const units = (toolId, inputs, result) => { const r = R.exportRequest(saved(toolId, inputs, result), 'json', false); return [r.inputs.map(f => f.unit), r.results.map(f => f.unit)]; };
  assert.deepEqual(plain(units('calculator.loan-emi', { principal: 1200, annual_interest_rate: 0, tenure_years: 1 }, { monthly_emi: 100, tenure_months: 12 })), [['$', '%', 'years'], ['$', 'months']]);
  // An older unit-converter save names its own units.
  assert.deepEqual(plain(units('units_convert', { value: 2.5, category: 'length', from_unit: 'meter', to_unit: 'centimeter' }, { result: 250 })), [['meter', null, null, null], ['centimeter']]);
  assert.deepEqual(plain(units('simple_interest', { principal: 1000, annual_rate_percent: 10, time_value: 18, time_unit: 'months' }, { interest: 150, total_amount: 1150 })),
    [[null, '%', 'months', null], [null, null]]);
  for (const toolId of ['margin_markup', 'break_even', 'depreciation', 'math_eval', 'unknown-tool']) {
    assert.deepEqual(plain(units(toolId, { value: 10, cost: 4 }, { profit: 6, book_value: 3 })), [[null, null], [null, null]], toolId);
  }
  assert.equal(R.fieldUnit({ toolId: 'roi' }, 'roi_percent', 'results'), '%');
  assert.equal(R.fieldUnit({ toolId: 'cagr', inputs: {} }, 'years', 'inputs'), 'years');
  assert.equal(R.fieldUnit({ toolId: 'work_hours' }, 'total_hours', 'results'), 'hours');
  assert.equal(R.fieldUnit({ toolId: 'geometry', inputs: { unit: 'ft' } }, 'radius', 'inputs'), 'ft');
  assert.equal(R.fieldUnit({ toolId: 'roi' }, 'invested', 'inputs'), null);
});

test('a download is named after the tool, with md and jpg for Markdown and JPEG', () => {
  assert.deepEqual(['markdown', 'jpeg', 'png', 'pdf', 'xlsx'].map(format => R.exportFileName('calculator.loan-emi', format)),
    ['calculator.loan-emi-result.md', 'calculator.loan-emi-result.jpg', 'calculator.loan-emi-result.png', 'calculator.loan-emi-result.pdf', 'calculator.loan-emi-result.xlsx']);
});

test('money keeps its cents and a value that is not a number is never drawn', () => {
  const digits = text => text.replace(/[^\d.,-]/g, '');
  assert.match(R.usd(100, 'USD'), /\$/);
  assert.match(digits(R.usd(100, 'USD')), /^100[.,]00$/);
  assert.match(digits(R.usd(1200, 'USD')), /^1[.,\s]?200[.,]00$/);
  assert.match(digits(R.usd(0, 'USD')), /^0[.,]00$/);
  assert.match(digits(R.usd(-12.5, 'USD')), /^-12[.,]50$/);
  for (const value of [null, undefined, '100', NaN, Infinity, -Infinity, {}, []]) assert.throws(() => R.usd(value), /invalid monetary result/);
});

test('a saved value reads meaningfully when it is zero, negative, tiny, huge, yes or no, or missing', () => {
  const math = { toolId: 'math_eval' };
  const loan = saved('calculator.loan-emi', { principal: 1200, annual_interest_rate: 0, tenure_years: 1 }, { monthly_emi: 100, total_interest: 0, total_payment: 1200, tenure_months: 12 });
  assert.equal(R.displayValue(math, 'result', 0), '0');
  assert.match(R.displayValue(math, 'result', -12.5), /^-12[.,]5$/);
  assert.equal(R.displayValue(math, 'result', 1e-15), '1E-15');
  assert.equal(R.displayValue(math, 'result', 1e100), '1E100');
  assert.equal(R.displayValue(math, 'result', false), 'No');
  assert.equal(R.displayValue(math, 'result', true), 'Yes');
  assert.equal(R.displayValue(math, 'result', null), 'Undefined');
  assert.match(R.displayValue({ toolId: 'units_convert', inputs: { from_unit: 'meter', to_unit: 'centimeter' } }, 'result', 250), /^250 \S+/);
  assert.equal(R.displayValue({ toolId: 'units_convert', inputs: { from_unit: 'custom-unit', to_unit: 'custom-unit' } }, 'result', 12), '12 custom-unit');
  assert.match(R.displayValue(loan, 'tenure_years', 1, 'inputs'), /^1 \S+/);
  assert.equal(R.displayValue(loan, 'month', 1, 'table'), '1'); // a month number in a table is not "1 month"
  assert.deepEqual(plain(R.summary(loan).map(([label]) => label)), ['Monthly payment', 'Total interest', 'Total paid']);
  assert.match(R.summary(loan)[0][1], /^\$100[.,]00$/);
  assert.equal(R.fieldLabel('principal', loan), 'Loan amount');
  assert.match(H.record(loan).inputs[0][1], /^\$1[.,\s]?200[.,]00$/);
});

/* ── the wiring, run as written on stand-ins for the page ── */
const wire = file('wire/calculators.js');
const upTo = (source, marker) => { const at = source.indexOf(marker); assert.ok(at > 0, `${marker} is in the wiring`); return source.slice(0, at); };

// calcExport on a sheet with a chosen format; answers what the message line ends up saying and what was saved.
async function exportWith({ snap, format = 'pdf', fetch }) {
  const message = { className: '', textContent: '' }, button = { disabled: false, innerHTML: 'Download' }, done = { saved: [], toasts: [], closed: 0, calls: [] };
  const nodes = { '#ok-xmsg': message, '[data-ok-xgo]': button, '#ok-xf': { value: format }, '#ok-xa': { checked: true } };
  const context = {
    HX: { exp: { snap } }, $: selector => nodes[selector] || null, OfficeKitResults: R, OfficeKitApi: { url: p => `http://api${p}` }, TextEncoder, Blob, JSON, Error, performance, lastPress: null,
    window: { fetch: async (url, init) => { done.calls.push({ url, init }); return fetch(url, init); } },
    resultSave: async (blob, name) => { done.saved.push({ size: blob.size, name }); return { state: 'saved', name }; },
    closeSheet: () => { done.closed += 1; }, toast: text => done.toasts.push(text),
  };
  vm.runInNewContext(`${upTo(wire, '/* Save result:').slice(wire.indexOf('const EXPORT_FORMAT='))}\nthis.run = calcExport;`, context);
  await context.run();
  return { ...done, message: message.textContent, tone: message.className, button };
}
const file200 = (type, bytes = ['report']) => async () => ({ ok: true, status: 200, headers: { get: () => type }, blob: async () => new Blob(bytes) });

test('the export posts the saved result to the export route and saves the file under the tool\'s name', async () => {
  const snap = saved('calculator.loan-emi', { principal: 1200 }, { monthly_emi: 100 });
  const out = await exportWith({ snap, format: 'md', fetch: file200('text/markdown; charset=utf-8') });
  assert.equal(out.calls.length, 1);
  assert.equal(out.calls[0].url, 'http://api/api/export/result');
  assert.equal(out.calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(out.calls[0].init.body), plain(R.exportRequest(snap, 'markdown', true)));
  assert.deepEqual(out.saved, [{ size: 6, name: 'calculator.loan-emi-result.md' }]);
  assert.deepEqual(out.toasts, ['Saved calculator.loan-emi-result.md.']);
  assert.equal(out.closed, 1);
  assert.equal(out.button.disabled, false);
});

test('the export saves nothing when the answer is the wrong kind of file, is empty, or the API refuses', async () => {
  const snap = saved('calculator.x', { amount: 12 }, { total: 13 });
  const wrong = await exportWith({ snap, fetch: file200('application/json') });
  assert.equal(wrong.message, 'OfficeKit returned a file in an unexpected format. Nothing was downloaded.');
  const empty = await exportWith({ snap, fetch: file200('application/pdf', []) });
  assert.equal(empty.message, 'The export response was empty or exceeded the 64 MB output limit.');
  const refusedByApi = await exportWith({ snap, fetch: async () => ({ ok: false, status: 422, json: async () => ({ detail: 'Invalid snapshot' }) }) });
  assert.equal(refusedByApi.message, 'Invalid snapshot');
  const longDetail = await exportWith({ snap, fetch: async () => ({ ok: false, status: 500, json: async () => ({ detail: 'x'.repeat(241) }) }) });
  assert.equal(longDetail.message, 'The result could not be exported.');
  const offline = await exportWith({ snap, fetch: async () => { throw new TypeError('connection refused'); } });
  assert.equal(offline.message, 'The result could not be exported.');
  for (const out of [wrong, empty, refusedByApi, longDetail, offline]) {
    assert.equal(out.tone, 'amsg err');
    assert.deepEqual(out.saved, []);
    assert.equal(out.closed, 0);
    assert.equal(out.button.disabled, false); // the sheet stays usable for another try
  }
});

test('an export request over 2 MB, or one the result cannot fill, is stopped before anything is sent', async () => {
  const big = saved('calculator.x', { amount: 12 }, Object.fromEntries(Array.from({ length: 220 }, (_, index) => [`field-${index}`, 'x'.repeat(10_000)])));
  const tooBig = await exportWith({ snap: big, fetch: file200('application/pdf') });
  assert.equal(tooBig.message, 'The export request exceeds the 2 MB safety limit.');
  assert.equal(tooBig.calls.length, 0);
  const corrupt = await exportWith({ snap: saved('calculator.x', { amount: 12 }, { total: 13 }, { title: '' }), fetch: file200('application/pdf') });
  assert.equal(corrupt.message, 'This saved result is invalid or incomplete.');
  assert.equal(corrupt.calls.length, 0);
});

// calcRun for one calculator whose state already holds an earlier answer.
async function runWith(values, reply) {
  const spec = { id: 'vat_salestax' }, ts = { values, result: { kind: 'kv', items: [['Tax (20%)', '200.00']] }, snap: { toolId: 'calculator.vat-sales-tax' }, error: null }, painted = [];
  const context = {
    st: { spec, view: 'tool' }, BYID: { vat_salestax: {} }, tstate: () => ts, canRun: () => true, OfficeKitCalculators: K, Date, JSON,
    paintResult: () => painted.push({ result: ts.result, error: ts.error }), bar: () => {}, hydrate: () => {}, $: () => null,
    resultPost: async () => reply,
  };
  vm.runInNewContext(`${upTo(wire, '/* Download…')}\nthis.run = calcRun;`, context);
  await context.run(spec);
  return { ts, painted };
}
const VAT_ANSWER = { net_amount: 1000, tax_amount: 200, gross_amount: 1200, tax_rate_percent: 20, is_inclusive: false,
  assumptions: { rate_source: 'user_supplied', jurisdiction: 'not_specified', currency_precision: '0.01', rounding: 'half_up' } };

test('a calculation that fails takes the earlier answer off the page, so nothing stale can be copied or saved', async () => {
  const good = { amount: 1000, rate: 20, inclusive: false };
  const ok = await runWith(good, { status: 200, body: VAT_ANSWER });
  assert.equal(ok.ts.error, null);
  assert.equal(ok.ts.snap.toolId, 'calculator.vat-sales-tax');
  assert.equal(ok.ts.result.items[0][0], 'Tax (20%)');
  // A rate out of range is caught here; nothing is sent.
  const invalid = await runWith({ ...good, rate: 1001 }, { status: 200, body: VAT_ANSWER });
  assert.deepEqual([invalid.ts.result, invalid.ts.snap, invalid.ts.error], [null, null, 'Enter a rate from 0% to 1,000%.']);
  // An answer that does not add up is shown as an error, not as the earlier answer.
  const malformed = await runWith(good, { status: 200, body: { ...VAT_ANSWER, gross_amount: 1300 } });
  assert.deepEqual([malformed.ts.result, malformed.ts.snap, malformed.ts.error], [null, null, 'OfficeKit returned an inconsistent tax calculation result.']);
  const down = await runWith(good, { status: 0, body: null });
  assert.deepEqual([down.ts.result, down.ts.snap, down.ts.error], [null, null, K.OPERATION]);
  const refusedByApi = await runWith(good, { status: 422, body: { detail: 'Amount is too large' } });
  assert.deepEqual([refusedByApi.ts.result, refusedByApi.ts.snap, refusedByApi.ts.error], [null, null, 'Amount is too large']);
  for (const run of [invalid, malformed, down, refusedByApi]) assert.deepEqual(run.painted.at(-1), { result: null, error: run.ts.error });
});

// History drawn for these saved results, with the first one open.
function historyPage(savedResults) {
  const page = { innerHTML: '' }, bars = [];
  const escape = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const context = {
    OfficeKitData: { source: 'real' }, HX: { open: savedResults[0].id }, REC: { read: () => ({ ok: true, state: { savedResults } }) },
    OfficeKitHistory: H, OfficeKitCalculators: K, OfficeKitResults: R, BYID: {}, SPECS: {}, st: { recent: [], view: 'history' },
    esc: escape, ico: () => '', tile: () => '', $: () => page, ownBar: (status, buttons) => bars.push({ status, labels: buttons.map(b => b.l) }), bar: () => {}, countButtons: () => {},
    window: { addEventListener: () => {} }, renderHistory: null,
  };
  vm.runInNewContext(`${file('wire/history.js')}\nrenderHistory();`, context);
  return { html: page.innerHTML, bars };
}

test('History shows a saved table once, its first 50 rows, and says how many there are', () => {
  const schedule = Array.from({ length: 120 }, (_, month) => ({ month: month + 1, payment: 100, remaining_balance: 12000 - (month + 1) * 100 }));
  const { html, bars } = historyPage([saved('calculator.loan-emi', { principal: 1200, annual_interest_rate: 0, tenure_years: 1 },
    { monthly_emi: 100, total_interest: 0, total_payment: 1200, tenure_months: 12, schedule, preview_schedule: schedule.slice(0, 12) })]);
  assert.equal((html.match(/<table/g) || []).length, 1);
  assert.equal((html.match(/<tr>/g) || []).length, 51);
  assert.match(html, /Schedule · 120 rows/);
  assert.match(html, /Showing 50 of 120 rows\. Full-document exports retain every row\./);
  assert.match(html, /<dt>Loan amount<\/dt><dd>\$1[.,\s]?200[.,]00<\/dd>/);
  assert.match(html, /<dt>Monthly payment<\/dt><dd>\$100[.,]00<\/dd>/);
  assert.equal(bars.at(-1).status, 'Saved on this Mac · not recalculated');
  assert.ok(bars.at(-1).labels.length <= 3);
});

test('History never lets saved text, column names or assumptions become markup', () => {
  const hostile = '<img src=x onerror="alert(1)">';
  const { html } = historyPage([saved('unknown-tool', { [hostile]: hostile }, { result: hostile, schedule: [{ [hostile]: hostile }], assumptions: { [hostile]: hostile } }, { title: hostile })]);
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'));
  assert.ok((html.match(/&lt;img/g) || []).length >= 8); // the title twice, the input, the result, the column, the cell, the assumption
});
