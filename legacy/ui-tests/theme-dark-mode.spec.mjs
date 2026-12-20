import { expect, test } from '@playwright/test';
import { setTheme } from './theme-helper.mjs';

test('the ? menu switches Light, Dark and Auto, marks the choice, and Auto follows the system', async ({ page }) => {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await expect(page.locator('#officekit-help-button')).toBeVisible();
  await page.emulateMedia({ colorScheme: 'light' });
  await setTheme(page, 'system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

  await setTheme(page, 'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('oklch(0.195 0.006 270)') // dark --ok-bg (redesign, 2026-12-19);
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ok-accent').trim())).toBe('oklch(64% .19 277)');
  expect(await page.evaluate(() => localStorage.getItem('officekit.theme'))).toBe('dark');

  await setTheme(page, 'light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('oklch(0.988 0.002 270)'); // light --ok-bg
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--ok-accent').trim())).toBe('oklch(51% .22 277)');

  await setTheme(page, 'system');
  await page.locator('#officekit-help-button').click();
  await expect(page.locator('#officekit-help-menu [data-theme-choice="system"]')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => localStorage.getItem('officekit.theme'))).toBeNull();
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await setTheme(page, 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('every registered tool destination opens with the dark app palette', async ({ page }) => {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    return route.continue({
      url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');
  await expect.poll(() => page.evaluate(() => allToolsCache.length)).toBeGreaterThan(40);
  const count = await page.evaluate(() => allToolsCache.length);
  expect(count).toBeGreaterThan(40);
  await setTheme(page, 'dark');

  const failures = await page.evaluate(async () => {
    const results = [];
    for (const tool of allToolsCache) {
      const opened = selectSearchTool(tool.id);
      if (!opened) {
        results.push(`${tool.id}: route did not open`);
        continue;
      }
      const active = [...document.querySelectorAll('#app-main section[id^="tab-"]')]
        .find(section => section.getClientRects().length > 0);
      if (!active) results.push(`${tool.id}: no active app surface`);
    }
    return results;
  });
  expect(failures).toEqual([]);
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('oklch(0.195 0.006 270)') // dark --ok-bg (redesign, 2026-12-19);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('#officekit-topbar')).backdropFilter)).toContain('blur');
  expect(await page.evaluate(() => {
    const surface = document.querySelector('#app-main .bg-white');
    return surface ? getComputedStyle(surface).backgroundColor : null;
  })).not.toBe('rgb(255, 255, 255)');
});
