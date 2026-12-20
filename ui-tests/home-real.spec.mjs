import { expect, test } from '@playwright/test';
import { buttonCount, noHorizontalOverflow, openApp, serveCatalogue } from './catalogue-real.mjs';

// Home (owner, 2026-12-20): a new user gets a welcome and tools to star; someone using the app gets favourites, what
// they did last, a slim drop bar, recent tools and this Mac. Everything shown is this Mac's own.
const KEY = 'officekit.records.v1';
const ID = n => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const seed = (page, state) => page.addInitScript(([key, value]) => {
  if (!sessionStorage.getItem('once')) { sessionStorage.setItem('once', '1'); localStorage.setItem(key, value); }
}, [KEY, JSON.stringify({ version: 1, favorites: [], recents: [], savedResults: [], ...state })]);
const heads = page => page.locator('#v-start .sechead h2');
const SAMPLE = /Holiday photos|Q4 board pack|40,00,000|Team sync/;

test('a new user: welcome, the big drop area and six tools to star, with nothing added for them', async ({ page }) => {
  await serveCatalogue(page);
  const problems = await openApp(page);
  await expect(page.locator('#crumbs')).toHaveText('Home');
  await expect(page.locator('#v-start h1')).toHaveText('Welcome to OfficeKit');
  await expect(heads(page)).toHaveText(['Suggested tools to star', 'This Mac']);
  await expect(page.locator('#v-start .home-suggest .tl')).toHaveText([/Merge PDFs/, /Edit PDF/, /Resize/, /Speech to text/, /Storage/]);
  await expect(page.locator('#tray .btn')).toHaveText('Choose files…');
  await expect(page.locator('#actbadge')).toBeHidden();
  expect(await page.evaluate(key => localStorage.getItem(key), KEY)).toBeNull();
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(await noHorizontalOverflow(page)).toBe(true);
  expect(problems).toEqual([]);
});

test('starring suggestions keeps the page still; the next visit is the everyday Home', async ({ page }) => {
  await serveCatalogue(page);
  await openApp(page);
  await page.locator('.home-suggest [data-ok-star="pdf_merge"]').click();
  await expect(page.locator('#v-start h1')).toBeVisible();
  await page.locator('.home-suggest [data-ok-star="image_batch"]').click();
  await expect(page.locator('.home-suggest [data-ok-star="pdf_merge"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator('.ni[data-nav="start"]').click();
  await expect(page.locator('#v-start h1')).toHaveCount(0);
  await expect(heads(page)).toHaveText(['Favorites', 'This Mac']);
  await expect(page.locator('.home-favs .tl')).toHaveCount(2);
  await expect(page.locator('.home-drop#tray')).toBeVisible();
});

test('someone using the app: favourites, the saved result, recent tools; never the prototype\'s samples', async ({ page }) => {
  await seed(page, { favorites: ['pdf_merge', 'loan_emi'], recents: [{ id: ID(1), toolId: 'pdf_split', usedAt: '2026-12-01T10:00:00.000Z' }],
    savedResults: [{ id: ID(2), toolId: 'calculator.loan-emi', title: 'Loan EMI calculation', savedAt: '2026-12-01T10:00:00.000Z', inputs: { principal: 1000 }, result: { monthly_emi: 88.5 } }] });
  await serveCatalogue(page);
  const problems = await openApp(page);
  await expect(heads(page)).toHaveText(['Favorites', 'Pick up where you left off', 'Recent tools', 'This Mac']);
  await expect(page.locator('#home-pick .hp-row')).toHaveText([/Loan EMI calculation.*Monthly payment \$88\.50 · Loan EMI · 1 Dec.*Open/]);
  await expect(page.locator('#v-start')).not.toContainText(SAMPLE);
  expect(await buttonCount(page)).toBe(0);
  expect(await noHorizontalOverflow(page)).toBe(true);
  await page.locator('#v-start [data-nav-fav]').click();
  await expect(page.locator('#v-tools h1')).toHaveText('Favorites');
  await page.locator('.ni[data-nav="start"]').click();
  // A saved result opens in History (Phase E, the prototype's data-home-hist).
  await page.locator(`#home-pick [data-home-hist="${ID(2)}"]`).click();
  await expect(page.locator('#v-history .ok-hdet')).toContainText('Loan EMI calculation');
  expect(problems).toEqual([]);
});

test('a failed run appears on Home with its reason, and Home follows a run that ends while it is open', async ({ page }) => {
  await seed(page, { favorites: ['pdf_merge'] });
  await serveCatalogue(page);
  await openApp(page);
  await expect(page.locator('#home-pick')).toHaveCount(0);
  await page.evaluate(() => { window.__runs = [{ id: 'a', tool: 'pdf_merge', title: 'Merge PDFs', state: 'running', started: new Date().toISOString(), finished: null, output: '', error: '' }]; window.OfficeKitPdfRuns = { list: () => window.__runs }; });
  await expect(page.locator('#home-pick .hp-row')).toHaveText([/Merge PDFs.*Running/]);
  await page.evaluate(() => { window.__runs = [{ ...window.__runs[0], state: 'failed', finished: new Date().toISOString(), error: 'The file <b>is</b> damaged.' }]; });
  await expect(page.locator('#home-pick .hp-row')).toHaveText([/Merge PDFs.*Needs a look · The file <b>is<\/b> damaged\. · Today/]);
});

test('a store that cannot be read is not a new user', async ({ page }) => {
  await page.addInitScript(key => localStorage.setItem(key, '{"version":1,"favorites":"nope"}'), KEY);
  await serveCatalogue(page);
  await openApp(page);
  await expect(page.locator('#v-start h1')).toHaveCount(0);
  await expect(page.locator('.home-drop#tray')).toBeVisible();
});
