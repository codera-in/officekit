import { expect, test } from '@playwright/test';

const API = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;

// Holds the matching API routes until release() is called.
async function openWithHeld(page, held) {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === held) await gate;
    await route.continue({ url: `${API}${url.pathname}${url.search}`, headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` } });
  });
  await page.goto('/');
  return release;
}

test('the at-a-glance row does not move the tools when its numbers arrive', async ({ page }) => {
  const release = await openWithHeld(page, '/api/system/metrics');
  const tile = page.locator('#tool-gallery-results [data-open-tool="loan_emi"]');
  await expect(tile).toBeVisible();
  await expect(page.locator('[data-glance-id="storage"]')).toContainText('—');
  const before = (await tile.boundingBox()).y;
  release();
  await expect(page.locator('[data-glance-id="storage"]')).toContainText('used');
  expect((await tile.boundingBox()).y).toBe(before);
});

test('a tool opened while the app is starting opens once it is ready', async ({ page }) => {
  const release = await openWithHeld(page, '/api/release');
  await page.evaluate(() => { selectSearchTool('loan_emi'); });
  await expect(page.locator('#tab-calculators')).toBeHidden();
  release();
  await expect(page.locator('#calc-form-emi')).toBeVisible();
});

test('a tool opened while the app is starting opens after the first-run tour closes', async ({ page }) => {
  await page.addInitScript(() => { window.OFFICEKIT_ENABLE_AUTO_TOUR = true; });
  const release = await openWithHeld(page, '/api/release');
  await page.evaluate(() => { selectSearchTool('loan_emi'); });
  // Longer than the tour's start delay: it must not start until the app is ready.
  await page.waitForTimeout(800);
  await expect(page.locator('#officekit-tour-modal')).toBeHidden();
  release();
  await expect(page.locator('#officekit-tour-modal')).toBeVisible();
  await page.locator('#officekit-tour-close').click();
  await expect(page.locator('#officekit-tour-modal')).toBeHidden();
  await expect(page.locator('#calc-form-emi')).toBeVisible();
});

test('a tool opened while the app is starting waits for first-run setup and then the tour', async ({ page }) => {
  await page.addInitScript(() => { window.OFFICEKIT_ENABLE_AUTO_TOUR = true; });
  const release = await openWithHeld(page, '/api/release');
  await page.evaluate(() => { selectSearchTool('loan_emi'); return window.officekitSetup.open(); });
  release();
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');
  await expect(page.locator('#calc-form-emi')).toBeHidden();
  await page.evaluate(() => window.officekitSetup.close());
  await expect(page.locator('#officekit-tour-modal')).toBeVisible();
  await page.locator('#officekit-tour-close').click();
  await expect(page.locator('#calc-form-emi')).toBeVisible();
});
