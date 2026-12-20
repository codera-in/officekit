import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Editors against the real local API (plan 2026-12-20-redesign-phase-d2b-editors, Task D2b-5): a CSV goes to Excel and
// back, a CSV is cleaned and explored, a Markdown draft is saved and opened again, and a clip and a snippet round-trip.
const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const AUTH = { authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` };
const TOOLS = [rec('markdown_editor', 'Markdown editor', 'Developer & network'), rec('data_converter', 'Spreadsheet & Data Converter', 'Developer & network'),
  rec('clipboard_manager', 'Clipboard & Snippets Studio', 'Developer & network')];
const CSV = 'name,city,amount\nAda,London,10\nBo,Leeds,\n';
const open = async (page, id) => {
  await serveCatalogue(page, { tools: TOOLS });
  const problems = await openApp(page);
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator(`#v-tools .tl[data-tool="${id}"]`).first().click();
  await expect(page.locator('#v-tool')).toBeVisible();
  return problems;
};
const download = async (page, click) => { const d = page.waitForEvent('download'); await click(); const got = await d; return { name: got.suggestedFilename(), bytes: await readFile(await got.path()) }; };

test('Convert: a small CSV goes to Excel and the workbook comes back as the same CSV', async ({ page }) => {
  const problems = await open(page, 'data_converter');
  await page.locator('#dc-in').fill(CSV);
  await page.locator('[data-dcsel="to"]').selectOption('Excel');
  await expect(page.locator('#dc-prev')).toContainText('Excel workbook');
  const xlsx = await download(page, () => page.locator('#b-act').click());
  expect(xlsx.name).toBe('converted.xlsx');
  expect(xlsx.bytes.subarray(0, 2).toString()).toBe('PK');
  const fc = page.waitForEvent('filechooser');
  await page.locator('[data-dc="choose"]').click();
  await (await fc).setFiles({ name: 'converted.xlsx', mimeType: 'application/octet-stream', buffer: xlsx.bytes });
  await expect(page.locator('#dc-det')).toHaveText('XLSX file');
  await page.locator('[data-dcsel="to"]').selectOption('CSV');
  await expect(page.locator('#dc-prev table tbody tr')).toHaveCount(2);
  const csv = await download(page, () => page.locator('#b-act').click());
  expect(csv.name).toBe('converted.csv');
  expect(csv.bytes.toString('utf8').replace(/\r\n/g, '\n').replace(/^\uFEFF/, '')).toMatch(/^name,city,amount\nAda,London,10(\.0)?\nBo,Leeds,\n?$/);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('Clean & explore: a small CSV opens as a table, a step trims a column and the profile describes it', async ({ page }) => {
  const problems = await open(page, 'data_converter');
  await page.locator('#dc-in').fill('name,city,amount\nAda,  London ,10\nBo,Leeds,\n');
  await page.locator('[data-dc-mode="Clean & explore"]').click();
  await expect(page.locator('#dc-grid tbody tr')).toHaveCount(2);
  await expect(page.locator('#status')).toHaveText('Opened. The original file is never changed.');
  await page.locator('[data-dc-menu="city"]').click();
  await page.locator('[data-dc-op="trim"]').click();
  await expect(page.locator('.dc-steps li')).toContainText('1. Trim spaces · city');
  await expect(page.locator('#dc-grid tbody tr').first()).toContainText('London');
  await expect.poll(() => page.locator('#dc-grid tbody tr').first().locator('td').evaluateAll(t => t.map(x => x.textContent))).toContain('London');
  await page.locator('[data-dc-tab="profile"]').click();
  await expect(page.locator('.dc-wb table tbody tr')).toHaveCount(3);
  await expect(page.locator('.dc-wb table tbody')).toContainText('amount');
  expect(problems).toEqual([]);
});

test('Markdown: the preview and outline are the API\'s; Save .md keeps the draft and opening it again shows it saved', async ({ page, request }) => {
  const md = '# Notes\n\nSee [site](https://example.com).\n\n## Next\n\nMore.\n';
  const r = await request.post(`${API}/api/developer/markdown-renderings`, { data: { markdown: md }, headers: AUTH });
  expect(r.status()).toBe(200);
  const api = await r.json();
  const problems = await open(page, 'markdown_editor');
  await page.locator('#dvm-in').fill(md);
  await expect(page.locator('#dvm-out .dv-md h1')).toHaveText('Notes');
  await expect(page.locator('#dvm-fbar .dv-dot')).toHaveCount(1);
  await page.locator('[data-dvm-pane="HTML"]').click();
  await expect(page.locator('#dvm-html-out')).toHaveText(api.html);
  await page.locator('[data-dvm-pane="Outline"]').click();
  await expect(page.locator('#dvm-out [data-dvm-line]')).toHaveCount(api.outline.length);
  await page.locator('#dvm-in').evaluate(a => a.setSelectionRange(8, 8));
  await page.locator('#dvm-toc').click();
  await expect(page.locator('#dvm-in')).toHaveValue(/\[Next\]\(#next\)/);
  const draft = await page.locator('#dvm-in').inputValue();
  const file = await download(page, () => page.locator('#b-act').click());
  expect(file.name).toBe('Untitled.md');
  expect(file.bytes.toString('utf8')).toBe(draft);
  await expect(page.locator('#dvm-fbar .dv-dot')).toHaveCount(0);
  await page.locator('#dvm-in').fill('scratch');
  const fc = page.waitForEvent('filechooser');
  await page.locator('#dvm-fbar [data-dvm="open"]').click();
  await (await fc).setFiles({ name: 'Untitled.md', mimeType: 'text/markdown', buffer: file.bytes });
  await page.locator('#dvm-yes').click();
  await expect(page.locator('#dvm-in')).toHaveValue(draft);
  await expect(page.locator('#dvm-fbar .dv-dot')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Clipboard: a clip in the store is listed and pinned; a snippet saved in the form is in the store and can be removed', async ({ page, request }) => {
  const text = `ui-test clip ${Date.now()}`;
  const made = await request.post(`${API}/api/clipboard/clips`, { data: { text_content: text, source_app: 'Notes' }, headers: AUTH });
  expect(made.status()).toBe(200);
  const problems = await open(page, 'clipboard_manager');
  await page.locator('#pg-cq').fill(text);
  await expect(page.locator('#pg-clist .pg-crow')).toHaveCount(1);
  await expect(page.locator('#pg-insp .pg-ita')).toHaveValue(text);
  await page.locator('#pg-insp [data-pgpin]').click();
  await expect(page.locator('#pg-clist .pg-pin')).toHaveCount(1);
  // One search box serves both lists, as in 1.0.190.
  await page.locator('#pg-cq').fill('');
  await page.locator('[data-ttab="Snippets"]').click();
  await page.locator('.pg-chead [data-pgm2="new"]').click();
  const title = `Sig ${Date.now()}`;
  await page.locator('#sf-title').fill(title);
  await page.locator('#sf-body').fill('Best, {{name}}');
  await page.locator('#sheet [data-cksave]').click();
  await expect(page.locator('#pg-clist')).toContainText(title);
  const list = await (await request.get(`${API}/api/clipboard/snippets`, { headers: AUTH })).json();
  const snip = list.snippets.find(s => s.title === title);
  expect(snip).toMatchObject({ content: 'Best, {{name}}', folder_id: 'default' });
  await page.locator(`#pg-clist [data-pgsrm="${snip.id}"]`).click();
  await page.locator('#sheet [data-pgdo]').click();
  await expect(page.locator('#pg-clist')).not.toContainText(title);
  expect(problems.join('\n')).not.toContain(text);
});
