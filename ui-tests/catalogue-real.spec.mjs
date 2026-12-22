import { goGroup } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { stubNativeLicense } from './license-state.mjs';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { FOLD } from '../ui/look/catalog.mjs';
import { CATALOGUE, buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Tools shows the real catalogue one group at a time, under the nine groups people see (ui/look/catalog.mjs). Registry
// ids and categories never change; only where a tool shows and what it is called do (owner, 2026-12-21).
const wall = page => page.locator('#wall');
const GROUPS = ['PDF', 'Images', 'Audio & video', 'Files & storage', 'Text & tables', 'Money & numbers', 'Privacy', 'This Mac', 'Developer'];

test('Tools lists the catalogue the API sends, in its groups, not the prototype\'s', async ({ page }) => {
  await serveCatalogue(page);
  const problems = await openApp(page);
  await page.locator('.tbar [data-nav="tools"]').click();
  const shown = await page.locator('#nav [data-cat]').allTextContents();
  expect(shown.length).toBeGreaterThan(4);
  expect(GROUPS.filter(g => shown.includes(g))).toEqual(shown); // this list's order, no other group
  await goGroup(page, 'PDF');
  await expect(wall(page).locator('h1')).toHaveText('PDF');
  await expect(wall(page).locator('.tl')).toHaveCount(3);
  for (const g of shown) {
    await goGroup(page, g);
    // Search-only tools are found by search, not browsed (old officekitBrowsableTools); prototype-only tools are gone.
    for (const id of ['image_converter', 'color_reader', 'window_layouts', 'compound_interest']) await expect(wall(page).locator(`.tl[data-tool="${id}"]`)).toHaveCount(0);
    expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  }
  expect(problems).toEqual([]);
});

test('Audio & Dictation and Video & audio are one group; a tool\'s crumb goes back to its group', async ({ page }) => {
  await serveCatalogue(page, { tools: [...CATALOGUE, rec('media_toolkit', 'Media toolkit', 'Video & audio')] });
  const problems = await openApp(page);
  await goGroup(page, 'Audio & video');
  await expect(wall(page).locator('.tl[data-tool]')).toHaveCount(2);
  await wall(page).locator('.tl[data-tool="media_toolkit"]').click();
  await expect(page.locator('#v-tool')).toBeVisible();
  await page.locator('#crumbs a', { hasText: 'Audio & video' }).click();
  await expect(wall(page).locator('h1')).toHaveText('Audio & video');
  await expect(page.locator('#nav [data-cat="Audio & video"]')).toHaveAttribute('aria-current', 'page');
  expect(problems).toEqual([]);
});

test('a category nobody has grouped yet still shows its tools, after the known groups', async ({ page }) => {
  await serveCatalogue(page, { tools: [...CATALOGUE, rec('sheet_diff', 'Compare sheets', 'Spreadsheets')] });
  const problems = await openApp(page);
  await goGroup(page, 'Spreadsheets');
  expect((await page.locator('#nav [data-cat]').allTextContents()).at(-1)).toBe('Spreadsheets');
  await expect(wall(page).locator('.tl[data-tool="sheet_diff"]')).toBeVisible();
  expect(problems).toEqual([]);
});

// Nothing the real catalogue has may go missing: a tool is on a group's page, or its name opens the page that does its job.
test('every tool of the real catalogue is on a group page, or opens the page it folded into', async ({ page }) => {
  await routeAuthenticatedApi(page);
  await page.route('**/api/system/**', route => route.fulfill({ status: 503, json: { detail: 'off' } }));
  await page.route('**/api/storage-scans/latest', route => route.fulfill({ status: 404, json: {} }));
  await openApp(page);
  await page.locator('.tbar [data-nav="tools"]').click();
  const browsed = await page.evaluate(async () => (await OfficeKitApi.json('/api/tools/search?q=')).tools.filter(t => !t.search_only).map(t => t.id).sort());
  expect(browsed.length).toBeGreaterThan(50);
  await expect(page.locator('#nav [data-cat]')).toHaveText(GROUPS);
  const shown = new Set();
  for (const g of GROUPS) {
    await goGroup(page, g);
    for (const id of await wall(page).locator('.tl[data-tool]').evaluateAll(els => els.map(e => e.dataset.tool))) shown.add(id);
  }
  expect(browsed.filter(id => !shown.has(id) && !(FOLD[id] && shown.has(FOLD[id])))).toEqual([]);
});

test('API down at launch: loading, then the failure line, then the list once the API answers', async ({ page }) => {
  const state = { down: true };
  await serveCatalogue(page, state);
  const problems = await openApp(page);
  await expect(page.locator('#nav .ni[data-cat]')).toHaveCount(0);
  await page.locator('.ni[data-nav="tools"]').click();
  await expect(page.locator('#v-tools')).toContainText('The tool catalog could not be loaded. Check that OfficeKit is ready, then try again.');
  await expect(wall(page).locator('.tl')).toHaveCount(0);
  state.down = false;
  await expect(wall(page).locator('.tl[data-tool="pdf_merge"]')).toBeVisible({ timeout: 6000 });
  expect(await page.locator('#nav [data-cat]').count()).toBeGreaterThan(4);
  expect(problems).toEqual([]);
});

test('free and paid follow the licence rule: a locked Mac opens a calculator and gates a PDF tool', async ({ page }) => {
  await stubNativeLicense(page, 'locked');
  await serveCatalogue(page, { tools: [...CATALOGUE.slice(0, 3), { ...CATALOGUE[3], category: 'Calculators' }] });
  await openApp(page);
  await goGroup(page, 'Money & numbers');
  await expect(wall(page).locator('.nl-wh p')).toHaveCount(0);
  await expect(wall(page).locator('.lk')).toHaveCount(0);
  await goGroup(page, 'PDF');
  await expect(wall(page).locator('.nl-wh p')).toHaveText('These need a key. Open any to look.');
});
