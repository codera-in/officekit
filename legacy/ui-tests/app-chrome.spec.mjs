import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';
import { stubNativeLicense } from './license-state.mjs';

// UI item 16 (approved 2026-12-04): one slim top bar, no footer, a ? menu. Redesign (2026-12-19): the navigation moved
// to a sidebar (ui-tests/sidebar-nav.spec.mjs) and the bar became 52 px: Back, the screen title, search and ?.

async function openApp(page, licence = 'active', update = null) {
  await stubNativeLicense(page, licence);
  await routeAuthenticatedApi(page);
  await page.route('**/api/system/check-update', route => route.fulfill({
    json: update || { status: 'ok', update_available: false, current_version: '1.0.0', latest_version: '1.0.0' },
  }));
  await page.goto('/');
  await waitForAppReady(page);
  await page.waitForFunction(state => officekitLicenseState === state, licence);
}

const bar = page => page.locator('#officekit-topbar');
const menu = page => page.locator('#officekit-help-menu');
const side = page => page.locator('#officekit-sidebar');

test('the bar holds the title, a centred search and ?, beside the sidebar, and is 52 px tall', async ({ page }) => {
  await openApp(page);
  await expect(bar(page)).toBeVisible();
  const box = await bar(page).boundingBox();
  expect(Math.round(box.height)).toBe(52);
  expect(Math.round(box.y)).toBe(0);
  expect(Math.round(box.x)).toBe(Math.round((await side(page).boundingBox()).width));
  await expect(bar(page).locator('#officekit-title')).toHaveCount(1);
  await expect(bar(page).getByRole('button', { name: 'Help and more' })).toBeVisible();
  await expect(bar(page).locator('[data-sidebar-tab]')).toHaveCount(0);
  await expect(page.locator('#global-search-trigger')).toBeVisible();
  const search = await page.locator('#global-search-trigger').boundingBox();
  expect(Math.abs(search.x + search.width / 2 - (box.x + box.width / 2))).toBeLessThan(120); // centred in the bar
  // Empty bar space drags the window.
  await expect(bar(page)).toHaveAttribute('data-tauri-drag-region', '');
  // Nothing from the old header remains.
  for (const gone of ['#officekit-tour-trigger', '#officekit-theme-toggle', '#update-check-button', '#officekit-privacy-badge']) {
    await expect(page.locator(gone)).toHaveCount(0);
  }
});

test('there is no sidebar and no footer, and the work area runs from the bar to the bottom of the window', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('#app-sidebar')).toHaveCount(0);
  await expect(page.locator('footer[role="contentinfo"]')).toHaveCount(0);
  await expect(page.locator('#sidebar-toggle')).toHaveCount(0);
  const layout = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    return { shellTop: Math.round(rect('#app-shell').top), shellBottom: Math.round(rect('#app-shell').bottom), bar: Math.round(rect('#officekit-topbar').bottom), viewport: window.innerHeight };
  });
  expect(layout.shellTop).toBeGreaterThanOrEqual(layout.bar);
  expect(layout.shellBottom).toBe(layout.viewport);
});

test('Start, Activity and Settings switch pages and mark the current one; the keyboard shortcuts do the same', async ({ page }) => {
  await openApp(page);
  await side(page).locator('[data-sidebar-item="activity"]').click();
  await expect(page.locator('#tab-activity')).toBeVisible();
  await expect(side(page).locator('[data-sidebar-item="activity"]')).toHaveAttribute('aria-current', 'page');
  await side(page).locator('[data-sidebar-item="settings"]').click();
  await expect(page.locator('#tab-settings')).toBeVisible();
  await expect(side(page).locator('[data-sidebar-item="settings"]')).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('ControlOrMeta+1');
  await expect(page.locator('#tab-tools')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+2');
  await expect(page.locator('#tab-activity')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+,');
  await expect(page.locator('#tab-settings')).toBeVisible();
  await page.keyboard.press('ControlOrMeta+1');
  await expect(page.locator('#tab-tools')).toBeVisible();
  await side(page).getByRole('button', { name: /OfficeKit, open Tools/ }).click();
  await expect(page.locator('#tab-tools')).toBeVisible();
});

test('the ? menu lists the tour, shortcuts, report a problem, appearance, version and the privacy line, and closes on Escape or outside click', async ({ page }) => {
  await openApp(page);
  await expect(menu(page)).toBeHidden();
  await page.locator('#officekit-help-button').click();
  await expect(menu(page)).toBeVisible();
  await expect(page.locator('#officekit-help-button')).toHaveAttribute('aria-expanded', 'true');
  for (const name of ['Take the tour', 'Keyboard shortcuts', 'Report a problem…']) await expect(menu(page).getByRole('menuitem', { name })).toBeVisible();
  await expect(menu(page).getByRole('button', { name: 'Light' })).toBeVisible();
  await expect(menu(page).getByRole('button', { name: 'Dark' })).toBeVisible();
  await expect(menu(page).getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#app-build-version')).toHaveText(/^Version \d+\.\d+\.\d+$/);
  await expect(page.locator('#officekit-help-licence-state')).toHaveText('Activated');
  await expect(menu(page)).toContainText('Files stay on this Mac');
  // With no update found, the top slot offers a manual check instead of "Update to …" (approved 2026-12-09).
  await expect(page.locator('#officekit-help-update')).toBeHidden();
  await expect(menu(page).locator('[role="menuitem"]:visible').first()).toHaveText('Check for updates…');
  // The ? menu adds no counted buttons to the page.
  expect(await menu(page).locator('.btn:visible:not(.ok-segment)').count()).toBe(0);
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await page.locator('#officekit-help-button').click();
  await page.locator('.ok-tools-sub').click();
  await expect(menu(page)).toBeHidden();
});

test('Appearance in the ? menu switches Light, Dark and Auto and is remembered', async ({ page }) => {
  await openApp(page);
  await page.locator('#officekit-help-button').click();
  await menu(page).getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(menu(page).getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('officekit.theme'))).toBe('dark');
  await menu(page).getByRole('button', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await menu(page).getByRole('button', { name: 'Auto' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'system');
  await page.reload(); await waitForAppReady(page);
  await page.locator('#officekit-help-button').click();
  await expect(menu(page).getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
});

test('the tour starts from the ? menu', async ({ page }) => {
  await openApp(page);
  await page.locator('#officekit-help-button').click();
  await menu(page).getByRole('menuitem', { name: 'Take the tour' }).click();
  await expect(menu(page)).toBeHidden();
  await expect(page.locator('#officekit-tour-modal')).toBeVisible();
});

test('Keyboard shortcuts opens a dialog listing the bar shortcuts, and ⌘/ opens it from anywhere', async ({ page }) => {
  await openApp(page);
  await page.locator('#officekit-help-button').click();
  await menu(page).getByRole('menuitem', { name: 'Keyboard shortcuts' }).click();
  const dialog = page.locator('#officekit-shortcuts-dialog');
  await expect(dialog).toBeVisible();
  for (const text of ['Tools', 'Activity', 'Settings', 'Search']) await expect(dialog).toContainText(text);
  await page.locator('#officekit-shortcuts-close').click();
  await expect(dialog).toBeHidden();
  await page.keyboard.press('ControlOrMeta+/');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('Report a problem opens the support dialog from the ? menu', async ({ page }) => {
  await openApp(page);
  await page.locator('#officekit-help-button').click();
  await menu(page).getByRole('menuitem', { name: 'Report a problem…' }).click();
  await expect(page.locator('#support-modal')).toBeVisible();
});

test('an available update puts a dot on ? and adds Update to … at the top of the menu', async ({ page }) => {
  await openApp(page, 'active', { status: 'ok', update_available: true, current_version: '1.0.0', latest_version: '9.9.1', release_notes: 'Fixes.' });
  await page.evaluate(() => checkAppUpdates(false));
  await expect(page.locator('#update-badge-dot')).toBeVisible();
  await page.locator('#officekit-help-button').click();
  const entry = page.locator('#officekit-help-update');
  await expect(entry).toBeVisible();
  await expect(entry).toContainText('Update to 9.9.1');
  const first = await menu(page).locator('[role="menuitem"]:visible').first().getAttribute('id');
  expect(first).toBe('officekit-help-update');
  // One update row at a time: the manual check gives way to the found update.
  await expect(page.locator('#officekit-help-check-update')).toHaveCount(1);
  await expect(page.locator('#officekit-help-check-update')).toBeHidden();
  await entry.click();
  await expect(page.getByText('OfficeKit 9.9.1 is available', { exact: true })).toBeVisible();
});

test('Check for updates… in the ? menu runs a check and shows the result in the update dialog', async ({ page }) => {
  await openApp(page);
  await page.locator('#officekit-help-button').click();
  await menu(page).getByRole('menuitem', { name: 'Check for updates…' }).click();
  await expect(menu(page)).toBeHidden();
  await expect(page.locator('#update-dialog')).toBeVisible();
  await expect(page.getByText("You're up to date", { exact: true })).toBeVisible();
  await expect(page.getByText('OfficeKit 1.0.0 is the latest release.')).toBeVisible();
  // The dialog adds one button (Close) to the page.
  expect(await page.locator('#update-dialog .btn:visible').count()).toBe(1);
});

test('Check for updates… finds a new release and the menu then offers Update to …', async ({ page }) => {
  await openApp(page, 'active');
  await page.route('**/api/system/check-update', route => route.fulfill({
    json: { status: 'ok', update_available: true, current_version: '1.0.0', latest_version: '9.9.2', release_notes: 'Fixes.' },
  }));
  await page.locator('#officekit-help-button').click();
  await menu(page).getByRole('menuitem', { name: 'Check for updates…' }).click();
  await expect(page.getByText('OfficeKit 9.9.2 is available', { exact: true })).toBeVisible();
  await page.locator('#update-dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('#update-dialog')).toBeHidden();
  await page.locator('#officekit-help-button').click();
  await expect(page.locator('#officekit-help-update')).toContainText('Update to 9.9.2');
  await expect(page.locator('#officekit-help-check-update')).toHaveCount(1);
  await expect(page.locator('#officekit-help-check-update')).toBeHidden();
});

test('Check for updates… is hidden while the licence is not active', async ({ page }) => {
  await openApp(page, 'locked');
  await page.locator('#officekit-help-button').click();
  await expect(menu(page)).toBeVisible();
  await expect(page.locator('#officekit-help-check-update')).toHaveCount(1);
  await expect(page.locator('#officekit-help-check-update')).toBeHidden();
  await expect(page.locator('#officekit-help-update')).toBeHidden();
});

test('a private beta build has no manual update check, even with an active licence', async ({ page }) => {
  await stubNativeLicense(page, 'active');
  await routeAuthenticatedApi(page);
  // Routes added later win: this build's release profile is the private beta, which has no updates.
  await page.route('**/api/release', route => route.fulfill({ json: { profile: 'private-beta', tool_ids: ['bank_statement'] } }));
  await page.goto('/');
  await waitForAppReady(page);
  await page.waitForFunction(() => officekitReleaseProfileState === 'ready');
  // A private-beta build never starts the licence lock, so the state stays 'none'. Make the licence active so only
  // the private-beta gate can keep the item hidden.
  await page.evaluate(() => officekitSetLicenseState('active'));
  await page.locator('#officekit-help-button').click();
  await expect(page.locator('#officekit-help-check-update')).toHaveCount(1);
  await expect(page.locator('#officekit-help-check-update')).toBeHidden();
});

test('while an update downloads, Check for updates… reopens its progress and names the new entry', async ({ page }) => {
  await stubNativeLicense(page, 'active');
  // Answers the download state only; every other native command keeps the licence stub's answer.
  await page.addInitScript(() => {
    const invoke = window.__TAURI__.core.invoke;
    window.__TAURI__.core.invoke = (command, args) => (command === 'update_download_status'
      ? Promise.resolve({ state: 'downloading', version: '9.9.3', received: 1000000, total: 10000000 })
      : invoke(command, args));
  });
  await routeAuthenticatedApi(page);
  await page.route('**/api/system/check-update', route => route.fulfill({
    json: { status: 'ok', update_available: false, current_version: '1.0.0', latest_version: '1.0.0' },
  }));
  await page.goto('/');
  await waitForAppReady(page);
  await page.waitForFunction(() => officekitLicenseState === 'active');
  await page.locator('#officekit-help-button').click();
  await menu(page).getByRole('menuitem', { name: 'Check for updates…' }).click();
  await expect(page.getByText('Downloading OfficeKit 9.9.3', { exact: true })).toBeVisible();
  await expect(page.getByText('choose Check for updates… in the Help menu to see it again.')).toBeVisible();
});

test('with no update there is no dot on ?', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => checkAppUpdates(false));
  await expect(page.locator('#update-badge-dot')).toBeHidden();
});

test('the licence pill shows only when the licence needs attention', async ({ page }) => {
  await openApp(page, 'active');
  await expect(page.locator('#license-badge-btn')).toBeHidden();
  for (const [state, word] of [['locked', 'Activate'], ['expired', 'Check now'], ['revoked', 'Activate']]) {
    await page.evaluate(next => officekitSetLicenseState(next), state);
    await expect(page.locator('#license-badge-btn')).toBeVisible();
    await expect(page.locator('#license-status-text')).toHaveText(word);
  }
  await page.evaluate(() => officekitSetLicenseState('checking'));
  await expect(page.locator('#license-badge-btn')).toBeHidden();
  await page.evaluate(() => officekitSetLicenseState('active'));
  await expect(page.locator('#license-badge-btn')).toBeHidden();
});

test('a locked app shows the Activate pill, and the ? menu says the licence is not activated', async ({ page }) => {
  await openApp(page, 'locked');
  await expect(page.locator('#license-badge-btn')).toBeVisible();
  await page.locator('#officekit-help-button').click();
  await expect(page.locator('#officekit-help-licence-state')).toHaveText('Not activated');
});

test('under 720 px the search collapses to an icon that still opens search', async ({ page }) => {
  await openApp(page);
  await page.setViewportSize({ width: 700, height: 800 });
  const trigger = page.locator('#global-search-trigger');
  await expect(trigger).toBeVisible();
  const box = await trigger.boundingBox();
  expect(box.width).toBeLessThan(60);
  await expect(page.locator('#topbar-search-hint')).toBeHidden();
  await expect(trigger).toHaveAccessibleName(/Search/);
  await trigger.click();
  await expect(page.locator('#global-search-input')).toBeVisible();
  // No horizontal scroll and every bar control still fits.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(bar(page).getByRole('button', { name: 'Help and more' })).toBeVisible();
});

test('the Windows & desktops settings pane carries the window layout, with at most three counted buttons', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => officekitOpenSettings('windows'));
  const layout = page.locator('#officekit-window-snap');
  await expect(layout).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Window layout' })).toBeVisible();
  const counted = await page.locator('[data-settings-pane="windows"] .btn:visible:not(.ok-row-action):not(.ok-text-link):not(.ok-segment)').count();
  expect(counted).toBeLessThanOrEqual(3);
  // The top bar no longer has a window layout control.
  await expect(bar(page).locator('#officekit-window-snap')).toHaveCount(0);
});
