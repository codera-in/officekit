import { expect, test } from '@playwright/test';
import { routeAuthenticatedApi } from './authenticated-app.mjs';

// The window layout lives in Settings › Windows & desktops (it moved out of the top bar, UI item 16).
async function openLayout(page) {
  await page.evaluate(() => officekitOpenSettings('windows'));
  await expect(page.locator('#officekit-window-snap')).toBeVisible();
}

test('window layout menu drives fullscreen, monitor movement, and drag snap preferences', async ({ page }) => {
  await page.addInitScript(() => {
    window.officekitWindowCalls = [];
    window.officekitWindowEvents = new Map();
    window.__TAURI__ = {
      core: { invoke: async (command, args) => { window.officekitWindowCalls.push({ command, args }); } },
      event: { listen: async (name, handler) => {
        window.officekitWindowEvents.set(name, handler);
        return () => window.officekitWindowEvents.delete(name);
      } },
    };
  });
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');

  await openLayout(page);
  await page.locator('[data-officekit-click="applyWindowSnap(\'toggle-fullscreen\')"]').click();
  await page.locator('[data-officekit-click="applyWindowSnap(\'move-next-monitor\')"]').click();
  await page.locator('[data-officekit-click="applyWindowSnap(\'move-previous-monitor\')"]').click();
  await expect.poll(() => page.evaluate(() => window.officekitWindowCalls.map(call => call.args?.action).filter(Boolean))).toEqual([
    'toggle-fullscreen', 'move-next-monitor', 'move-previous-monitor',
  ]);
  await page.keyboard.press('Control+Alt+Shift+ArrowRight');
  await expect.poll(() => page.evaluate(() => window.officekitWindowCalls.map(call => call.args?.action).filter(Boolean))).toEqual([
    'toggle-fullscreen', 'move-next-monitor', 'move-previous-monitor', 'move-next-monitor',
  ]);

  const edgeToggle = page.getByRole('checkbox', { name: 'Snap while dragging' });
  await expect(edgeToggle).toBeChecked();
  await edgeToggle.uncheck();
  await expect.poll(() => page.evaluate(() => window.officekitWindowCalls.at(-1))).toEqual({
    command: 'window_snap_set_edge_enabled', args: { enabled: false },
  });
  await expect.poll(() => page.evaluate(() => localStorage.getItem('officekit.window-snap-edge-enabled'))).toBe('false');
  await page.reload();
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');
  await openLayout(page);
  await expect(page.getByRole('checkbox', { name: 'Snap while dragging' })).not.toBeChecked();

  await page.setViewportSize({ width: 390, height: 844 });
  const layoutBounds = await page.locator('#officekit-window-snap').boundingBox();
  expect(layoutBounds.x).toBeGreaterThanOrEqual(0);
  expect(layoutBounds.x + layoutBounds.width).toBeLessThanOrEqual(390);
  const compactTargetHeights = await page.locator('#officekit-window-snap ul.menu button.ok-snap-apply').evaluateAll(buttons => buttons.filter(button => button.offsetParent !== null).map(button => button.getBoundingClientRect().height));
  expect(compactTargetHeights.length).toBeGreaterThan(10);
  expect(compactTargetHeights.every(height => height >= 32)).toBe(true);
  // The page scrolls vertically only: nothing pushes it sideways at phone width.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('edge preview reports the layout while the window is dragged near a screen edge', async ({ page }) => {
  await page.addInitScript(() => {
    window.__TAURI__ = {
      core: { invoke: async () => {} },
      event: { listen: async (name, handler) => {
        (window.officekitWindowEvents ||= new Map()).set(name, handler);
        return () => window.officekitWindowEvents.delete(name);
      } },
    };
  });
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');
  const preview = page.locator('#officekit-window-snap-preview');
  await expect.poll(() => page.evaluate(() => typeof window.officekitWindowEvents?.get('window-snap-preview'))).toBe('function');
  await page.evaluate(() => window.officekitWindowEvents.get('window-snap-preview')({ payload: { action: 'left-half' } }));
  await expect(preview).toHaveText('Pause to snap left half');
  await page.evaluate(() => window.officekitWindowEvents.get('window-snap-preview')({ payload: { action: null } }));
  await expect(preview).toBeHidden();
});

test('shortcut pills record a new key in place, refuse a used key, and reset to Rectangle defaults', async ({ page }) => {
  await page.addInitScript(() => {
    window.__TAURI__ = { core: { invoke: async () => {} } };
    localStorage.removeItem('officekit.window-snap-shortcuts');
  });
  await routeAuthenticatedApi(page);
  await page.goto('/');
  await expect(page.locator('#tool-gallery-status')).not.toHaveText('Loading tools…');

  await openLayout(page);
  const card = page.locator('#officekit-window-snap');
  const pill = id => card.locator(`[data-snap-shortcut="${id}"]`);
  const hint = page.locator('#window-snap-recording-status');
  const modifier = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌃⌥' : 'Ctrl+Alt+');

  // Button limit (AGENTS.md): the pills are row actions and Reset is a text link, so the card counts 0 buttons.
  const counted = await card.locator('.btn').evaluateAll(nodes => nodes.filter(node => node.offsetParent !== null
    && !/\b(ok-text-link|ok-segment|ok-row-action|link)\b/.test(node.className) && !node.hasAttribute('aria-pressed')).length);
  expect(counted).toBe(0);
  await expect(card.getByRole('button', { name: 'Shortcuts…' })).toHaveCount(0);
  await expect(pill('left-half')).toHaveCSS('font-size', '12px');
  expect((await pill('left-half').boundingBox()).height).toBeGreaterThanOrEqual(28);

  // A bare key is enough; the modifier stays.
  await pill('left-half').click();
  await expect(pill('left-half')).toHaveText('Press a key…');
  await expect(hint).toBeVisible();
  await page.keyboard.press('l');
  await expect(pill('left-half')).toHaveText(`${modifier}L`);
  await expect(hint).toBeHidden();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('officekit.window-snap-shortcuts'))['left-half'])).toBe('l');

  // A key another layout uses is refused, never swapped; Esc keeps the old key.
  await pill('top-left').click();
  await page.keyboard.press('k');
  await expect(hint).toContainText(`${modifier}K is Bottom-right’s shortcut`);
  await expect(pill('bottom-right')).toHaveClass(/is-conflict/);
  await page.keyboard.press('Escape');
  await expect(pill('top-left')).toHaveText(`${modifier}U`);
  await expect(pill('bottom-right')).not.toHaveClass(/is-conflict/);
  await expect(hint).toBeHidden();

  // Clicking elsewhere cancels too, and clicking the row name still applies the layout.
  await pill('center').click();
  await card.locator('h2').click();
  await expect(pill('center')).toHaveText(`${modifier}C`);

  await page.getByRole('button', { name: 'Reset to Rectangle shortcuts' }).click();
  const rectangleDefaults = {
    'Left half': `${modifier}←`,
    'Right half': `${modifier}→`,
    'Top half': `${modifier}↑`,
    'Bottom half': `${modifier}↓`,
    'Top-left': `${modifier}U`,
    'Top-right': `${modifier}I`,
    'Bottom-left': `${modifier}J`,
    'Bottom-right': `${modifier}K`,
    Center: `${modifier}C`,
    Maximize: `${modifier}↩`,
    Restore: `${modifier}⌫`,
    Fullscreen: `${modifier}F`,
    'Previous screen': `${modifier}⇧←`,
    'Next screen': `${modifier}⇧→`,
  };
  for (const [label, shortcut] of Object.entries(rectangleDefaults)) {
    await expect(card.locator('li.ok-snap-row').filter({ hasText: label }).locator('.ok-snap-pill')).toHaveText(shortcut);
  }
  await expect.poll(() => page.evaluate(() => localStorage.getItem('officekit.window-snap-shortcuts'))).toBeNull();
});
