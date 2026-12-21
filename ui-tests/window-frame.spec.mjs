import { expect, test } from '@playwright/test';
import { buttonCount } from './catalogue-real.mjs';
import { pane, startSettings } from './settings-stub.mjs';

// The window's own frame (owner report 2026-12-20): the whole top bar moves the window, opening a setting never pushes
// the top bar off, no card is left empty, and a notification is a card under the top bar, never over the search.
const DESK = { enabled: true, windowsEnabled: true, edgeDrag: false, windowGap: 0, windowSkipApps: [], shortcuts: {}, launcherEnabled: true };
const NATIVE = { global_desktop_status: { available: true, settings: DESK, registrationFailures: [], accessibility: 'trusted' },
  quick_controls_status: { desktops: false, windowManager: true, clipboardHistory: true, ergonomics: true, speechToText: false } };

test('opening a setting far down its page scrolls the page only: the top bar and sidebar stay', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  await startSettings(page, { native: NATIVE });
  await expect(page.locator('#v-start')).toBeVisible();
  expect(await page.evaluate(() => window.OfficeKitSettingsOpen('windows.desktops'))).toBe(true);
  await expect(pane(page).locator('.ps-hl')).toBeVisible();
  await page.waitForTimeout(400);
  expect((await page.locator('.tbar').boundingBox()).y).toBe(0);
  expect((await page.locator('.lights').boundingBox()).y).toBe(0);
  // Nothing around the page can be scrolled at all, whoever asks.
  const moved = await page.evaluate(() => [document.documentElement, document.body, ...['#mac', '#win', '.content'].map(s => document.querySelector(s))].map(e => { e.scrollTop = 40; return e.scrollTop; }));
  expect(moved).toEqual([0, 0, 0, 0, 0]);
});

test('Windows & desktops: the Desktops switch shows, the dots tell what is on, and no card is empty', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  await page.evaluate(() => window.OfficeKitSettingsOpen('windows.desktops'));
  await expect(pane(page).locator('[data-sk="quick.desktops"]')).toHaveAttribute('aria-checked', 'false');
  const nav = id => page.locator(`#v-settings [data-set="${id}"] .ps-dot`);
  for (const id of ['clipboard', 'launcher', 'windows', 'ergonomics']) await expect(nav(id)).toHaveClass(/on/);
  await expect(nav('dictation')).not.toHaveClass(/on/);
  const bare = () => page.locator('#v-settings .scard').evaluateAll(cards => cards.filter(c => [...c.children].every(x => x.tagName === 'H2')).map(c => c.textContent));
  for (const id of await page.locator('#v-settings [data-set]').evaluateAll(b => b.map(x => x.dataset.set))) {
    await page.locator(`#v-settings [data-set="${id}"]`).click(); await page.waitForTimeout(150);
    expect(await bare(), id).toEqual([]);
  }
});

test('a tool this build does not have leaves no empty card behind', async ({ page }) => {
  await startSettings(page, { native: NATIVE, without: ['window_layouts'] });
  await page.evaluate(() => window.OfficeKitSettingsOpen('windows.desktops'));
  await expect(pane(page)).toContainText('Desktops in the menu bar');
  await expect(pane(page)).not.toContainText('Everything about windows');
});

test('the whole top bar and the name strip drag the window; its controls do not', async ({ page }) => {
  await startSettings(page, { native: NATIVE });
  // Tauri's own rule (window/scripts/drag.js): walk up from the press; a control stops it, "deep" drags.
  const drags = await page.evaluate(() => {
    const roles = ['button', 'link', 'menuitem', 'tab', 'checkbox', 'radio', 'switch', 'option'];
    const at = el => { for (let e = el, first = true; e; e = e.parentElement, first = false) { const a = e.getAttribute('data-tauri-drag-region');
      if (a === null && (['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'SUMMARY'].includes(e.tagName) || (e.hasAttribute('tabindex') && e.getAttribute('tabindex') !== '-1') || roles.includes(e.getAttribute('role')))) return false;
      if (a === 'deep') return true; if (a !== null) return a !== 'false' && first; } return false; };
    return Object.fromEntries(['.tbar', '#crumbs', '#crumbs b', '.lights', '.brand', '#search', '#backbtn', '#bellbtn', '#helpbtn'].map(s => [s, at(document.querySelector(s))]));
  });
  expect(drags).toEqual({ '.tbar': true, '#crumbs': true, '#crumbs b': true, '.lights': true, '.brand': true, '#search': false, '#backbtn': false, '#bellbtn': false, '#helpbtn': false });
});
