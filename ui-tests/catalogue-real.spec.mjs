import { expect, test } from '@playwright/test';
import { stubNativeLicense } from './license-state.mjs';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { CATALOGUE, buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// All tools and the categories list the real catalogue (plan 2026-12-19-redesign-phase-c-catalogue, Task C1).
const allTools = page => page.locator('#v-tools');

test('All tools lists the catalogue the API sends, not the prototype\'s', async ({ page }) => {
  await serveCatalogue(page);
  const problems = await openApp(page);
  await expect(page.locator('#nav .ni[data-cat]')).toHaveText(['PDF', 'Images', 'Audio & video', 'File utilities', 'Storage & cleanup', 'System', 'Calculators', 'Unit converters', 'Developer & network']);
  await page.locator('.ni[data-nav="tools"]').click();
  const browsed = CATALOGUE.filter(t => !t.search_only).length;
  await expect(allTools(page).locator('.pagehead p')).toHaveText(`${browsed} tools · everything runs on this Mac`);
  await expect(allTools(page)).toContainText('Merge PDFs');
  // Search-only tools are found by search, not browsed (old officekitBrowsableTools); prototype-only tools are gone.
  await expect(allTools(page)).not.toContainText('Image converter');
  for (const sample of ['Color Reader', 'Window Layouts', 'Compound interest']) await expect(allTools(page)).not.toContainText(sample);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('a tool listed in a second category shows in both', async ({ page }) => {
  await serveCatalogue(page);
  await openApp(page);
  await page.locator('#nav .ni[data-cat="Developer & network"]').click();
  await expect(page.locator('#v-group .tl[data-tool="folder_compare"]')).toBeVisible();
  await expect(page.locator('#v-group .tl[data-tool="network_diagnostics"]')).toBeVisible();
  await page.locator('#nav .ni[data-cat="File Utilities"]').click();
  await expect(page.locator('#v-group .tl[data-tool="folder_compare"]')).toBeVisible();
});

// Display grouping only (owner, 2026-12-20): two registry categories show as one sidebar and All tools group; tool
// ids and registry categories are unchanged.
test('Audio & Dictation and Video & audio are one group, Audio & video', async ({ page }) => {
  await serveCatalogue(page, { tools: [...CATALOGUE, rec('media_toolkit', 'Media toolkit', 'Video & audio')] });
  const problems = await openApp(page);
  await expect(page.locator('#nav .ni[data-cat="Audio & video"]')).toHaveText('Audio & video');
  await expect(page.locator('#nav .ni[data-cat="Audio & Dictation"], #nav .ni[data-cat="Video & audio"]')).toHaveCount(0);
  await page.locator('#nav .ni[data-cat="Audio & video"]').click();
  await expect(page.locator('#v-group h1')).toHaveText('Audio & video');
  await expect(page.locator('#v-group .tl[data-tool]')).toHaveCount(2);
  await page.locator('.ni[data-nav="tools"]').click();
  await expect(allTools(page).locator('.ok-sec[data-ok-cat="Audio & video"] .tl[data-tool]')).toHaveCount(2);
  // A tool page's category crumb and the current sidebar item are the group.
  await allTools(page).locator('.tl[data-tool="media_toolkit"]').click();
  await expect(page.locator('#nav .ni[data-cat="Audio & video"]')).toHaveAttribute('aria-current', 'page');
  await page.locator('#crumbs a[data-crumb="cat:Audio & video"]').click();
  await expect(page.locator('#v-group h1')).toHaveText('Audio & video');
  expect(problems).toEqual([]);
});

// Starred tools in the record store, so Start shows them under Your tools.
const favourites = (page, ids) => page.addInitScript(list => {
  localStorage.setItem('officekit.records.v1', JSON.stringify({ version: 1, favorites: list, recents: [], savedResults: [] }));
  localStorage.setItem('officekit.favorites.seeded.v1', '1');
}, ids);

// Polish (owner, 2026-12-20): category names in sentence case wherever they show; data-cat keeps the registry name.
test('category names show in sentence case in the sidebar, All tools, a group, crumbs, Your tools and ⌘K', async ({ page }) => {
  await serveCatalogue(page);
  await favourites(page, ['pdf_merge', 'storage_analyzer']);
  const problems = await openApp(page);
  await expect(page.locator('#v-start .task[data-tool="storage_analyzer"] span:not(.well)')).toHaveText('Storage & cleanup');
  await page.locator('.ni[data-nav="tools"]').click();
  await expect(allTools(page).locator('.ok-sec[data-ok-cat="PDF & Documents"] .gh')).toContainText('PDF & documents');
  await page.locator('#nav .ni[data-cat="File Utilities"]').click();
  await expect(page.locator('#v-group h1')).toHaveText('File utilities');
  await expect(page.locator('#crumbs')).toContainText('File utilities');
  await page.locator('#v-group .tl[data-tool="folder_compare"]').click();
  await expect(page.locator('#crumbs a[data-crumb="cat:File Utilities"]')).toHaveText('File utilities');
  await page.keyboard.press('Meta+k');
  await expect(page.locator('#pal')).toHaveClass(/on/);
  await page.locator('#pin').fill('storage');
  await expect(page.locator('#pal .res .g', { hasText: 'Storage & cleanup' })).not.toHaveCount(0);
  await expect(page.locator('#pal')).not.toContainText('Storage & Cleanup');
  expect(problems).toEqual([]);
});

// Your tools: the icon sits in the middle of its tile; an image tool shows an image icon, not a zip file.
test('Your tools icons are centred in their tiles, and Resize, convert & compress shows an image icon', async ({ page }) => {
  await serveCatalogue(page);
  await favourites(page, ['image_batch', 'pdf_merge']);
  await openApp(page);
  const well = page.locator('#v-start .task[data-tool="image_batch"] .well');
  const [box, icon] = await Promise.all([well.boundingBox(), well.locator('svg').boundingBox()]);
  expect(Math.abs((icon.y + icon.height / 2) - (box.y + box.height / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs((icon.x + icon.width / 2) - (box.x + box.width / 2))).toBeLessThanOrEqual(1);
  const drawn = await well.locator('svg').innerHTML();
  await page.locator('.ni[data-nav="tools"]').click();
  const imageIcon = await page.locator('#nav .ni[data-cat="Images"] svg').innerHTML();
  expect(drawn).toBe(imageIcon);
});

test('a category the prototype never had still shows its tools, after the known groups', async ({ page }) => {
  // A new registry category, and one a tool reaches only through also_in.
  await serveCatalogue(page, { tools: [...CATALOGUE, rec('sheet_diff', 'Compare sheets', 'Spreadsheets'), rec('pdf_notes', 'PDF notes', 'PDF & Documents', { also_in: ['Notes'] })] });
  const problems = await openApp(page);
  const names = await page.locator('#nav .ni[data-cat]').allTextContents();
  expect(names.slice(-2)).toEqual(['Spreadsheets', 'Notes']);
  await page.locator('#nav .ni[data-cat="Spreadsheets"]').click();
  await expect(page.locator('#v-group .tl[data-tool="sheet_diff"]')).toBeVisible();
  await page.locator('#nav .ni[data-cat="Notes"]').click();
  await expect(page.locator('#v-group .tl[data-tool="pdf_notes"]')).toBeVisible();
  await page.locator('.ni[data-nav="tools"]').click();
  await expect(allTools(page).locator('.ok-sec[data-ok-cat="Spreadsheets"] .tl[data-tool="sheet_diff"]')).toHaveCount(1);
  expect(problems).toEqual([]);
});

// Every tool the real catalogue browses is listed under some sidebar group and under some All tools section.
test('every browsed tool of the real catalogue is under a sidebar group and an All tools section', async ({ page }) => {
  await routeAuthenticatedApi(page);
  await page.route('**/api/system/**', route => route.fulfill({ status: 503, json: { detail: 'off' } }));
  await page.route('**/api/storage-scans/latest', route => route.fulfill({ status: 404, json: {} }));
  await openApp(page);
  const browsed = await page.evaluate(async () => (await OfficeKitApi.json('/api/tools/search?q=')).tools.filter(t => !t.search_only).map(t => t.id).sort());
  expect(browsed.length).toBeGreaterThan(50);
  await expect(page.locator('#nav .ni[data-cat]').first()).toBeVisible();
  const inSidebar = new Set();
  for (const item of await page.locator('#nav .ni[data-cat]').all()) {
    await item.click();
    for (const id of await page.locator('#v-group .tl[data-tool]').evaluateAll(els => els.map(e => e.dataset.tool))) inSidebar.add(id);
  }
  expect([...inSidebar].sort()).toEqual(browsed);
  await page.locator('.ni[data-nav="tools"]').click();
  const inAll = await page.locator('#v-tools .ok-sec[data-ok-cat] .tl[data-tool]').evaluateAll(els => [...new Set(els.map(e => e.dataset.tool))].sort());
  expect(inAll).toEqual(browsed);
});

test('API down at launch: loading, then the failure line, then the list once the API answers', async ({ page }) => {
  const state = { down: true };
  await serveCatalogue(page, state);
  const problems = await openApp(page);
  await expect(page.locator('#nav .ni[data-cat]')).toHaveCount(0);
  await page.locator('.ni[data-nav="tools"]').click();
  await expect(allTools(page).locator('.pagehead p')).toHaveText('The tool catalog could not be loaded. Check that OfficeKit is ready, then try again.');
  await expect(allTools(page).locator('.tl')).toHaveCount(0);
  state.down = false;
  await expect(allTools(page).locator('.tl[data-tool="pdf_merge"]')).toBeVisible({ timeout: 6000 });
  await expect(page.locator('#nav .ni[data-cat]')).toHaveCount(9);
  expect(problems).toEqual([]);
});

test('free and paid follow the licence rule: a locked Mac opens a calculator and gates a PDF tool', async ({ page }) => {
  await stubNativeLicense(page, 'locked');
  await serveCatalogue(page, { tools: [...CATALOGUE.slice(0, 3), { ...CATALOGUE[3], category: 'Calculators' }] });
  await openApp(page);
  await page.locator('#nav .ni[data-cat="Calculators"]').click();
  await expect(page.locator('#v-group .pagehead p')).toHaveText('Free in every version.');
  await page.locator('#nav .ni[data-cat="PDF & Documents"]').click();
  await expect(page.locator('#v-group .pagehead p')).toHaveText('Part of the full version. Open any tool to look around.');
});
