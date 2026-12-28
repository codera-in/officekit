import { goTool, licenceRow } from './go-tool.mjs';
import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';
import { stubNativeLicense } from './license-state.mjs';

// The release gate CI runs before a merge (verify-built-license-config.test.mjs): a locked app opens without an
// error, and the window says what the native licence state means. Rewritten for the redesigned window (plan
// 2026-12-19-redesign-port-prototype, Task A5); the old page's version is legacy/ui-tests/locked-app.spec.mjs.
// The browser writes its own console line for every answer of 400 or above. `expected` names the ones a test
// means to get, as [status, path]; any other failed load, console error or page error is a problem.
const NO_STORAGE_CHECK = [404, '/api/storage-scans/latest'];
const REFUSAL = { status: 403, contentType: 'application/json', body: JSON.stringify({ error: { code: 'license_required', message: 'An active OfficeKit licence is required.' } }) };
const invoked = (page, command) => page.evaluate(c => window.__officekitInvokeLog.filter(x => x === c).length, command);

async function openApp(page, state, { delayMs = 0, expected = [NO_STORAGE_CHECK], before = async () => {} } = {}) {
  const problems = [];
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text(), at = message.location().url || '';
    const meant = expected.some(([status, path]) => text.includes(`status of ${status} `) && at.endsWith(path));
    if (!meant) problems.push(`console: ${text}${at ? ` (${at})` : ''}`);
  });
  await stubNativeLicense(page, state);
  await page.addInitScript(delay => {
    window.__officekitLicenseStateDelayMs = delay;
    // Keep the shell's license-state-changed listener so a test can send the event.
    window.__TAURI__.event.listen = async (name, handler) => { (window.__officekitListeners ||= {})[name] = handler; return () => {}; };
  }, delayMs);
  await routeAuthenticatedApi(page);
  // A Mac that has never run a storage check, as a new user's Mac and the CI runner are. Without this the local API
  // answers from the developer's own saved check (~/Library/Application Support/OfficeKit/storage-last-check.json),
  // so the spec passed on a Mac that had one and failed in CI (run 51770131593).
  await page.route('**/api/storage-scans/latest', route => route.fulfill({ status: 404, json: { detail: 'No storage check yet.' } }));
  await before();
  // Start asks for the storage check last, so once it has answered every request Start makes on opening is in.
  const startRead = page.waitForResponse(response => new URL(response.url()).pathname === '/api/storage-scans/latest');
  await page.goto('/');
  await expect(page.locator('#win .tbar')).toBeVisible();
  await expect(page.locator('#v-start')).toBeVisible();
  await startRead;
  return problems;
}

const notice = page => page.locator('#notice');
const getKey = page => page.locator('#getkey');

for (const state of ['locked', 'checking', 'expired', 'revoked', 'removed', 'active']) {
  // Linux container gap, not yet diagnosed; the macOS CI job runs this test.
  test(`license_required 403 are handled quietly: a ${state} app opens on Start with no error`, { tag: '@linux-gap' }, async ({ page }) => {
    const problems = await openApp(page, state);
    await page.waitForTimeout(300);
    expect(problems).toEqual([]);
  });
}

// The local API refuses for want of a licence while the window opens (the shell locked before the window knew).
// That is a state, not a fault: no page error, no message, the window stays on Start, and the one refusal makes the
// window read the licence state once more, not again and again.
// Linux container gap, not yet diagnosed; the macOS CI job runs this test.
test('a license_required 403 while the window opens: Start stays, nothing is reported, and the state is read at most once more', { tag: '@linux-gap' }, async ({ page }) => {
  let refused = 0;
  const problems = await openApp(page, 'locked', {
    expected: [NO_STORAGE_CHECK, [403, '/api/system/metrics']],
    before: () => page.route('**/api/system/metrics', route => (refused++ === 0 ? route.fulfill(REFUSAL) : route.fallback())),
  });
  expect(refused).toBeGreaterThanOrEqual(1);
  // One read when the window opens and one for the refusal (they may be the same read).
  await expect.poll(() => invoked(page, 'license_state')).toBeGreaterThanOrEqual(1);
  await page.waitForTimeout(1200);
  const reads = await invoked(page, 'license_state');
  expect(reads).toBeLessThanOrEqual(2);
  await page.waitForTimeout(1200);
  expect(await invoked(page, 'license_state')).toBe(reads);
  await expect(page.locator('#v-start')).toBeVisible();
  await expect(page.locator('#v-activate')).toBeHidden();
  await expect(page.locator('#toast.on')).toHaveCount(0);
  await expect(page.locator('#sheet.on')).toHaveCount(0);
  await expect(notice(page)).toBeHidden();
  expect(problems).toEqual([]);
});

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
