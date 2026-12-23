import { expect, test } from '@playwright/test';
import { buttonCount, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// ⌘K and the All tools filter ask the local API, as the old page did (plan 2026-12-19-redesign-phase-c-catalogue, Task C3).
const results = page => page.locator('#presults');
async function palette(page, q) {
  await page.keyboard.press('Meta+k');
  await expect(page.locator('#pal')).toHaveClass(/on/);
  await page.locator('#pin').fill(q);
}

test('⌘K lists the API\'s tools in the API\'s order when no shown name has the word', async ({ page }) => {
  const calls = await serveCatalogue(page, { search: q => (q === 'combine' ? [rec('pdf_split', 'Split PDF', 'PDF & Documents'), rec('pdf_merge', 'Merge PDFs', 'PDF & Documents')] : []) });
  const problems = await openApp(page);
  await palette(page, 'combine');
  await expect(results(page).locator('.res b')).toHaveText(['Split', 'Merge PDFs']);
  expect(calls).toContain('combine');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.keyboard.press('Enter');
  await expect(page.locator('#v-tool')).toBeVisible();
  await expect(page.locator('#crumbs')).toContainText('Split');
  expect(problems).toEqual([]);
});

test('a tool is found by the plain name the window shows, even when the API knows only its full name', async ({ page }) => {
  await serveCatalogue(page, { search: () => [] });
  await openApp(page);
  await palette(page, 'split');
  await expect(results(page).locator('.res b').first()).toHaveText('Split');
});

test('tool search down: the unavailable line with Retry, settings still listed; Retry finds the tools', async ({ page }) => {
  const state = {};
  await serveCatalogue(page, state);
  await openApp(page);
  await expect(page.locator('#nav .ni[data-cat]').first()).toBeAttached();
  state.down = true;
  await palette(page, 'clipboard');
  await expect(results(page)).toContainText('Tool search is unavailable right now. Check that OfficeKit is ready, then try again.');
  await expect(results(page)).toContainText('Clipboard history');
  state.down = false;
  await results(page).locator('[data-ok-retry]').click();
  await expect(results(page).locator('.res b', { hasText: 'Clipboard' }).first()).toBeVisible();
  await expect(results(page)).not.toContainText('Tool search is unavailable');
});

test('a slow answer for an earlier query never replaces a later one', async ({ page }) => {
  await serveCatalogue(page, { delay: q => (q === 'zq' ? 1500 : 0), search: q => [rec(`t_${q}`, `Result for ${q}`, 'PDF & Documents')] });
  await openApp(page);
  await palette(page, 'zq');
  await page.locator('#pin').fill('zqx');
  await expect(results(page).locator('.res b')).toHaveText(['Result for zqx']);
  await page.waitForTimeout(1800);
  await expect(results(page).locator('.res b')).toHaveText(['Result for zqx']);
});

test('no match offers Request this tool, which opens Help & feedback with the request filled in', async ({ page }) => {
  await serveCatalogue(page, { search: () => [] });
  await openApp(page);
  await palette(page, 'zebra stripes');
  await expect(results(page)).toContainText('No matching tools found');
  await results(page).locator('[data-act="psrequest"]').click();
  await expect(page.locator('#sheet')).toHaveClass(/on/);
  await expect(page.locator('#fb-title')).toHaveValue('Request tool: zebra stripes');
});

test('the filter on Tools narrows the open group only; ⌘K is the search that looks everywhere', async ({ page }) => {
  let asked = 0;
  await serveCatalogue(page, { search: () => { asked += 1; return []; } });
  await openApp(page);
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator('#nav [data-cat="PDF"]').click();
  const title = page.locator('#v-tools .nl-wh h1'), group = await title.textContent(), all = await page.locator('#wall .tl').count();
  await page.locator('#ok-tq').fill('merge');
  await expect(page.locator('#wall .tl[data-tool="pdf_merge"]')).toBeVisible();
  await expect(page.locator('#v-tools .nl-wh p')).toHaveText(new RegExp(`^\\d+ of ${all} here · Search all tools$`));
  await expect(title).toHaveText(group); // still the same page, still marked in the list
  await expect(page.locator('#nav [data-cat="PDF"]')).toHaveAttribute('aria-current', 'page');
  await page.locator('#ok-tq').fill('mortgage');
  await expect(page.locator('#wall .tl')).toHaveCount(0);
  expect(asked).toBe(0);
  await page.locator('#wall [data-ok-pal]').click();
  await expect(page.locator('#pin')).toHaveValue('mortgage');
});

test('a name that is a term is shown in plain words, and typing the term still finds it', async ({ page }) => {
  const exif = rec('image_exif_view', 'EXIF Viewer', 'Images');
  await serveCatalogue(page, { tools: [exif], search: () => [] });
  await openApp(page);
  await palette(page, 'exif');
  await expect(results(page)).toContainText('Camera and location details');
  await expect(results(page)).not.toContainText('EXIF Viewer');
});
