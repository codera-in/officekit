import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { stubNativeLicense } from './license-state.mjs';

// The release gate CI runs before a merge (verify-built-license-config.test.mjs): a locked app opens without an
// error. Rewritten for the redesigned window (plan 2026-12-19-redesign-port-prototype); Task A5 adds the licence
// surfaces as they are wired. The old page's version is legacy/ui-tests/locked-app.spec.mjs.
async function openApp(page, state) {
  const problems = [];
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  await stubNativeLicense(page, state);
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#win .side')).toBeVisible();
  await expect(page.locator('#v-start')).toBeVisible();
  return problems;
}

for (const state of ['locked', 'checking', 'expired', 'revoked', 'removed', 'active']) {
  test(`license_required 403 are handled quietly: a ${state} app opens on Start with no error`, async ({ page }) => {
    const problems = await openApp(page, state);
    await page.waitForTimeout(300);
    expect(problems).toEqual([]);
  });
}
