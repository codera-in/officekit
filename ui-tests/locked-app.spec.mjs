import { goTool, licenceRow } from './go-tool.mjs';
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
  await expect(page.locator('#win .tbar')).toBeVisible();
  await expect(page.locator('#v-start')).toBeVisible();
  return problems;
}

const notice = page => page.locator('#notice');
const getKey = page => page.locator('#getkey');

for (const state of ['locked', 'checking', 'expired', 'revoked', 'removed', 'active']) {
  test(`license_required 403 are handled quietly: a ${state} app opens on Start with no error`, async ({ page }) => {
    const problems = await openApp(page, state);
    await page.waitForTimeout(300);
    expect(problems).toEqual([]);
  });
}

const STATES = {
  expired: ['Connect to the internet to keep using OfficeKit.', 'checknow'],
  revoked: ['This license is no longer active.', 'activate'],
  removed: ['This Mac was removed from your license.', 'activate'],
};
for (const [state, [words, act]] of Object.entries(STATES)) {
  test(`the window follows the native licence state: ${state}`, async ({ page }) => {
    await openApp(page, state);
    await expect(notice(page)).toContainText(words);
    await expect(page.locator(`#pg-pill[data-act="${act}"]`)).toBeVisible();
    await expect(await licenceRow(page)).toContainText('Not activated');
  });
}

// Home without a key asks in one place: what to try, the price and "I have a key". Every other page has one quiet link.
test('locked Home offers the key once and says what is free; other pages keep one Get a key link', async ({ page }) => {
  await openApp(page, 'locked');
  await expect(notice(page)).toBeHidden();
  await expect(getKey(page)).toBeHidden();
  await expect(page.locator('#v-start .deal .btn')).toHaveText(['Buy for $9.89', 'I have a key']);
  await expect(page.locator('#v-start .nl-give')).toContainText('Free, ready now');
  // Turning a call into notes is the sample it opens on (owner, 2026-12-21).
  await expect(page.locator('#v-start [data-hm-pick][aria-selected="true"] b')).toHaveText('Turn a call into notes');
  await page.locator('.tbar [data-nav="tools"]').click();
  await expect(getKey(page)).toHaveText('Get a key');
  await expect(await licenceRow(page)).toContainText('Not activated');
});

test('an active app shows no notice and no Get a key, and counts the Macs the licence service reports', async ({ page }) => {
  await openApp(page, 'active');
  await expect(notice(page)).toBeHidden();
  await expect(await licenceRow(page)).toContainText('Activated1 of 3 Macs on your license');
  await expect(getKey(page)).toBeHidden();
});

test('checking at launch: Home never offers the price, and an action asked for meanwhile waits instead of opening Activate', async ({ page }) => {
  await openApp(page, 'locked', { delayMs: 1500 });
  await expect(page.locator('#v-start .deal')).toHaveCount(0);
  await expect(getKey(page)).toBeHidden();
  await page.locator('#tray [data-act="choose"]').click();
  await expect(page.locator('#v-activate')).toBeHidden();
  // The check settles as locked: the action asked for goes ahead, to the Activate page.
  await expect(page.locator('#v-activate')).toBeVisible({ timeout: 4000 });
});

test('checking at launch, then active: no Activate page ever shows', async ({ page }) => {
  await openApp(page, 'active', { delayMs: 1200 });
  await page.locator('#tray [data-act="choose"]').click();
  await page.waitForTimeout(1800);
  await expect(page.locator('#v-activate')).toBeHidden();
  await expect(await licenceRow(page)).toContainText('Activated');
});

test('the shell\'s license-state-changed event and a return to the window both re-read the state', async ({ page }) => {
  await openApp(page, 'active');
  await expect(await licenceRow(page)).toContainText('1 of 3 Macs');
  await page.evaluate(() => window.__officekitListeners['license-state-changed']({ payload: 'revoked' }));
  await expect(notice(page)).toContainText('This license is no longer active.');
  await page.evaluate(() => { window.__officekitLicenseState = 'active'; window.dispatchEvent(new Event('focus')); });
  await expect(notice(page)).toBeHidden();
  await expect(await licenceRow(page)).toContainText('1 of 3 Macs');
});

test('outside the app (no native shell) nothing is gated and nothing claims to be activated', async ({ page }) => {
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#v-start')).toBeVisible();
  await expect(notice(page)).toBeHidden();
  await expect(getKey(page)).toBeHidden();
});

// Generic Mac sizes, not one laptop: the window never scrolls sideways, on Start or on a tool.
for (const [width, height] of [[1100, 700], [1280, 800], [1512, 982], [1920, 1080], [2560, 1440], [3440, 1440]]) {
  test(`at ${width}×${height} nothing overflows sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await openApp(page, 'active');
    const sideways = () => page.evaluate(() => [document.documentElement, document.querySelector('#scroll')]
      .filter(el => el && el.scrollWidth > el.clientWidth + 1).map(el => el.id || el.tagName));
    expect(await sideways()).toEqual([]);
    await goTool(page, 'loan_emi');
    await expect(page.locator('#v-tool')).toBeVisible();
    expect(await sideways()).toEqual([]);
  });
}
