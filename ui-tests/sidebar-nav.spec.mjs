import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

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

test('the sidebar is 224 px wide from the window top, and its top 48 px drag the window', async ({ page }) => {
  await open(page);
  const box = await page.locator('#officekit-sidebar').boundingBox();
  expect(box.x).toBe(0);
  expect(box.y).toBe(0);
  expect(box.width).toBe(224);
  expect(box.height).toBe(840);
  const lights = page.locator('#officekit-sidebar > .ok-side__lights');
  await expect(lights).toHaveAttribute('data-tauri-drag-region', '');
  expect((await lights.boundingBox()).height).toBeGreaterThanOrEqual(48);
  // Rows are 30 px with 13 px labels, whatever the app-wide button rules say.
  for (const id of ['start', 'settings']) {
    const row = page.locator(`#officekit-sidebar [data-sidebar-item="${id}"]`);
    expect((await row.boundingBox()).height).toBe(30);
    expect(await row.evaluate(node => getComputedStyle(node).fontSize)).toBe('13px');
  }
  // The content starts right of the sidebar.
  expect((await page.locator('#officekit-topbar').boundingBox()).x).toBe(224);
  expect((await page.locator('#app-main').boundingBox()).x).toBeGreaterThanOrEqual(224);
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
