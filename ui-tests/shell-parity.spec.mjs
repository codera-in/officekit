import { expect, test } from '@playwright/test';
import { buttonCount, noHorizontalOverflow, openApp, serveCatalogue } from './catalogue-real.mjs';
import { goGroup, goTool } from './go-tool.mjs';

// The window's frame in a real browser: the top bar's pages and their keys, the ? menu, the shortcuts sheet, the tour
// from the menu, Tools with its lists, and starting up (the old page's versions were legacy/ui-tests/app-chrome,
// sidebar-nav, tools-page, tool-layout, startup-navigation and startup-stability .spec.mjs).
// The shell is stubbed and the catalogue is the fixed one of catalogue-real.mjs; calculators reach the real local API.
const KEY = 'officekit.records.v1';
async function start(page, { lic = 'active', records = null, state = {}, update = null, held = null, path = '/' } = {}) {
  await page.addInitScript(([lic, key, records]) => {
    if (!sessionStorage.getItem('seeded-once')) { sessionStorage.setItem('seeded-once', '1'); if (records) localStorage.setItem(key, JSON.stringify(records)); }
    Object.assign(window, { __lic: lic, __calls: [], __listeners: {} });
    const free = new Set(['license_state', 'license_status', 'crash_notice_pending', 'support_ticket_updates', 'support_ticket_list', 'update_install_outcome', 'app_version', 'launcher_recent_tools']);
    const invoke = async (cmd, args) => {
      window.__calls.push([cmd, args === undefined ? null : JSON.parse(JSON.stringify(args))]);
      if (cmd === 'license_state') return window.__lic;
      if (cmd === 'license_status') return { device_slots_used: 1, device_slots_allowed: 3 };
      if (cmd === 'app_settings_status') return { setupDone: true, setupVersion: 1 };
      if (cmd === 'update_download_status') return { state: 'idle' };
      if (!free.has(cmd) && window.__lic !== 'active') throw 'license_required';
      return null;
    };
    window.__TAURI__ = { core: { invoke }, event: { listen: async (n, fn) => { window.__listeners[n] = fn; return () => {}; }, emit: async () => {} } };
  }, [lic, KEY, records]);
  await serveCatalogue(page, state);
  await page.route('**/api/release', route => route.fulfill({ json: { profile: 'development', tool_ids: [], version: '1.0.190', edition: null } }));
  await page.route('**/api/system/check-update', route => route.fulfill({ json: (typeof update === 'function' ? update() : update) || { status: 'up_to_date', current_version: '1.0.190', latest_version: '1.0.190', update_available: false, release_notes: '' } }));
  await page.route('**/api/communications/banner', route => route.fulfill({ json: { active: false, banner_type: 'info', message: '' } }));
  if (held) await held(page);
  return openApp(page, path);
}
const view = (page, name) => page.locator(`#v-${name}`);
const sheet = page => page.locator('#sheet.on');
const menu = page => page.locator('#helpmenu');
const openMenu = async page => { await page.locator('#helpbtn').click(); await expect(menu(page)).toHaveClass(/on/); };
const stored = page => page.evaluate(key => JSON.parse(localStorage.getItem(key) || 'null'), KEY);
const current = page => page.locator('.tbar [data-nav][aria-current="page"]');

test('the top bar opens each page and marks the one that is open; ⌘1, ⌘2 and ⌘, do the same', async ({ page }) => {
  const problems = await start(page);
  for (const nav of ['tools', 'activity', 'files', 'settings', 'start']) {
    await page.locator(`.tbar [data-nav="${nav}"]`).click();
    await expect(view(page, nav)).toBeVisible();
    await expect(current(page)).toHaveAttribute('data-nav', nav);
    expect(await noHorizontalOverflow(page)).toBe(true);
  }
  await page.keyboard.press('Meta+2');
  await expect(view(page, 'activity')).toBeVisible();
  await expect(current(page)).toHaveAttribute('data-nav', 'activity');
  await page.keyboard.press('Meta+,');
  await expect(view(page, 'settings')).toBeVisible();
  await expect(current(page)).toHaveAttribute('data-nav', 'settings');
  await page.keyboard.press('Meta+1');
  await expect(view(page, 'tools')).toBeVisible();
  await expect(current(page)).toHaveAttribute('data-nav', 'tools');
  expect(problems).toEqual([]);
});

test('the ? menu: its rows in order, the version and licence, the privacy line; Escape and a press outside close it', async ({ page }) => {
  const problems = await start(page);
  await expect(menu(page)).not.toHaveClass(/on/);
  await openMenu(page);
  await expect(menu(page).getByRole('menuitem')).toHaveText([/^Check for updates…$/, /^Take the tour$/, /^Keyboard shortcuts/, /^Report a problem…$/, /^Version \d+\.\d+\.\d+ · Activated$/]);
  await expect(menu(page).locator('#helptheme button')).toHaveText(['Light', 'Dark', 'Auto']);
  await expect(menu(page).locator('#helptheme [data-ht="auto"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(menu(page)).toContainText('Files stay on this Mac');
  await expect(menu(page).locator('.btn')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu(page)).not.toHaveClass(/on/);
  await openMenu(page);
  await page.locator('#v-start').click({ position: { x: 20, y: 300 } });
  await expect(menu(page)).not.toHaveClass(/on/);
  expect(problems).toEqual([]);
});

test('Appearance in the ? menu switches Light, Dark and Auto, and the choice is kept after a reload', async ({ page }) => {
  await start(page);
  await openMenu(page);
  await menu(page).locator('[data-ht="dark"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(menu(page).locator('[data-ht="dark"]')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('officekit.theme'))).toBe('dark');
  await page.reload();
  await expect(view(page, 'start')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await openMenu(page);
  await expect(menu(page).locator('[data-ht="dark"]')).toHaveAttribute('aria-pressed', 'true');
  await menu(page).locator('[data-ht="light"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await menu(page).locator('[data-ht="auto"]').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme-preference', 'system');
  expect(await page.evaluate(() => localStorage.getItem('officekit.theme'))).toBeNull();
  // Auto follows the system.
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('Take the tour, Keyboard shortcuts and Report a problem open from the ? menu, and the menu closes', async ({ page }) => {
  const problems = await start(page);
  await openMenu(page);
  await menu(page).getByRole('menuitem', { name: 'Take the tour' }).click();
  await expect(menu(page)).not.toHaveClass(/on/);
  await expect(page.locator('#tourtip.on')).toContainText('Step 1 of 7');
  await page.locator('#tourtip.on [data-ok-tour="x"]').click();
  await expect(page.locator('#tourtip.on')).toHaveCount(0);
  await openMenu(page);
  await menu(page).getByRole('menuitem', { name: 'Report a problem…' }).click();
  await expect(sheet(page).locator('h2')).toHaveText('Help & feedback');
  expect(await buttonCount(page)).toBeLessThanOrEqual(3);
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('Keyboard shortcuts lists the window’s keys, ⌘/ opens and closes it from anywhere, and every key it lists for moving about works', async ({ page }) => {
  await start(page);
  await openMenu(page);
  await menu(page).getByRole('menuitem', { name: /Keyboard shortcuts/ }).click();
  await expect(sheet(page).locator('h2')).toHaveText('Keyboard shortcuts');
  for (const [name, keys] of [['Search tools, settings and tasks', '⌘K'], ['All tools', '⌘1'], ['Activity', '⌘2'], ['Settings', '⌘,'], ['Keyboard shortcuts', '⌘/'], ['Recent tools', '⌥R'], ['Favorites', '⌥F'], ['Back', '⌘[ or Esc']]) {
    await expect(sheet(page).locator('.ok-kr', { has: page.locator('span', { hasText: new RegExp(`^${name}$`) }) })).toContainText(keys);
  }
  expect(await buttonCount(page)).toBe(1);
  await sheet(page).getByRole('button', { name: 'Done' }).click();
  await expect(sheet(page)).toHaveCount(0);
  await page.locator('.tbar [data-nav="activity"]').click();
  await page.keyboard.press('Meta+/');
  await expect(sheet(page).locator('h2')).toHaveText('Keyboard shortcuts');
  await page.keyboard.press('Meta+/');
  await expect(sheet(page)).toHaveCount(0);
  await page.keyboard.press('Meta+/');
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  // The keys the sheet lists.
  await page.keyboard.press('Meta+k');
  await expect(page.locator('#pal')).toHaveClass(/on/);
  await page.keyboard.press('Escape');
  await expect(page.locator('#pal')).not.toHaveClass(/on/);
  await page.keyboard.press('Alt+f'); // at once: Esc took the focus out of the search field (ui-tests/gaps-keyboard.spec.mjs)
  await expect(page.locator('#v-tools h1')).toHaveText('Favorites');
  await page.locator('.tbar [data-nav="activity"]').click();
  await page.keyboard.press('Alt+r');
  await expect(page.locator('#v-tools h1')).toHaveText('Recent');
  await page.keyboard.press('Alt+f');
  await expect(page.locator('#v-tools h1')).toHaveText('Favorites');
  await goTool(page, 'loan_emi');
  await expect(view(page, 'tool')).toBeVisible();
  await page.keyboard.press('Meta+[');
  await expect(view(page, 'tools')).toBeVisible();
});

test('a tool page: the crumb and Esc go back to its group; Esc is left alone while typing', async ({ page }) => {
  await start(page);
  await goTool(page, 'loan_emi');
  await expect(page.locator('#crumbs')).toContainText('Loan payments');
  await page.locator('#v-tool input').first().click();
  await page.keyboard.press('Escape');
  await expect(view(page, 'tool')).toBeVisible();
  await page.evaluate(() => document.activeElement && document.activeElement.blur());
  await page.keyboard.press('Escape');
  await expect(view(page, 'tools')).toBeVisible();
  await expect(page.locator('#nav [aria-current="page"]')).toHaveAttribute('data-cat', 'Money & numbers');
  await goTool(page, 'loan_emi');
  await page.locator('#crumbs button, #crumbs a').first().click();
  await expect(view(page, 'tools')).toBeVisible();
  await page.locator('.tbar [data-nav="settings"]').click();
  await expect(page.locator('#toolhead')).toBeHidden();
});

test('Tools: Grid and List switch the layout of the open group and add no counted button', async ({ page }) => {
  await start(page);
  await goGroup(page, 'Money & numbers');
  await page.locator('[data-ok-view="List"]').click();
  await expect(page.locator('[data-ok-view="List"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#nav [aria-current="page"]')).toHaveAttribute('data-cat', 'Money & numbers');
  await expect(page.locator('#wall .tl[data-tool="loan_emi"]')).toBeVisible();
  // The choice and the open group are kept for the next start, under the old page's keys (after a reload:
  // ui-tests/gaps-keyboard.spec.mjs).
  expect(await page.evaluate(() => [localStorage.getItem('officekit.tools.view'), localStorage.getItem('officekit.tools.chip')])).toEqual(['list', 'Money & numbers']);
  expect(await buttonCount(page)).toBe(0);
  await page.locator('[data-ok-view="Grid"]').click();
  await expect(page.locator('[data-ok-view="Grid"]')).toHaveAttribute('aria-pressed', 'true');
});

test('typing on Tools starts a search with what was typed', async ({ page }) => {
  await start(page);
  await page.locator('.tbar [data-nav="tools"]').click();
  await expect(page.locator('#wall .tl').first()).toBeVisible();
  await page.locator('#wall h1').click();
  await page.keyboard.type('pdf', { delay: 80 });
  await expect(page.locator('#pal')).toHaveClass(/on/);
  await expect(page.locator('#pin')).toHaveValue('pdf');
});

test('the star is in the Tab order and names what it does; a press adds and removes the favourite, and the count follows', async ({ page }) => {
  await start(page, { records: { version: 1, favorites: [], recents: [], savedResults: [] } });
  await goGroup(page, 'Money & numbers');
  const star = page.locator('#wall [data-ok-star="loan_emi"]');
  await expect(star).toHaveAttribute('tabindex', '0');
  await expect(star).toHaveAttribute('role', 'button');
  await expect(star).toHaveAttribute('aria-label', 'Add to favorites');
  await star.click(); // (Return and Space on the focused star: ui-tests/gaps-keyboard.spec.mjs.)
  await expect.poll(async () => (await stored(page)).favorites).toEqual(['loan_emi']);
  await expect(page.locator('#favcount')).toHaveText('1');
  await expect(page.locator('#wall [data-ok-star="loan_emi"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#wall [data-ok-star="loan_emi"]').click();
  await expect.poll(async () => (await stored(page)).favorites).toEqual([]);
  await expect(page.locator('#favcount')).toHaveText('');
});

test('Recent lists the tools opened, newest first, and is empty until one is', async ({ page }) => {
  await start(page, { records: { version: 1, favorites: [], recents: [], savedResults: [] } });
  await page.locator('.tbar [data-nav="tools"]').click();
  await page.locator('#v-tools [data-ok-chip="Recent"]').click();
  await expect(page.locator('#wall .tl')).toHaveCount(0);
  for (const id of ['pdf_merge', 'loan_emi', 'units_convert']) { await goTool(page, id); await expect(view(page, 'tool')).toBeVisible(); }
  await page.locator('.tbar [data-nav="tools"]').click();
  await page.locator('#v-tools [data-ok-chip="Recent"]').click();
  await expect(page.locator('#wall .tl')).toHaveCount(3);
  expect(await page.locator('#wall .tl').evaluateAll(all => all.map(t => t.dataset.tool))).toEqual(['units_convert', 'loan_emi', 'pdf_merge']);
});

test('with the catalogue failing the pages of the top bar still open and no group shows', async ({ page }) => {
  await start(page, { state: { down: true } });
  await page.locator('.tbar [data-nav="tools"]').click();
  await expect(page.locator('#nav [data-cat]')).toHaveCount(0);
  await expect(page.locator('#wall .tl')).toHaveCount(0);
  for (const nav of ['activity', 'settings', 'start']) {
    await page.locator(`.tbar [data-nav="${nav}"]`).click();
    await expect(view(page, nav)).toBeVisible();
  }
});

test('a tool asked for while the release profile is still unread opens once it is read, with nothing in the way', async ({ page }) => {
  let release; const gate = new Promise(r => { release = r; });
  await start(page, { held: page => page.route('**/api/release', async route => { await gate; await route.fulfill({ json: { profile: 'development', tool_ids: [], version: '1.0.190', edition: null } }); }) });
  await page.evaluate(() => window.__listeners['launcher-open-tool']({ payload: { toolId: 'loan_emi' } }));
  await expect(page.locator('#crumbs')).toContainText('Loan payments');
  release();
  await expect(page.locator('#tresult tbody tr').first()).toBeVisible();
  await expect(page.locator('#crumbs')).toContainText('Loan payments');
  await expect(page.locator('#tourtip.on')).toHaveCount(0);
  await expect(page.locator('#setup.on')).toHaveCount(0);
});

test('a tool asked for while the app is starting is the page the first-run tour closes back to', async ({ page }) => {
  let release; const gate = new Promise(r => { release = r; });
  await start(page, { path: '/?tour=auto', held: page => page.route('**/api/release', async route => { await gate; await route.fulfill({ json: { profile: 'development', tool_ids: [], version: '1.0.190', edition: null } }); }) });
  await page.evaluate(() => window.__listeners['launcher-open-tool']({ payload: { toolId: 'loan_emi' } }));
  await expect(page.locator('#crumbs')).toContainText('Loan payments');
  release();
  await expect(page.locator('#tourtip.on')).toBeVisible();
  await page.locator('#tourtip.on [data-ok-tour="x"]').click();
  await expect(page.locator('#tourtip.on')).toHaveCount(0);
  await expect(page.locator('#crumbs')).toContainText('Loan payments');
  await expect(page.locator('#v-tool')).toBeVisible();
});

test('Home’s tools do not move when this Mac’s readings arrive', async ({ page }) => {
  let release; const gate = new Promise(r => { release = r; });
  const GIB = 1024 ** 3;
  const metrics = { cpu_percent: 14.4, memory_percent: 63.3, storage_percent: 69, volume_label: 'Macintosh HD', captured_at: '2026-12-20T09:30:00.000Z', cpu_cores_percent: [20, 18], load_average: [2.1, 2.4, 2.6],
    memory: { total_bytes: 18 * GIB, used_bytes: 11.4 * GIB, app_bytes: 6.9 * GIB, wired_bytes: 2.6 * GIB, compressed_bytes: 1.9 * GIB, free_bytes: 6.6 * GIB }, memory_pressure: 'normal',
    disk: { total_bytes: 494_400_000_000, used_bytes: 341_000_000_000 } };
  await start(page, { records: { version: 1, favorites: ['loan_emi', 'pdf_merge'], recents: [], savedResults: [] }, held: page => page.route('**/api/system/metrics', async route => { await gate; await route.fulfill({ json: metrics }); }) });
  const tile = page.locator('#v-start .nl-favs .tl').first();
  await expect(tile).toBeVisible();
  const strip = page.locator('#v-start .dash').first();
  const before = await tile.boundingBox();
  await expect(strip).toBeVisible();
  release();
  await expect(page.locator('#v-start')).toContainText('Macintosh HD');
  const after = await tile.boundingBox();
  expect([after.x, after.y]).toEqual([before.x, before.y]);
});
