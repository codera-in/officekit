import { expect, test } from '@playwright/test';

async function routeApi(context, observed = []) {
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_UI_PORT || '19874'}`) {
      await route.abort();
    } else if (url.pathname.startsWith('/api/')) {
      observed.push(url.pathname);
      await route.continue({
        url: `http://127.0.0.1:${process.env.OFFICEKIT_UI_TEST_API_PORT || '19873'}${url.pathname}${url.search}`,
        headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
      });
    } else {
      await route.continue();
    }
  });
}

test('navigation requested right after load opens its tool without waiting on any startup scope check', async ({ context, page }) => {
  await routeApi(context);
  await page.goto('/');
  expect(await page.evaluate(() => openPdfTool('merge'))).toBe(true);
  await expect(page.locator('#tab-pdf')).toBeVisible();
  await expect(page.locator('#pdf-task-title')).toHaveText('Merge PDFs');
});

test('the merged Activity destination opens from the sidebar', async ({ context, page }) => {
  await routeApi(context);
  await page.goto('/');
  await page.locator('[data-sidebar-tab="favorites"]').click();
  await page.locator('[data-sidebar-tab="activity"]').click();
  await expect(page.locator('#tab-activity')).toBeVisible();
  await expect(page.locator('[data-sidebar-tab="activity"]')).toHaveAttribute('aria-current', 'page');
});

// The release-profile check is kept on purpose (PR #146, "keeping the release-profile gating"; DESIGN_SYSTEM.md 1.9.18),
// so startup may read /api/release, but a build whose profile is not private-beta shows no private-beta marker.
test('startup reads the release profile and shows no private-beta marker outside a private-beta build', async ({ context, page }) => {
  const observed = [];
  await routeApi(context, observed);
  await page.goto('/');
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');
  expect(observed).toContain('/api/release');
  await expect.poll(() => page.evaluate(() => officekitReleaseProfileState)).toBe('ready');
  expect(await page.evaluate(() => officekitReleaseProfile.profile)).not.toBe('private-beta');
  await expect(page.locator('#release-profile-badge')).toBeHidden();
  await expect(page).not.toHaveTitle(/Private beta/);
  await expect(page.locator('#release-profile-badge')).not.toHaveAttribute('title', /Private beta/);
  expect(await page.evaluate(() => officekitReleaseAllowsTool('media_toolkit'))).toBe(true);
});
