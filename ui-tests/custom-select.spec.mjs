import { expect, test } from '@playwright/test';
import { setTheme } from './theme-helper.mjs';

async function authorizeApi(page) {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
}

test('native select controls use daisyUI styles and retain normal selection behavior', async ({ page }) => {
  await authorizeApi(page);
  await page.goto('/');
  // The ZIP tool's mode is a segmented control now (UI item 19); the Media Toolkit's kind is a plain select to check.
  await page.evaluate(() => selectSearchTool('media_toolkit'));
  const select = page.locator('#media-toolkit-kind');
  await expect(select).toBeVisible();
  await expect(select).toHaveClass(/\bselect\b/);
  const values = await select.locator('option:not([disabled])').evaluateAll(options => options.map(option => option.value));
  expect(values.length).toBeGreaterThan(1);
  await select.selectOption(values[1]);
  await expect(select).toHaveValue(values[1]);
  await select.selectOption(values[0]);
  await expect(select).toHaveValue(values[0]);
});

test('native select styling follows the active dark theme', async ({ page }) => {
  await authorizeApi(page);
  await page.goto('/');
  await setTheme(page, 'dark');
  await page.evaluate(() => selectSearchTool('media_toolkit'));
  const select = page.locator('#media-toolkit-kind');
  await expect(select).toBeVisible();
  await expect(select).toHaveClass(/\bselect\b/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});
