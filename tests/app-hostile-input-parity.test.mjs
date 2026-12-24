import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { EVIL, HOSTILE, liveParts, openApp, readMarkup, showsAsText } from './helpers/hostile-page.mjs';

// Hostile input in the redesigned app (the old page's tests were legacy/tests/ui-xss.mjs). The app is started as it
// ships (tests/helpers/hostile-page.mjs) and its own render code is handed values that try to become markup: a tag, a
// script, and an attribute break in each quote style. Each test reads what the app wrote and asks two things: nothing
// in it would run or load because of the value (liveParts), and the value is there as words (showsAsText), so a
// renderer that silently dropped the value cannot pass for one that escaped it.
const ROOT = new URL('..', import.meta.url).pathname;

function inert(html, label, { shows = true } = {}) {
  assert.deepEqual(liveParts(html), [], `${label}: a hostile value became live markup`);
  if (shows) assert.ok(showsAsText(html, EVIL), `${label}: the hostile value is not on the page as text`);
}

// Every spec gets a real catalogue entry, plus one tool whose every word is hostile.
function withCatalogue(app, extra = []) {
  const { inside, page } = app;
  const tools = [...Object.keys(page.SPECS).map(id => ({ id, name: id, category: 'PDF & Documents', desc: '' })),
    { id: 'evil_tool', name: EVIL, category: EVIL, desc: EVIL, also_in: [EVIL] }, ...extra];
  const cat = inside('OfficeKitCatalogue').toCatalogue({ tools });
  inside('catApply')(cat);
  return cat;
}
const open = (app, id) => { const st = app.inside('st'), spec = app.page.SPECS[id]; st.view = 'tool'; st.spec = spec; st.tool = id; return spec; };

test('the shared escaper turns & < > " into entities and leaves other text, accents included, alone', async () => {
  const esc = (await openApp()).inside('esc');
  assert.equal(esc('<&>" café'), '&lt;&amp;&gt;&quot; café');
  assert.equal(esc(null), '');
  assert.equal(esc(undefined), '');
  assert.equal(esc(0), '0');
  for (const value of Object.values(HOSTILE)) assert.doesNotMatch(esc(value), /[<>"]/);
});

// The old page's escaper also turned ' into &#39;, and so does this one now (ui/proto/core.js esc;
// tests/app-escape-select.test.mjs). An attribute with no quotes at all is still not safe with any escaper, and every
// attribute in ui/ is written with ": this test holds that.
test("the escaper turns ' into &#39;, and no page code puts a value in a single-quoted or unquoted attribute", async () => {
  const esc = (await openApp()).inside('esc');
  assert.equal(esc("it's"), 'it&#39;s');
  const single = /<[a-zA-Z][^<>`]*\s[a-zA-Z:-]+='[^'`<>]*\$\{/, bare = /<[a-zA-Z][^<>`]*\s[a-zA-Z:-]+=\$\{/;
  assert.match("`<a class=\"x\" title='${esc(name)}'>`", single, 'the check sees a single-quoted attribute');
  assert.match('`<a class="x" title=${esc(name)}>`', bare, 'the check sees an unquoted attribute');
  assert.doesNotMatch('`<a class="x" title="${esc(name)}">`', single);
  const found = [];
  for (const dir of ['data', 'intro', 'look', 'proto', 'specs', 'wire']) {
    for (const file of fs.readdirSync(path.join(ROOT, 'ui', dir)).filter(name => /\.m?js$/.test(name))) {
      fs.readFileSync(path.join(ROOT, 'ui', dir, file), 'utf8').split('\n').forEach((line, i) => {
        if (single.test(line) || bare.test(line)) found.push(`ui/${dir}/${file}:${i + 1}`);
      });
    }
  }
  assert.deepEqual(found, []);
});

test('these checks catch a renderer that stops escaping', async () => {
  const before = "const esc=s=>String(s??'').replace(";
  const app = await openApp({ edit: js => { assert.ok(js.includes(before), 'esc is where this test expects it'); return js.replace(before, "const esc=s=>String(s??'');const escWas=s=>String(s??'').replace("); } });
  withCatalogue(app);
  const card = app.inside('toolCard')('evil_tool', {});
  assert.deepEqual([...new Set(liveParts(card))].sort(), ['<img src=x>', '<script>', 'img onerror=']);
  const result = app.inside('resultHTML')({ kind: 'kv', items: [['Total', '1', `x${HOSTILE.double}`]] }, { id: 'evil_tool' }, { values: {}, text: '' });
  assert.deepEqual(liveParts(result), ['b autofocus', 'b onfocus='], 'an attribute break is seen in data-full');
  // …and a value that never reached the page is not counted as shown.
  assert.equal(showsAsText('<b>nothing here</b>', EVIL), false);
});

test('a tool whose id is not a plain id never reaches the page', async () => {
  const app = await openApp();
  const cat = withCatalogue(app, [
    { id: "tools' onmouseover='alert(1)", name: 'Quoted id', category: 'PDF & Documents', desc: '' },
    { id: 'x" onmouseover="alert(1)', name: 'Double-quoted id', category: 'PDF & Documents', desc: '' },
    { id: '<svg onload=alert(1)>', name: 'Markup id', category: 'PDF & Documents', desc: '' },
    { id: 'Upper', name: 'Upper-case id', category: 'PDF & Documents', desc: '' },
  ]);
  const names = cat.all.map(t => t.n);
  for (const dropped of ['Quoted id', 'Double-quoted id', 'Markup id', 'Upper-case id']) assert.ok(!names.includes(dropped), dropped);
  assert.ok(cat.all.some(t => t.id === 'evil_tool'), 'a plain id with hostile words is kept, to be drawn as text');
  assert.equal(app.inside('toolCard')("tools' onmouseover='alert(1)", {}), '', 'an unknown id draws nothing');
});

test('tool names, descriptions and groups from the catalogue are drawn as text on cards, rows and the group list', async () => {
  const app = await openApp();
  withCatalogue(app);
  const { inside } = app, tool = inside('BYID.evil_tool');
  inert(inside('toolCard')('evil_tool', {}), 'the tool card');
  inert(inside('toolCard')('evil_tool', { full: true, fav: true }), 'the favourite card');
  inert(inside('tile')(tool), 'the Home tile');
  inert(inside('palRow')({ k: 'tool', t: tool }, 0), 'the ⌘K row');
  inert(inside('navHTML')(), 'the group list');
  const card = readMarkup(inside('toolCard')('evil_tool', {}));
  assert.equal(card.tags.find(t => t.name === 'button').attrs['data-tool'], 'evil_tool');
  inside('st').lic = 'locked';
  inert(inside('lockLine')(tool), 'the "part of the full version" line');
  inert(inside('toolCard')('evil_tool', {}), 'the card of a tool that needs a key');
});

test('⌘K draws the API’s answer as text, and a search nothing matches carries the typed words as a value', async () => {
  const app = await openApp();
  withCatalogue(app);
  const { inside } = app;
  inside('st').recent = ['evil_tool'];
  app.slot('#pin').value = '';
  inside('palRender')();
  inert(app.wrote('#presults'), 'recent tools');
  const asked = [];
  app.answer(url => { asked.push(url); return app.json({ tools: [{ id: 'evil_tool', name: EVIL, category: EVIL, desc: EVIL }, { id: '"><img src=x onerror=alert(1)>', name: 'Bad id', category: 'PDF', desc: '' }] }); });
  app.slot('#pin').value = EVIL;
  inside('palRender')(); await app.settle(); inside('palRender')();
  assert.ok(asked.some(url => url.includes(`/api/tools/search?q=${encodeURIComponent(EVIL)}`)), 'the typed words go to the API encoded');
  inert(app.wrote('#presults'), 'the API’s answer');
  assert.doesNotMatch(app.wrote('#presults'), /Bad id/);
  app.answer(() => app.json({ tools: [] }));
  app.slot('#pin').value = `${EVIL} zz`;
  inside('palRender')(); await app.settle(); inside('palRender')();
  const none = app.wrote('#presults');
  inert(none, 'no matching tools', { shows: false });
  assert.equal(readMarkup(none).tags.find(t => t.attrs['data-act'] === 'psrequest').attrs['data-q'], `${EVIL} zz`);
});

test('every kind of result card draws its title, values and notes as text', async () => {
  const app = await openApp();
  withCatalogue(app);
  const resultHTML = app.inside('resultHTML');
  for (const kind of ['kv', 'text', 'table', 'stats', 'list', 'files', 'diff', 'report', 'chart', 'file']) {
    const result = { kind, title: EVIL, meta: EVIL, note: EVIL, text: EVIL, formula: EVIL, columns: [EVIL], rows: [[EVIL, { [EVIL]: EVIL }]], lines: [['+', EVIL], ['-', EVIL]],
      items: kind === 'files' ? [{ name: `${EVIL}.pdf`, meta: EVIL }] : kind === 'list' ? [[EVIL, EVIL], EVIL, { t: EVIL, s: EVIL }] : [[EVIL, EVIL, EVIL, EVIL], [EVIL, EVIL]],
      sections: [{ h: EVIL, items: [[EVIL, EVIL], ['', EVIL], EVIL, { t: EVIL }], text: EVIL, columns: [EVIL], rows: [[EVIL]] }, { title: EVIL, text: EVIL }], table: { columns: [EVIL], rows: [[EVIL]] } };
    inert(resultHTML(result, { id: 'evil_tool', action: 'Run' }, { values: {}, text: '' }), `a ${kind} result`);
  }
});

test('a calculator answer that is not what the calculator returns is refused, and an API error is drawn as text', async () => {
  const app = await openApp();
  withCatalogue(app);
  const { inside } = app, C = inside('OfficeKitCalculators');
  const everyFieldHostile = () => new Proxy({}, { get: (_, key) => (typeof key === 'symbol' || key === 'then' ? undefined : EVIL), has: () => true });
  const refusals = {
    loan_emi: 'OfficeKit returned an invalid loan schedule or assumptions.',
    compound_interest: 'OfficeKit returned an incomplete compound-growth result.',
    vat_salestax: 'OfficeKit returned an invalid tax calculation result.',
    freelance_rate: 'OfficeKit received an inconsistent freelance-rate calculation.',
  };
  let sent = 0;
  for (const id of C.ids) {
    const spec = open(app, id), ts = inside('tstate')(spec);
    try { C.request(id, ts.values); } catch { continue; } // a form that starts empty sends nothing
    sent++;
    app.clear();
    app.answer(() => app.json(everyFieldHostile()));
    await inside('calcRun')(spec);
    assert.equal(ts.result, null, `${id}: a hostile answer is not a result`);
    assert.match(ts.error, /^OfficeKit (returned|received|did not return) /, id);
    if (refusals[id]) assert.equal(ts.error, refusals[id]);
    inert(app.all(), `${id} after a hostile answer`, { shows: false });
    app.clear();
    app.answer(() => app.json({ detail: EVIL }, 422));
    await inside('calcRun')(spec);
    assert.equal(ts.result, null);
    inert(app.all(), `${id} after a hostile error`, { shows: id !== 'time_zone_converter' });
    app.clear();
    app.answer(() => app.json({ detail: [{ loc: ['body', EVIL], msg: EVIL, type: EVIL }] }, 422));
    await inside('calcRun')(spec);
    assert.doesNotMatch(String(ts.error), /alert/, `${id}: a validation list is answered with the app’s own words`);
    inert(app.all(), `${id} after a hostile validation list`, { shows: false });
  }
  assert.ok(sent >= 20, `${sent} calculators were asked`);
  for (const id of Object.keys(refusals)) assert.ok(C.ids.includes(id), id);
});

test('the statement page draws a hostile file name, hostile rows and a refused upload as text', async () => {
  const app = await openApp();
  withCatalogue(app);
  const { inside } = app, spec = open(app, 'bank_statement'), v = app.slot('#v-tool');
  const press = what => v.onclick({ target: { closest: sel => (sel === '[data-mfpick]' ? { dataset: { mfpick: what } } : null) }, preventDefault() {} });
  const choose = async file => { press('file'); await app.settle(2); const input = app.made.filter(el => el.madeAs === 'input').at(-1); input.files = [file]; input.onchange(); };
  inside('BESPOKE')['bank-statement'](spec, v);
  const file = new File(['a,b'], `${EVIL}.csv`);
  const long = `${EVIL} café ${'x'.repeat(90)}`;
  const data = {
    reconciliation: { valid: false, status: 'discrepancy', checked_rows: 1, unverified_rows: 0, discrepancies_count: EVIL },
    transactions: [
      { id: `1</td>${EVIL}`, date: EVIL, description: long, debit: null, credit: null, balance: EVIL, status: EVIL },
      { id: 2, date: '05/10/2026', description: 'UPI transfer', debit: 250.5, credit: null, balance: 12500, status: 'ok' },
    ],
    raw_rows: [[EVIL, EVIL], [EVIL, EVIL]], headers: [EVIL, EVIL], column_mapping: { date: 0, desc: 1 },
    excluded_rows: [{ reason: 'multiple_dates', row_index: 1 }],
  };
  // While the file is read the page names it.
  let answerNow;
  app.answer(() => new Promise(resolve => { answerNow = () => resolve(app.json(data)); }));
  await choose(file);
  await app.settle(2);
  inert(v.innerHTML, 'the "Reading …" card');
  answerNow();
  await app.settle();
  const page = v.innerHTML;
  inert(page, 'the result table');
  assert.ok(showsAsText(page, long), 'the whole description is on the page');
  // 1.0.190 statementCellMarkup: a long cell shows a preview that opens, and the full text keeps its label.
  assert.match(page, /Show full description/);
  assert.match(page, /Show full date/);
  assert.match(page, /aria-label="Full extracted description"/);
  assert.match(page, /aria-label="Full extracted date"/);
  // Amounts are printed as numbers, never with a currency nobody read from the file.
  assert.match(page, />250\.50</);
  assert.match(page, />12500\.00</);
  assert.doesNotMatch(readMarkup(page).text, /[$€£₹]/);
  assert.match(page, /Amounts are as printed, without a currency\. The balance check is only a sum; it can’t tell whether the statement is genuine\./);
  inert(app.all(), 'everything the page wrote');
  // The sheets the bar opens: Review & correct (first button) and Download (last).
  const bar = inside('st').barFns;
  for (const id of ['b-copy', 'b-act']) { app.slot('#sheet').innerHTML = ''; bar[id](); await app.settle(2); inert(app.all(), `the sheet behind ${id}`); }
  // Download offers the table as CSV and Excel, named after the file it was read from.
  const formats = readMarkup(app.wrote('#sheet')).tags.map(t => t.attrs['data-stfmt']).filter(Boolean);
  assert.deepEqual(formats, ['xlsx', 'csv', 'xls', 'txt', 'json']);
  // The four balance-check states each say what was checked, and every row status has its own words.
  for (const [recon, title] of [
    [{ status: 'verified', valid: true, checked_rows: 2, unverified_rows: 0, discrepancies_count: 0 }, 'Every balance adds up'],
    [{ status: 'partial', valid: null, checked_rows: 1, unverified_rows: 1, discrepancies_count: 0 }, 'Some rows could not be checked'],
    [{ status: 'discrepancy', valid: false, checked_rows: 2, unverified_rows: 1, discrepancies_count: 1 }, '1 row does not add up'],
    [{ status: 'unverified', valid: null, checked_rows: 0, unverified_rows: 2, discrepancies_count: 0 }, 'Read these rows against your statement'],
  ]) {
    press('again');
    app.answer(() => app.json({ reconciliation: recon, transactions: [{ id: 1, status: 'baseline', balance: 100 }, { id: 2, status: 'unverified', balance: 90, debit: null, credit: null },
      { id: 3, status: 'reconciliation_warning', balance: 80, debit: 10 }, { id: 4, status: 'ok', balance: 70, debit: 10 }] }));
    await choose(new File(['a,b'], 'statement.csv'));
    await app.settle();
    const drawn = readMarkup(v.innerHTML);
    assert.ok(drawn.text.includes(title), title);
    assert.equal(drawn.tags.filter(t => t.name === 'tr').length, 5, 'a heading row and four transactions');
    for (const status of ['Starting balance', 'Amount not detected', 'Mismatch', 'Balance matched']) assert.ok(drawn.text.includes(status), `${recon.status}: ${status}`);
    assert.ok(drawn.tags.some(t => t.attrs.role === 'status' && t.attrs['aria-live'] === 'polite'), 'the balance check is announced politely');
  }
  // A refusal the API words itself.
  press('again');
  app.answer(() => app.json({ detail: EVIL }, 500));
  await choose(file);
  await app.settle();
  inert(v.innerHTML, 'a refused upload');
  assert.match(v.innerHTML, /class="errline" role="alert"/);
});

test('file names in progress cards, drop zones, confirmations and file lists are text', async () => {
  const app = await openApp();
  withCatalogue(app);
  const { inside } = app, name = `${EVIL}.pdf`;
  const show = (label, html) => { assert.deepEqual(liveParts(html), [], label); assert.ok(showsAsText(html, name), `${label}: the name is shown`); };
  show('the work card', inside('workCard')({ key: 'pdf_merge', title: `Reading ${name}`, step: name, count: name }));
  show('the work list', inside('workView')({ key: name, title: name, rows: [{ id: name, label: name, sub: name, value: name, state: 'run' }] }));
  show('a chosen file', inside('mfChosen')('file', name, name, [['file', name]]));
  show('a drop zone', inside('mfZone')('file', name, name, [['file', name], ['folder', name]]));
  inside('pgConfirm')(`Remove “${name}”?`, name, name, () => {});
  show('a confirmation', app.wrote('#sheet'));
  show('a result’s file list', inside('resultHTML')({ kind: 'files', title: name, items: [{ name, meta: name }] }, { id: 'pdf_merge' }, { values: {}, text: '' }));
  // The badge beside a file is its extension: letters and digits only, whatever the name says.
  const list = readMarkup(inside('resultHTML')({ kind: 'files', items: [{ name: 'report.<img src=x onerror=alert(1)>', meta: '' }] }, { id: 'pdf_merge' }, { values: {}, text: '' }));
  assert.equal(list.tags.find(t => /\bftype\b/.test(t.attrs.class || '')).attrs.class, 'ftype dir');
});

test('notifications draw their title and body as text, and a toast is text only', async () => {
  const app = await openApp();
  withCatalogue(app);
  const { inside } = app, note = { title: EVIL, body: EVIL, tool: 'evil_tool', bad: true, at: Date.now(), read: false };
  inside('inAppNote')(note);
  inert(app.wrote('#inote'), 'the card inside the window');
  app.clear();
  inside('macBanner')(note);
  inert(app.all(), 'the banner');
  app.clear();
  inside('NOTES').unshift(note);
  inside('bellList')();
  inert(app.wrote('#bellmenu'), 'the bell’s list');
  app.clear();
  inside('toast')(EVIL);
  assert.equal(app.said('#toastt'), EVIL);
  assert.equal(app.wrote('#toastt'), '', 'a toast never sets markup');
});

test('Activity draws a run’s title, count, result and error as text', async () => {
  const app = await openApp();
  withCatalogue(app);
  const { inside, page } = app, now = new Date().toISOString();
  page.OfficeKitPdfRuns = { list: () => [
    { id: EVIL, tool: 'evil_tool', title: EVIL, state: 'running', started: now, unit: EVIL, done: 1, total: 3, cancel() {} },
    { id: 'failed', tool: 'pdf_merge', title: EVIL, state: 'failed', started: now, finished: now, error: EVIL },
    { id: 'done', tool: 'evil_tool', title: EVIL, state: 'done', started: now, finished: now, output: EVIL },
  ] };
  inside('st').view = 'activity';
  inside('renderActivity')();
  const html = app.wrote('#v-activity');
  inert(html, 'the Activity page');
  assert.equal(readMarkup(html).tags.find(t => t.attrs['data-ok-task'] === 'open').attrs['data-run'], EVIL, 'a run id is carried as a value');
  app.clear();
  inside('st').view = 'tools';
  inside('okStrip')();
  inert(app.all(), 'the strip under the top bar');
});

test('History draws a saved result and saved notes as text', async () => {
  const app = await openApp();
  withCatalogue(app);
  const { inside, page } = app, now = new Date().toISOString();
  page.savedForTest = [
    { id: EVIL, toolId: 'loan_emi', kind: 'calculation', title: EVIL, savedAt: now, createdAt: now, units: {},
      inputs: { principal: EVIL, [EVIL]: EVIL }, result: { monthly_emi: EVIL, [EVIL]: EVIL, schedule: [{ [EVIL]: EVIL, month: EVIL }], assumptions: { [EVIL]: EVIL } } },
    { id: 'notes', toolId: 'meeting_notes', kind: 'meeting-notes', title: EVIL, savedAt: now, createdAt: now, result: { markdown: EVIL } },
  ];
  inside('REC={read:()=>({ok:true,state:{favorites:[],recents:[],savedResults:window.savedForTest}})}');
  inside('st').view = 'history';
  for (const id of [EVIL, 'notes']) {
    app.clear();
    inside('HX').open = id;
    inside('renderHistory')();
    const html = app.wrote('#v-history');
    inert(html, `History with ${id === 'notes' ? 'the notes' : 'the result'} open`);
    assert.match(html, /class="card ok-hdet"/, 'the saved record is open');
  }
  assert.match(app.wrote('#v-history'), /<pre class="ok-pre">/);
});

test('Clipboard history and snippets draw their text, source app, folder and keyword as text', async () => {
  const app = await openApp();
  withCatalogue(app);
  const { inside } = app, now = new Date().toISOString();
  app.answer(url => app.json(/\/api\/clipboard\/history/.test(url)
    ? { total: 2, clips: [{ id: EVIL, content_type: 'text', text_content: EVIL, source_app: EVIL, created_at: now, pinned: true }, { id: 2, content_type: 'image', image_data: EVIL, source_app: EVIL, created_at: EVIL }] }
    : /\/api\/clipboard\/folders/.test(url) ? { folders: [{ id: 'f1', name: EVIL }] }
      : { snippets: [{ id: EVIL, title: EVIL, content: EVIL, trigger_key: EVIL, folder_id: 'f1' }] }));
  const spec = open(app, 'clipboard_manager'), v = app.slot('#v-tool');
  for (const tab of ['History', 'Snippets']) {
    app.clear();
    inside('tstate')(spec).tab = tab;
    inside('BESPOKE').clipboard(spec, app.slot('#v-tool'), inside('BYID.clipboard_manager'));
    await app.settle(20);
    const html = app.all();
    inert(html, `Clipboard › ${tab}`);
    // An image clip is shown only when its data is base64: hostile data draws the icon instead.
    assert.ok(!readMarkup(html).tags.some(t => t.name === 'img' && /alert/.test(t.attrs.src || '')), tab);
  }
  assert.ok(v);
});
