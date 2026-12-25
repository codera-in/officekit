import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadToolCatalog } from '../scripts/tool-catalog.mjs';
import { buildBundle, startRendered, textOf, tick } from './helpers/app-rendered-page.mjs';

// What the 1.0.190 search and catalogue tests held (ui-search-routing, tool-gallery-ui, search-only-catalogue), asked
// of the new window: the real bundle is started, its catalogue and ⌘K code run against a local API that the test
// answers, and what they draw is read back. Ledger: docs/parity/test-migration/node-shell-settings-security.md.
const js = await buildBundle();
const catalogue = loadToolCatalog().tools;
const NAMES = ['st', 'TOOLS', 'BYID', 'CAT', 'SR', 'catLoad', 'palRender', 'searchTools', 'renderAll', 'nav', 'drawTool', 'reportDialog', 'ACT'];
const record = id => catalogue.find(t => t.id === id);
const ok = body => ({ ok: true, status: 200, json: async () => body });
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

// A started window whose local API is `answer(query)`: a list of catalogue records, an Error to refuse, or a promise.
async function searchPage(answer = () => []) {
  const requests = [];
  const page = startRendered(js, NAMES, { fetch: async url => {
    requests.push(String(url));
    const q = decodeURIComponent(String(url).split('?q=')[1] ?? '');
    const tools = await (q === '' ? catalogue : answer(q));
    if (tools instanceof Error) throw tools;
    return ok({ tools });
  } });
  await tick();
  return { ...page, requests };
}
// The same window with the catalogue read, as it is once the local API has answered.
async function readyPage(answer) {
  const page = await searchPage(answer);
  page.app.catLoad();
  await settle();
  assert.equal(page.app.CAT.state, 'ready');
  page.requests.length = 0;
  page.el('#pal').classList.add('on');
  return page;
}
async function type(page, q) {
  page.el('#pin').value = q;
  page.app.palRender();
  await settle();
  return page.el('#presults').innerHTML;
}

test('browsing leaves out the search-only tools by their catalogue flag; search still finds every tool', async () => {
  const { page, app } = await readyPage();
  const searchOnly = catalogue.filter(t => t.search_only).map(t => t.id);
  assert.ok(searchOnly.length >= 70, `only ${searchOnly.length} search-only tools`);
  const { all, browse } = page.OfficeKitCatalogue.toCatalogue({ tools: catalogue });
  assert.equal(all.length, catalogue.length);
  assert.equal(browse.length, catalogue.length - searchOnly.length);
  assert.deepEqual(Array.from(app.TOOLS, t => t.id), Array.from(browse, t => t.id), 'the Tools page lists exactly the browsable ones');
  for (const id of searchOnly) {
    assert.equal(app.TOOLS.some(t => t.id === id), false, `${id} is browsed`);
    assert.ok(app.BYID[id], `${id} cannot be found by search`);
  }
});

test('⌘K asks the local API for what is typed and drops an answer that arrives late', async () => {
  let late;
  const page = await readyPage(q => (q === 'PDF to' ? new Promise(resolve => { late = resolve; }) : [record('pdf_merge')]));
  page.el('#pin').value = 'PDF to';
  page.app.palRender();
  await settle();
  const second = await type(page, 'PDF');
  late([record('bank_statement')]);
  await settle();
  assert.deepEqual(page.requests, ['/api/tools/search?q=PDF%20to', '/api/tools/search?q=PDF']);
  assert.equal(page.app.SR.q, 'PDF');
  assert.ok(page.app.SR.tools.some(t => t.id === 'pdf_merge'));
  assert.equal(page.app.SR.tools.some(t => t.id === 'bank_statement'), false, 'the late answer replaced the current one');
  assert.equal(page.el('#presults').innerHTML, second, 'the late answer was drawn');
  assert.equal(page.app.TOOLS.length, catalogue.filter(t => !t.search_only).length, 'a search answer never replaces the catalogue');
});

test('an empty ⌘K shows recent tools and asks the API nothing', async () => {
  const page = await readyPage();
  assert.match(await type(page, ''), /^<div class="rlabel">Recent<\/div>/);
  assert.match(await type(page, '   '), /^<div class="rlabel">Recent<\/div>/);
  assert.deepEqual(page.requests, []);
});

test('when tool search fails ⌘K says so and offers Retry, and Retry asks again and shows the tools', async () => {
  let down = true;
  const page = await readyPage(() => (down ? new Error('sidecar unavailable') : [record('pdf_merge')]));
  const failed = await type(page, 'merge');
  assert.match(failed, /Tool search is unavailable right now\. Check that OfficeKit is ready, then try again\. <a class="link acc" data-ok-retry>Retry<\/a>/);
  assert.doesNotMatch(failed, /data-pi=/, 'no tool is listed from a failed search');
  assert.equal(page.requests.length, 1);
  await type(page, 'merge');
  assert.equal(page.requests.length, 1, 'the failed answer is kept until Retry');

  down = false;
  const retry = { target: { closest: s => (s === '[data-ok-retry]' ? {} : null) } };
  for (const { type: kind, fn } of page.page.__listeners) if (kind === 'click' && /data-ok-retry/.test(String(fn))) fn(retry);
  const again = await type(page, 'merge');
  assert.equal(page.requests.length, 2);
  assert.doesNotMatch(again, /unavailable/);
  assert.match(again, /<div class="rlabel">1 result<\/div><button class="res" role="option" data-pi="0">/);
});

test('a search with no tool offers one link to request it, with what was typed as text', async () => {
  const page = await readyPage();
  const hostile = 'zzqx"><img src=x onerror=alert(1)>';
  const html = await type(page, hostile);
  assert.match(html, /<b>No matching tools found<\/b>/);
  assert.equal((html.match(/data-act="psrequest"/g) || []).length, 1);
  assert.match(html, /data-q="zzqx&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;">Request this tool<\/a>/);
  assert.doesNotMatch(html, /<img|<button/);
});

test('Request this tool opens a feature request named after the search, cut to 160 characters', async () => {
  const page = await readyPage();
  // The window's actions are registered just after start-up; this is the step that adds them.
  for (const timer of page.page.__timers.filter(t => /psrequest/.test(String(t.fn)))) timer.fn();
  const drafts = [];
  page.app.reportDialog = draft => drafts.push(draft);
  page.app.ACT.psrequest({ dataset: { q: 'invoice reminder' } });
  page.app.ACT.psrequest({ dataset: { q: 'x'.repeat(256) } });
  assert.equal(drafts[0].type, 'Request a feature');
  assert.equal(drafts[0].title, 'Request tool: invoice reminder');
  assert.match(drafts[0].desc, /What should this tool do\?/);
  assert.equal(drafts[1].title.length, 160);
});

test('two catalogue names for one page are one search result', async () => {
  const page = await readyPage(() => [record('system_info'), record('system_resources')]);
  await type(page, 'system');
  const found = page.app.searchTools('system').map(t => t.id);
  assert.equal(found.filter(id => id === 'system_resources').length, 1);
  assert.equal(found.includes('system_info'), false, 'System Information is the System overview page');
});

test('the Tools page says Loading until the catalogue comes, says when it cannot be read, and asks again after 2 s', async () => {
  let down = true;
  const page = await searchPage();
  page.page.__fetch = async url => { page.requests.push(String(url)); if (down) throw new Error('OfficeKit local API request timed out.'); return ok({ tools: catalogue }); };
  page.app.st.view = 'tools';
  page.app.renderAll();
  assert.match(textOf(page.el('#wall').innerHTML), /^ToolsLoading tools…$/);
  assert.equal(page.app.TOOLS.length, 0, 'nothing from the prototype is listed meanwhile');

  page.page.__timers.length = 0;
  page.app.catLoad();
  await settle();
  assert.equal(page.app.CAT.state, 'failed');
  assert.match(textOf(page.el('#wall').innerHTML), /^ToolsThe tool catalog could not be loaded\. Check that OfficeKit is ready, then try again\.$/);
  const again = page.page.__timers.filter(t => t.ms === 2000);
  assert.equal(again.length, 1, 'one retry is waiting');

  down = false;
  again[0].fn();
  await settle();
  assert.equal(page.app.CAT.state, 'ready');
  assert.equal(page.app.TOOLS.length, catalogue.filter(t => !t.search_only).length);
  assert.doesNotMatch(page.el('#wall').innerHTML, /could not be loaded|Loading tools/);
});

test('opening a tool records it as recent; a tool this build does not list is not recorded; a store that cannot save says so and the tool still opens', async () => {
  const page = await readyPage();
  const { app } = page, kept = new Map(), store = page.page.localStorage;
  // The page's storage keeps what is written, as the Mac's does.
  Object.assign(store, { getItem: k => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); } });
  app.drawTool = () => {}; // what the tool page draws is its own tests'; this is about getting there
  page.el('#v-tool')._mo = null;
  app.nav({ view: 'tool', tool: 'loan_emi' });
  assert.equal(app.st.recent[0], 'loan_emi');
  app.nav({ view: 'tool', tool: 'not_a_tool' });
  assert.equal(app.st.recent.includes('not_a_tool'), false);

  store.setItem = () => { throw new Error('QuotaExceededError'); };
  page.el('#ok-corner').innerHTML = '';
  app.nav({ view: 'tool', tool: 'pdf_merge' });
  assert.equal(app.st.view, 'tool');
  assert.equal(app.st.tool.id, 'pdf_merge', 'the tool opened');
  assert.match(textOf(page.el('#ok-corner').innerHTML), /^Could not save this preference on this device \([a-z-]+\)\. The tool is still available\.$/);
});
