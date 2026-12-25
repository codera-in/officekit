import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { pushEntitlement } from './global-entitlement.setup.mjs';

// Every free tool on a Mac that is not activated (owner decision 2026-12-20): the real API has its entitlement taken away,
// and the native side refuses each command the Rust gate refuses. Each tool opens without a lock line, takes input, and
// its answer is copied or saved; nothing asks to activate.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const HEADERS = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`, 'x-officekit-native-grant': process.env.OFFICEKIT_UI_TEST_NATIVE_GRANT_TOKEN };
const EXEMPT = [...fs.readFileSync('src-tauri/src/license_gate.rs', 'utf8').matchAll(/\("([a-z0-9_]+)",\s*Exempt\)/g)].map(m => m[1]);
const FREE = `qr_generator
  loan_emi compound_interest vat_salestax freelance_rate margin_markup break_even simple_interest depreciation everyday_percentages math_eval weighted_average
  fractions_ratios roi cagr date_difference age_calculator business_days work_hours time_zone_converter quadratic_solver gcd_lcm descriptive_statistics geometry
  data_converter developer_utilities text_lines text_find markdown_editor devtools_format url_codec jwt_inspector json_compare text_diff timestamp_converter
  uuid_generator text_metrics text_case data_clean_explore data_profile data_duplicates data_validate data_chart text_dedupe_lines text_sort_lines
  text_reverse_lines text_shuffle_lines text_trim_lines text_remove_empty_lines text_find_replace text_extract_emails text_extract_links text_extract_phones
  text_slug text_strip_html text_smart_quotes text_placeholder markdown_to_html html_to_markdown markdown_toc
  units_convert color_converter`.split(/\s+/);
const CSV = 'name,amount\nAda,10\nBo,20\nBo,20\n';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln';
const TEXT = { devtools_format: ['{"a":1}'], json_compare: ['{"a":1}', '{"a":2}'], text_diff: ['one', 'two'], jwt_inspector: [JWT], data_converter: [CSV],
  text_extract_emails: ['mail ada@example.com'], text_extract_links: ['see https://example.com/a'], text_extract_phones: ['call +1 415 555 2671'],
  html_to_markdown: ['<h1>Report</h1>'], markdown_toc: ['# Report\n\n## Costs\n'], business_days: [] };
const FILE = /^data_(clean_explore|profile|duplicates|validate|chart)$/;

test.afterAll(pushEntitlement); // the server is shared with the other specs

async function lockedApp(page, request) {
  expect((await request.delete(`${API}/api/license/entitlement`, { headers: HEADERS })).status()).toBe(204);
  expect((await request.post(`${API}/api/crypto/password`, { headers: HEADERS, data: {} })).status(), 'the server is really locked').toBe(403);
  await page.addInitScript(exempt => {
    window.__done = []; window.__listeners = {}; window.__held = {};
    window.__TAURI__ = { core: { invoke: async (cmd, args) => {
      if (cmd === 'license_state') return 'locked';
      if (!exempt.includes(cmd)) throw 'license_required';
      if (cmd === 'dropped_file_take') { const text = window.__held[args.id]; delete window.__held[args.id]; if (text === undefined) throw 'gone'; return new TextEncoder().encode(text).buffer; }
      if (cmd === 'result_copy_text') { window.__done.push('copy'); return null; }
      if (cmd === 'result_save') { window.__done.push('save'); return { state: 'saved', name: args.suggestedName }; }
      return null;
    } }, event: { listen: async (name, fn) => { window.__listeners[name] = fn; return () => {}; }, emit: async () => {} } };
    // Pictures are copied through the page's own clipboard.
    Object.defineProperty(navigator, 'clipboard', { value: { write: async () => { window.__done.push('copy'); }, writeText: async () => { window.__done.push('copy'); } } });
  }, EXEMPT);
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
}

async function useTool(page, id) {
  // The same press as a tool row or a ⌘K result: search-only tools have no row of their own.
  // (repeated while the first list of tools is still loading)
  await page.evaluate(() => document.querySelector('#v-tool').firstElementChild?.setAttribute('data-last', ''));
  await expect(async () => {
    await page.evaluate(id => { const b = document.createElement('button'); b.dataset.tool = id; document.querySelector('#v-start').append(b); b.click(); b.remove(); }, id);
    await expect(page.locator('#v-tool')).toBeVisible({ timeout: 800 });
  }).toPass();
  await expect(page.locator('#v-tool > [data-last]')).toHaveCount(0); // the last tool leaves the screen after a short fade
  await expect(page.locator('#v-tool')).not.toContainText(/part of the full version|Activate OfficeKit/);
  if (FILE.test(id)) {
    await page.locator('#v-tool .drop').or(page.locator('#v-tool .dc-wbhead')).first().waitFor();
    if (await page.locator('#v-tool .drop').isVisible()) { // the table stays open from one of these tools to the next
      const chooser = page.waitForEvent('filechooser'); chooser.catch(() => {});
      await page.locator('#v-tool .drop').click();
      await (await chooser).setFiles({ name: 'people.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) });
    }
  } else {
    // Tools open with a sample or empty; an empty one (or one whose sample has nothing to find) gets text of its own.
    const areas = page.locator('#v-tool textarea:not([readonly]):visible'), n = await areas.count();
    const blank = n && !(await areas.first().inputValue());
    for (let i = 0; i < n; i++) if (TEXT[id] ? TEXT[id][i] : blank) await areas.nth(i).fill(TEXT[id] ? TEXT[id][i] : 'One line, two\nBo');
    if (n) await page.waitForTimeout(400); // tools answer a moment after typing stops
  }
  if (id === 'text_find' || id === 'text_find_replace') await page.locator('#v-tool input[type=text], #v-tool input:not([type])').first().fill('Bo');
  if (id === 'qr_generator') await page.locator('#v-tool input[type=text]:visible, #v-tool input[type=url]:visible, #v-tool input:not([type]):visible').first().fill('https://example.com');
  if (id === 'data_validate') { await page.locator('[data-dc="newrule"]').click(); await page.locator('[data-dc="addrule"]').click(); }
  if (id === 'markdown_to_html') await expect(page.locator('#v-tool')).toContainText('<p>');
  // These do their own job first; what they made is then copied and saved like any other.
  const job = { data_duplicates: 'Remove 1 duplicate row', markdown_toc: 'Insert table of contents', text_shuffle_lines: 'Shuffle again' }[id];
  if (job) { await page.locator('#abar').getByRole('button', { name: job }).click(); if (id !== 'text_shuffle_lines') await expect(page.locator('#b-act')).toHaveText(/^(Download|Save) \.\w+/); }
  if (id === 'math_eval') { await page.locator('#v-tool input').first().fill('2+3'); await page.keyboard.press('Enter'); }
  if (id === 'developer_utilities') await page.locator('#abar').getByRole('button', { name: 'Copy result' }).click(); // opens on Base64 and answers as you type
  if (id === 'units_convert') await page.locator('#tresult [data-pccopy]').first().click();
}

const done = page => page.evaluate(() => window.__done);
for (let part = 0; part < 3; part++) test(`free tools ${part + 1} of 3 open, run, copy and save without a key`, async ({ page, request }) => {
  test.setTimeout(240_000); page.setDefaultTimeout(6000);
  await lockedApp(page, request);
  const refused = [], errors = [];
  page.on('response', r => { if (r.url().includes('/api/') && r.status() === 403) refused.push(new URL(r.url()).pathname); });
  page.on('pageerror', e => errors.push(e.message));
  const problems = [];
  for (const id of FREE.filter((_, i) => i % 3 === part)) {
    refused.length = errors.length = 0;
    await page.evaluate(() => { window.__done = []; });
    try {
      await useTool(page, id);
      if (!['math_eval', 'units_convert', 'developer_utilities'].includes(id)) await expect(page.locator('#b-copy:enabled, #b-dl:enabled, #b-act:enabled').filter({ visible: true }).first()).toBeVisible();
      const names = [];
      for (const b of ['#b-copy', '#b-dl', '#b-act']) {
        const el = page.locator(b); if (!(await el.isVisible()) || (await el.textContent()).trim() === 'Shuffle again') continue;
        await expect(el, `${b} turns on`).toBeEnabled();
        const before = (await done(page)).length; names.push(await el.textContent());
        await el.click();
        const go = page.locator('[data-ok-xgo], #dvdl-go');
        if (/^(Download…|Export )/.test(names.at(-1).trim())) { await expect(go.first()).toBeVisible(); await go.first().click(); }
        await expect.poll(async () => (await done(page)).length, { message: `${b} (${names.at(-1)}) copies or saves` }).toBeGreaterThan(before);
      }
      await expect.poll(async () => (await done(page)).length + (id === 'math_eval' ? 1 : 0), { message: 'nothing was copied or saved' }).toBeGreaterThan(0);
      if (id === 'math_eval') await expect(page.locator('#v-tool')).toContainText('5');
      await expect(page.locator('#v-activate')).toBeHidden();
    } catch (e) { problems.push(`${id}: ${e.message.replace(/\u001b\[\d+m/g, '').split('\n').slice(0, 30).join(' ').slice(0, 1200)}`); if (await page.locator('#sheet.on').count()) await page.keyboard.press('Escape'); }
    if (refused.length) problems.push(`${id}: the API refused ${[...new Set(refused)]}`);
    if (errors.length) problems.push(`${id}: ${errors[0]}`);
  }
  expect(problems).toEqual([]);
});

// The shell takes every drop on the window; a locked one is held for the open free tool, which reads it once.
const drop = (page, files) => page.evaluate(files => {
  window.__held = Object.fromEntries(files.map(([name, text]) => [`held-${name}`, text]));
  window.__listeners['officekit-file-drop-locked']({ payload: { files: files.map(([name, text]) => ({ id: `held-${name}`, name, size_bytes: text.length })) } });
}, files);
const open = (page, id) => expect(async () => { // repeated while the first list of tools is still loading
  await page.evaluate(id => { const b = document.createElement('button'); b.dataset.tool = id; document.querySelector('#v-start').append(b); b.click(); b.remove(); }, id);
  await expect(page.locator('#v-tool')).toBeVisible({ timeout: 800 });
}).toPass();
for (const [id, name, text, shows] of [['data_converter', 'people.csv', CSV, 'Ada'], ['data_profile', 'people.csv', CSV, 'people.csv'], ['markdown_editor', 'notes.md', '# Dropped heading', 'Dropped heading']]) {
  test(`a file dropped on ${id} without a key goes into it`, async ({ page, request }) => {
    await lockedApp(page, request);
    await open(page, id);
    await drop(page, [[name, text]]);
    await expect.poll(() => page.locator('#v-tool').evaluate(v => v.innerText + [...v.querySelectorAll('textarea')].map(t => t.value).join())).toContain(shows);
    expect(await page.evaluate(() => Object.keys(window.__held))).toEqual([]);
    await expect(page.locator('#v-activate')).toBeHidden();
  });
}

test('a file dropped without a key anywhere else asks to activate and is not read', async ({ page, request }) => {
  await lockedApp(page, request);
  await drop(page, [['people.csv', CSV]]);
  await expect(page.locator('#v-activate')).toBeVisible();
  expect(await page.evaluate(() => Object.keys(window.__held))).toEqual(['held-people.csv']);
});

test('a folder dropped without a key asks to activate', async ({ page, request }) => {
  await lockedApp(page, request);
  await open(page, 'data_converter');
  await drop(page, []);
  await expect(page.locator('#v-activate')).toBeVisible();
});

test('the list is exactly the free categories of the real catalogue', async ({ request }) => {
  const { tools } = await (await request.get(`${API}/api/tools/search`, { headers: HEADERS })).json();
  const paid = id => id === 'clipboard_manager' || id === 'global_launcher' || id.startsWith('network_');
  const free = tools.filter(t => ['Calculators', 'Unit Converters', 'Developer & network'].includes(t.category) && !paid(t.id)).map(t => t.id);
  expect([...free, 'qr_generator'].sort()).toEqual([...FREE].sort());
  expect(FREE).toHaveLength(62);
});
