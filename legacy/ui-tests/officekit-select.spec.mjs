import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import { setTheme } from './theme-helper.mjs';

// Item 14 (opaque dropdowns): every <select> opens the OfficeKit menu, which is solid in both themes, instead of the
// see-through native macOS menu. The real select stays the visible control and the source of the value.
const apiPort = process.env.OFFICEKIT_UI_TEST_API_PORT || '19873';
const SHOTS = process.env.OFFICEKIT_SELECT_SHOTS || '';
const BUTTON_LIMIT = 3;

const SETTINGS = {
  version: 1,
  enabled: true,
  sources: { shortcut: true, folder: true, clipboard: false },
  autoAction: { kind: 'compress' },
  closeAfterSeconds: 30,
  keepOriginalsDays: 7,
  corner: 'bottom-right',
  trimCopiedText: false,
};

async function mockCaptureBar(page) {
  await page.addInitScript(settings => {
    const state = { settings };
    window.__calls = [];
    window.__TAURI__ = { core: { invoke: async (command, args = {}) => {
      window.__calls.push({ command, args });
      if (command === 'capture_bar_settings') return JSON.parse(JSON.stringify(state.settings));
      if (command === 'capture_bar_screenshot_folder') return { displayPath: '/Users/tester/Desktop' };
      if (command === 'capture_bar_settings_save') {
        state.settings = { ...state.settings, ...args.update };
        return JSON.parse(JSON.stringify(state.settings));
      }
      return null;
    } } };
  }, SETTINGS);
}

async function routeApi(page) {
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/media-pipelines') return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    return route.continue({
      url: `http://127.0.0.1:${apiPort}${url.pathname}${url.search}`,
      headers: { ...route.request().headers(), authorization: `Bearer ${process.env.OFFICEKIT_UI_TEST_TOKEN}` },
    });
  });
}

async function openScreenshotSettings(page) {
  await mockCaptureBar(page);
  await routeApi(page);
  await page.goto('/');
  await expect(async () => {
    await page.evaluate(() => window.officekitOpenSettings('screenshots'));
    await expect(page.locator('[data-settings-pane="screenshots"]')).toBeVisible({ timeout: 1000 });
  }).toPass();
  const select = page.locator('#cb-closeAfterSeconds');
  await expect(select).toBeVisible();
  return select;
}

const menu = page => page.locator('.ok-select-menu');
const listbox = page => page.locator('.ok-select-menu [role="listbox"]');
const saveCalls = page => page.evaluate(() => window.__calls.filter(call => call.command === 'capture_bar_settings_save').map(call => call.args));
const backgroundAlpha = page => menu(page).evaluate(node => {
  const color = getComputedStyle(node).backgroundColor;
  const parts = color.match(/[\d.]+/g).map(Number);
  return { color, alpha: parts.length > 3 ? parts[3] : 1, listAlpha: (getComputedStyle(node.querySelector('[role="listbox"]')).backgroundColor.match(/[\d.]+/g).map(Number)[3] ?? 1) };
});

async function shot(page, name) {
  if (!SHOTS) return;
  fs.mkdirSync(SHOTS, { recursive: true });
  const box = await page.locator('#capture-bar-settings, [data-settings-pane="screenshots"]').first().boundingBox();
  await page.screenshot({ path: `${SHOTS}/${name}.png`, clip: box ? { x: Math.max(0, box.x - 8), y: Math.max(0, box.y - 8), width: Math.min(1100, box.width + 16), height: Math.min(900, box.height + 260) } : undefined });
}

test('no select in the app opens the native menu: every one is enhanced and its mousedown is taken over', async ({ page }) => {
  await openScreenshotSettings(page);
  const report = await page.evaluate(() => [...document.querySelectorAll('select')].map(select => {
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    select.dispatchEvent(event);
    const result = { id: select.id, hidden: select.getAttribute('aria-hidden') === 'true', enhanced: select.dataset.okSelect === 'on', prevented: event.defaultPrevented };
    window.OfficeKitSelect.close(false);
    return result;
  }));
  expect(report.length).toBeGreaterThan(30);
  const offenders = report.filter(entry => !entry.hidden && !(entry.enhanced && entry.prevented));
  expect(offenders).toEqual([]);
  // The speech-model picker's backing select is aria-hidden; its own listbox is the menu.
  expect(report.find(entry => entry.id === 'dictation-model-choice')).toMatchObject({ hidden: true, enhanced: false });
});

test('the Close after menu is solid in light, picks with the mouse and saves through the real select', async ({ page }) => {
  const select = await openScreenshotSettings(page);
  await setTheme(page, 'light');
  await select.click();
  await expect(menu(page)).toBeVisible();
  await expect(select).toHaveAttribute('aria-expanded', 'true');
  await expect(listbox(page)).toHaveAttribute('aria-label', 'Close the preview after');
  await expect(listbox(page).getByRole('option')).toHaveText(['✓30 seconds', '1 minute', '2 minutes', '5 minutes', 'Never — until dismissed']);
  await expect(listbox(page).getByRole('option', { name: '30 seconds' })).toHaveAttribute('aria-selected', 'true');
  const { alpha, listAlpha } = await backgroundAlpha(page);
  expect(alpha).toBe(1);
  expect(listAlpha).toBe(1);
  // Opens below the field, or above it when the window is too short, never covering it; at least as wide as it.
  const field = await select.boundingBox();
  const box = await menu(page).boundingBox();
  const below = box.y >= field.y + field.height - 1;
  const above = box.y + box.height <= field.y + 1;
  expect(below || above).toBe(true);
  expect(box.width).toBeGreaterThanOrEqual(Math.floor(field.width));
  // The open menu adds no buttons to the screen.
  const pane = page.locator('[data-settings-pane="screenshots"]');
  expect(await pane.locator('.btn:visible:not(.ok-row-action):not(.ok-text-link):not(.ok-segment)').count()).toBeLessThanOrEqual(BUTTON_LIMIT);
  expect(await menu(page).locator('button').count()).toBe(0);
  await listbox(page).getByRole('option', { name: '30 seconds' }).hover();
  await shot(page, 'close-after-light');
  await listbox(page).getByRole('option', { name: '2 minutes' }).click();
  await expect(menu(page)).toHaveCount(0);
  await expect(select).toHaveValue('120');
  await expect(select).toBeFocused();
  expect(await saveCalls(page)).toEqual([{ update: { closeAfterSeconds: 120 } }]);
});

test('the menu is solid in dark too, with an opaque surface', async ({ page }) => {
  const select = await openScreenshotSettings(page);
  await setTheme(page, 'dark');
  await select.click();
  await expect(menu(page)).toBeVisible();
  const { alpha, listAlpha, color } = await backgroundAlpha(page);
  expect(alpha).toBe(1);
  expect(listAlpha).toBe(1);
  expect(color).not.toBe('rgb(255, 255, 255)');
  await listbox(page).getByRole('option', { name: '30 seconds' }).hover();
  await shot(page, 'close-after-dark');
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
});

test('keyboard path: open, move, type-ahead, pick with Return, Esc restores focus without a change', async ({ page }) => {
  const select = await openScreenshotSettings(page);
  await select.focus();
  await page.keyboard.press('ArrowDown');
  await expect(menu(page)).toBeVisible();
  const active = () => page.evaluate(() => window.OfficeKitSelect._activeOption()?.label);
  expect(await active()).toBe('30 seconds');
  await expect(select).toHaveAttribute('aria-activedescendant', /ok-select-\d+-o0/);
  await page.keyboard.press('ArrowDown');
  expect(await active()).toBe('1 minute');
  await page.keyboard.press('End');
  expect(await active()).toBe('Never — until dismissed');
  await page.keyboard.press('Home');
  expect(await active()).toBe('30 seconds');
  await page.keyboard.press('1');
  expect(await active()).toBe('1 minute');
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(select).toBeFocused();
  await expect(select).toHaveValue('30');
  expect(await saveCalls(page)).toEqual([]);
  // Space opens, arrow moves, Return picks and fires the real change event.
  await page.keyboard.press(' ');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(menu(page)).toHaveCount(0);
  await expect(select).toHaveValue('60');
  expect(await saveCalls(page)).toEqual([{ update: { closeAfterSeconds: 60 } }]);
});

test('closes on outside click and on scroll; selectOption on the real select keeps working', async ({ page }) => {
  const select = await openScreenshotSettings(page);
  await select.click();
  await expect(menu(page)).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(menu(page)).toHaveCount(0);
  await select.click();
  await expect(menu(page)).toBeVisible();
  await page.evaluate(() => document.getElementById('app-main')?.dispatchEvent(new Event('scroll')) ?? document.dispatchEvent(new Event('scroll')));
  await expect(menu(page)).toHaveCount(0);
  await select.selectOption({ label: 'Never — until dismissed' });
  await expect(select).toHaveValue('0');
  expect(await saveCalls(page)).toEqual([{ update: { closeAfterSeconds: 0 } }]);
});

test('selects added later, long grouped lists, disabled options and disabled selects', async ({ page }) => {
  await routeApi(page);
  await page.goto('/');
  await page.evaluate(() => {
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:40px;bottom:30px;z-index:50;width:260px';
    const groups = [['Common', ['English', 'Hindi', 'Tamil']], ['All languages', ['Arabic', 'Bengali', 'Czech', 'Danish', 'Dutch', 'Finnish', 'French', 'German', 'Greek', 'Italian', 'Japanese', 'Korean']]];
    host.innerHTML = `<label for="late-select">Spoken language</label><select id="late-select" class="select select-sm w-full"><option value="auto">Auto-detect</option>${groups.map(([label, names]) => `<optgroup label="${label}">${names.map(name => `<option value="${name.toLowerCase()}"${name === 'Bengali' ? ' disabled' : ''}>${name}</option>`).join('')}</optgroup>`).join('')}</select><select id="late-disabled" disabled><option>Off</option></select>`;
    window.__changes = 0;
    host.querySelector('#late-select').addEventListener('change', () => { window.__changes += 1; });
    document.body.append(host);
  });
  const select = page.locator('#late-select');
  await expect(select).toHaveAttribute('data-ok-select', 'on');
  await expect(page.locator('#late-disabled')).toHaveAttribute('data-ok-select', 'on');
  // Disabled select: nothing opens.
  await page.locator('#late-disabled').dispatchEvent('mousedown', { button: 0 });
  await expect(menu(page)).toHaveCount(0);
  // Near the bottom of the window the menu flips above the field, and over 12 options it has a filter.
  await select.click();
  await expect(menu(page)).toBeVisible();
  const field = await select.boundingBox();
  const box = await menu(page).boundingBox();
  expect(box.y + box.height).toBeLessThanOrEqual(field.y + 1);
  const filter = page.locator('.ok-select-menu__filter');
  await expect(filter).toBeFocused();
  await expect(page.locator('.ok-select-menu__group')).toHaveText(['Common', 'All languages']);
  await expect(listbox(page).getByRole('option', { name: 'Bengali' })).toHaveAttribute('aria-disabled', 'true');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/long-grouped-list-light.png`, clip: { x: 0, y: Math.max(0, box.y - 20), width: 420, height: Math.min(1000 - Math.max(0, box.y - 20), box.height + field.height + 60) } });
  await page.keyboard.type('be');
  await expect(listbox(page).getByRole('option')).toHaveText(['Bengali']);
  await page.keyboard.press('Enter');
  await expect(menu(page)).toHaveCount(0);
  await expect(select).toHaveValue('auto');
  expect(await page.evaluate(() => window.__changes)).toBe(0);
  await select.click();
  await page.keyboard.type('tam');
  await expect(listbox(page).getByRole('option')).toHaveText(['Tamil']);
  await expect(filter).toHaveAttribute('aria-activedescendant', /-o3$/);
  await page.keyboard.press('Enter');
  await expect(select).toHaveValue('tamil');
  await expect(select).toBeFocused();
  expect(await page.evaluate(() => window.__changes)).toBe(1);
  // Removing the select while its menu is open closes the menu.
  await select.click();
  await expect(menu(page)).toBeVisible();
  await page.evaluate(() => document.getElementById('late-select').remove());
  await expect(menu(page)).toHaveCount(0);
});
