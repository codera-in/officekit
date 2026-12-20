import { expect, test } from '@playwright/test';
import { stubNativeLicense } from './license-state.mjs';
import { CATALOGUE, buttonCount, openApp, serveCatalogue } from './catalogue-real.mjs';

// All tools and the categories list the real catalogue (plan 2026-12-19-redesign-phase-c-catalogue, Task C1).
const allTools = page => page.locator('#v-tools');

test('All tools lists the catalogue the API sends, not the prototype\'s', async ({ page }) => {
  await serveCatalogue(page);
  const problems = await openApp(page);
  await expect(page.locator('#nav .ni[data-cat]')).toHaveText(['PDF & Documents'.replace(' & Documents', ''), 'Images', 'Audio & Dictation', 'File Utilities', 'Storage & Cleanup', 'System', 'Calculators', 'Unit Converters', 'Developer & network']);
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
