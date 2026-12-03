import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';
import { stubNativeLicense } from './license-state.mjs';


test('license screen offers checkout and opens the existing activation dialog', async ({ page }) => {
  await stubNativeLicense(page, 'locked');
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://127.0.0.1:19874') return route.abort();
    if (!url.pathname.startsWith('/api/')) return route.continue();
    return route.continue({
      url: `http://127.0.0.1:19873${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
  await page.goto('/');

  await page.evaluate(() => switchTab('pricing'));
  await expect(page.getByRole('heading', { name: 'Your OfficeKit license' })).toBeVisible();
  await expect(page.getByText('Buy a license on officekit.app, or activate a key you already have.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Buy now' })).toBeVisible();
  // Screen button budget: at most three visible buttons on the licence page (AGENTS.md Button Limit).
  expect(await page.locator('#tab-pricing button:visible').count()).toBeLessThanOrEqual(3);

  await page.getByRole('button', { name: 'Activate a license key' }).click();
  await expect(page.getByRole('dialog', { name: 'Activate OfficeKit' })).toBeVisible();
});

test('Buy now asks the native shell to open the checkout page', async ({ page }) => {
  await stubNativeLicense(page, 'locked');
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await waitForAppReady(page);

  await page.evaluate(() => switchTab('pricing'));
  const buyNow = page.getByRole('button', { name: 'Buy now' });
  await expect(buyNow).toBeVisible();
  await buyNow.click();
  expect(await page.evaluate(() => window.__officekitInvokeLog)).toContain('open_checkout_page');
  // The command succeeded: no "Couldn't open your browser" toast.
  await expect(page.locator('#app-feedback-toast')).toBeHidden();
});

test('the Activate dialog and the locked notice link to checkout without navigating', async ({ page }) => {
  await stubNativeLicense(page, 'locked');
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await waitForAppReady(page);
  const checkoutCalls = () => page.evaluate(() => window.__officekitInvokeLog.filter(command => command === 'open_checkout_page').length);
  const hashBefore = await page.evaluate(() => location.hash);

  await page.locator('#license-lock-notice').getByRole('link', { name: 'Buy now' }).click();
  expect(await checkoutCalls()).toBe(1);
  expect(await page.evaluate(() => location.hash)).toBe(hashBefore);

  await page.evaluate(() => openLicenseModal());
  const dialog = page.getByRole('dialog', { name: 'Activate OfficeKit' });
  await expect(dialog.getByText('No license key yet?')).toBeVisible();
  await dialog.getByRole('link', { name: 'Buy now' }).click();
  expect(await checkoutCalls()).toBe(2);
  await expect(page.locator('#app-feedback-toast')).toBeHidden();
  await expect(dialog).toBeVisible();
  expect(await dialog.locator('button:visible').count()).toBe(3);
});

test('an activated app shows no Buy entries', async ({ page }) => {
  await stubNativeLicense(page, 'active');
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await waitForAppReady(page);
  await page.evaluate(() => switchTab('pricing'));
  await expect(page.locator('#license-buy-now')).toBeHidden();
  await expect(page.locator('#license-modal-buy')).toBeHidden();
});
