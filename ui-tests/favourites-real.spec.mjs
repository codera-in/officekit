import { expect, test } from '@playwright/test';
import { CATALOGUE, buttonCount, noHorizontalOverflow, openApp, rec, serveCatalogue } from './catalogue-real.mjs';

// Favourites, recents and "Your tools" persist in the old record store (plan 2026-12-19-redesign-phase-c-catalogue, Task C2).
const KEY = 'officekit.records.v1';
const seed = (page, state, seeded = true) => page.addInitScript(([key, value, s]) => {
  if (sessionStorage.getItem('seeded-once')) return;
  sessionStorage.setItem('seeded-once', '1');
  if (value) localStorage.setItem(key, value);
  if (s) localStorage.setItem('officekit.favorites.seeded.v1', '1');
}, [KEY, state ? JSON.stringify(state) : null, seeded]);
const stored = page => page.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), KEY);
const toFavorites = async page => { await page.locator('[data-nav-fav]').click(); await expect(page.locator('#v-tools h1')).toHaveText('Favorites'); };
const favIds = page => page.locator('#v-tools [data-ok-fav]').evaluateAll(els => els.map(e => e.dataset.okFav));
const OLD = { version: 1, favorites: ['pdf_merge', 'loan_emi'], recents: [{ id: '11111111-1111-4111-8111-111111111111', toolId: 'pdf_split', usedAt: '2026-12-01T10:00:00.000Z' }], savedResults: [] };

test('a first start seeds the starter favourites, and Start shows them under Your tools', async ({ page }) => {
  await serveCatalogue(page);
  const problems = await openApp(page);
  await expect(page.locator('#v-start .tasks .task')).toHaveCount(4);
  await expect(page.locator('#v-start .tasks .task').first()).toHaveAttribute('data-tool', 'loan_emi');
  await expect(page.locator('#v-start')).toContainText('Tools you starred');
  expect((await stored(page)).favorites).toEqual(['loan_emi', 'pdf_editor', 'screenshot_editor', 'voice_transcription', 'storage_analyzer', 'system_resources', 'clipboard_manager']);
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  expect(problems).toEqual([]);
});

test('favourites and recents from the old app show after the upgrade', async ({ page }) => {
  await seed(page, OLD);
  await serveCatalogue(page);
  await openApp(page);
  await expect(page.locator('#v-start .tasks .task')).toHaveCount(2);
  await expect(page.locator('#v-start .tools .tl[data-tool="pdf_split"]')).toBeVisible();
  await toFavorites(page);
  expect(await favIds(page)).toEqual(['pdf_merge', 'loan_emi']);
});

test('starring, unstarring and reordering persist across a reload', async ({ page }) => {
  await seed(page, OLD);
  await serveCatalogue(page);
  await openApp(page);
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator('#v-tools [data-ok-star="units_convert"]').first().click();
  await page.locator('#v-tools [data-ok-star="loan_emi"]').first().click();
  expect((await stored(page)).favorites).toEqual(['pdf_merge', 'units_convert']);
  await page.reload();
  await toFavorites(page);
  expect(await favIds(page)).toEqual(['pdf_merge', 'units_convert']);
  await page.locator('[data-ok-fav="pdf_merge"] .tl').focus();
  await page.keyboard.press('Alt+ArrowRight');
  expect(await favIds(page)).toEqual(['units_convert', 'pdf_merge']);
  await page.locator('[data-ok-fav="pdf_merge"]').dragTo(page.locator('[data-ok-fav="units_convert"]'));
  expect(await favIds(page)).toEqual(['pdf_merge', 'units_convert']);
  await page.locator('[data-ok-fav="pdf_merge"] .tl').focus();
  await page.keyboard.press('Alt+ArrowRight');
  await page.reload();
  await toFavorites(page);
  expect(await favIds(page)).toEqual(['units_convert', 'pdf_merge']);
});

test('a reorder keeps favourites this build does not list', async ({ page }) => {
  await seed(page, { ...OLD, favorites: ['pdf_merge', 'retired_tool', 'loan_emi'] });
  await serveCatalogue(page);
  await openApp(page);
  await toFavorites(page);
  await page.locator('[data-ok-fav="pdf_merge"] .tl').focus();
  await page.keyboard.press('Alt+ArrowRight');
  expect((await stored(page)).favorites.sort()).toEqual(['loan_emi', 'pdf_merge', 'retired_tool']);
  expect(await favIds(page)).toEqual(['loan_emi', 'pdf_merge']);
});

test('opening a tool makes it the first recent tool, on Start and in ⌘K, after a reload', async ({ page }) => {
  await seed(page, OLD);
  await serveCatalogue(page);
  await openApp(page);
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator('#v-tools .tl[data-tool="units_convert"]').first().click();
  await expect(page.locator('#v-tool')).toBeVisible();
  await page.reload();
  await expect(page.locator('#v-start .tools .tl').first()).toHaveAttribute('data-tool', 'units_convert');
  await page.keyboard.press('Meta+k');
  await expect(page.locator('#presults .res').first()).toContainText('Unit converter');
  expect((await stored(page)).recents.map(r => r.toolId)).toEqual(['units_convert', 'pdf_split']);
});

test('no favourites: the empty line, and Start hides Your tools', async ({ page }) => {
  await seed(page, { ...OLD, favorites: [], recents: [] });
  await serveCatalogue(page);
  await openApp(page);
  await expect(page.locator('#v-start .tasks')).toHaveCount(0);
  await expect(page.locator('#v-start')).not.toContainText('Your tools');
  await toFavorites(page);
  await expect(page.locator('#v-tools')).toContainText('Star a tool to keep it here.');
});

test('a corrupt store leaves the lists empty and the stored data alone', async ({ page }) => {
  await page.addInitScript(key => { if (!sessionStorage.getItem('x')) { sessionStorage.setItem('x', '1'); localStorage.setItem(key, '{"version":1,"favorites":"nope"}'); } }, KEY);
  await serveCatalogue(page);
  const problems = await openApp(page);
  await page.locator('.ni[data-nav="tools"]').click();
  await page.locator('#v-tools [data-ok-star="loan_emi"]').first().click();
  await expect(page.locator('#v-tools [data-ok-star="loan_emi"]').first()).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(key => localStorage.getItem(key), KEY)).toBe('{"version":1,"favorites":"nope"}');
  expect(problems).toEqual([]);
});

for (const size of [{ width: 1100, height: 900 }, { width: 3440, height: 1440 }]) {
  test(`1000 favourites with long names hold the layout at ${size.width}×${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    const many = Array.from({ length: 1000 }, (_, i) => rec(`tool_${i}`, `A very long tool name that keeps going and going number ${i} without a break`, 'Calculators'));
    await seed(page, { ...OLD, favorites: many.map(t => t.id), recents: [] });
    await serveCatalogue(page, { tools: [...CATALOGUE, ...many] });
    await openApp(page);
    await toFavorites(page);
    await expect(page.locator('#v-tools [data-ok-fav]')).toHaveCount(1000);
    await expect(page.locator('#favcount')).toHaveText('1000');
    expect(await noHorizontalOverflow(page)).toBe(true);
    await page.locator('.ni[data-nav="start"]').click();
    await expect(page.locator('#v-start .tasks .task')).toHaveCount(4);
    expect(await noHorizontalOverflow(page)).toBe(true);
  });
}
