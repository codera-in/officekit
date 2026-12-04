import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';

let calls;

test.beforeEach(async ({ context, page }) => {
  calls = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:19874') {
      await route.abort();
    } else if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/calculator/compound-interest') calls.push(route.request().postDataJSON());
      const response = await route.fetch({
        url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
        headers: {
          ...route.request().headers(),
          authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}`,
          origin: 'tauri://localhost',
        },
      });
      await route.fulfill({ response });
    } else {
      await route.continue();
    }
  });
  await page.goto('/');
  await page.locator('[data-sidebar-tab="tools"]').click();
  const card = page.locator('#tool-gallery-results article').filter({
    has: page.locator('[data-open-tool="compound_interest"]'),
  });
  await card.locator('[data-open-tool]').click();
});

test('compound growth exposes the selected frequency, assumptions and fractional history', async ({ page }, testInfo) => {
  await page.locator('#ci-principal').fill('1000');
  await page.locator('#ci-rate').fill('12');
  await page.locator('#ci-years').fill('1.1');
  await page.locator('#ci-monthly').fill('100');
  await page.locator('#ci-frequency').selectOption('4');
  await page.locator('#calc-form-compound [data-calc-run]').dispatchEvent('click');

  // Results are live, so filling the fields one by one can send earlier requests; the last one carries every input.
  await expect.poll(() => calls.at(-1)?.compound_freq).toBe(4);
  expect(calls.at(-1)).toEqual({
    principal: 1000,
    annual_rate: 12,
    years: 1.1,
    monthly_contribution: 100,
    compound_freq: 4,
  });
  await expect(page.locator('#ci-result')).toContainText('$2,521.72');
  await expect(page.locator('#ci-result')).toContainText('$2,300.00');
  await expect(page.locator('#ci-result')).toContainText('$221.72');
  await expect(page.locator('#ci-result [data-compound-assumptions]')).toContainText('Quarterly');
  await expect(page.locator('#ci-result [data-compound-assumptions]')).toContainText('month-end');
  await expect(page.locator('#ci-result [data-compound-assumptions]')).toContainText('interest only');
  await page.locator('#ci-result details summary').click();
  await expect(page.locator('#ci-result [data-growth-history] tbody tr')).toHaveCount(2);
  await expect(page.locator('#ci-result [data-growth-history] tbody tr').last()).toContainText('1.1');
  await expect(page.locator('#ci-result [data-growth-history] tbody tr').last()).toContainText('$2,521.72');
  const historyTable = page.locator('#ci-result [data-growth-history]');
  expect(await historyTable.evaluate(table => table.scrollWidth <= table.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('compound-growth-result.png'), fullPage: true });
});

test('compound growth enforces visible API bounds and offers Copy only', async ({ page }) => {
  await expect(page.locator('#ci-principal')).toHaveAttribute('max', '1000000000000');
  await expect(page.locator('#ci-rate')).toHaveAttribute('min', '-100');
  await expect(page.locator('#ci-rate')).toHaveAttribute('max', '1000');
  await expect(page.locator('#ci-years')).toHaveAttribute('max', '100');
  await expect(page.locator('#ci-monthly')).toHaveAttribute('max', '1000000000000');

  await page.locator('#ci-principal').fill('1000');
  await page.locator('#ci-rate').fill('-100');
  await page.locator('#ci-years').fill('1.1');
  await page.locator('#ci-monthly').fill('100');
  await page.locator('#ci-frequency').selectOption('4');
  // Let the live runs for the earlier edits finish, then check the out-of-range rate is refused before any request.
  await page.waitForTimeout(800);
  calls.length = 0;
  await page.locator('#calc-form-compound [data-calc-run]').dispatchEvent('click');
  expect(calls).toHaveLength(0);
  await expect(page.locator('#ci-rate')).toBeFocused();

  await page.locator('#ci-rate').fill('12');
  await expect.poll(() => calls.at(-1)?.annual_rate).toBe(12);
  // One answer, no file: Copy is the only action, so there is no Save result or Download (UI item 7).
  await expect(page.locator('#ci-result').getByRole('button', { name: 'Copy', exact: true })).toHaveCount(1);
  await expect(page.locator('#ci-result [data-save-calculation], #ci-result [data-export-calculation]')).toHaveCount(0);
});
