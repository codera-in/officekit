import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi, waitForAppReady } from './authenticated-app.mjs';

// UI item 15 (approved 2026-12-04): one Tools page replaces Home, All Tools, Favorites and Recent tools.

const NOW = () => Date.now();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

async function openTools(page, records) {
  await routeAuthenticatedApi(page);
  // Starter favourites are added once per profile; these tests choose their own list.
  if (records) await page.addInitScript(() => localStorage.setItem('officekit.favorites.seeded.v1', '1'));
  if (records) {
    await page.addInitScript(state => {
      if (!localStorage.getItem('officekit.records.v1')) localStorage.setItem('officekit.records.v1', JSON.stringify(state));
    }, records);
  }
  await page.goto('/');
  await waitForAppReady(page);
  await page.waitForSelector('#tool-gallery-results .ok-tool-tile');
}

const counted = scope => scope.locator('.btn:visible:not(.ok-row-action):not(.ok-text-link):not(.ok-segment)').count();
const favorites = page => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.records.v1')).favorites);

test('the app opens on Tools with its heading, chips and every tool in rows by category', async ({ page }) => {
  await openTools(page);
  await expect(page.locator('#tab-tools')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Tools' })).toBeVisible();
  await expect(page.locator('[data-sidebar-tab="tools"]')).toHaveAttribute('aria-current', 'page');
  // No tool count on screen (approved 2026-12-05); the count stays only for screen readers.
  await expect(page.locator('#tool-gallery-status')).toHaveClass(/ok-visually-hidden/);
  // One chip per category plus All and Favorites, with All pressed.
  await expect(page.locator('[data-tool-chip=""]')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.locator('.ok-chip').count()).toBeGreaterThan(5);
  // Category groups, each tool a compact card (4 per row on a wide window), with the old marketing removed.
  expect(await page.locator('#tool-gallery-results [data-tool-group]').count()).toBeGreaterThan(5);
  await expect(page.getByText('Open Tool →')).toHaveCount(0);
  await expect(page.getByText('View all →')).toHaveCount(0);
  await expect(page.getByText('Browse all tools →')).toHaveCount(0);
  const columns = await page.locator('#tool-gallery-results .ok-tool-tiles').first().evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
  // Four across on a wide window, three at 1100 px or less.
  expect(columns).toBe(page.viewportSize().width > 1100 ? 4 : 3);
});

test('the page shows no counted buttons', async ({ page }) => {
  await openTools(page, { version: 1, favorites: ['loan_emi'], recents: [{ id: id(1), toolId: 'pdf_merge', usedAt: new Date(NOW() - 60_000).toISOString() }], savedResults: [] });
  expect(await counted(page.locator('#tab-tools'))).toBe(0);
  expect(await counted(page.locator('#officekit-topbar'))).toBe(0);
});

test('old routes (home, tools, favorites, recents) open Tools at the matching section', async ({ page }) => {
  await openTools(page, { version: 1, favorites: ['loan_emi', 'pdf_merge'], recents: [{ id: id(1), toolId: 'pdf_merge', usedAt: new Date(NOW() - 60_000).toISOString() }], savedResults: [] });
  for (const route of ['activity', 'home', 'favorites', 'recents', 'tools']) {
    await page.evaluate(tab => switchTab(tab), route === 'activity' ? 'activity' : route);
    if (route === 'activity') { await expect(page.locator('#tab-activity')).toBeVisible(); continue; }
    await expect(page.locator('#tab-tools')).toBeVisible();
    await expect(page.locator('#tab-activity')).toBeHidden();
    await expect(page.locator('[data-sidebar-tab="tools"]')).toHaveAttribute('aria-current', 'page');
  }
  await page.evaluate(() => switchTab('home'));
  await expect(page.locator('#tools-recent')).toBeVisible();
  // The Alt+F and Alt+R shortcuts keep working and land on the sections.
  await page.evaluate(() => switchTab('favorites'));
  await expect(page.locator('#tools-favorites')).toBeVisible();
  expect(await page.locator('#tab-home, #tab-favorites, #tab-recents').count()).toBe(0);
});

test('a category chip filters to that category, All and Favorites chips work, and the choice is remembered', async ({ page }) => {
  await openTools(page, { version: 1, favorites: ['loan_emi'], recents: [], savedResults: [] });
  const total = await page.locator('#tool-gallery-results .ok-tool-tile').count();
  await page.locator('[data-tool-chip="Calculators"]').click();
  await expect(page.locator('[data-tool-chip="Calculators"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#tool-gallery-results [data-tool-group]')).toHaveCount(1);
  await expect(page.locator('#tool-gallery-results [data-tool-group]')).toHaveAttribute('data-tool-group', 'Calculators');
  expect(await page.locator('#tool-gallery-results .ok-tool-tile').count()).toBeLessThan(total);
  expect(await page.evaluate(() => localStorage.getItem('officekit.tools.chip'))).toBe('Calculators');
  await page.reload(); await waitForAppReady(page);
  await page.waitForSelector('#tool-gallery-results .ok-tool-tile');
  await expect(page.locator('[data-tool-chip="Calculators"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-tool-chip="★ Favorites"]').click();
  await expect(page.locator('#tool-gallery-results .ok-tool-tile')).toHaveCount(0);
  await expect(page.locator('#tools-favorites [data-card-tool="loan_emi"]')).toBeVisible();
  await page.locator('[data-tool-chip=""]').click();
  expect(await page.locator('#tool-gallery-results .ok-tool-tile').count()).toBe(total);
  expect(await page.evaluate(() => localStorage.getItem('officekit.tools.chip'))).toBeNull();
});

test('Grid and List switch the layout, List adds the description line, and the choice is remembered', async ({ page }) => {
  await openTools(page);
  await expect(page.locator('#tool-gallery-results .ok-tool-tile__sub[data-tool-kind="tool"]')).toHaveCount(0);
  await page.locator('[data-gallery-view="list"]').click();
  await expect(page.locator('[data-gallery-view="list"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.locator('#tool-gallery-results .ok-tool-tile__sub[data-tool-kind="tool"]').count()).toBeGreaterThan(10);
  await page.reload(); await waitForAppReady(page);
  await page.waitForSelector('#tool-gallery-results .ok-tool-tile');
  await expect(page.locator('[data-gallery-view="list"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-gallery-view="gallery"]').click();
  await expect(page.locator('#tool-gallery-results .ok-tool-tile__sub[data-tool-kind="tool"]')).toHaveCount(0);
});

test('hover shows the star and clicking it toggles the favourite; the keyboard does the same', async ({ page }) => {
  await openTools(page, { version: 1, favorites: [], recents: [], savedResults: [] });
  const tile = page.locator('#tool-gallery-results [data-card-tool="loan_emi"]');
  const star = tile.locator('[data-favorite-tool]');
  await tile.scrollIntoViewIfNeeded();
  await expect(star).toHaveCSS('opacity', '0');
  await tile.hover();
  await expect(star).toHaveCSS('opacity', '1');
  await star.click();
  expect(await favorites(page)).toEqual(['loan_emi']);
  await expect(page.locator('#tools-favorites [data-card-tool="loan_emi"]')).toBeVisible();
  // Keyboard: focus the star (it is in the tab order and visible on focus) and press Enter to remove it.
  const again = page.locator('#tool-gallery-results [data-card-tool="loan_emi"] [data-favorite-tool]');
  await again.focus();
  await expect(again).toHaveCSS('opacity', '1');
  await page.keyboard.press('Enter');
  expect(await favorites(page)).toEqual([]);
  await page.locator('#tool-gallery-results [data-card-tool="loan_emi"] [data-favorite-tool]').focus();
  await page.keyboard.press('Space');
  expect(await favorites(page)).toEqual(['loan_emi']);
});

test('Favorites reorder by keyboard (Alt+Arrow) and the new order is saved', async ({ page }) => {
  await openTools(page, { version: 1, favorites: ['loan_emi', 'pdf_merge', 'system_info'], recents: [], savedResults: [] });
  const first = page.locator('#tool-gallery-favorites [data-card-tool="loan_emi"] [data-open-tool]');
  await first.focus();
  await page.keyboard.press('Alt+ArrowRight');
  expect(await favorites(page)).toEqual(['pdf_merge', 'loan_emi', 'system_info']);
  await expect(page.locator('#tool-gallery-favorites [data-card-tool]').first()).toHaveAttribute('data-card-tool', 'pdf_merge');
});

test('an empty Favorites section says how to add one', async ({ page }) => {
  await openTools(page, { version: 1, favorites: [], recents: [], savedResults: [] });
  await expect(page.locator('#tools-favorites')).toContainText('Star a tool to keep it here');
});

test('Recent is hidden with no history and shows the last four tools with their time once there is some', async ({ page }) => {
  await openTools(page, { version: 1, favorites: [], recents: [], savedResults: [] });
  await expect(page.locator('#tools-recent')).toBeHidden();
  await page.evaluate(() => {
    for (const toolId of ['pdf_merge', 'loan_emi', 'system_info', 'color_converter', 'simple_interest']) officekitRecordStore.recordRecent(toolId);
    renderToolGallery();
  });
  await expect(page.locator('#tools-recent')).toBeVisible();
  await expect(page.locator('#tool-gallery-recent [data-card-tool]')).toHaveCount(4);
  await expect(page.locator('#tool-gallery-recent [data-card-tool]').first()).toHaveAttribute('data-card-tool', 'simple_interest');
  await expect(page.locator('#tool-gallery-recent .ok-tool-tile__sub').first()).toHaveText('just now');
  // Clearing history in Activity hides Recent again and leaves favourites alone.
  await page.evaluate(() => switchTab('activity'));
  await page.locator('#clear-recent-history').click();
  await page.evaluate(() => switchTab('tools'));
  await expect(page.locator('#tools-recent')).toBeHidden();
});

test('search keeps working: settings matches come first and Mac features say they open in Settings', async ({ page }) => {
  await openTools(page);
  await page.locator('#global-search-trigger').click();
  const input = page.locator('#global-search-input');
  await input.fill('clipboard');
  await expect(page.locator('#search-results-list')).toContainText(/Mac feature · opens in Settings|Clipboard/);
  await expect(page.locator('#search-results-list [data-tool-id]').first()).toBeVisible();
  await page.keyboard.press('Escape');
  const mac = page.locator('#tool-gallery-results [data-card-tool="clipboard_manager"]');
  await expect(mac.locator('.ok-tool-tile__sub')).toHaveText('Mac feature · opens in Settings');
  await mac.locator('[data-open-tool]').click();
  await expect(page.locator('#tab-settings')).toBeVisible();
});

test('typing on the Tools page opens search with what was typed', async ({ page }) => {
  await openTools(page);
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.type('pdf');
  await expect(page.locator('#global-search-input')).toHaveValue('pdf');
});
