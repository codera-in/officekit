import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';
import { stubNativeLicense } from './license-state.mjs';

// Approved mock update-available-banner (2026-12-02): a closable banner at the top of the work area.
const update = (latest = '9.9.1') => ({
  status: 'ok', update_available: true, current_version: '1.0.0', latest_version: latest,
  release_notes: 'Fixes and improvements.',
});
const upToDate = { status: 'ok', update_available: false, current_version: '1.0.0', latest_version: '1.0.0' };

// Every update check answers with whatever `answer.body` holds at that moment.
async function openApp(page, licence, answer) {
  answer.count = 0;
  await stubNativeLicense(page, licence);
  await routeAuthenticatedApi(page);
  // Registered after the API proxy, so it wins for the update feed.
  await page.route('**/api/system/check-update', route => { answer.count += 1; return route.fulfill({ json: answer.body }); });
  await page.goto('/');
  await waitForAppReady(page);
  await page.waitForFunction(state => officekitLicenseState === state, licence);
}

const banner = page => page.locator('#update-banner');

test('a found update shows the banner with one counted button, and Update… opens the dialog', async ({ page }) => {
  const answer = { body: update() };
  await openApp(page, 'active', answer);
  await page.evaluate(() => checkAppUpdates(false));
  await expect(banner(page)).toBeVisible();
  await expect(page.locator('#update-banner-title')).toHaveText('OfficeKit 9.9.1 is available.');
  await expect(page.locator('#update-banner-detail')).toHaveText('You have 1.0.0. Your data and settings stay.');
  // Button limit: Update… is the only counted button; What's new is a text link and × an icon dismiss.
  await expect(banner(page).locator('button.btn')).toHaveCount(1);
  await expect(banner(page).getByRole('button', { name: "What's new" })).toHaveClass(/ok-text-link/);
  await expect(page.locator('#update-badge-dot')).toBeVisible();
  await page.locator('#update-banner-open').click();
  await expect(page.getByText('OfficeKit 9.9.1 is available', { exact: true })).toBeVisible();
  // The dot on ? means an update is waiting; it stays until the update is installed.
  await expect(page.locator('#update-badge-dot')).toBeVisible();
});

test('× hides the banner for that version only; a newer version brings it back', async ({ page }) => {
  const answer = { body: update('9.9.1') };
  await openApp(page, 'active', answer);
  await page.evaluate(() => checkAppUpdates(false));
  await page.locator('#update-banner-dismiss').click();
  await expect(banner(page)).toBeHidden();
  await page.evaluate(() => checkAppUpdates(false));
  await expect(banner(page)).toBeHidden();
  answer.body = update('9.9.2');
  await page.evaluate(() => checkAppUpdates(false));
  await expect(banner(page)).toBeVisible();
  await expect(page.locator('#update-banner-title')).toHaveText('OfficeKit 9.9.2 is available.');
});

test('no banner while the app is not activated, or when it is up to date', async ({ page }) => {
  const answer = { body: update() };
  await openApp(page, 'locked', answer);
  await page.evaluate(() => checkAppUpdates(false));
  await expect(banner(page)).toBeHidden();
  answer.body = upToDate;
  await page.evaluate(async () => { window.__officekitLicenseState = 'active'; await checkLicenseStatus(); });
  await page.waitForFunction(() => officekitLicenseState === 'active');
  await page.evaluate(() => checkAppUpdates(false));
  await expect(banner(page)).toBeHidden();
});

test('a banner already showing hides when the app locks', async ({ page }) => {
  const answer = { body: update() };
  await openApp(page, 'active', answer);
  await page.evaluate(() => checkAppUpdates(false));
  await expect(banner(page)).toBeVisible();
  await page.evaluate(async () => { window.__officekitLicenseState = 'locked'; await checkLicenseStatus(); });
  await expect(banner(page)).toBeHidden();
});

test('the app checks again on focus only when the last check is over an hour old', async ({ page }) => {
  const answer = { body: update() };
  await openApp(page, 'active', answer);
  // checkAppUpdates stamps officekitLastUpdateCheck synchronously when it starts, so the stamp read right after the
  // focus event shows whether a check began, with no wait for a request that should never come.
  const recent = await page.evaluate(() => {
    const stamp = Date.now();
    officekitLastUpdateCheck = stamp;
    window.dispatchEvent(new Event('focus'));
    return officekitLastUpdateCheck === stamp;
  });
  expect(recent).toBe(true);
  const before = answer.count;
  const stale = await page.evaluate(() => {
    const stamp = Date.now() - 2 * 60 * 60 * 1000;
    officekitLastUpdateCheck = stamp;
    window.dispatchEvent(new Event('focus'));
    return officekitLastUpdateCheck > stamp;
  });
  expect(stale).toBe(true);
  await expect.poll(() => answer.count).toBe(before + 1);
});
