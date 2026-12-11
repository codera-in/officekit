// Main window glass (approved 2026-12-11, mocks main-window-glass*.html): with the glass level set, only the window
// background and the chrome let the glass through; panels, inputs and dark settings cards stay solid; Solid is
// exactly today's page. The level normally comes from the shell; a browser has none, so the test sets it.
import { test, expect } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';

async function open(page) {
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await page.waitForFunction(() => document.readyState === 'complete' && typeof switchTab === 'function');
  // Tool navigation waits for the release profile; open tools only once it is known.
  await page.waitForFunction(() => typeof officekitReleaseProfile === 'undefined' || officekitReleaseProfile !== null);
  await page.waitForFunction(() => typeof window.officekitOpenSettings === 'function' && document.documentElement.hasAttribute('data-window-glass'), null, { timeout: 15_000 });
}

/** Sets the theme, then pins the level: with no shell, the glass script answers "none" on every theme change or
 *  window focus, which in the app is the shell's answer instead. */
async function look(page, theme, level) {
  await page.evaluate(({ theme, level }) => {
    const root = document.documentElement;
    window.__testGlassPin?.disconnect();
    root.dataset.themePreference = theme;
    root.dataset.theme = theme;
    root.dataset.windowGlass = level;
    window.__testGlassPin = new MutationObserver(() => { if (root.dataset.windowGlass !== level) root.dataset.windowGlass = level; });
    window.__testGlassPin.observe(root, { attributes: true, attributeFilter: ['data-window-glass'] });
  }, { theme, level });
}

/** The alpha of an element's background colour, whatever syntax the engine reports it in. */
function alphaOf(selector) {
  return document.querySelector(selector) && (() => {
    const color = getComputedStyle(document.querySelector(selector)).backgroundColor;
    if (color === 'transparent') return 0;
    const slash = /\/\s*([\d.]+)(%?)\s*\)$/.exec(color);
    if (slash) return Number(slash[1]) / (slash[2] ? 100 : 1);
    const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/.exec(color);
    return rgba ? Number(rgba[1]) : 1;
  })();
}

test('without glass the page is today\'s opaque page, and the browser has no glass', async ({ page }) => {
  await open(page);
  await expect(page.locator('html')).toHaveAttribute('data-window-glass', 'none');
  expect(await page.evaluate(alphaOf, '.ok-app')).toBe(1);
});

for (const theme of ['light', 'dark']) {
  test(`${theme} glass: the window shows through, the top bar and tool row are clear, panels are panes and inputs are solid`, async ({ page }) => {
    await open(page);
    await page.evaluate(() => switchTab('tools'));
    await look(page, theme, 'clear');
    const html = await page.evaluate(alphaOf, 'html');
    expect(html).toBeGreaterThan(0.3);
    expect(html).toBeLessThan(0.9);
    expect(await page.evaluate(alphaOf, '.ok-app')).toBe(0);
    expect(await page.evaluate(alphaOf, '#officekit-topbar')).toBe(0);
    // Tool sections are glass panes (main-window-liquid-glass): see-through, but well over half strength.
    const pane = await page.evaluate(alphaOf, '.ok-tools-groups > .ok-tools-section');
    expect(pane).toBeGreaterThanOrEqual(0.55);
    expect(pane).toBeLessThan(0.9);
    // Startup can still send the window Home just after load, so open Settings until it stays shown.
    await expect(async () => {
      await page.evaluate(() => window.officekitOpenSettings('general'));
      await expect(page.locator('#general-settings')).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect.poll(() => page.evaluate(alphaOf, '#general-settings')).toBeGreaterThanOrEqual(0.55);
    // An input on a page with no card around it (the Statistics calculator).
    await page.evaluate(() => { switchTab('tools'); selectSearchTool('descriptive_statistics'); });
    await expect(page.locator('#calc-statistics-values')).toBeVisible();
    await expect.poll(() => page.evaluate(alphaOf, '#calc-statistics-values')).toBeGreaterThanOrEqual(0.95);
    await expect.poll(() => page.evaluate(alphaOf, '#ok-toolbar')).toBe(0);
  });
}

test('Tinted lets less through than Clear, and Solid is the opaque page', async ({ page }) => {
  await open(page);
  await look(page, 'light', 'clear');
  const clear = await page.evaluate(alphaOf, 'html');
  await look(page, 'light', 'tinted');
  expect(await page.evaluate(alphaOf, 'html')).toBeGreaterThan(clear);
  await look(page, 'light', 'solid');
  expect(await page.evaluate(alphaOf, '.ok-app')).toBe(1);
  expect(await page.evaluate(alphaOf, '#officekit-topbar')).toBeGreaterThan(0.5);
});
