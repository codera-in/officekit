import { expect, test } from '@playwright/test';
const API_ORIGIN = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}`;
const UI_ORIGIN = `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}`;

async function open(page) {
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (!url.pathname.startsWith('/api/')) return route.continue();
    return route.continue({
      url: `${API_ORIGIN}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
}

test('a calculator recalculates as keys are pressed, with no Calculate or Calculate again button', async ({ page }) => {
  await open(page);
  await page.evaluate(() => { switchTab('calculators'); switchCalc('cagr'); });
  const result = page.locator('#calc-cagr-result');
  await expect(result).toContainText('9.86%');
  await expect(page.locator('#calc-cagr-run')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Calculate again' })).toHaveCount(0);

  await page.locator('#calc-cagr-end').fill('20000');
  await expect(result).toContainText('14.87%');

  await page.locator('#calc-cagr-end').fill('');
  await expect(result).toContainText('Fill in every field to see the result.');
  await expect(page.locator('#calc-cagr-result [data-save-calculation]')).toHaveCount(0);

  await page.locator('#calc-cagr-end').fill('16000');
  await expect(result).toContainText('9.86%');
  await expect(page.locator('#calc-form-cagr [data-save-calculation]')).toBeVisible();
});

test('the System overview keeps CPU and memory live without pressing Refresh', async ({ page }) => {
  await open(page);
  let metricsRequests = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/system/metrics') metricsRequests += 1; });
  await page.evaluate(() => switchTab('system'));
  await expect(page.locator('#tab-system')).toHaveAttribute('data-loaded', 'true', { timeout: 8000 });
  const first = metricsRequests;
  await expect.poll(() => metricsRequests, { timeout: 8000 }).toBeGreaterThan(first);
  // The newest trend bar is on the right.
  await expect(page.locator('#system-cpu-trend i').last()).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Refresh|Load|Show)/ })).toHaveCount(0);
});

test('a very large network rate is shown in a short unit', async ({ page }) => {
  await open(page);
  const text = await page.evaluate(() => [officekitFormatRate(9999999, false), officekitFormatRate(512, false), officekitFormatRate(5e10, true), officekitFormatRate(null, false)]);
  expect(text).toEqual(['9.5 MB/s', '512 B/s', '47G', '—']);
});
