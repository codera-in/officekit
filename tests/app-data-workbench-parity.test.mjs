import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { csvFormulaGuardSource } from '../scripts/build-app-ui.mjs';

// The CSV workbench tests of the 1.0.190 window (legacy/tests/data-workbench-ui.mjs), brought to the new window.
// Its pure core (assets/officekit-data-workbench.js, OfficeKitDataWorkbenchCore) is in the bundle unchanged as
// OfficeKitEditorCode.data, loaded here the way the build loads it: with the formula guard cut out of
// assets/officekit-results.js and no document. The page (Spreadsheet & Data Converter › Clean & explore) is the data
// part of ui/wire/editors.js, run here as it ships on a stand-in fetch: what it asks the API, what it keeps, what it
// draws into its view and which buttons it puts in the bar.
const read = p => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const workbenchSource = read('assets/officekit-data-workbench.js');
const BUTTON_LIMIT = 3;

function loadCore(storage) {
  const workbench = { officekitCsvFormulaGuard: null, localStorage: storage };
  vm.runInNewContext(`(function(window){\n${csvFormulaGuardSource(read('assets/officekit-results.js'))}\nwindow.officekitCsvFormulaGuard=csvFormulaGuard;\n${workbenchSource}\n})(workbench)`, { workbench });
  assert.equal(workbench.OfficeKitDataWorkbench, undefined, 'the 1.0.190 page half stays out: there is no document');
  return { core: workbench.OfficeKitDataWorkbenchCore, win: workbench };
}
function loadDevCore() {
  const window = { OfficeKitExtensions: { register() {} }, document: { addEventListener() {}, getElementById() { return null; } }, URL, Blob, setTimeout, clearTimeout, atob, crypto: globalThis.crypto, navigator: {} };
  vm.runInNewContext(read('assets/officekit-slice-developer.js'), { window, TextEncoder, TextDecoder, URL, Blob });
  return window.OfficeKitDevLiveCore;
}

/* ══ the pure core, as the bundle carries it ══ */

test('filters parse "column operator value" against known column names', () => {
  const { core } = loadCore();
  const columns = ['city', 'amount', 'joined date'];
  assert.deepEqual(plain(core.parseFilter('city = London and amount >= 10', columns)), { conditions: [{ column: 'city', op: 'eq', value: 'London' }, { column: 'amount', op: 'ge', value: '10' }] });
  assert.deepEqual(plain(core.parseFilter('joined date is blank; city contains "lon"', columns)), { conditions: [{ column: 'joined date', op: 'blank' }, { column: 'city', op: 'contains', value: 'lon' }] });
  assert.deepEqual(plain(core.parseFilter('city != x and amount<5 and city not blank', columns)).conditions.map(c => c.op), ['ne', 'lt', 'not_blank']);
  assert.deepEqual(plain(core.parseFilter('', columns)), { conditions: [] });
  for (const bad of ['town = x', 'city', 'city = ', 'city is blank x', 'amount ?? 3']) assert.ok(core.parseFilter(bad, columns).error, bad);
  assert.equal(core.parseFilter(Array(11).fill('city = a').join(' and '), columns).error, core.MESSAGES.tooManyFilters);
});

test('requests carry the ordered steps, filter, sort, highlight and rules', () => {
  const { core } = loadCore();
  const state = { steps: [{ op: 'trim', columns: 'all' }], filter: [{ column: 'a', op: 'blank' }], sort: { column: 'a', direction: 'asc' }, highlight: 'duplicates', duplicateKeys: ['a'], rules: [], chart: { kind: 'bar', groupBy: 'a', agg: 'count', column: '' } };
  assert.deepEqual(plain(core.viewRequest(state, 1000)), { steps: state.steps, highlight: 'duplicates', offset: 1000, limit: 500, filter: state.filter, sort: state.sort, duplicate_keys: ['a'] });
  assert.equal(core.viewRequest({ ...state, highlight: 'rule_failures' }, 0).highlight, 'none', 'rule failures need rules');
  assert.deepEqual(plain(core.exportRequest(state, 'xlsx')), { steps: state.steps, target_format: 'xlsx', filter: state.filter, sort: state.sort });
  assert.deepEqual(plain(core.chartRequest(state)), { steps: state.steps, kind: 'bar', group_by: 'a', value: { agg: 'count' }, filter: state.filter });
  assert.deepEqual(plain(core.chartRequest({ ...state, chart: { kind: 'line', groupBy: 'a', agg: 'sum', column: 'b' } })).value, { agg: 'sum', column: 'b' });
});

test('rows are windowed in pages of 500 around the visible rows', () => {
  const { core } = loadCore();
  assert.equal(core.LIMITS.pageRows, 500);
  assert.equal(core.windowOffset(0, 15, 0, 500, 50000), null);
  assert.equal(core.windowOffset(490, 15, 0, 500, 50000), 390);
  assert.equal(core.windowOffset(49990, 15, 0, 500, 50000), 49500);
  assert.equal(core.windowOffset(10, 15, 390, 500, 50000), 0);
  assert.equal(core.windowOffset(495, 15, 0, 500, 500), null, 'the end of the table is loaded');
});

test('an expired table is uploaded again once, then the call is repeated once', async () => {
  const { core } = loadCore();
  const expired = { ok: false, status: 404, code: 'table_expired' };
  let sends = 0;
  let uploads = 0;
  assert.deepEqual(await core.withReupload(async () => (++sends === 1 ? expired : { ok: true }), async () => { uploads += 1; return true; }), { ok: true });
  assert.deepEqual([sends, uploads], [2, 1]);
  sends = 0; uploads = 0;
  assert.equal((await core.withReupload(async () => { sends += 1; return expired; }, async () => { uploads += 1; return true; })).code, 'table_expired');
  assert.deepEqual([sends, uploads], [2, 1], 'never loops');
  sends = 0;
  assert.equal((await core.withReupload(async () => { sends += 1; return expired; }, async () => false)).code, 'table_expired');
  assert.equal(sends, 1);
});

test('client-made CSVs keep the formula-injection guard', () => {
  const { core, win } = loadCore();
  assert.equal(core.guardCell, undefined, 'the workbench uses the one shared guard');
  assert.equal(core.toDelimited([['a', 'b,c'], ['=1', 'say "hi"']]), 'a,"b,c"\n\'=1,"say ""hi"""\n');
  assert.equal(core.toDelimited([['a', 'b']], '\t'), 'a\tb\n');
  assert.equal(core.toDelimited([['  +1', '​=1', '-', null, 5]]), "'  +1,'​=1,-,,5\n");
  const guard = win.officekitCsvFormulaGuard;
  delete win.officekitCsvFormulaGuard;
  assert.throws(() => core.toDelimited([['=1']]), /guard is unavailable/);
  win.officekitCsvFormulaGuard = guard;
});

test('rules, steps, profile notes and chart geometry', () => {
  const { core } = loadCore();
  assert.deepEqual(plain(core.buildRule({ column: 'a', kind: 'number_range', min: '1', max: '' })), { rule: { column: 'a', kind: 'number_range', min: 1 } });
  assert.deepEqual(plain(core.buildRule({ column: 'a', kind: 'one_of', values: 'x, y,,' })), { rule: { column: 'a', kind: 'one_of', values: ['x', 'y'] } });
  assert.deepEqual(plain(core.buildRule({ column: 'a', kind: 'date_range', min: '2024-01-01', max: '2024-12-31' })).rule, { column: 'a', kind: 'date_range', min: '2024-01-01', max: '2024-12-31' });
  for (const bad of [{ column: 'a', kind: 'length', min: '3', max: '1' }, { column: 'a', kind: 'length', min: '1.5' }, { column: 'a', kind: 'date_range', min: '1/1/2024' }, { column: 'a', kind: 'pattern' }, { column: '', kind: 'required' }, { column: 'a', kind: 'number_range' }]) assert.ok(core.buildRule(bad).error, JSON.stringify(bad));
  assert.equal(core.describeStep({ op: 'split', column: 'name', at: 'first_space', into: ['first', 'last'] }), 'Split name → first, last');
  assert.equal(core.describeStep({ op: 'dedupe' }), 'Remove duplicates');
  assert.equal(core.describeStep({ op: 'fill_blanks', column: 'a', with: 'previous' }), 'Fill blanks · a · from previous row');
  assert.deepEqual(plain(core.splitPreview('Ada Lovelace King', 'first_space', '', 2)), ['Ada', 'Lovelace King']);
  assert.deepEqual(plain(core.splitPreview('a, b, c', 'comma', '', 2)), ['a', 'b, c']);
  assert.deepEqual(plain(core.splitPreview('x', 'every_space', '', 3)), ['x', '', '']);
  assert.equal(core.profileNotes({ blank: 0, distinct: 3, top: 'a', top_count: 1, mean: '2' }, 3), 'average 2; every value is different');
  assert.equal(core.rulesReportRows([{ column: 'a', kind: 'required' }], { rules: [{ index: 0, failing: 2 }], failing_rows: [3, 4], total_failing: 2 })[3][1], '3 4');
  const geometry = core.chartGeometry(Array.from({ length: 12 }, (_, i) => ({ label: `g${i}`, value: i + 1 })), 'line');
  assert.equal(geometry.items.length, core.LIMITS.chartBars);
  assert.ok(geometry.items.every(item => item.h >= 0 && item.x >= geometry.pad.left));
  assert.equal(geometry.line.split(' ').length, 12);
});

test('saved rule sets are per column set and survive a storage that throws', () => {
  const { core } = loadCore();
  const store = new Map();
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  const columns = [{ name: 'a' }, { name: 'b' }];
  assert.equal(core.saveRules(storage, columns, [{ column: 'a', kind: 'required' }]), true);
  assert.deepEqual(plain(core.loadSavedRules(storage, columns)), [{ column: 'a', kind: 'required' }]);
  assert.deepEqual(plain(core.loadSavedRules(storage, [{ name: 'a' }])), []);
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.deepEqual(plain(core.loadSavedRules(broken, columns)), []);
  assert.equal(core.saveRules(broken, columns, []), false);
  store.set(core.SAVED_RULES_KEY, '{not json');
  assert.deepEqual(plain(core.loadSavedRules(storage, columns)), []);
  assert.doesNotMatch(workbenchSource, /console\.(log|info|debug)/, 'a table is never logged');
});

/* ══ the new page: the data part of ui/wire/editors.js ══ */

const editors = read('ui/wire/editors.js');
const section = editors.slice(editors.indexOf('  /* ── Spreadsheet & Data Converter:'), editors.indexOf('  /* ── Clipboard & Snippets Studio:'));
assert.ok(section.includes('BESPOKE.dataconv=') && section.includes('async function exUpload()'), 'the data part of ui/wire/editors.js is where it was');
// The page's own helpers, as they ship: one-line declarations of the prototype's files.
const lineOf = (file, name) => { const found = read(file).split('\n').filter(l => l.startsWith(`const ${name}=`)); assert.equal(found.length, 1, `one "const ${name}=" in ${file}`); return found[0]; };
const helpers = [lineOf('ui/proto/core.js', 'esc'), lineOf('ui/proto/parity-fix-dev.js', 'dvFmt'), lineOf('ui/proto/parity-fix-dev.js', 'dvCk'), lineOf('ui/proto/parity-fix-dev.js', 'dvSel')].join('\n');

const VIEW = { columns: [{ name: 'id', type: 'text', blank: 0, distinct: 2 }, { name: 'amount', type: 'number', blank: 1, distinct: 1 }], rows: [['007', '10'], ['008', null]], row_numbers: [1, 2], total_rows: 2, matching_rows: 2, offset: 0, step_counts: [], step_failures: [], marks: { duplicates: 0, blanks: 1, rule_failures: null } };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body, blob: async () => new Blob([typeof body === 'string' ? body : JSON.stringify(body)]) });

// One page. `respond` may answer a request itself; `file` is what the file picker gives.
function openPage({ respond, file = new File(['id,amount\n007,10\n008,\n'], 'people.csv'), table = {} } = {}) {
  const calls = [], bars = [], saved = [], copied = [], said = [], store = new Map();
  let tables = 0;
  const storage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  const { core } = loadCore(storage);
  const fetch = async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
    calls.push([method, url, body]);
    const custom = respond?.(method, url, body, calls);
    if (custom) return custom;
    if (method === 'POST' && url === '/api/data-tables') { tables += 1; return json(201, { id: `t${tables}`, name: 'people.csv', columns: [{ name: 'id', type: 'text' }, { name: 'amount', type: 'number' }], row_count: 2, ...table }); }
    if (method === 'DELETE') return { ok: true, status: 204 };
    if (url.endsWith('/views')) return json(200, { ...VIEW, step_counts: body.steps.map(() => 1), step_failures: body.steps.map(() => 0) });
    if (url.endsWith('/profiles')) return json(200, { columns: [{ name: 'id', type: 'text', blank: 0, distinct: 2, min: '007', max: '008', top: '007', top_count: 1 }] });
    if (url.endsWith('/rule-checks')) return json(200, { rules: body.rules.map((_, index) => ({ index, failing: 1 })), failing_rows: [2], total_failing: 1 });
    if (url.endsWith('/charts')) return json(200, { series: [{ label: '007', value: 1 }, { label: '008', value: 1 }], other: null });
    if (url.endsWith('/exports')) return json(200, 'id,amount\n007,10\n');
    if (url === '/api/convert/data') return json(200, '[{"id":"007"}]');
    return json(404, { detail: 'missing', code: 'table_expired' });
  };
  const view = { innerHTML: '' };
  const context = {
    window: { fetch, localStorage: storage }, OfficeKitApi: { url: p => p }, OfficeKitEditorCode: { data: core }, DCORE: loadDevCore(), WB: core,
    FormData, Blob, File, URL, st: { view: 'tool', spec: null }, BESPOKE: {}, DV: {}, view,
    ico: () => '', $: () => null, $$: () => [], hydrate() {}, dvTip() {}, dvOpenFocus() {}, toast() {}, filterHTML: () => '', filterBind() {}, setTimeout: () => 0, clearTimeout() {},
    mine: (spec, fn) => e => (context.st.spec === spec ? fn(e) : undefined),
    errLine: m => (m ? `<div class="errline">${String(m).replace(/</g, '&lt;')}</div>` : ''),
    say: (m, tone) => said.push([m, tone]), ownBar: (status, btns, tone) => bars.push({ status, btns, tone }),
    edCopy: async (text, msg) => { copied.push([text, msg]); return true; }, edSave: async (blob, name) => { saved.push([blob, name]); return { state: 'saved', name }; },
    pickFile: async () => file, intakeFile: async () => null,
  };
  const page = vm.runInNewContext(`(function(){ let dcChoose;\n${helpers}\n${section}\nreturn {DX,EX,exAddStep,BESPOKE}; })()`, context);
  const open = async id => { const spec = specs[id] ||= { id, custom: 'dataconv' }; context.st.spec = spec; page.BESPOKE.dataconv(spec, view, {}); await flush(); };
  const specs = {};
  // A click on the element that carries `selector`, with its data-* values.
  const click = async (selector, dataset = {}) => { view.onclick({ target: { closest: s => (s === selector ? { dataset, setAttribute() {} } : null) } }); await flush(); };
  const bar = () => bars.at(-1);
  const labels = () => Array.from(bar().btns, b => b.l);
  return { ...page, core, calls, bars, bar, labels, saved, copied, said, store, view, open, click, sent: () => calls.map(([method, url]) => `${method} ${url}`) };
}
// Clean & explore with the file chosen in the work area.
async function explore(options) { const p = openPage(options); await p.open('data_clean_explore'); await p.click('[data-dc]', { dc: 'choose' }); return p; }

test('the converter has a Convert | Clean & explore switch, two bar buttons, and the file choice in the work area', async () => {
  const p = openPage();
  await p.open('data_converter');
  assert.equal(p.DX.mode, 'Convert');
  assert.match(p.view.innerHTML, /<div class="seg" role="group" aria-label="Mode"><button aria-pressed="true" data-dc-mode="Convert">Convert<\/button><button aria-pressed="false" data-dc-mode="Clean & explore">Clean & explore<\/button><\/div>/);
  assert.match(p.view.innerHTML, /<a class="link" data-dc="choose">Choose file…<\/a>/);
  assert.deepEqual(p.labels(), ['Copy', 'Download .json']);
  assert.ok(p.bar().btns.every(b => b.dis), 'nothing to copy or download before there is a result');
  assert.equal(p.calls.length, 0);
  await p.click('[data-dc-mode]', { dcMode: 'Clean & explore' });
  assert.equal(p.DX.mode, 'Clean & explore');
  assert.match(p.view.innerHTML, /<button class="btn" data-dc="choose">Choose file…<\/button>/);
  assert.match(p.view.innerHTML, /the original file is never changed/);
  assert.deepEqual(p.labels(), [], 'no bar buttons until a table is open');
  await p.click('[data-dc]', { dc: 'choose' });
  assert.match(p.view.innerHTML, /<a class="link" data-dc="choose">Choose another file…<\/a>/);
  assert.ok(!p.bars.some(b => b.btns.some(x => /Choose/.test(x.l))), 'the bar never holds a Choose button');
});

test('Clean & explore uploads once, then every request replays the step list; removing a step sends a shorter list', async () => {
  const p = await explore();
  assert.deepEqual(p.sent(), ['POST /api/data-tables', 'POST /api/data-tables/t1/views']);
  assert.equal(p.EX.table.id, 't1');
  p.exAddStep({ op: 'trim', columns: 'all' });
  p.exAddStep({ op: 'change_type', column: 'amount', to: 'number' });
  await flush();
  assert.deepEqual(plain(p.calls.at(-1)[2].steps), [{ op: 'trim', columns: 'all' }, { op: 'change_type', column: 'amount', to: 'number' }]);
  await p.click('[data-dc-rmstep]', { dcRmstep: '0' });
  assert.deepEqual(plain(p.calls.at(-1)[2].steps), [{ op: 'change_type', column: 'amount', to: 'number' }]);
  assert.equal(p.calls.filter(([method, url]) => method === 'POST' && url === '/api/data-tables').length, 1, 'the file is uploaded once');
  assert.match(p.view.innerHTML, /<ol class="dc-steps"><li><span>1\. amount as number · 1 row<\/span><button class="row-act" data-dc-rmstep="0" aria-label="Remove step 1">×<\/button><\/li><\/ol>/);
  // A column's menu adds its step for that column.
  p.EX.menu = 'id';
  await p.click('[data-dc-op]', { dcOp: 'trim' });
  assert.deepEqual(plain(p.calls.at(-1)[2].steps.at(-1)), { op: 'trim', columns: ['id'] });
  // No more than the core's limit of steps.
  for (let i = p.EX.steps.length; i < p.core.LIMITS.maxSteps; i += 1) p.exAddStep({ op: 'dedupe' });
  await flush();
  const before = p.calls.length;
  p.exAddStep({ op: 'dedupe' });
  await flush();
  assert.equal(p.EX.steps.length, p.core.LIMITS.maxSteps);
  assert.equal(p.EX.error, p.core.MESSAGES.tooManySteps);
  assert.equal(p.calls.length, before);
});

test('every tab keeps the screen within 3 buttons, with Copy and Download in the bar', async () => {
  const p = await explore();
  const expected = { table: ['Copy', 'Download .csv'], profile: ['Copy profile', 'Download profile'], rules: ['Copy report', 'Download report'], chart: ['Copy image', 'Download chart'] };
  for (const [tab, labels] of Object.entries(expected)) {
    await p.click('[data-dc-tab]', { dcTab: tab });
    assert.ok(p.labels().length <= BUTTON_LIMIT, `${tab}: ${p.labels().join(', ')}`);
    assert.deepEqual(p.labels(), labels, tab);
    // What the page itself draws beside them is links and row actions, never another counted button.
    assert.deepEqual(p.view.innerHTML.match(/<button class="btn[^>]*>/g) || [], [], tab);
  }
  await p.click('[data-dc-tab]', { dcTab: 'table' });
  await p.click('[data-dc-show]', { dcShow: 'duplicates' });
  assert.equal(p.calls.at(-1)[2].highlight, 'duplicates');
  assert.deepEqual(p.labels(), expected.table, 'no duplicates, no third button');
});

test('with duplicates found the bar offers to remove them as its third button, and removing adds a step', async () => {
  const p = await explore({ respond: (method, url, body) => (url.endsWith('/views') && body.highlight === 'duplicates' ? json(200, { ...VIEW, marks: { ...VIEW.marks, duplicates: 2 }, duplicate_rows: [2], step_counts: [], step_failures: [] }) : null) });
  await p.click('[data-dc-show]', { dcShow: 'duplicates' });
  assert.deepEqual(p.labels(), ['Copy', 'Download .csv', 'Remove 2 duplicate rows']);
  assert.equal(p.labels().length, BUTTON_LIMIT);
  assert.match(p.view.innerHTML, /<span class="chip-warn">Goes<\/span>/);
  assert.match(p.view.innerHTML, /<span class="chip-n">Stays<\/span>/);
  p.bar().btns[2].fn();
  await flush();
  assert.deepEqual(plain(p.calls.at(-1)[2].steps), [{ op: 'dedupe' }]);
  assert.equal(p.EX.highlight, 'none');
  assert.equal(p.bar().status, 'Removed 2 duplicate rows. The original file is unchanged.');
});

test('a table that expired is uploaded again silently and the view is retried once', async () => {
  let expireNext = false;
  const p = await explore({ respond: (method, url) => (expireNext && url.endsWith('/views') ? ((expireNext = false), json(404, { detail: 'gone', code: 'table_expired' })) : null) });
  expireNext = true;
  p.exAddStep({ op: 'dedupe' });
  await flush();
  assert.deepEqual(p.sent().slice(2), ['POST /api/data-tables/t1/views', 'POST /api/data-tables', 'POST /api/data-tables/t2/views']);
  assert.deepEqual(plain(p.calls.at(-1)[2].steps), [{ op: 'dedupe' }]);
  assert.equal(p.EX.error, '');
});

test('a second expiry shows the error instead of uploading again', async () => {
  const gone = 'This table is no longer open. Choose the file again.';
  const p = await explore({ respond: (method, url, body, all) => (url.endsWith('/views') && all.length > 2 ? json(404, { detail: gone, code: 'table_expired' }) : null) });
  p.exAddStep({ op: 'dedupe' });
  await flush();
  assert.equal(p.calls.filter(([method, url]) => method === 'POST' && url === '/api/data-tables').length, 2);
  assert.equal(p.EX.error, gone);
  assert.equal(p.bar().status, gone);
  assert.equal(p.bar().tone, 'bad');
  assert.match(p.view.innerHTML, /<div class="errline">This table is no longer open\. Choose the file again\.<\/div>/);
});

test('each data tool opens Clean & explore on its own view; the converter opens Convert', async () => {
  const p = openPage();
  await p.open('data_converter');
  await p.click('[data-dc]', { dc: 'choose' });
  assert.deepEqual(p.sent(), ['POST /api/convert/data'], 'Convert converts; no table is opened');
  await p.open('data_profile');
  assert.equal(p.DX.mode, 'Clean & explore');
  assert.equal(p.EX.tab, 'profile');
  assert.ok(p.sent().includes('POST /api/data-tables/t1/profiles'));
  await p.open('data_duplicates');
  assert.equal(p.EX.tab, 'table');
  assert.equal(p.EX.highlight, 'duplicates');
  assert.equal(p.calls.at(-1)[2].highlight, 'duplicates');
  await p.open('data_validate');
  assert.equal(p.EX.tab, 'rules');
  await p.open('data_chart');
  assert.equal(p.EX.tab, 'chart');
  assert.equal(p.calls.at(-1)[1], '/api/data-tables/t1/charts');
  assert.equal(p.calls.filter(([method, url]) => method === 'POST' && url === '/api/data-tables').length, 1, 'the same table stays open across the tools');
  await p.open('data_converter');
  assert.equal(p.DX.mode, 'Convert');
  assert.deepEqual(p.labels(), ['Copy', 'Download .json'], 'Convert takes the page back');
});

test('rules are checked with the steps, can be shown as failing rows, and can be kept for next time', async () => {
  const p = await explore();
  await p.click('[data-dc-tab]', { dcTab: 'rules' });
  assert.ok(!p.sent().some(x => x.endsWith('/rule-checks')), 'no rules, no request');
  assert.equal(p.store.has(p.core.SAVED_RULES_KEY), false);
  p.exAddStep({ op: 'trim', columns: 'all' });
  await flush();
  assert.ok(!p.sent().some(x => x.endsWith('/rule-checks')));
  await p.click('[data-dc]', { dc: 'newrule' });
  Object.assign(p.EX.ruleForm, { column: 'amount', kind: 'number_range', min: '5', max: '1' });
  await p.click('[data-dc]', { dc: 'addrule' });
  assert.equal(p.EX.rules.length, 0);
  assert.ok(p.EX.rerr, 'a rule that cannot be right is refused with the core’s message');
  p.EX.ruleForm.max = '';
  await p.click('[data-dc]', { dc: 'addrule' });
  assert.deepEqual(plain(p.calls.at(-1)), ['POST', '/api/data-tables/t1/rule-checks', { steps: [{ op: 'trim', columns: 'all' }], rules: [{ column: 'amount', kind: 'number_range', min: 5 }] }]);
  assert.match(p.view.innerHTML, /1 row fail at least one rule\.<\/span><a class="link acc" data-dc="failing">Show failing rows<\/a>/);
  await p.click('[data-dc]', { dc: 'saverules' });
  assert.deepEqual(plain(p.core.loadSavedRules({ getItem: k => p.store.get(k) ?? null }, p.EX.table.columns)), [{ column: 'amount', kind: 'number_range', min: 5 }]);
  assert.equal(p.bar().status, 'Rules saved on this Mac for files with these columns.');
  await p.click('[data-dc]', { dc: 'failing' });
  assert.equal(p.EX.tab, 'table');
  assert.equal(p.calls.at(-1)[2].highlight, 'rule_failures');
});

test('names and cells of a table are drawn as text, never as markup', async () => {
  const evil = '<img src=x onerror=alert(1)>';
  const hostile = { ...VIEW, columns: [{ name: evil, type: 'text', blank: 0, distinct: 1 }], rows: [[evil], ['"><script>x</script>']] };
  const p = await explore({ table: { name: `${evil}.csv`, columns: [{ name: evil, type: 'text' }] },
    respond: (method, url) => (url.endsWith('/views') ? json(200, { ...hostile, step_counts: [1], step_failures: [0] })
      : url.endsWith('/profiles') ? json(200, { columns: [{ name: evil, type: 'text', blank: 0, distinct: 1, min: evil, max: evil, top: evil, top_count: 1 }] })
        : url.endsWith('/charts') ? json(200, { series: [{ label: evil, value: 1 }], other: null }) : null) });
  p.exAddStep({ op: 'rename', column: evil, to: evil });
  await flush();
  for (const tab of ['table', 'profile', 'chart']) {
    await p.click('[data-dc-tab]', { dcTab: tab });
    assert.doesNotMatch(p.view.innerHTML, /<img|<script/, tab);
    assert.match(p.view.innerHTML, /&lt;img src=x onerror=alert\(1\)&gt;/, tab);
  }
});

test('an export that fails says why and saves or copies nothing', async () => {
  const p = await explore({ respond: (method, url) => (url.endsWith('/exports') ? json(422, { detail: 'This table has too many cells to export.' }) : null) });
  await p.bar().btns[1].fn();
  await p.bar().btns[0].fn();
  await flush();
  assert.deepEqual(p.saved, []);
  assert.deepEqual(p.copied, []);
  assert.equal(p.EX.error, 'This table has too many cells to export.');
  assert.equal(p.bar().tone, 'bad');
  // …and one that works is saved under the table's name, with the steps and the chosen kind of file.
  const q = await explore();
  q.exAddStep({ op: 'dedupe' });
  await flush();
  await q.bar().btns[1].fn();
  await flush();
  assert.deepEqual(plain(q.calls.at(-1)), ['POST', '/api/data-tables/t1/exports', { steps: [{ op: 'dedupe' }], target_format: 'csv' }]);
  assert.equal(q.saved[0][1], 'people.csv');
});

test('chart text is 12px on screen and in the saved file', async () => {
  const p = await explore();
  await p.click('[data-dc-tab]', { dcTab: 'chart' });
  const sizes = [...p.view.innerHTML.matchAll(/font-size="(\d+)"/g)].map(m => Number(m[1]));
  assert.ok(sizes.length > 0, 'the chart has text');
  assert.ok(sizes.every(n => n === 12), sizes.join());
  p.EX.chart.format = 'svg';
  await p.bar().btns[1].fn();
  await flush();
  const file = await p.saved[0][0].text();
  assert.equal(p.saved[0][1], 'people-chart.svg');
  assert.ok([...file.matchAll(/font-size="(\d+)"/g)].every(m => m[1] === '12'));
  assert.match(file, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
});
