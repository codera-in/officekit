import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { stubNativeLicense } from './license-state.mjs';

// The release gate CI runs before a merge (verify-built-license-config.test.mjs): a locked app opens without an
// error, and the window says what the native licence state means. Rewritten for the redesigned window (plan
// 2026-12-19-redesign-port-prototype, Task A5); the old page's version is legacy/ui-tests/locked-app.spec.mjs.
async function openApp(page, state, { delayMs = 0 } = {}) {
  const problems = [];
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') problems.push(`console: ${message.text()}`); });
  await stubNativeLicense(page, state);
  await page.addInitScript(delay => {
    window.__officekitLicenseStateDelayMs = delay;
    // Keep the shell's license-state-changed listener so a test can send the event.
    window.__TAURI__.event.listen = async (name, handler) => { (window.__officekitListeners ||= {})[name] = handler; return () => {}; };
  }, delayMs);
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#win .side')).toBeVisible();
  await expect(page.locator('#v-start')).toBeVisible();
  return problems;
}

const notice = page => page.locator('#notice');
const footer = page => page.locator('#sig');
const pill = page => page.locator('#pg-pill');

for (const state of ['locked', 'checking', 'expired', 'revoked', 'removed', 'active']) {
  test(`license_required 403 are handled quietly: a ${state} app opens on Start with no error`, async ({ page }) => {
    const problems = await openApp(page, state);
    await page.waitForTimeout(300);
    expect(problems).toEqual([]);
  });
}

const STATES = {
  locked: { notice: 'Activate OfficeKit to use your tools.', footer: 'Free tools', pill: 'Activate' },
  expired: { notice: 'Connect to the internet to keep using OfficeKit.', footer: 'Free tools', pill: 'Check now' },
  revoked: { notice: 'This license is no longer active.', footer: 'Free tools', pill: 'Activate' },
  removed: { notice: 'This Mac was removed from your license.', footer: 'Free tools', pill: 'Activate' },
};
for (const [state, copy] of Object.entries(STATES)) {
  test(`the window follows the native licence state: ${state}`, async ({ page }) => {
    await openApp(page, state);
    await expect(notice(page)).toContainText(copy.notice);
    await expect(footer(page)).toContainText(copy.footer);
    await expect(footer(page)).not.toContainText('Activated');
    await expect(pill(page)).toHaveText(copy.pill);
  });
}

// Locked Start asks once (owner, 2026-12-20): the top-bar button and the notice, which says what is free and offers
// Buy now. No line under the readings and no ask in the sidebar footer.
test('locked Start asks for activation once and says what stays free', async ({ page }) => {
  await openApp(page, 'locked');
  await expect(pill(page)).toHaveText('Activate');
  await expect(notice(page)).toContainText('This Mac’s readings, the calculators, unit converters, QR code and most developer tools are free');
  await expect(notice(page).locator('[data-act="buy"]')).toHaveText('Buy now ↗');
  await expect(page.locator('#v-start .freeline')).toHaveCount(0);
  await expect(page.locator('#v-start :is([data-act="activate"], [data-act="buy"])')).toHaveCount(0);
  await expect(footer(page)).toContainText('Free tools');
  await expect(footer(page).locator('a, [data-act]')).toHaveCount(0);
});

test('an active app shows no notice and no pill, and counts the Macs the licence service reports', async ({ page }) => {
  await openApp(page, 'active');
  await expect(footer(page)).toContainText('Activated · 1 of 3 Macs');
  await expect(notice(page)).toBeHidden();
  await expect(pill(page)).toBeHidden();
});

test('checking at launch: the notice says so, and an action asked for meanwhile waits instead of opening Activate', async ({ page }) => {
  await openApp(page, 'locked', { delayMs: 1500 });
  await expect(notice(page)).toContainText('Checking your license.');
  // The spinner once stretched across the strip and turned as two long lines over the window (owner report 2026-12-20).
  const spin = await notice(page).locator('.spin').evaluate(e => [e.offsetWidth, e.offsetHeight]);
  expect(spin).toEqual([14, 14]);
  await expect(footer(page)).not.toContainText('Activated');
  await page.locator('#tray [data-act="choose"]').click();
  await expect(page.locator('#v-activate')).toBeHidden();
  // The check settles as locked: the action asked for goes ahead, to the Activate page.
  await expect(page.locator('#v-activate')).toBeVisible({ timeout: 4000 });
});

test('checking at launch, then active: no Activate page ever shows', async ({ page }) => {
  await openApp(page, 'active', { delayMs: 1200 });
  await page.locator('#tray [data-act="choose"]').click();
  await expect(footer(page)).toContainText('Activated', { timeout: 4000 });
  await page.waitForTimeout(300);
  await expect(page.locator('#v-activate')).toBeHidden();
});

test('the shell\'s license-state-changed event and a return to the window both re-read the state', async ({ page }) => {
  await openApp(page, 'active');
  await expect(footer(page)).toContainText('Activated');
  await page.evaluate(() => window.__officekitListeners['license-state-changed']({ payload: 'revoked' }));
  await expect(notice(page)).toContainText('This license is no longer active.');
  await page.evaluate(() => { window.__officekitLicenseState = 'active'; window.dispatchEvent(new Event('focus')); });
  await expect(footer(page)).toContainText('Activated');
  await expect(notice(page)).toBeHidden();
});

test('outside the app (no native shell) nothing is gated and nothing claims to be activated', async ({ page }) => {
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
  await expect(notice(page)).toBeHidden();
  await expect(pill(page)).toBeHidden();
  await expect(footer(page)).not.toContainText('Activated');
});

// Generic Mac sizes, not one laptop: the window never scrolls sideways, on Start or on a tool.
for (const [width, height] of [[1100, 700], [1280, 800], [1512, 982], [1920, 1080], [2560, 1440], [3440, 1440]]) {
  test(`at ${width}×${height} nothing overflows sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openApp(page, 'active');
    const sideways = () => page.evaluate(() => [document.documentElement, document.querySelector('#scroll')]
      .filter(el => el && el.scrollWidth > el.clientWidth + 1).map(el => el.id || el.tagName));
    expect(await sideways()).toEqual([]);
    await page.locator('.ni[data-nav="tools"]').click();
    await page.locator('[data-tool="loan_emi"]:visible').first().click();
    await expect(page.locator('#v-tool')).toBeVisible();
    expect(await sideways()).toEqual([]);
  });
}
