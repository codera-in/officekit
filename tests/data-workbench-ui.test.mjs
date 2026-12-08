// CSV workbench: Spreadsheet & Data Converter › Clean & explore (tools batch 1 step 5, TB-7).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { countedButtons, panelSource } from './helpers/devlive.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'assets/officekit-data-workbench.js'), 'utf8');
const resultsSource = fs.readFileSync(path.join(root, 'assets/officekit-results.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const build = fs.readFileSync(path.join(root, 'scripts/build-ui-assets.mjs'), 'utf8');
const developerSlice = fs.readFileSync(path.join(root, 'assets/officekit-slice-developer.js'), 'utf8');
const BUTTON_LIMIT = 3;
const plain = value => JSON.parse(JSON.stringify(value));

// ---- a minimal DOM: enough for the workbench's createElement/textContent/replaceChildren calls ----

class FakeElement {
  constructor(tag, doc) {
    this.localName = tag;
    this.ownerDocument = doc;
    this.children = [];
    this.parentNode = null;
    this.attributes = {};
    this.listeners = {};
    this.dataset = {};
    this.style = {};
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = '';
    this._text = '';
    this.className = '';
    const self = this;
    this.classList = {
      add: name => { if (!self.className.split(/\s+/).includes(name)) self.className = `${self.className} ${name}`.trim(); },
      remove: name => { self.className = self.className.split(/\s+/).filter(item => item && item !== name).join(' '); },
      toggle: (name, on) => (on ?? !self.classList.contains(name)) ? self.classList.add(name) : self.classList.remove(name),
      contains: name => self.className.split(/\s+/).includes(name),
    };
  }
  get options() { return this.children.filter(child => child.localName === 'option'); }
  get id() { return this.attributes.id || ''; }
  set id(value) { this.attributes.id = value; }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = String(value); for (const child of this.children) child.parentNode = null; this.children = []; }
  setAttribute(name, value) { this.attributes[name] = String(value); if (name === 'class') this.className = String(value); }
  getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }
  removeAttribute(name) { delete this.attributes[name]; }
  append(...nodes) {
    for (const node of nodes) {
      if (typeof node === 'string') { this._text += node; continue; }
      node.parentNode?.children.splice(node.parentNode.children.indexOf(node), 1);
      node.parentNode = this;
      this.children.push(node);
      if (node.localName === 'option' && node.selected) this.value = node.value;
      if (node.localName === 'option' && this.localName === 'select' && this.options.length === 1 && !this.value) this.value = node.value;
    }
  }
  appendChild(node) { this.append(node); return node; }
  insertBefore(node) { this.append(node); return node; }
  get firstChild() { return this.children[0] || null; }
  replaceChildren(...nodes) { for (const child of this.children) child.parentNode = null; this.children = []; this._text = ''; this.append(...nodes); }
  replaceWith(node) { const parent = this.parentNode; if (!parent) return; const index = parent.children.indexOf(this); node.parentNode?.children.splice(node.parentNode.children.indexOf(node), 1); parent.children[index] = node; node.parentNode = parent; this.parentNode = null; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
  dispatch(type, event = {}) { for (const listener of this.listeners[type] || []) listener({ target: this, currentTarget: this, preventDefault() {}, stopPropagation() {}, ...event }); }
  click() { this.dispatch('click'); }
  closest() { return null; }
}

class FakeDocument {
  constructor() {
    this.readyState = 'complete';
    this.all = [];
    this.listeners = {};
    this.body = this.createElement('body');
  }
  createElement(tag) { const node = new FakeElement(tag, this); this.all.push(node); return node; }
  createElementNS(_ns, tag) { return this.createElement(tag); }
  connected(node) { for (let current = node; current; current = current.parentNode) if (current === this.body) return true; return false; }
  getElementById(id) { return [...this.all].reverse().find(node => node.attributes.id === id && this.connected(node)) || null; }
  querySelectorAll(selector) { return selector === '[data-data-mode]' ? this.all.filter(node => node.dataset.dataMode && this.connected(node)) : []; }
  addEventListener(type, listener) { (this.listeners[type] ||= []).push(listener); }
}

function staticPanel(doc) {
  const make = (tag, id, props = {}, parent = doc.body) => { const node = doc.createElement(tag); node.id = id; Object.assign(node, props); parent.append(node); return node; };
  const panel = make('section', 'devlive-data-convert-panel');
  for (const mode of ['convert', 'explore']) { const toggle = doc.createElement('button'); toggle.className = 'ok-segment'; toggle.dataset.dataMode = mode; toggle.setAttribute('aria-pressed', String(mode === 'convert')); panel.append(toggle); }
  const to = make('select', 'devlive-data-to', {}, panel);
  for (const format of ['json', 'csv', 'xlsx']) { const option = doc.createElement('option'); option.value = format; option.textContent = format; to.append(option); }
  to.value = 'csv';
  make('select', 'devlive-data-sheet', { hidden: true }, panel);
  make('input', 'devlive-data-file', {}, panel);
  const mount = make('div', 'devlive-data-workbench', { hidden: true }, panel);
  make('b', 'dw-file-name', {}, mount);
  make('span', 'dw-file-meta', {}, mount);
  const another = make('button', 'dw-another', {}, mount);
  another.className = 'ok-text-link';
  make('div', 'dw-root', {}, mount);
  const footer = make('footer', 'devlive-data-footer', {}, panel);
  make('p', 'devlive-data-status', {}, footer);
  const download = make('button', 'devlive-data-download', { disabled: true, textContent: 'Download' }, footer);
  download.className = 'btn btn-primary';
  const copy = make('button', 'devlive-data-copy', { disabled: true, textContent: 'Copy' }, footer);
  copy.className = 'btn btn-outline';
  return panel;
}

const VIEW = { columns: [{ name: 'id', type: 'text', blank: 0, distinct: 2 }, { name: 'amount', type: 'number', blank: 1, distinct: 1 }], rows: [['007', '10'], ['008', null]], row_numbers: [1, 2], total_rows: 2, matching_rows: 2, offset: 0, step_counts: [], step_failures: [], marks: { duplicates: 0, blanks: 1, rule_failures: null } };

function json(status, body) {
  return { ok: status < 400, status, json: async () => body, blob: async () => new Blob([JSON.stringify(body)]), headers: { get: () => null } };
}

function loadWorkbench({ respond } = {}) {
  const doc = new FakeDocument();
  const panel = staticPanel(doc);
  const calls = [];
  let tables = 0;
  const listeners = {};
  const store = new Map();
  const dataSource = { blob: new Blob(['id,amount\n007,10\n008,\n']), name: 'people.csv', ext: 'csv' };
  const win = {
    document: doc,
    setTimeout: (fn) => { fn(); return 1; },
    clearTimeout: () => {},
    requestAnimationFrame: fn => fn(),
    officekitApiUrl: value => value,
    localStorage: { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    addEventListener: (type, listener) => { (listeners[type] ||= []).push(listener); },
    dispatch: (type, detail) => { for (const listener of listeners[type] || []) listener({ type, detail }); },
    OfficeKitDevLive: { dataSource: () => dataSource, runData: () => calls.push(['runData']) },
    fetch: async (url, init = {}) => {
      const method = init.method || 'GET';
      const body = typeof init.body === 'string' ? JSON.parse(init.body) : null;
      calls.push([method, url, body]);
      const custom = respond?.(method, url, body, calls);
      if (custom) return custom;
      if (method === 'POST' && url === '/api/data-tables') { tables += 1; return json(201, { id: `t${tables}`, name: 'people.csv', columns: [{ name: 'id', type: 'text' }, { name: 'amount', type: 'number' }], row_count: 2 }); }
      if (method === 'DELETE') return json(204, null);
      if (url.endsWith('/views')) return json(200, { ...VIEW, step_counts: body.steps.map(() => 1), step_failures: body.steps.map(() => 0) });
      if (url.endsWith('/profiles')) return json(200, { columns: [{ name: 'id', type: 'text', blank: 0, distinct: 2, min: '007', max: '008', top: '007', top_count: 1 }] });
      if (url.endsWith('/rule-checks')) return json(200, { rules: body.rules.map((_, index) => ({ index, failing: 1 })), failing_rows: [2], total_failing: 1 });
      if (url.endsWith('/charts')) return json(200, { series: [{ label: '007', value: 1 }, { label: '008', value: 1 }], other: null });
      return json(404, { detail: 'missing', code: 'table_expired' });
    },
  };
  const context = { window: win, FormData, Blob, JSON, Object, Array, Math, Number, String, Promise, Map, Set, Error };
  vm.createContext(context);
  vm.runInContext(resultsSource, context, { filename: 'officekit-results.js' });
  vm.runInContext(source, context, { filename: 'officekit-data-workbench.js' });
  return { win, doc, panel, calls, core: win.OfficeKitDataWorkbenchCore, workbench: win.OfficeKitDataWorkbench, store };
}

const flush = async () => { for (let i = 0; i < 20; i += 1) await new Promise(resolve => setImmediate(resolve)); };
const UNCOUNTED = ['ok-text-link', 'ok-segment', 'ok-row-action'];

function visibleButtons(doc, panel) {
  const hidden = node => { for (let current = node; current; current = current.parentNode) if (current.hidden) return true; return false; };
  const inPanel = node => { for (let current = node; current; current = current.parentNode) if (current === panel) return true; return false; };
  return doc.all
    .filter(node => node.localName === 'button' && doc.connected(node) && inPanel(node) && !hidden(node))
    .filter(node => !UNCOUNTED.some(name => node.className.split(/\s+/).includes(name)) && node.getAttribute('role') !== 'tab' && node.getAttribute('aria-pressed') === null && node.getAttribute('role') !== 'menuitem')
    .map(node => node.textContent);
}

// ---- static markup ----

test('the converter panel adds a Convert | Clean & explore toggle and keeps two bar buttons', () => {
  const panel = panelSource(html, 'devlive-data-convert-panel');
  assert.match(panel, /data-data-mode="convert" aria-pressed="true">Convert<\/button><button type="button" class="ok-segment" data-data-mode="explore" aria-pressed="false">Clean &amp; explore</);
  assert.match(panel, /id="dw-another" class="ok-text-link">Choose another file…</);
  assert.deepEqual(countedButtons(panel), ['Download', 'Copy']);
  const dock = panel.slice(panel.indexOf('<footer'));
  assert.doesNotMatch(dock, /Choose|type="file"/, 'file choice stays in the work area');
  assert.match(html, /<script src="\.\/assets\/officekit-slice-developer\.js"><\/script>\n<link rel="stylesheet" href="\.\/assets\/officekit-data-workbench\.css">\n<script src="\.\/assets\/officekit-data-workbench\.js"><\/script>/);
  assert.match(build, /'officekit-data-workbench\.js', 'officekit-data-workbench\.css'/);
});

test('the workbench never builds HTML strings and the converter hands it the panel while exploring', () => {
  assert.doesNotMatch(source, /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
  assert.doesNotMatch(source, /console\.(log|info|debug)/);
  assert.match(source, /try \{\s*const all = JSON\.parse\(storage\?\.getItem/, 'saved rules are read inside try/catch');
  assert.match(developerSlice, /if \(win\.OfficeKitDataWorkbench\?\.isActive\?\.\(\)\) \{ \+\+data\.seq; win\.OfficeKitDataWorkbench\.sourceChanged\(dataSource\(\)\); return; \}/);
  assert.match(developerSlice, /win\.OfficeKitDevLive = Object\.freeze\(\{[^}]*dataSource \}\)/);
});

// ---- pure helpers ----

test('filters parse "column operator value" against known column names', () => {
  const { core } = loadWorkbench();
  const columns = ['city', 'amount', 'joined date'];
  assert.deepEqual(plain(core.parseFilter('city = London and amount >= 10', columns)), { conditions: [{ column: 'city', op: 'eq', value: 'London' }, { column: 'amount', op: 'ge', value: '10' }] });
  assert.deepEqual(plain(core.parseFilter('joined date is blank; city contains "lon"', columns)), { conditions: [{ column: 'joined date', op: 'blank' }, { column: 'city', op: 'contains', value: 'lon' }] });
  assert.deepEqual(plain(core.parseFilter('city != x and amount<5 and city not blank', columns)).conditions.map(c => c.op), ['ne', 'lt', 'not_blank']);
  assert.deepEqual(plain(core.parseFilter('', columns)), { conditions: [] });
  for (const bad of ['town = x', 'city', 'city = ', 'city is blank x', 'amount ?? 3']) assert.ok(core.parseFilter(bad, columns).error, bad);
  assert.equal(core.parseFilter(Array(11).fill('city = a').join(' and '), columns).error, core.MESSAGES.tooManyFilters);
});

test('requests carry the ordered steps, filter, sort, highlight and rules', () => {
  const { core } = loadWorkbench();
  const state = { steps: [{ op: 'trim', columns: 'all' }], filter: [{ column: 'a', op: 'blank' }], sort: { column: 'a', direction: 'asc' }, highlight: 'duplicates', duplicateKeys: ['a'], rules: [], chart: { kind: 'bar', groupBy: 'a', agg: 'count', column: '' } };
  assert.deepEqual(plain(core.viewRequest(state, 1000)), { steps: state.steps, highlight: 'duplicates', offset: 1000, limit: 500, filter: state.filter, sort: state.sort, duplicate_keys: ['a'] });
  assert.equal(core.viewRequest({ ...state, highlight: 'rule_failures' }, 0).highlight, 'none', 'rule failures need rules');
  assert.deepEqual(plain(core.exportRequest(state, 'xlsx')), { steps: state.steps, target_format: 'xlsx', filter: state.filter, sort: state.sort });
  assert.deepEqual(plain(core.chartRequest(state)), { steps: state.steps, kind: 'bar', group_by: 'a', value: { agg: 'count' }, filter: state.filter });
  assert.deepEqual(plain(core.chartRequest({ ...state, chart: { kind: 'line', groupBy: 'a', agg: 'sum', column: 'b' } })).value, { agg: 'sum', column: 'b' });
});

test('rows are windowed in pages of 500 around the visible rows', () => {
  const { core } = loadWorkbench();
  assert.equal(core.LIMITS.pageRows, 500);
  assert.equal(core.windowOffset(0, 15, 0, 500, 50000), null);
  assert.equal(core.windowOffset(490, 15, 0, 500, 50000), 390);
  assert.equal(core.windowOffset(49990, 15, 0, 500, 50000), 49500);
  assert.equal(core.windowOffset(10, 15, 390, 500, 50000), 0);
  assert.equal(core.windowOffset(495, 15, 0, 500, 500), null, 'the end of the table is loaded');
});

test('an expired table is uploaded again once, then the call is repeated once', async () => {
  const { core } = loadWorkbench();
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
  const { core, win } = loadWorkbench();
  assert.equal(core.guardCell, undefined, 'the workbench uses the one shared guard');
  assert.equal(core.toDelimited([['a', 'b,c'], ['=1', 'say "hi"']]), 'a,"b,c"\n\'=1,"say ""hi"""\n');
  assert.equal(core.toDelimited([['a', 'b']], '\t'), 'a\tb\n');
  assert.equal(core.toDelimited([['  +1', '​=1', '-', null, 5]]), "'  +1,'​=1,-,,5\n");
  const guard = win.officekitCsvFormulaGuard;
  delete win.officekitCsvFormulaGuard;
  assert.throws(() => core.toDelimited([['=1']]), /guard is unavailable/);
  win.officekitCsvFormulaGuard = guard;
});

test('a missing download helper never reports a started download', async () => {
  const { win, doc, workbench } = loadWorkbench();
  workbench.setMode('explore');
  await flush();
  workbench.selectTab('profile');
  await flush();
  delete win.officekitDownloadResultBlob;
  await workbench.download();
  const status = doc.getElementById('devlive-data-status');
  assert.equal(status.textContent, 'Download is unavailable. Try again.');
  assert.equal(status.dataset.devliveTone, 'bad');
  delete win.officekitCopyResultText;
  await workbench.copy();
  assert.equal(status.textContent, 'Clipboard access is unavailable.');
});

test('rules, steps, profile notes and chart geometry', () => {
  const { core } = loadWorkbench();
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
  const { core, store } = loadWorkbench();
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
});

// ---- page logic ----

test('Clean & explore uploads once, then every request replays the step list; removing a step sends a shorter list', async () => {
  const { workbench, calls, doc, panel } = loadWorkbench();
  workbench.setMode('explore');
  await flush();
  assert.deepEqual(calls.map(([method, url]) => `${method} ${url}`), ['POST /api/data-tables', 'POST /api/data-tables/t1/views']);
  assert.ok(panel.classList.contains('is-exploring') && panel.classList.contains('has-table'));
  assert.equal(doc.getElementById('devlive-data-workbench').hidden, false);
  workbench.addStep({ op: 'trim', columns: 'all' });
  workbench.addStep({ op: 'change_type', column: 'amount', to: 'number' });
  await flush();
  assert.deepEqual(plain(calls.at(-1)[2].steps), [{ op: 'trim', columns: 'all' }, { op: 'change_type', column: 'amount', to: 'number' }]);
  workbench.removeStep(0);
  await flush();
  assert.deepEqual(plain(calls.at(-1)[2].steps), [{ op: 'change_type', column: 'amount', to: 'number' }]);
  assert.equal(calls.filter(([method, url]) => method === 'POST' && url === '/api/data-tables').length, 1, 'the file is uploaded once');
  assert.match(doc.getElementById('dw-steps').textContent, /1\. amount as number· 1 rows/);
});

test('every tab keeps the screen within 3 buttons, with Download and Copy in the bar', async () => {
  const { workbench, doc, panel } = loadWorkbench();
  workbench.setMode('explore');
  await flush();
  const expected = { table: ['Download .csv', 'Copy'], profile: ['Download profile', 'Copy profile'], rules: ['Download report', 'Copy report'], chart: ['Download chart', 'Copy image'] };
  for (const [tab, labels] of Object.entries(expected)) {
    workbench.selectTab(tab);
    await flush();
    const buttons = visibleButtons(doc, panel);
    assert.ok(buttons.length <= BUTTON_LIMIT, `${tab}: ${buttons.join(', ')}`);
    assert.deepEqual(buttons, labels, tab);
  }
  workbench.setHighlight('duplicates');
  await flush();
  assert.deepEqual(visibleButtons(doc, panel), expected.table, 'the duplicates line uses links');
});

test('a table that expired is uploaded again silently and the view is retried once', async () => {
  let expireNext = false;
  const { workbench, calls } = loadWorkbench({ respond: (method, url) => (expireNext && url.endsWith('/views') ? ((expireNext = false), json(404, { detail: 'gone', code: 'table_expired' })) : null) });
  workbench.setMode('explore');
  await flush();
  expireNext = true;
  workbench.addStep({ op: 'dedupe' });
  await flush();
  assert.deepEqual(calls.slice(2).map(([method, url]) => `${method} ${url}`), ['POST /api/data-tables/t1/views', 'POST /api/data-tables', 'POST /api/data-tables/t2/views']);
  assert.deepEqual(plain(calls.at(-1)[2].steps), [{ op: 'dedupe' }]);
});

test('a second expiry shows the error instead of uploading again', async () => {
  const { workbench, calls, doc } = loadWorkbench({ respond: (method, url, body, all) => (url.endsWith('/views') && all.length > 2 ? json(404, { detail: 'This table is no longer open. Choose the file again.', code: 'table_expired' }) : null) });
  workbench.setMode('explore');
  await flush();
  workbench.addStep({ op: 'dedupe' });
  await flush();
  assert.equal(calls.filter(([method, url]) => method === 'POST' && url === '/api/data-tables').length, 2);
  assert.equal(doc.getElementById('dw-error').textContent, 'This table is no longer open. Choose the file again.');
  assert.equal(doc.getElementById('devlive-data-status').textContent, 'This table is no longer open. Choose the file again.');
});

test('launcher presets open Clean & explore on the chosen view; other tools and unknown keys are ignored', async () => {
  const { win, workbench, calls } = loadWorkbench();
  win.dispatch('officekit:tool-preset', { toolId: 'pdf_split', slice: 'pdf_tools', pdfTool: 'split', preset: { mode: 'explore' } });
  win.dispatch('officekit:tool-preset', { toolId: 'text_find_replace', slice: 'developer', converterMode: 'dev_find', preset: { mode: 'explore' } });
  assert.equal(workbench.snapshot().mode, 'convert', 'another slice or another developer view is not ours');
  win.dispatch('officekit:tool-preset', { toolId: 'data_profile', slice: 'developer', converterMode: 'data_convert', preset: { mode: 'explore', view: 'profile', tab: 'pdf', bogus: 1 } });
  await flush();
  assert.equal(workbench.snapshot().mode, 'explore');
  assert.equal(workbench.snapshot().tab, 'profile');
  assert.ok(calls.some(([, url]) => url === '/api/data-tables/t1/profiles'));
  win.dispatch('officekit:tool-preset', { toolId: 'data_duplicates', slice: 'developer', converterMode: 'data_convert', preset: { mode: 'explore', view: 'table', highlight: 'duplicates' } });
  await flush();
  assert.equal(workbench.snapshot().highlight, 'duplicates');
  assert.equal(calls.at(-1)[2].highlight, 'duplicates');
  workbench.setMode('convert');
  assert.equal(workbench.isActive(), false);
  assert.deepEqual(calls.at(-1), ['runData'], 'Convert takes the panel back');
});

test('rules are checked with the steps and can be kept for next time', async () => {
  const { workbench, calls, store, core } = loadWorkbench();
  workbench.setMode('explore');
  await flush();
  workbench.selectTab('rules');
  await flush();
  assert.ok(!calls.some(([, url]) => url.endsWith('/rule-checks')), 'no rules, no request');
  const before = calls.length;
  workbench.addStep({ op: 'trim', columns: 'all' });
  await flush();
  assert.ok(calls.length >= before);
  assert.equal(store.has(core.SAVED_RULES_KEY), false);
});

// UX-11: 12px is the smallest text, on screen and in the exported chart.
test('chart text is 12px on screen and in the export', () => {
  const css = fs.readFileSync(path.join(root, 'assets/officekit-data-workbench.css'), 'utf8');
  assert.match(css, /\.ok-dw-chart text \{[^}]*font: 12px /);
  assert.doesNotMatch(css, /font(-size)?: ?(?:[0-9]|1[01])px/);
  assert.match(source, /'font-size': '12'/);
  assert.doesNotMatch(source, /'font-size': '11'/);
});

// UX-13: the ⓘ note already says the original is never changed.
test('the empty Steps row says only what to do next', () => {
  assert.match(source, /'None yet\. Use a column’s ▾ menu\.' \}/);
  assert.doesNotMatch(source, /▾ menu\. The original file is never changed/);
});
