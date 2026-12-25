import { expect, test } from '@playwright/test';
import { startSettings } from './settings-stub.mjs';

// A tool the launcher or Finder asks for while OfficeKit is still starting opens, and stays open (main #85 and #86 in the
// old window): the licence answer, the catalogue, the first-run intro and setup must not replace it.
const ask = (page, toolId) => page.evaluate(id => window.__listeners['launcher-open-tool'].forEach(f => f({ payload: { toolId: id } })), toolId);
const open = page => expect(page.locator('#v-tool h1, #crumbs').filter({ hasText: 'Loan payments' }).first()).toBeVisible();

test('a tool asked for before the catalogue answers opens when it does', async ({ page }) => {
  let release; const held = new Promise(r => { release = r; });
  let answered = false;
  await startSettings(page, { api: { '/api/tools/search**': async route => { await held; answered = true; await route.fallback(); } } });
  await ask(page, 'loan_emi');
  await page.waitForTimeout(300);
  await expect(page.getByText('That tool is not available in this build.')).toHaveCount(0);
  expect(answered).toBe(false);
  release();
  await expect.poll(() => answered).toBe(true);
  await page.waitForTimeout(500);
  await open(page);
});

test('a tool asked for while the licence is still being checked stays open when it turns active', async ({ page }) => {
  await startSettings(page, { lic: 'checking' });
  await ask(page, 'loan_emi');
  await open(page);
  await page.evaluate(() => { window.__lic = 'active'; });
  await page.waitForTimeout(2500);
  await open(page);
});
