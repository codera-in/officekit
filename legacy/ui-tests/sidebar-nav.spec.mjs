import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';
import { stubNativeLicense } from './license-state.mjs';

const starters = ['loan_emi', 'pdf_editor', 'screenshot_editor', 'voice_transcription', 'storage_analyzer', 'system_resources', 'clipboard_manager'];
const favorites = page => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1') || '{"favorites":[]}').favorites);

// The redesigned shell (owner-approved prototype, 2026-12-19): a sidebar from the window top, a slim title bar.
const open = async page => {
  await page.setViewportSize({ width: 1240, height: 840 });
  await routeAuthenticatedApi(page);
  await page.goto('/'); await waitForAppReady(page);
};

test('the sidebar lists Start, All tools, Activity, Favorites, the catalogue categories, then Settings', async ({ page }) => {
  await open(page);
  const sidebar = page.locator('#officekit-sidebar');
  await expect(sidebar).toBeVisible();
  const items = await sidebar.locator('[data-sidebar-item]').evaluateAll(nodes => nodes.map(node => node.querySelector('.ok-side__label').textContent));
  expect(items).toEqual(['Start', 'All tools', 'Activity', 'Favorites', 'Settings']);
  await expect(sidebar.locator('.ok-side__group')).toHaveText('Tools');
  // The categories are the Tools page's chips, in the same order.
  await page.locator('[data-sidebar-tab="tools"]').click();
  const chips = await page.locator('#tool-gallery-chips [data-tool-chip]').evaluateAll(nodes => nodes.map(node => node.dataset.toolChip).filter(name => name && name !== '★ Favorites'));
  expect(chips.length).toBeGreaterThan(3);
  await expect(sidebar.locator('[data-sidebar-category]')).toHaveText(chips);
  // Settings stays pinned below the list, which scrolls when the categories overflow.
  const settings = await sidebar.locator('[data-sidebar-item="settings"]').boundingBox();
  const list = await sidebar.locator('.ok-side__list').boundingBox();
  expect(settings.y).toBeGreaterThanOrEqual(list.y + list.height);
  expect(settings.y + settings.height).toBeLessThanOrEqual(840);
  await sidebar.locator('[data-sidebar-category]').last().scrollIntoViewIfNeeded();
  await expect(sidebar.locator('[data-sidebar-category]').last()).toBeInViewport();
});

test('the title bar has no navigation; the brand sits in the sidebar head', async ({ page }) => {
  await open(page);
  await expect(page.locator('#officekit-topbar [data-sidebar-tab]')).toHaveCount(0);
  await expect(page.locator('#officekit-sidebar #officekit-brand-mark')).toBeVisible();
  await expect(page.locator('#officekit-topbar #officekit-title')).toHaveCount(1);
  await expect(page.locator('#officekit-topbar #officekit-back')).toHaveCount(1);
  await expect(page.locator('#officekit-topbar #global-search-trigger')).toBeVisible();
  await expect(page.locator('#officekit-topbar #officekit-help-button')).toBeVisible();
});

// Not tuned to one screen: from the 1100 px window minimum (short, too) to large and ultrawide displays, the sidebar
// runs the full height with Settings and the licence line in view, the content fills the rest, and nothing overflows.
const SIZES = [[1100, 700], [1440, 900], [1920, 1080], [2560, 1440], [3440, 1440]];
for (const [width, height] of SIZES) test(`at ${width}×${height} the shell fills the window around a full-height sidebar`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await routeAuthenticatedApi(page);
  await page.goto('/'); await waitForAppReady(page);
  const side = await page.locator('#officekit-sidebar').boundingBox();
  expect([side.x, side.y, side.height]).toEqual([0, 0, height]);
  expect(side.width).toBeGreaterThanOrEqual(200);
  expect(side.width).toBeLessThanOrEqual(280);
  const lights = page.locator('#officekit-sidebar > .ok-side__lights');
  await expect(lights).toHaveAttribute('data-tauri-drag-region', '');
  expect((await lights.boundingBox()).height).toBeGreaterThanOrEqual(48);
  const bar = await page.locator('#officekit-topbar').boundingBox();
  expect(bar.x).toBe(side.width);
  expect(bar.x + bar.width).toBe(width);
  const shell = await page.locator('#app-shell').boundingBox();
  expect(shell.x).toBe(side.width);
  expect(Math.round(shell.y + shell.height)).toBe(height);
  for (const selector of ['[data-sidebar-item="settings"]', '[data-sidebar-licence]']) {
    await expect(page.locator(`#officekit-sidebar ${selector}`)).toBeInViewport({ ratio: 1 });
  }
  // Rows are 30 px with 13 px labels, whatever the app-wide button rules say.
  for (const id of ['start', 'settings']) {
    const row = page.locator(`#officekit-sidebar [data-sidebar-item="${id}"]`);
    expect((await row.boundingBox()).height).toBe(30);
    expect(await row.evaluate(node => getComputedStyle(node).fontSize)).toBe('13px');
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

test('the sidebar widens a little on large displays and never past its cap', async ({ page }) => {
  await routeAuthenticatedApi(page);
  const widthAt = async width => {
    await page.setViewportSize({ width, height: 900 });
    return (await page.locator('#officekit-sidebar').boundingBox()).width;
  };
  await page.goto('/'); await waitForAppReady(page);
  const small = await widthAt(1100);
  const large = await widthAt(2560);
  expect(large).toBeGreaterThan(small);
  expect(await widthAt(3440)).toBe(large);
});

// Narrower than the window's 1100 px minimum happens at 200% zoom (DESIGN_SYSTEM.md: support 200% zoom, inspect
// 390 px): the sidebar becomes one row of labelled items above the title bar and the content gets the full width.
for (const width of [900, 390]) test(`at ${width} px the sidebar is a labelled row and nothing overflows sideways`, async ({ page }) => {
  await routeAuthenticatedApi(page);
  await page.setViewportSize({ width, height: 844 });
  await page.goto('/'); await waitForAppReady(page);
  const sidebar = await page.locator('#officekit-sidebar').boundingBox();
  expect(sidebar.width).toBe(width);
  expect(sidebar.height).toBeLessThanOrEqual(52);
  await expect(page.locator('#officekit-sidebar [data-sidebar-item="start"] .ok-side__label')).toBeVisible();
  expect((await page.locator('#officekit-topbar').boundingBox()).y).toBeGreaterThanOrEqual(sidebar.height);
  expect((await page.locator('#app-shell').boundingBox()).x).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
});

// Task 4: the items route through the page's own functions, and the sidebar follows the page.
const item = (page, id) => page.locator(`#officekit-sidebar [data-sidebar-item="${id}"]`);
const currentItems = page => page.locator('#officekit-sidebar [aria-current="page"]').evaluateAll(nodes => nodes.map(node => node.dataset.sidebarItem || node.dataset.sidebarCategory));
const title = page => page.locator('#officekit-title');

test('each item opens its screen, becomes the one current item and names the screen in the title bar', async ({ page }) => {
  await open(page);
  await expect(title(page)).toHaveText('Start');
  await item(page, 'allTools').click();
  await expect(page.locator('#tab-tools')).toBeVisible();
  expect(await currentItems(page)).toEqual(['allTools']);
  await expect(title(page)).toHaveText('All tools');
  await item(page, 'favorites').click();
  await expect(page.locator('#tool-gallery-chips [data-tool-chip="★ Favorites"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await currentItems(page)).toEqual(['favorites']);
  await expect(title(page)).toHaveText('Favorites');
  const category = page.locator('#officekit-sidebar [data-sidebar-category]').nth(1);
  const name = await category.getAttribute('data-sidebar-category');
  await category.click();
  await expect(page.locator(`#tool-gallery-chips [data-tool-chip="${name}"]`)).toHaveAttribute('aria-pressed', 'true');
  expect(await currentItems(page)).toEqual([name]);
  await expect(title(page)).toHaveText(name);
  await item(page, 'activity').click();
  await expect(page.locator('#tab-activity')).toBeVisible();
  expect(await currentItems(page)).toEqual(['activity']);
  await expect(title(page)).toHaveText('Activity');
  await item(page, 'settings').click();
  await expect(page.locator('#tab-settings')).toBeVisible();
  expect(await currentItems(page)).toEqual(['settings']);
  await expect(title(page)).toHaveText('Settings');
  await item(page, 'start').click();
  await expect(page.locator('#tab-tools')).toBeVisible();
  expect(await currentItems(page)).toEqual(['start']);
  await expect(title(page)).toHaveText('Start');
});

test('a tool page leaves the title bar to its own header, however it was opened', async ({ page }) => {
  await open(page);
  await page.evaluate(() => selectSearchTool('loan_emi'));
  await expect(page.locator('#ok-toolbar-title')).not.toHaveText('');
  await expect(title(page)).toHaveText('');
  // Opened straight by its tab (as the image editor is from a file), no earlier tool's name is shown.
  await page.evaluate(() => switchTab('screenshot'));
  await expect(title(page)).toHaveText('');
});

test('⌘2, ⌘, and ⌘1 move the current item', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ControlOrMeta+2');
  expect(await currentItems(page)).toEqual(['activity']);
  await page.keyboard.press('ControlOrMeta+,');
  expect(await currentItems(page)).toEqual(['settings']);
  await page.keyboard.press('ControlOrMeta+1');
  expect(await currentItems(page)).toEqual(['start']);
});

test('⌘1 and the OfficeKit mark go back to Start from All tools', async ({ page }) => {
  await open(page);
  await item(page, 'allTools').click();
  expect(await currentItems(page)).toEqual(['allTools']);
  await page.keyboard.press('ControlOrMeta+1');
  expect(await currentItems(page)).toEqual(['start']);
  await expect(title(page)).toHaveText('Start');
  await item(page, 'allTools').click();
  await page.locator('.ok-side__brand').click();
  expect(await currentItems(page)).toEqual(['start']);
});

test('the Favorites count follows the starred tools', async ({ page }) => {
  await open(page);
  const count = item(page, 'favorites').locator('.ok-side__count');
  await expect(count).toHaveText(String(await page.evaluate(() => officekitToolsFavoriteIds().length)));
  await page.locator('[data-sidebar-tab="activity"]').click(); // away from the Tools page, which would re-render anyway
  const starred = await page.evaluate(() => { officekitRecordStore.toggleFavorite('qr_generator'); return officekitToolsFavoriteIds().length; });
  await expect(count).toHaveText(String(starred));
});

for (const [state, text] of [['active', 'Activated'], ['checking', 'Checking your license…'], ['expired', 'Check now'], ['none', 'Free tools'], ['locked', 'Free tools']]) {
  test(`the footer reads "${text}" when the licence is ${state}`, async ({ page }) => {
    await page.setViewportSize({ width: 1240, height: 840 });
    if (state !== 'none') await stubNativeLicense(page, state);
    await routeAuthenticatedApi(page);
    await page.goto('/'); await waitForAppReady(page);
    await expect(page.locator('#officekit-sidebar .ok-side__sig-title')).toHaveText(text);
    if (state !== 'active') await expect(page.locator('#officekit-sidebar [data-sidebar-licence]')).not.toContainText('Activated');
  });
}

test('with the catalogue failing, the fixed items still work and no category shows', async ({ page }) => {
  await page.setViewportSize({ width: 1240, height: 840 });
  await routeAuthenticatedApi(page);
  await page.route('**/api/tools/search**', route => route.fulfill({ status: 500, json: { detail: 'down' } }));
  await page.goto('/');
  await expect(page.locator('#officekit-sidebar [data-sidebar-item]')).toHaveCount(5);
  await expect(page.locator('#officekit-sidebar [data-sidebar-category]')).toHaveCount(0);
  await expect(page.locator('#officekit-sidebar .ok-side__group')).toHaveCount(0);
  await item(page, 'activity').click();
  await expect(page.locator('#tab-activity')).toBeVisible();
  await item(page, 'settings').click();
  await expect(page.locator('#tab-settings')).toBeVisible();
});

// Like focus-consistency.spec.mjs: one Tab puts WebKit in keyboard mode (it skips buttons on Tab unless macOS
// keyboard navigation is on), then each control is focused and must draw a ring.
test('every sidebar item is a focusable control with a visible focus ring, in both themes', async ({ page }) => {
  await open(page);
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
    await page.keyboard.press('Tab');
    for (const id of ['start', 'allTools', 'activity', 'favorites', 'settings']) {
      const item = page.locator(`#officekit-sidebar [data-sidebar-item="${id}"]`);
      await expect(item).toHaveJSProperty('tagName', 'BUTTON');
      await item.focus();
      await expect(item).toBeFocused();
      await expect(item, `${id} ${theme}`).toHaveCSS('outline-style', 'solid');
    }
    const footer = page.locator('#officekit-sidebar [data-sidebar-licence]');
    await expect(footer).toHaveAttribute('tabindex', '0');
    await footer.focus();
    await expect(footer).toHaveCSS('outline-style', 'solid');
  }
});

test('starter favorites are added once and a removed favorite stays removed', async ({ page }) => {
  await routeAuthenticatedApi(page);
  await page.goto('/'); await waitForAppReady(page);
  expect(await favorites(page)).toEqual(starters);
  await page.evaluate(() => officekitRecordStore.toggleFavorite('loan_emi'));
  await page.reload(); await waitForAppReady(page);
  expect(await favorites(page)).toEqual(starters.filter(id => id !== 'loan_emi'));
});

test('existing favorites are kept and the starters are added after them', async ({ page }) => {
  await routeAuthenticatedApi(page);
  await page.addInitScript(() => {
    if (!localStorage.getItem('officekit.records.v1')) localStorage.setItem('officekit.records.v1', JSON.stringify({ version: 1, favorites: ['network_dns'], recents: [], savedResults: [] }));
  });
  await page.goto('/'); await waitForAppReady(page);
  expect(await favorites(page)).toEqual(['network_diagnostics', ...starters]); // network_dns was folded into Network diagnostics (UI item 21)
});
